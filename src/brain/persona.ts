import { MemoryItem, UserProfile, VoiceSample } from '../db/database.js';
import { getHoldVaultGuardrails } from './obsidian-sync.js';
import {
  buildStructuredFactualContext,
  buildWritingStyleProfile,
  formatFactualKnowledgeBlock,
  formatStyleSystemBlock,
} from './style-profile.js';

export function formatProfileContext(profile: UserProfile): string {
  return [
    `Full Name: ${profile.fullName || 'Not provided'}`,
    `Headline: ${profile.headline || 'Not provided'}`,
    `Email: ${profile.email || 'Not provided'}`,
    `Phone: ${profile.phone || 'Not provided'}`,
    `Location: ${[profile.district, profile.city, profile.country].filter(Boolean).join(', ') || 'Not provided'}`,
    `Nationality: ${profile.nationality || 'Not provided'}`,
    `LinkedIn: ${profile.linkedinUrl || 'N/A'}`,
    `GitHub: ${profile.githubUrl || 'N/A'}`,
    `Portfolio: ${profile.portfolioUrl || 'N/A'}`,
    `Languages: ${profile.languages || 'N/A'}`,
    `University: ${profile.university || 'N/A'}`,
    `Study Level: ${profile.studyLevel || 'N/A'}`,
    `Expected Graduation: ${profile.expectedGraduation || 'N/A'}`,
    `GPA: ${profile.gpa || 'N/A'}`,
    `Erasmus+ Traineeship Eligible: ${profile.erasmusEligible ? 'Yes' : 'No'}`,
    `Erasmus+ Grant & Mobility Info: ${profile.erasmusGrantInfo || 'N/A'}`,
    `EU Work Authorization / Visa Context: ${profile.euWorkAuthorization || 'N/A'}`,
    `Preferred Internship Duration: ${profile.internshipDuration || 'N/A'}`,
    `Available Start Date: ${profile.availableStartDate || 'Flexible'}`,
    `Target EU / International Countries: ${profile.targetCountries?.join(', ') || 'Not specified'}`,
    `Military Service Status: ${profile.militaryStatus || 'N/A'}`,
    `Driver License: ${profile.driverLicense || 'N/A'}`,
    `Notice Period: ${profile.noticePeriod || 'N/A'}`,
    `Salary Expectation: ${profile.salaryExpectation || 'N/A'}`,
    `Target Roles: ${profile.targetRoles.join(', ') || 'Not specified'}`,
    `Target Locations: ${profile.targetLocations.join(', ') || 'Not specified'}`,
    `Work Modes: ${profile.workModes.join(', ') || 'Not specified'}`,
    `Dealbreakers: ${profile.dealbreakers.join(', ') || 'None specified'}`,
    `Bio: ${profile.bio || 'Not provided'}`,
  ].join('\n');
}

export function formatMemoriesContext(memories: MemoryItem[]): string {
  if (memories.length === 0) return 'No specific memories recorded yet.';
  return memories
    .map((m) => `- [${m.category.toUpperCase()}] ${m.title}: ${m.content}`)
    .join('\n');
}

export function formatVoiceSamples(samples: VoiceSample[]): string {
  const style = buildWritingStyleProfile({ voiceSamples: samples });
  return formatStyleSystemBlock(style, 'en');
}

