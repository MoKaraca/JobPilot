import path from 'path';
import { config } from '../config.js';
import {
  AssistantDocType,
  DatabaseSyncInstance,
  getDb,
  getJob,
  getProfile,
  JobRecord,
  listMemories,
  listVoiceSamples,
  MemoryItem,
  resolveCvFileForJob,
  saveAssistantDocument,
  SavedAssistantDocument,
  updateJob,
} from '../db/database.js';
import {
  formatMissingAiConfigError,
  generateJson,
  generateText,
  isAiConfigured,
  resolveActiveAiConfig,
} from './ai.js';
import { searchRelevantMemories } from './memory.js';
import {
  getHoldVaultGuardrails,
  getObsidianSyncStatus,
  ObsidianSyncStatus,
  syncObsidianBrain,
} from './obsidian-sync.js';
import { writeCoverLetterPdf } from './pdf-writer.js';
import { detectEmployerLanguage, detectLanguageFromText } from './persona.js';
import {
  buildStructuredFactualContext,
  buildWritingStyleProfile,
  CategorizedFactualKnowledge,
  formatFactualKnowledgeBlock,
  formatStyleSystemBlock,
  WritingStyleProfile,
} from './style-profile.js';

export interface AssistantContextPreview {
  job: JobRecord | null;
  suggestedLanguage: 'tr' | 'en';
  matchedMemories: Array<{
    id: number;
    category: string;
    title: string;
    source: string;
    snippet: string;
  }>;
  categorizedFacts: CategorizedFactualKnowledge;
  holdGuardrails: string[];
  styleProfile: {
    formality: WritingStyleProfile['formality'];
    avgSentenceWords: number;
    sentenceCadence: string;
    englishSampleCount: number;
    turkishSampleCount: number;
    brainStyleRulesCount: number;
    englishTraitSummary: string;
    turkishTraitSummary: string;
  };
  obsidianStatus: ObsidianSyncStatus;
  missingSignals: string[];
}

export interface AssistantGenerateInput {
  docType: AssistantDocType;
  jobId?: number | null;
  customCompany?: string;
  customRole?: string;
  customJobDescription?: string;
  applicationQuestions?: string;
  extraInstructions?: string;
  language?: 'auto' | 'en' | 'tr';
  previousDraft?: string;
  refinementFeedback?: string;
  database?: DatabaseSyncInstance;
}

export interface AssistantGenerateResult {
  docType: AssistantDocType;
  title: string;
  company: string;
  roleTitle: string;
  language: 'tr' | 'en';
  content: string;
  missingFacts: string[];
  usedFacts: string[];
}

const DOC_TYPE_SPECS: Record<
  AssistantDocType,
  { label: string; instructions: string; targetLength: string }
> = {
  internship_motivation: {
    label: 'Internship Motivation Letter',
    targetLength: '160–240 words (3 short paragraphs)',
    instructions:
      'Write a grounded internship motivation letter tailored to the company and role. Connect the candidate\'s real academic background, hands-on projects, and learning goals directly to the team\'s technical/domain work. Mention internship timing/eligibility (e.g. mandatory university internship / zorunlu staj or Erasmus+ mobility) ONLY if verified in the Factual Knowledge Base.',
  },
  cover_letter: {
    label: 'Job Application Cover Letter',
    targetLength: '180–260 words (3–4 concise paragraphs)',
    instructions:
      'Write a sharp, specific job application cover letter. Open with why this role and company fit the candidate\'s real track record, highlight 2–3 concrete relevant projects or experiences with honest scope, and close cleanly without clichés.',
  },
  application_email: {
    label: 'Customized Application Email',
    targetLength: '90–160 words + Subject line',
    instructions:
      'Write a concise, high-response application or cold-outreach email ready to send to a hiring manager or recruiting inbox. Start with "Subject: ..." (or "Konu: ..." in Turkish) on the first line, followed by a blank line and a brief, human email body.',
  },
  company_intro: {
    label: 'Company-Specific Introduction',
    targetLength: '60–115 words (1–2 short paragraphs)',
    instructions:
      'Write a short, natural company-specific introduction suitable for a LinkedIn connection message, recruiter note, or career-portal "Introduce yourself" box. Keep it conversational, direct, and anchored in 1–2 real relevant details.',
  },
  question_answer: {
    label: 'Application Question Responses',
    targetLength: '90–180 words per question',
    instructions:
      'Answer each provided application question directly in the candidate\'s authentic first-person voice. If multiple questions are provided, format each clearly with the question heading followed by the answer. Ground every claim in real experiences from the Factual Knowledge Base; never sound like a generic AI essay.',
  },
  cv_summary: {
    label: 'CV Summary & Professional Introduction',
    targetLength: '45–85 words (2–4 crisp sentences)',
    instructions:
      'Write a factual, high-signal CV header summary / professional bio tailored toward the target role or company. State exact academic/professional standing, core technical/domain strengths, and strongest verified hands-on proof without buzzwords.',
  },
  freeform: {
    label: 'Custom Career Writing',
    targetLength: 'Appropriate to the user\'s request',
    instructions:
      'Fulfill the user\'s career-writing request using verified facts from their Factual Knowledge Base and their personal Writing-Style Profile.',
  },
};

