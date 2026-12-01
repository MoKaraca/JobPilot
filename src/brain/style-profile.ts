import {
  listChatMessages,
  MemoryItem,
  UserProfile,
  VoiceSample,
} from '../db/database.js';
import { getBrainStyleRules, getHoldVaultGuardrails } from './obsidian-sync.js';

export interface WritingStyleProfile {
  formality: 'direct-conversational' | 'balanced-professional' | 'formal';
  avgSentenceWords: number;
  sentenceCadence: string;
  selfIntroPattern: string;
  englishTraitSummary: string;
  turkishTraitSummary: string;
  englishSamples: Array<{ label: string; excerpt: string }>;
  turkishSamples: Array<{ label: string; excerpt: string }>;
  toneRules: string;
  brainStyleRules: string[];
  antiAiPatterns: string[];
}

export interface CategorizedFactualKnowledge {
  education: string[];
  skillsAndCertifications: string[];
  projects: string[];
  experienceAndInternships: string[];
  achievementsAndExtracurriculars: string[];
  careerGoalsAndPreferences: string[];
  holdGuardrails: string[];
}

export const ANTI_AI_WRITING_PATTERNS: string[] = [
  'Never overuse em-dashes (—); use normal commas, periods, or short clauses instead.',
  'Never use AI contrast clichés such as "It is not just X, it is Y", "more than just X", or "Sadece X değil, aynı zamanda Y".',
  'Never open with breathless corporate filler ("I am thrilled to apply", "I am writing to express my strong interest", "esteemed organization", "heyecanla başvuruyorum", "dinamik ekibinizin bir parçası olmak").',
  'Never use hollow buzzwords ("passionate self-starter", "relentless curiosity", "synergy", "delve", "testament to", "landscape", "tapestry").',
  'Write strictly AS the user in grounded first-person ("I" / "ben" active voice), never ABOUT the user like a third-party recruiter or ghostwriter.',
  'Prefer concrete mechanisms, tools, constraints, and real trade-offs over abstract adjectives.',
];

function isTurkishSample(text: string): boolean {
  const lower = text.toLowerCase();
  let hits = 0;
  for (const m of [
    'ş',
    'ğ',
    'ı',
    'ü',
    'ö',
    'ç',
    'merhaba',
    'başvur',
    'staj',
    'olarak',
    'için',
    'üzerine',
    'çalış',
  ]) {
    if (lower.includes(m)) hits++;
  }
  return hits >= 2;
}

function computeAverageSentenceWords(texts: string[]): number {
  const sentences: number[] = [];
  for (const raw of texts) {
    const parts = raw
      .replace(/\r\n/g, '\n')
      .split(/[.!?]+\s+|\n+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 12);
    for (const s of parts) {
      const wc = s.split(/\s+/).filter(Boolean).length;
      if (wc >= 3 && wc <= 60) sentences.push(wc);
    }
  }
  if (sentences.length === 0) return 16;
  const sum = sentences.reduce((a, b) => a + b, 0);
  return Math.round(sum / sentences.length);
}

function inferFormality(
  texts: string[],
  toneRules: string
): WritingStyleProfile['formality'] {
  const combined = `${toneRules} ${texts.join(' ')}`.toLowerCase();
  if (/\b(dear hiring committee|yours faithfully|saygılarımla arz ederim|formal)\b/.test(combined)) {
    return 'formal';
  }
  if (/\b(direct|concise|conversational|casual|warm|natural|samimi|doğal)\b/.test(combined)) {
    return 'direct-conversational';
  }
  return 'balanced-professional';
}