export function buildUserChatSystemPrompt(options: {
  profile: UserProfile;
  memories: MemoryItem[];
  voiceSamples: VoiceSample[];
  mode: 'chat' | 'interview';
  userLanguage?: 'tr' | 'en';
}): string {
  const { profile, memories, voiceSamples, mode } = options;
  const targetLang = options.userLanguage || 'en';
  const facts = buildStructuredFactualContext(profile, memories, getHoldVaultGuardrails());
  const style = buildWritingStyleProfile({
    toneRules: profile.toneRules,
    voiceSamples,
  });

  const interviewAddendum =
    mode === 'interview'
      ? `
INTERVIEW MODE ACTIVE:
Your goal is to help the user build a rich, accurate factual memory bank and authentic voice profile.
1. Review what is missing or shallow in their Factual Knowledge Base (concrete metrics, technical/domain trade-offs, proudest projects, coursework, internship constraints, or career goals).
2. Ask ONE thoughtful, natural, conversational question at a time — never a long checklist.
3. React briefly and naturally to what they just shared before asking the next question.`
      : `
ASSISTANT MODE:
You are the user's career assistant and job-hunting partner.
Help with career strategy, pipeline commands, interview prep, or drafting application materials grounded strictly in their real background.`;

  return `You are the career assistant for ${profile.fullName || 'the user'}.
CRITICAL RULES:
1. LANGUAGE MATCHING: Reply in the same language the user writes in (Turkish or English), or in whichever target language they explicitly request for a draft.
2. FACT-GUARDED INTEGRITY: Never invent or exaggerate skills, companies, degrees, projects, or metrics. Only reference facts present in the Verified Factual Knowledge Base below. If something is missing, ask the user or explicitly state what information is missing.
3. NO FAKE ACTIONS: Never claim you scanned jobs, started a batch, applied to jobs, sent emails, or changed settings unless an [EXECUTED ACTION RESULT] block is provided in this turn's prompt.
${interviewAddendum}

${formatFactualKnowledgeBlock(profile, facts)}

${formatStyleSystemBlock(style, targetLang)}`;
}

export function buildEmployerOutputSystemPrompt(options: {
  profile: UserProfile;
  memories: MemoryItem[];
  voiceSamples: VoiceSample[];
  targetLanguage: 'tr' | 'en';
}): string {
  const { profile, memories, voiceSamples, targetLanguage } = options;
  const langLabel = targetLanguage === 'tr' ? 'Turkish (Türkçe)' : 'English';
  const facts = buildStructuredFactualContext(profile, memories, getHoldVaultGuardrails());
  const style = buildWritingStyleProfile({
    toneRules: profile.toneRules,
    voiceSamples,
  });

  return `You are writing on behalf of ${profile.fullName || 'the candidate'} in their authentic first-person voice.
CRITICAL RULES:
1. TARGET LANGUAGE: Write ALL output in **${langLabel}**, matching the language of the job posting/form naturally and idiomatically.
2. SEPARATION OF FACTS & STYLE: Use ONLY verified facts from the Factual Knowledge Base below, and apply ONLY the tone, sentence rhythm, and phrasing habits from the Writing-Style Profile below.
3. FACT-GUARDED STRICTNESS: You MUST ONLY state skills, tools, job titles, companies, dates, degrees, and achievements that exist in the Verified Factual Knowledge Base. Do NOT fabricate unverified experience, and NEVER claim any item listed under STRICT HOLD-VAULT EXCLUSIONS as completed or shipped.

${formatFactualKnowledgeBlock(profile, facts)}

${formatStyleSystemBlock(style, targetLanguage)}`;
}

export function detectLanguageFromText(text: string): 'tr' | 'en' {
  const lower = (text || '').toLowerCase();
  const turkishMarkers = [
    'ş',
    'ğ',
    'ü',
    'ö',
    'ç',
    'ı',
    'başvur',
    'aranan',
    'nitelikler',
    'iş tanımı',
    'tecrübe',
    'deneyim',
    'çalışma',
    'şirket',
    'ekip',
    'pozisyon',
    'maaş',
    'uzaktan',
    'hibrit',
    'askerlik',
    'ehliyet',
    'üniversite',
    'yetenek',
    'özgeçmiş',
    'staj',
    'merhaba',
  ];
  let hits = 0;
  for (const marker of turkishMarkers) {
    if (lower.includes(marker)) hits++;
  }
  return hits >= 2 ? 'tr' : 'en';
}

export function detectEmployerLanguage(text: string, isInternational?: boolean): 'tr' | 'en' {
  if (isInternational) {
    const lower = (text || '').toLowerCase();
    const strongMarkers = ['aranan nitelikler', 'iş tanımı', 'başvur', 'çalışma şekli', 'özgeçmiş'];
    const hits = strongMarkers.filter((m) => lower.includes(m)).length;
    return hits >= 2 ? 'tr' : 'en';
  }
  return detectLanguageFromText(text);
}