export function cleanUnnaturalAiTics(raw: string): string {
  return raw
    // Replace spaced em-dashes used as dramatic AI pauses with commas, preserving hyphenated words
    .replace(/\s+—\s+/g, ', ')
    .replace(/—/g, ' - ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function selectComprehensiveMemories(
  queryText: string,
  database: DatabaseSyncInstance
): Promise<MemoryItem[]> {
  const all = listMemories(database);
  if (all.length === 0) return [];

  const topRelevant = await searchRelevantMemories(queryText, 12, all);
  const selectedIds = new Set(topRelevant.map((m) => m.id));
  const combined = [...topRelevant];

  // Ensure core factual pillars (education, skills/certs, top Brain projects/experiences) are always present
  for (const m of all) {
    if (selectedIds.has(m.id)) continue;
    if (
      m.category === 'education' ||
      m.category === 'skill' ||
      (m.source === 'obsidian_brain' && combined.length < 18)
    ) {
      selectedIds.add(m.id);
      combined.push(m);
    }
    if (combined.length >= 20) break;
  }

  return combined;
}

export async function getAssistantContextPreview(options?: {
  jobId?: number | null;
  customJobText?: string;
  queryText?: string;
  database?: DatabaseSyncInstance;
}): Promise<AssistantContextPreview> {
  const database = options?.database || getDb();
  await syncObsidianBrain({ force: false, embedMemories: false, database }).catch(() => {});

  const job = options?.jobId ? getJob(options.jobId, database) : null;
  const profile = getProfile(database);
  const voiceSamples = listVoiceSamples(database);
  const obsidianStatus = getObsidianSyncStatus(database);
  const holdGuardrails = getHoldVaultGuardrails();

  const searchSeed = [
    job?.title || '',
    job?.company || '',
    job?.description?.slice(0, 1800) || '',
    options?.customJobText?.slice(0, 1800) || '',
    options?.queryText || '',
    profile.targetRoles.join(' '),
  ]
    .filter(Boolean)
    .join(' ');

  const memories = await selectComprehensiveMemories(
    searchSeed || profile.bio || 'career experience education project',
    database
  );
  const categorizedFacts = buildStructuredFactualContext(profile, memories, holdGuardrails);
  const style = buildWritingStyleProfile({
    toneRules: profile.toneRules,
    voiceSamples,
  });

  const missingSignals: string[] = [];
  if (!profile.fullName.trim()) {
    missingSignals.push('Full Name is not set in your Profile.');
  }
  if (
    categorizedFacts.education.length === 0 &&
    categorizedFacts.projects.length === 0 &&
    categorizedFacts.experienceAndInternships.length === 0
  ) {
    missingSignals.push(
      'Your Brain/Profile has no recorded education, projects, or experience yet. Sync your Obsidian Brain or import your CV first.'
    );
  }
  if (job?.missingSkills && job.missingSkills.length > 0) {
    missingSignals.push(
      `Unverified / missing job skills (will NOT be fabricated): ${job.missingSkills.join(', ')}`
    );
  }

  const suggestedLanguage: 'tr' | 'en' = job
    ? (job.language as 'tr' | 'en') ||
      detectEmployerLanguage(`${job.title} ${job.description}`, job.isInternational)
    : options?.customJobText
      ? detectLanguageFromText(options.customJobText)
      : 'en';

  return {
    job,
    suggestedLanguage,
    matchedMemories: memories.slice(0, 14).map((m) => ({
      id: m.id,
      category: m.category,
      title: m.title,
      source: m.source,
      snippet: m.content.slice(0, 180),
    })),
    categorizedFacts,
    holdGuardrails,
    styleProfile: {
      formality: style.formality,
      avgSentenceWords: style.avgSentenceWords,
      sentenceCadence: style.sentenceCadence,
      englishSampleCount: style.englishSamples.length,
      turkishSampleCount: style.turkishSamples.length,
      brainStyleRulesCount: style.brainStyleRules.length,
      englishTraitSummary: style.englishTraitSummary,
      turkishTraitSummary: style.turkishTraitSummary,
    },
    obsidianStatus,
    missingSignals,
  };
}

export async function generateAssistantDocument(
  input: AssistantGenerateInput
): Promise<AssistantGenerateResult> {
  const aiInfo = resolveActiveAiConfig();
  if (!aiInfo.configured) {
    throw new Error(formatMissingAiConfigError(aiInfo.provider));
  }

  const database = input.database || getDb();
  await syncObsidianBrain({ force: false, embedMemories: false, database }).catch(() => {});

  const job = input.jobId ? getJob(input.jobId, database) : null;
  const profile = getProfile(database);
  const voiceSamples = listVoiceSamples(database);
  const holdGuardrails = getHoldVaultGuardrails();

  const company = (job?.company || input.customCompany || '').trim();
  const roleTitle = (job?.title || input.customRole || '').trim();
  const jobDescription = (job?.description || input.customJobDescription || '').trim();

  if (input.docType === 'question_answer' && !input.applicationQuestions?.trim() && !input.extraInstructions?.trim()) {
    throw new Error('Please paste at least one application question to answer.');
  }

  const resolvedLanguage: 'tr' | 'en' =
    input.language === 'tr' || input.language === 'en'
      ? input.language
      : job
        ? (job.language as 'tr' | 'en') ||
          detectEmployerLanguage(`${job.title} ${job.description}`, job.isInternational)
        : detectLanguageFromText(
            `${roleTitle} ${jobDescription} ${input.applicationQuestions || ''} ${input.extraInstructions || ''}`
          );

  const querySeed = [
    roleTitle,
    company,
    jobDescription.slice(0, 2200),
    input.applicationQuestions || '',
    input.extraInstructions || '',
  ]
    .filter(Boolean)
    .join('\n');

  const memories = await selectComprehensiveMemories(
    querySeed || profile.bio || 'experience project education',
    database
  );
  const categorizedFacts = buildStructuredFactualContext(profile, memories, holdGuardrails);
  const styleProfile = buildWritingStyleProfile({
    toneRules: profile.toneRules,
    voiceSamples,
  });

  const spec = DOC_TYPE_SPECS[input.docType] || DOC_TYPE_SPECS.cover_letter;
  const langName =
    resolvedLanguage === 'tr'
      ? 'Turkish (natural, idiomatic first-person Turkish)'
      : 'English (natural, direct first-person English)';

  const systemInstruction = `You are writing AS ${profile.fullName || 'the user'} — their personal career-writing assistant.
You receive TWO strictly separated context blocks below:
1. VERIFIED FACTUAL KNOWLEDGE BASE — what is factually true about the user (education, skills, projects, internships/experience, achievements, goals, and strict Hold-Vault exclusions).
2. WRITING-STYLE PROFILE — how the user naturally writes (tone, sentence cadence, ${resolvedLanguage.toUpperCase()} phrasing, and anti-AI rules).

NON-NEGOTIABLE INTEGRITY RULES:
1. NEVER fabricate qualifications, employers, internships, projects, degrees, GPAs, certifications, or metrics.
2. NEVER claim any project or item listed under STRICT HOLD-VAULT EXCLUSIONS as completed, built, or shipped, and never present "studying/in preparation" certifications as already earned.
3. Keep style separate from facts: do NOT copy old company names or unrelated details from voice samples into the new document.
4. If important information requested by the job or application question is missing from the Factual Knowledge Base (for example, a specific skill, domain experience, or availability detail), do NOT invent it — write honestly using real transferable experience, and report every missing/unverified item in "missingFacts".
5. Write the entire draft in **${langName}**.

${formatFactualKnowledgeBlock(profile, categorizedFacts)}

${formatStyleSystemBlock(styleProfile, resolvedLanguage)}`;

  const targetContextLines = [
    `DOCUMENT TYPE: ${spec.label} (${spec.targetLength})`,
    `TASK BRIEF: ${spec.instructions}`,
    company ? `TARGET COMPANY: ${company}` : 'TARGET COMPANY: General / Not specified',
    roleTitle ? `TARGET ROLE: ${roleTitle}` : 'TARGET ROLE: General / Not specified',
    job?.location ? `LOCATION: ${job.location} (${job.workMode || 'Unspecified'})` : '',
    jobDescription ? `\nJOB DESCRIPTION:\n${jobDescription.slice(0, 4800)}` : '',
    input.applicationQuestions?.trim()
      ? `\nAPPLICATION QUESTIONS TO ANSWER:\n${input.applicationQuestions.trim()}`
      : '',
    input.extraInstructions?.trim()
      ? `\nADDITIONAL USER INSTRUCTIONS:\n${input.extraInstructions.trim()}`
      : '',
    input.previousDraft?.trim() && input.refinementFeedback?.trim()
      ? `\nPREVIOUS DRAFT TO REVISE:\n"""\n${input.previousDraft.trim()}\n"""\n\nUSER REVISION FEEDBACK (apply this while keeping 100% factual accuracy):\n${input.refinementFeedback.trim()}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  let content = '';
  let missingFacts: string[] = [];
  let usedFacts: string[] = [];

  try {
    const structured = await generateJson<{
      draft?: string;
      content?: string;
      missingFacts?: string[];
      usedFacts?: string[];
    }>({
      tier: 'smart',
      temperature: 0.45,
      systemInstruction,
      prompt: `${targetContextLines}

Return a valid JSON object with this exact shape:
{
  "draft": "The complete tailored ${spec.label} in ${resolvedLanguage === 'tr' ? 'Turkish' : 'English'} with natural paragraph breaks (\\n\\n). Do not wrap in markdown code fences.",
  "usedFacts": ["Short names of 2-5 verified Brain/Profile facts you referenced"],
  "missingFacts": ["Any job requirements, question details, or personal info missing from the Factual Knowledge Base that you intentionally avoided fabricating (empty array if nothing is missing)"]
}`,
    });
    content = cleanUnnaturalAiTics(String(structured.draft || structured.content || ''));
    missingFacts = Array.isArray(structured.missingFacts)
      ? structured.missingFacts.map((s) => String(s).trim()).filter(Boolean)
      : [];
    usedFacts = Array.isArray(structured.usedFacts)
      ? structured.usedFacts.map((s) => String(s).trim()).filter(Boolean)
      : [];
  } catch {
    // Fallback to plain text generation if a custom OpenAI-compatible model struggles with JSON escaping on prose
    const rawText = await generateText({
      tier: 'smart',
      temperature: 0.45,
      systemInstruction,
      prompt: `${targetContextLines}\n\nOutput ONLY the finished ${spec.label} text in ${
        resolvedLanguage === 'tr' ? 'Turkish' : 'English'
      } with no preamble or commentary.`,
    });
    content = cleanUnnaturalAiTics(rawText);
  }

  if (job?.missingSkills?.length) {
    for (const sk of job.missingSkills) {
      const note = `Skill in job description not verified in Brain: ${sk}`;
      if (!missingFacts.some((m) => m.toLowerCase().includes(sk.toLowerCase()))) {
        missingFacts.push(note);
      }
    }
  }

  const docLabel = DOC_TYPE_SPECS[input.docType]?.label || 'Document';
  const titleParts = [docLabel, company || roleTitle].filter(Boolean);

  return {
    docType: input.docType,
    title: titleParts.join(' — '),
    company,
    roleTitle,
    language: resolvedLanguage,
    content,
    missingFacts: missingFacts.slice(0, 8),
    usedFacts: usedFacts.slice(0, 8),
  };
}

export async function saveAndOptionallyAttachDocument(
  input: {
    jobId?: number | null;
    docType: AssistantDocType;
    title: string;
    company?: string;
    roleTitle?: string;
    language: 'tr' | 'en';
    content: string;
    promptContext?: string;
    attachToJob?: boolean;
  },
  database = getDb()
): Promise<{
  document: SavedAssistantDocument;
  attachedPdfFileName?: string;
  updatedJob?: JobRecord | null;
}> {
  const saved = saveAssistantDocument(
    {
      jobId: input.jobId ?? null,
      docType: input.docType,
      title: input.title,
      company: input.company || '',
      roleTitle: input.roleTitle || '',
      language: input.language,
      content: input.content,
      promptContext: input.promptContext || '',
    },
    database
  );

  let attachedPdfFileName: string | undefined;
  let updatedJob: JobRecord | null | undefined;

  if (input.attachToJob && input.jobId) {
    const job = getJob(input.jobId, database);
    if (job) {
      const profile = getProfile(database);
      const safeName = `${job.id}-${job.company}-${job.title}`
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 80);
      const coverLetterPdfPath = path.join(config.pdfDir, `${safeName}-cover-letter.pdf`);
      await writeCoverLetterPdf({
        profile,
        job,
        coverLetter: input.content,
        outputPath: coverLetterPdfPath,
      });
      attachedPdfFileName = path.basename(coverLetterPdfPath);

      const resolvedCv = resolveCvFileForJob(input.language, job.selectedCvId, database);
      updatedJob = updateJob(
        job.id,
        {
          tailoredCoverLetter: input.content,
          ...(resolvedCv && !job.tailoredResumePath
            ? { tailoredResumePath: resolvedCv.filePath }
            : {}),
          status: job.status === 'discovered' ? 'tailoring' : job.status,
        },
        database
      );
    }
  }

  return { document: saved, attachedPdfFileName, updatedJob };
}