function inferSelfIntroPattern(samples: Array<{ text: string; lang: 'tr' | 'en' }>): string {
  if (samples.length === 0) {
    return 'Opens directly with current role/study focus and why the specific team or technical problem fits, skipping generic pleasantries.';
  }
  const firstLines = samples
    .map((s) => s.text.split(/\n+/)[0]?.trim() || '')
    .filter(Boolean);
  const startsWithGreeting = firstLines.some((l) => /^(hi|hello|dear|merhaba|sayın)\b/i.test(l));
  const startsDirect = firstLines.some((l) => /^(i am|i'm|currently|as a|ben |şu anda|[a-zçğıöşü\s]+öğrencisiyim)/i.test(l));

  if (startsWithGreeting && startsDirect) {
    return 'Uses a brief, plain greeting ("Hi [Team]," / "Merhaba,") followed immediately by a direct statement of background and concrete reason for reaching out.';
  }
  if (startsWithGreeting) {
    return 'Starts with a short, natural salutation ("Hi," / "Merhaba,") and moves straight into concrete relevant work.';
  }
  return 'Starts immediately with substantive context and hands-on work without ceremonial preambles.';
}

export function buildWritingStyleProfile(options?: {
  toneRules?: string;
  voiceSamples?: VoiceSample[];
  userChatExcerpts?: string[];
  brainStyleRules?: string[];
}): WritingStyleProfile {
  const toneRules =
    options?.toneRules?.trim() ||
    'Direct, concise, natural human tone. Zero corporate clichés or robotic phrasing.';
  const voiceSamples = options?.voiceSamples || [];
  const brainStyleRules = options?.brainStyleRules ?? getBrainStyleRules();

  let chatExcerpts = options?.userChatExcerpts;
  if (!chatExcerpts && voiceSamples.length < 3) {
    try {
      chatExcerpts = listChatMessages(80)
        .filter(
          (m) =>
            m.role === 'user' &&
            m.content.trim().length >= 75 &&
            !m.content.trim().startsWith('/')
        )
        .slice(-4)
        .map((m) => m.content.trim().slice(0, 600));
    } catch {
      chatExcerpts = [];
    }
  }

  const englishSamples: Array<{ label: string; excerpt: string }> = [];
  const turkishSamples: Array<{ label: string; excerpt: string }> = [];
  const allSampleTexts: Array<{ text: string; lang: 'tr' | 'en' }> = [];

  for (const s of voiceSamples.slice(0, 8)) {
    const clean = s.sampleText.trim().slice(0, 800);
    if (!clean) continue;
    const lang: 'tr' | 'en' = isTurkishSample(clean) ? 'tr' : 'en';
    allSampleTexts.push({ text: clean, lang });
    if (lang === 'tr') {
      turkishSamples.push({ label: s.context || 'Turkish Sample', excerpt: clean });
    } else {
      englishSamples.push({ label: s.context || 'English Sample', excerpt: clean });
    }
  }

  for (const ex of chatExcerpts || []) {
    const clean = ex.trim();
    if (!clean) continue;
    const lang: 'tr' | 'en' = isTurkishSample(clean) ? 'tr' : 'en';
    allSampleTexts.push({ text: clean, lang });
    if (lang === 'tr' && turkishSamples.length < 3) {
      turkishSamples.push({ label: 'User Writing Excerpt (TR)', excerpt: clean });
    } else if (lang === 'en' && englishSamples.length < 3) {
      englishSamples.push({ label: 'User Writing Excerpt (EN)', excerpt: clean });
    }
  }

  const avgSentenceWords = computeAverageSentenceWords(allSampleTexts.map((x) => x.text));
  const formality = inferFormality(
    allSampleTexts.map((x) => x.text),
    `${toneRules} ${brainStyleRules.join(' ')}`
  );

  const sentenceCadence =
    avgSentenceWords <= 13
      ? `Short, punchy sentences (~${avgSentenceWords} words avg). Mix 8–16 word active clauses.`
      : avgSentenceWords <= 21
        ? `Medium, crisp sentence rhythm (~${avgSentenceWords} words avg). Avoid multi-clause run-on sentences.`
        : `Structured, detailed sentences (~${avgSentenceWords} words avg), balanced with shorter direct statements for readability.`;

  const englishTraitSummary =
    englishSamples.length > 0
      ? `Observed across ${englishSamples.length} EN sample(s): plain, active first-person English ("I built", "I worked on"), specific technical nouns, and straightforward transitions without marketing polish.`
      : 'Plain, grounded first-person English ("I built", "I debugged", "I am looking for"); direct verbs, everyday vocabulary, zero corporate idioms.';

  const turkishTraitSummary =
    turkishSamples.length > 0
      ? `Observed across ${turkishSamples.length} TR sample(s): natural first-person active Turkish ("geliştirdim", "üzerine çalışıyorum"), clear professional respect ("Merhaba", "İyi çalışmalar") without stiff bureaucratic passive chains ("tarafımdan gerçekleştirilmiştir").`
      : 'Natural, clear professional Turkish ("geliştirdim", "odaklanıyorum", "başvurmak istiyorum"); avoid stiff translated English structures and avoid pompous passive phrasing.';

  return {
    formality,
    avgSentenceWords,
    sentenceCadence,
    selfIntroPattern: inferSelfIntroPattern(allSampleTexts),
    englishTraitSummary,
    turkishTraitSummary,
    englishSamples: englishSamples.slice(0, 4),
    turkishSamples: turkishSamples.slice(0, 4),
    toneRules,
    brainStyleRules,
    antiAiPatterns: ANTI_AI_WRITING_PATTERNS,
  };
}

/**
 * Formats ONLY stylistic, rhythmic, and linguistic instructions.
 * Explicitly prevents stylistic voice samples from leaking or distorting factual claims.
 */
export function formatStyleSystemBlock(
  style: WritingStyleProfile,
  targetLanguage: 'tr' | 'en'
): string {
  const langSpecificTraits =
    targetLanguage === 'tr'
      ? `TURKISH STYLE REGISTER: ${style.turkishTraitSummary}`
      : `ENGLISH STYLE REGISTER: ${style.englishTraitSummary}`;

  const primarySamples =
    targetLanguage === 'tr'
      ? style.turkishSamples.length > 0
        ? style.turkishSamples
        : style.englishSamples
      : style.englishSamples.length > 0
        ? style.englishSamples
        : style.turkishSamples;

  const sampleBlock =
    primarySamples.length > 0
      ? `\nVOICE RHYTHM & PHRASING EXEMPLARS (FOR TONE/CADENCE ONLY — DO NOT COPY RECIPIENT COMPANIES OR TREATING AS NEW FACTS):\n` +
        primarySamples
          .map((s, idx) => `Sample ${idx + 1} [${s.label}]:\n"""\n${s.excerpt}\n"""`)
          .join('\n\n')
      : '';

  const brainRulesBlock =
    style.brainStyleRules.length > 0
      ? `\nSYNCHRONIZED BRAIN VOICE PREFERENCES:\n${style.brainStyleRules.map((r) => `- ${r}`).join('\n')}`
      : '';

  return `=== WRITING-STYLE PROFILE (STYLE ONLY — STRICTLY SEPARATE FROM FACTS) ===
- Formality & Register: ${style.formality}
- Sentence Cadence: ${style.sentenceCadence}
- Self-Introduction Habit: ${style.selfIntroPattern}
- User Tone Rules: ${style.toneRules}
- ${langSpecificTraits}${brainRulesBlock}

ANTI-AI-SLOP RULES (MANDATORY):
${style.antiAiPatterns.map((r) => `- ${r}`).join('\n')}${sampleBlock}`;
}

/**
 * Organizes verified factual data from Profile + Memories + Obsidian Brain into clear categories
 * with zero stylistic directives so style never distorts factual truth.
 */
export function buildStructuredFactualContext(
  profile: UserProfile,
  memories: MemoryItem[],
  holdGuardrails = getHoldVaultGuardrails()
): CategorizedFactualKnowledge {
  const education: string[] = [];
  const skillsAndCertifications: string[] = [];
  const projects: string[] = [];
  const experienceAndInternships: string[] = [];
  const achievementsAndExtracurriculars: string[] = [];
  const careerGoalsAndPreferences: string[] = [];

  if (profile.university || profile.studyLevel || profile.gpa || profile.expectedGraduation) {
    const parts = [
      profile.university && `University: ${profile.university}`,
      profile.studyLevel && `Study Level: ${profile.studyLevel}`,
      profile.gpa && `GPA: ${profile.gpa}`,
      profile.expectedGraduation && `Expected Graduation: ${profile.expectedGraduation}`,
    ].filter(Boolean);
    if (parts.length > 0) education.push(parts.join(' | '));
  }
  if (profile.languages) {
    skillsAndCertifications.push(`Languages: ${profile.languages}`);
  }
  if (profile.headline || profile.bio) {
    careerGoalsAndPreferences.push(
      [profile.headline && `Headline: ${profile.headline}`, profile.bio && `Bio: ${profile.bio}`]
        .filter(Boolean)
        .join(' — ')
    );
  }
  if (profile.targetRoles.length > 0) {
    careerGoalsAndPreferences.push(`Target Roles: ${profile.targetRoles.join(', ')}`);
  }
  if (profile.dealbreakers.length > 0) {
    careerGoalsAndPreferences.push(`Constraints / Dealbreakers: ${profile.dealbreakers.join(', ')}`);
  }
  if (profile.erasmusEligible || profile.euWorkAuthorization || profile.internshipDuration) {
    const mobility = [
      profile.erasmusEligible ? 'Erasmus+ Traineeship Eligible: Yes' : '',
      profile.erasmusGrantInfo && `Mobility Info: ${profile.erasmusGrantInfo}`,
      profile.euWorkAuthorization && `Work Authorization: ${profile.euWorkAuthorization}`,
      profile.internshipDuration && `Preferred Internship Duration: ${profile.internshipDuration}`,
      profile.availableStartDate && `Available Start: ${profile.availableStartDate}`,
    ].filter(Boolean);
    if (mobility.length > 0) careerGoalsAndPreferences.push(mobility.join(' | '));
  }

  for (const m of memories) {
    const tagSuffix = m.source === 'obsidian_brain' ? ' [Obsidian Brain]' : '';
    const entry = `${m.title}${tagSuffix}: ${m.content}`;
    switch (m.category) {
      case 'education':
        education.push(entry);
        break;
      case 'skill':
        skillsAndCertifications.push(entry);
        break;
      case 'project':
        projects.push(entry);
        break;
      case 'experience':
        experienceAndInternships.push(entry);
        break;
      case 'achievement':
        if (/certificat|sertifika|cisco|aws|azure|comptia|ccna/i.test(`${m.title} ${m.content}`)) {
          skillsAndCertifications.push(entry);
        } else {
          achievementsAndExtracurriculars.push(entry);
        }
        break;
      case 'preference':
      case 'qa_answer':
      case 'personal':
      default:
        careerGoalsAndPreferences.push(entry);
        break;
    }
  }

  return {
    education,
    skillsAndCertifications,
    projects,
    experienceAndInternships,
    achievementsAndExtracurriculars,
    careerGoalsAndPreferences,
    holdGuardrails: [...holdGuardrails],
  };
}

export function formatFactualKnowledgeBlock(
  profile: UserProfile,
  facts: CategorizedFactualKnowledge
): string {
  const contactLines = [
    `Full Name: ${profile.fullName || 'Not provided'}`,
    profile.email ? `Email: ${profile.email}` : '',
    profile.phone ? `Phone: ${profile.phone}` : '',
    [profile.district, profile.city, profile.country].filter(Boolean).length > 0
      ? `Location: ${[profile.district, profile.city, profile.country].filter(Boolean).join(', ')}`
      : '',
    profile.nationality ? `Nationality: ${profile.nationality}` : '',
    profile.linkedinUrl ? `LinkedIn: ${profile.linkedinUrl}` : '',
    profile.githubUrl ? `GitHub: ${profile.githubUrl}` : '',
    profile.portfolioUrl ? `Portfolio: ${profile.portfolioUrl}` : '',
  ].filter(Boolean);

  const renderSection = (heading: string, items: string[]) =>
    items.length > 0
      ? `### ${heading}\n${items.map((x) => `- ${x}`).join('\n')}`
      : `### ${heading}\n- None recorded in profile/Brain (do NOT invent or assume).`;

  const guardrailsBlock =
    facts.holdGuardrails.length > 0
      ? `\n\n=== STRICT HOLD-VAULT EXCLUSIONS (UNFINISHED / UNPUBLISHED — NEVER CLAIM AS COMPLETED OR SHIPPED) ===\n${facts.holdGuardrails
          .map((g) => `- ${g}`)
          .join('\n')}`
      : '';

  return `=== VERIFIED FACTUAL KNOWLEDGE BASE (SOURCE OF TRUTH — NEVER FABRICATE BEYOND THIS) ===
### Candidate Identity & Contact
${contactLines.map((x) => `- ${x}`).join('\n')}

${renderSection('Education & Academic Background', facts.education)}

${renderSection('Technical Skills & Certifications', facts.skillsAndCertifications)}

${renderSection('Projects & Practical Experience', facts.projects)}

${renderSection('Internships, Leadership & Professional Experience', facts.experienceAndInternships)}

${renderSection('Achievements & Extracurricular Activities', facts.achievementsAndExtracurriculars)}

${renderSection('Career Interests, Goals & Constraints', facts.careerGoalsAndPreferences)}${guardrailsBlock}`;
}
