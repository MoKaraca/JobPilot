import { applyToJobById, processAutoApplyQueue } from '../automation/applier.js';
import { fillWebsiteForm } from '../automation/universal-filler.js';
import {
  addChatMessage,
  getAutomationSettings,
  getProfile,
  listChatMessages,
  listJobs,
  listVoiceSamples,
  MemoryItem,
  updateAutomationSettings,
  updateProfile,
  UserProfile,
} from '../db/database.js';
import { runJobScan } from '../scanners/index.js';
import { sendAlert } from '../services/notifier.js';
import { refreshScheduler } from '../services/scheduler.js';
import {
  formatMissingAiConfigError,
  generateJson,
  generateText,
  isAiConfigured,
  QuotaExceededError,
  resolveActiveAiConfig,
} from './ai.js';
import {
  extractMemoriesFromConversation,
  saveMemoryWithEmbedding,
  searchRelevantMemories,
} from './memory.js';
import { syncObsidianBrain } from './obsidian-sync.js';
import { buildUserChatSystemPrompt, detectLanguageFromText } from './persona.js';

type ChatAction =
  | { action: 'none' }
  | { action: 'scan_jobs' }
  | { action: 'apply_queue' }
  | { action: 'apply_job'; jobId: number }
  | { action: 'fill_url'; url: string; instructions?: string; autoSubmit?: boolean }
  | { action: 'list_jobs' }
  | {
      action: 'update_settings';
      patch: {
        scanEnabled?: boolean;
        autoApplyEnabled?: boolean;
        internationalInternshipsEnabled?: boolean;
        internshipOnly?: boolean;
        searchScope?: 'domestic' | 'international' | 'both';
        scanCron?: string;
        minMatchScore?: number;
        maxDailyApplies?: number;
        searchQueries?: string[];
      };
    };

const ACTION_INTENT_HINT_RX =
  /\b(scan|tara|apply|başvur|basvur|queue|kuyruk|fill|doldur|list\s+jobs|show\s+jobs|ilanları\s+listele|enable|disable|etkinleştir|kapat|settings|ayarlar)\b/i;

async function detectAndExecuteAction(
  userMessage: string,
  mode: 'chat' | 'interview'
): Promise<string | null> {
  if (mode === 'interview') return null;
  if (!ACTION_INTENT_HINT_RX.test(userMessage)) return null;

  const decision = await generateJson<ChatAction>({
    tier: 'fast',
    systemInstruction: `Determine if the user is explicitly asking you to execute an operational action right now.
Only choose an action if the user clearly requests it; otherwise return JSON {"action": "none"}.
Available actions:
- {"action": "scan_jobs"} — user wants to scan/search for jobs now
- {"action": "apply_queue"} — user wants to run auto-apply on matched jobs now
- {"action": "apply_job", "jobId": 123} — user asks to apply to a specific job ID
- {"action": "fill_url", "url": "https://...", "instructions": "...", "autoSubmit": false} — user gives a URL to fill
- {"action": "list_jobs"} — user asks what jobs are currently in the pipeline/database
- {"action": "update_settings", "patch": {"scanEnabled": true, "autoApplyEnabled": true, "internationalInternshipsEnabled": true, "internshipOnly": true, "searchScope": "both", "searchQueries": [...]}} — user asks to enable/disable scanning, auto-apply, international/Erasmus internships, or search queries
- {"action": "none"} — normal conversation or sharing info`,
    prompt: `User message: ${userMessage}`,
    temperature: 0,
  });

  if (!decision || decision.action === 'none') return null;

  switch (decision.action) {
    case 'scan_jobs': {
      const res = await runJobScan();
      const top = [...res.newJobs]
        .sort((a, b) => b.matchScore - a.matchScore)
        .slice(0, 6)
        .map(
          (j) =>
            `#${j.id} ${j.title} @ ${j.company} (${j.matchScore}% match, ${j.source}, strategy=${j.applyStrategy}${j.isInternational ? ', EU/Intl' : ''})`
        );
      return JSON.stringify({
        action: 'scan_jobs',
        scannedCount: res.scannedCount,
        newJobsAdded: res.newJobs.length,
        sourceStats: res.sourceStats,
        topMatches: top,
        errors: res.errors,
      });
    }
    case 'apply_queue': {
      const res = await processAutoApplyQueue();
      return JSON.stringify({ action: 'apply_queue', ...res });
    }
    case 'apply_job': {
      const res = await applyToJobById(decision.jobId, true);
      return JSON.stringify({ action: 'apply_job', jobId: decision.jobId, ...res });
    }
    case 'fill_url': {
      const log = await fillWebsiteForm({
        url: decision.url,
        instructions: decision.instructions,
        autoSubmit: Boolean(decision.autoSubmit),
      });
      return JSON.stringify({
        action: 'fill_url',
        status: log.status,
        strategy: log.strategy,
        notes: log.notes,
        filledFieldCount: Object.keys(log.filledFields).length,
      });
    }
    case 'list_jobs': {
      const all = listJobs();
      return JSON.stringify({
        action: 'list_jobs',
        totalJobs: all.length,
        topJobs: all.slice(0, 10).map((j) => ({
          id: j.id,
          title: j.title,
          company: j.company,
          source: j.source,
          applyStrategy: j.applyStrategy,
          isInternational: j.isInternational,
          isInternship: j.isInternship,
          matchScore: j.matchScore,
          status: j.status,
        })),
      });
    }
    case 'update_settings': {
      const updated = updateAutomationSettings(decision.patch || {});
      refreshScheduler();
      return JSON.stringify({
        action: 'update_settings',
        scanEnabled: updated.scanEnabled,
        autoApplyEnabled: updated.autoApplyEnabled,
        internationalInternshipsEnabled: updated.internationalInternshipsEnabled,
        internshipOnly: updated.internshipOnly,
        searchScope: updated.searchScope,
        searchQueries: updated.searchQueries,
        minMatchScore: updated.minMatchScore,
      });
    }
    default:
      return null;
  }
}

