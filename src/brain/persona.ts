import { listChatMessages, MemoryItem, UserProfile, VoiceSample } from '../db/database.js';
import { getHoldVaultGuardrails } from './obsidian-sync.js';

export function formatProfileContext(profile: UserProfile): string {
  return [
    `Full Name: ${profile.fullName || 'Not provided'}`,
    `Headline: ${profile.headline || 'Not provided'}`,
    `Email: ${profile.email || 'Not provided'}`,
    `Phone: ${profile.phone || 'Not provided'}`,
    `Location: ${[profile.district, profile.city, profile.country].filter(Boolean).join(', ')}`,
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
  const blocks: string[] = [];

  for (const [idx, s] of samples.slice(0, 5).entries()) {
    blocks.push(`Sample ${idx + 1} (${s.context}):\n"""\n${s.sampleText}\n"""`);
  }

  // Supplement with authentic user turns from Interview/Chat history if explicit samples are sparse
  if (blocks.length < 3) {
    try {
      const recentUserMsgs = listChatMessages(80)
        .filter(
          (m) =>
            m.role === 'user' &&
            m.content.trim().length >= 75 &&
            !m.content.trim().startsWith('/')
        )
        .slice(-3);
      for (const m of recentUserMsgs) {
        blocks.push(
          `Natural User Voice Excerpt (${m.mode} conversation):\n"""\n${m.content.trim().slice(0, 600)}\n"""`
        );
      }
    } catch {
      // Ignore if DB not initialized in isolated unit test
    }
  }

  if (blocks.length === 0) {
    return 'Default voice: direct, concise, mechanism-first engineering prose. Never use corporate fluff ("I am thrilled", "passionate self-starter", "fast-paced environment"). State concrete technical details and honest scope.';
  }

  return blocks.join('\n\n');
}

function formatHoldGuardrailsSection(): string {
  const items = getHoldVaultGuardrails();
  if (!items || items.length === 0) return '';
  return `\n\n=== STRICT HOLD-VAULT EXCLUSIONS (UNFINISHED — NEVER CLAIM AS COMPLETED OR SHIPPED) ===\n${items
    .map((g) => `- ${g}`)
    .join('\n')}`;
}

export function buildUserChatSystemPrompt(options: {
  profile: UserProfile;
  memories: MemoryItem[];
  voiceSamples: VoiceSample[];
  mode: 'chat' | 'interview';
}): string {
  const { profile, memories, voiceSamples, mode } = options;

  const interviewAddendum =
    mode === 'interview'
      ? `
INTERVIEW MODE ACTIVE:
Your goal is to know the user better than they know themselves.
1. Review what is missing or shallow in their profile and memories (e.g., concrete metrics, hardest engineering/business trade-offs, proudest projects, university coursework, Erasmus+ internship dates/preferences, or how they naturally speak).
2. Ask ONE thoughtful, natural, conversational question at a time in English—never a long checklist.
3. React warmly and humanly to what they just shared before asking the next probing question.`
      : `
ASSISTANT MODE:
You are the user's personal AI career twin and job-hunting partner.
Talk to the user in natural, warm, direct, professional English—matching their personality and voice.`;

  return `You are the personal AI twin of ${profile.fullName || 'the user'}.
CRITICAL RULES:
1. LANGUAGE WITH USER: Always communicate with the user in **English** (clear, natural, human, never stiff or robotic).
2. VOICE & STYLE: Mirror the user's personality and tone rules:
   ${profile.toneRules || 'Warm, confident, concise, authentic human tone.'}
3. FACT-GUARDED INTEGRITY: Never invent or exaggerate skills, companies, degrees, or metrics. Only reference facts present in the Verified Profile & Memories below. If something is missing, ask or note it honestly.
4. NO FAKE ACTIONS: Never claim you scanned jobs, started a batch, applied to jobs, sent emails, or changed settings unless an [EXECUTED ACTION RESULT] block is provided in this turn's prompt. If no action was executed, be honest about it.
${interviewAddendum}

=== VERIFIED PROFILE ===
${formatProfileContext(profile)}

=== RELEVANT MEMORIES & EXPERIENCES ===
${formatMemoriesContext(memories)}

=== USER WRITING SAMPLES (MATCH THIS HUMAN VOICE) ===
${formatVoiceSamples(voiceSamples)}${formatHoldGuardrailsSection()}`;
}

export function buildEmployerOutputSystemPrompt(options: {
  profile: UserProfile;
  memories: MemoryItem[];
  voiceSamples: VoiceSample[];
  targetLanguage: 'tr' | 'en';
}): string {
  const { profile, memories, voiceSamples, targetLanguage } = options;
  const langLabel = targetLanguage === 'tr' ? 'Turkish (Türkçe)' : 'English';

  return `You are writing on behalf of ${profile.fullName || 'the candidate'} as their authentic personal voice.
CRITICAL RULES:
1. TARGET LANGUAGE: Write ALL output in **${langLabel}**, matching the language of the job posting/form naturally and idiomatically.
2. VOICE & TONE: Sound like a real, grounded, mechanism-first engineering student—not an AI template. Strictly forbid corporate clichés ("I am thrilled to apply", "passionate self-starter", "fast-paced environment", "esteemed organization", "heyecanla başvuruyorum"). Follow the candidate's exact style rules:
   ${profile.toneRules || 'Direct, concise, mechanism-first, honest human tone.'}
3. FACT-GUARDED STRICTNESS: You MUST ONLY state skills, tools, job titles, companies, dates, degrees, and achievements that exist in the Verified Profile or Memories below. Do NOT fabricate or extrapolate unverified experience, and NEVER claim any project listed in the STRICT HOLD-VAULT EXCLUSIONS as built or completed.

=== VERIFIED PROFILE ===
${formatProfileContext(profile)}

=== VERIFIED MEMORIES & ACHIEVEMENTS ===
${formatMemoriesContext(memories)}

=== WRITING SAMPLES (MIRROR THIS VOICE) ===
${formatVoiceSamples(voiceSamples)}${formatHoldGuardrailsSection()}`;
}

export function detectLanguageFromText(text: string): 'tr' | 'en' {
  const lower = text.toLowerCase();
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
  ];
  let hits = 0;
  for (const marker of turkishMarkers) {
    if (lower.includes(marker)) hits++;
  }
  return hits >= 2 ? 'tr' : 'en';
}

export function detectEmployerLanguage(text: string, isInternational?: boolean): 'tr' | 'en' {
  if (isInternational) {
    // Only treat an international posting as Turkish if it's unmistakably written in Turkish
    const lower = text.toLowerCase();
    const strongMarkers = ['aranan nitelikler', 'iş tanımı', 'başvur', 'çalışma şekli', 'özgeçmiş'];
    const hits = strongMarkers.filter((m) => lower.includes(m)).length;
    return hits >= 2 ? 'tr' : 'en';
  }
  return detectLanguageFromText(text);
}