export async function handleUserChat(options: {
  message: string;
  mode?: 'chat' | 'interview';
}): Promise<{
  reply: string;
  learnedMemories: MemoryItem[];
}> {
  const mode = options.mode || 'chat';
  addChatMessage('user', options.message, mode);

  if (!isAiConfigured()) {
    const fallback = formatMissingAiConfigError(resolveActiveAiConfig().provider);
    addChatMessage('assistant', fallback, mode);
    return { reply: fallback, learnedMemories: [] };
  }

  try {
    await syncObsidianBrain({ force: false, embedMemories: false }).catch(() => {});
    const userLanguage = detectLanguageFromText(options.message);
    const [profile, relevantMemories, voiceSamples, learnedMemories, actionResult] = await Promise.all([
      Promise.resolve(getProfile()),
      searchRelevantMemories(options.message, 12),
      Promise.resolve(listVoiceSamples()),
      extractMemoriesFromConversation(options.message),
      detectAndExecuteAction(options.message, mode),
    ]);

    const history = listChatMessages(14);
    const transcript = history
      .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`)
      .join('\n\n');

    const systemInstruction = buildUserChatSystemPrompt({
      profile,
      memories: relevantMemories,
      voiceSamples,
      mode,
      userLanguage,
    });

    const settings = getAutomationSettings();
    const actionContext = actionResult
      ? `\n\n[EXECUTED ACTION RESULT — report these exact real results honestly]:\n${actionResult}`
      : `\n\n[CURRENT PIPELINE SNAPSHOT]: Jobs in DB: ${listJobs().length}, International Mode: ${settings.internationalInternshipsEnabled}, Strict Internships: ${settings.internshipOnly}, Scheduled Scan: ${settings.scanEnabled}, Auto-Apply: ${settings.autoApplyEnabled}`;

    const reply = await generateText({
      tier: 'smart',
      systemInstruction,
      prompt: `Recent conversation:\n${transcript}${actionContext}\n\nRespond naturally and helpfully to the user's latest message (matching the language they wrote in unless they requested a specific output language).`,
      temperature: 0.6,
    });

    addChatMessage('assistant', reply, mode);
    return { reply, learnedMemories };
  } catch (err) {
    if (err instanceof QuotaExceededError) {
      await sendAlert({
        type: 'warning',
        title: 'AI Rate / Quota Limit Reached',
        message:
          'Your chat/interview hit the AI provider rate limit. Your message is saved—try again shortly.',
      });
      const msg =
        "I hit the AI provider's rate/quota limit right now, so I've saved your message and created an alert. Try again in a moment and we'll pick up right where we left off.";
      addChatMessage('assistant', msg, mode);
      return { reply: msg, learnedMemories: [] };
    }
    throw err;
  }
}

export async function ingestResumeOrBio(rawText: string): Promise<{
  updatedProfile: UserProfile;
  memoriesAdded: number;
}> {
  if (!isAiConfigured()) {
    throw new Error(formatMissingAiConfigError(resolveActiveAiConfig().provider));
  }

  const parsed = await generateJson<{
    profile: Partial<Omit<UserProfile, 'id' | 'updatedAt'>>;
    memories: Array<{
      category: MemoryItem['category'];
      title: string;
      content: string;
      tags: string[];
    }>;
  }>({
    tier: 'smart',
    systemInstruction: `You parse a user's CV, resume, or personal bio into structured profile fields and discrete memory nuggets.
Never invent facts. Leave fields as empty string or empty array if not present in the source text. Respond with strict JSON.`,
    prompt: `Parse the following CV/bio text into JSON with shape:
{
  "profile": {
    "fullName": "",
    "headline": "",
    "email": "",
    "phone": "",
    "city": "",
    "district": "",
    "country": "",
    "nationality": "",
    "university": "",
    "studyLevel": "",
    "expectedGraduation": "",
    "gpa": "",
    "linkedinUrl": "",
    "githubUrl": "",
    "portfolioUrl": "",
    "languages": "",
    "militaryStatus": "",
    "driverLicense": "",
    "noticePeriod": "",
    "salaryExpectation": "",
    "targetRoles": [],
    "targetLocations": [],
    "workModes": [],
    "bio": ""
  },
  "memories": [
    {"category": "experience|project|education|skill|achievement|preference|personal", "title": "...", "content": "...", "tags": ["..."]}
  ]
}

Source text:
${rawText.slice(0, 24000)}`,
  });

  const current = getProfile();
  const patch: Partial<Omit<UserProfile, 'id' | 'updatedAt'>> = {};
  for (const [k, v] of Object.entries(parsed.profile || {})) {
    if (Array.isArray(v) && v.length > 0) {
      const existingArr = (current as unknown as Record<string, unknown[]>)[k];
      if (!Array.isArray(existingArr) || existingArr.length === 0) {
        (patch as Record<string, unknown>)[k] = v;
      }
    } else if (typeof v === 'string' && v.trim() && !(current as unknown as Record<string, string>)[k]) {
      (patch as Record<string, unknown>)[k] = v.trim();
    }
  }

  const updatedProfile = updateProfile(patch);

  let memoriesAdded = 0;
  for (const mem of parsed.memories || []) {
    if (!mem.title || !mem.content) continue;
    await saveMemoryWithEmbedding({
      category: mem.category || 'experience',
      title: mem.title,
      content: mem.content,
      tags: mem.tags || [],
      source: 'cv_import',
    });
    memoriesAdded++;
  }

  return { updatedProfile, memoriesAdded };
}
