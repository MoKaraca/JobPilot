import path from 'path';
import { config } from '../config.js';
import {
  getAutomationSettings,
  getProfile,
  JobRecord,
  listMemories,
  listVoiceSamples,
  resolveCvFileForJob,
  updateJob,
  UserProfile,
} from '../db/database.js';
import {
  AiAuthOrConfigError,
  generateJson,
  generateText,
  isAiConfigured,
  isAuthOrConfigError,
  QuotaExceededError,
} from './ai.js';
import { searchRelevantMemories } from './memory.js';
import { writeCoverLetterPdf } from './pdf-writer.js';
import {
  buildEmployerOutputSystemPrompt,
  detectEmployerLanguage,
} from './persona.js';

export interface JobEvaluation {
  matchScore: number;
  matchSummary: string;
  missingSkills: string[];
  dealbreakerTriggered: boolean;
  language: 'tr' | 'en';
  erasmusFit: '' | 'high' | 'medium' | 'low';
  erasmusNote: string;
}

function normalizeErasmusFit(raw: unknown): JobEvaluation['erasmusFit'] {
  const v = String(raw || '').toLowerCase().trim();
  if (v === 'high' || v === 'medium' || v === 'low') return v;
  return '';
}

export const LOW_MATCH_SKIP_THRESHOLD = 30;

export function applyDealbreakerGate(
  job: JobRecord,
  rawEval: JobEvaluation
): { evaluation: JobEvaluation; statusPatch?: 'skipped'; notesPatch?: string } {
  if (rawEval.dealbreakerTriggered) {
    const cappedScore = Math.min(rawEval.matchScore, 25);
    const summary = rawEval.matchSummary.startsWith('[Dealbreaker]')
      ? rawEval.matchSummary
      : `[Dealbreaker] ${rawEval.matchSummary}`;
    return {
      evaluation: {
        ...rawEval,
        matchScore: cappedScore,
        matchSummary: summary,
      },
      statusPatch: job.status === 'discovered' ? 'skipped' : undefined,
      notesPatch: job.notes || 'Auto-skipped: triggered profile dealbreaker (e.g. voluntary-only non-mandatory staj).',
    };
  }
  if (
    job.status === 'discovered' &&
    !job.starred &&
    rawEval.matchScore < LOW_MATCH_SKIP_THRESHOLD
  ) {
    return {
      evaluation: rawEval,
      statusPatch: 'skipped',
      notesPatch:
        job.notes ||
        `Auto-skipped: low profile alignment (${rawEval.matchScore}% < ${LOW_MATCH_SKIP_THRESHOLD}%).`,
    };
  }
  return { evaluation: rawEval };
}

export async function evaluateJobFit(job: JobRecord): Promise<JobEvaluation> {
  const language = detectEmployerLanguage(`${job.title} ${job.description}`, job.isInternational);
  if (!isAiConfigured()) {
    return {
      matchScore: 50,
      matchSummary: 'AI API key not configured; default neutral score.',
      missingSkills: [],
      dealbreakerTriggered: false,
      language,
      erasmusFit: '',
      erasmusNote: '',
    };
  }

  const profile = getProfile();
  const internshipOnly = getAutomationSettings().internshipOnly;
  const internshipRule = internshipOnly
    ? `\nSTRICT INTERNSHIP-ONLY MODE IS ENABLED: The candidate is ONLY seeking internships / staj / working-student / traineeship roles right now. If this posting is a full-time experienced role (e.g., Uzman, Specialist, Mid-level/Senior Engineer, Analyst requiring 2+ years of experience, or any non-internship full-time job), you MUST set "dealbreakerTriggered": true and "matchScore" <= 20.`
    : '';
  const memories = await searchRelevantMemories(`${job.title} ${job.description}`, 12);
  const erasmusContext =
    (job.isInternational || job.isInternship) &&
    (profile.erasmusEligible || profile.university || profile.nationality)
      ? `
Also evaluate international / student traineeship feasibility:
- Candidate Nationality: ${profile.nationality || 'Not specified'}
- University: ${profile.university || 'Not specified'} (${profile.studyLevel || 'Not specified'})
- Erasmus+ Grant Eligible: ${profile.erasmusEligible ? 'Yes' : 'No'}
- Languages: ${profile.languages || 'Not specified'}
Set "erasmusFit" to "high" (matching candidate languages, student/intern role, feasible for mobility/traineeship), "medium" (some ambiguity on language/visa/duration), or "low" (strictly requires local C1/C2 language not listed or senior/non-student role), and explain briefly in "erasmusNote".`
      : `Set "erasmusFit" to "" and "erasmusNote" to "".`;

  const evalResult = await generateJson<{
    matchScore: number;
    matchSummary: string;
    missingSkills: string[];
    dealbreakerTriggered: boolean;
    erasmusFit?: string;
    erasmusNote?: string;
  }>({
    tier: 'fast',
    systemInstruction: `You are a strict, honest career advisor evaluating job fit for ${profile.fullName || 'the candidate'}.
Compare the job requirements ONLY against the candidate's verified profile and memories. Never assume skills that aren't recorded.
Set "dealbreakerTriggered": true ONLY if the posting explicitly violates one of the candidate's dealbreakers (for example, explicitly stating voluntary-only / gönüllü staj where mandatory insurance/zorunlu staj is not accepted, or being a non-internship experienced full-time role while internship-only mode is enabled).${internshipRule}
Write the matchSummary in clear English and return valid JSON.`,
    prompt: `Evaluate this job and return JSON:
{
  "matchScore": 0-100,
  "matchSummary": "2-3 sentence honest English assessment of why this fits or doesn't",
  "missingSkills": ["skill1", "skill2"],
  "dealbreakerTriggered": true|false,
  "erasmusFit": "high|medium|low|",
  "erasmusNote": "1 concise sentence on Erasmus+/visa/language fit if international/internship, else empty"
}
${erasmusContext}

CANDIDATE TARGET ROLES: ${profile.targetRoles.join(', ')}
PREFERRED LOCATIONS: ${profile.targetLocations.join(', ')}
WORK MODES: ${profile.workModes.join(', ')}
DEALBREAKERS: ${profile.dealbreakers.join(', ')}
BIO: ${profile.bio}

MEMORIES:
${memories.map((m) => `- [${m.category}] ${m.title}: ${m.content}`).join('\n')}

JOB:
Title: ${job.title}
Company: ${job.company}
Location: ${job.location} (${job.workMode}) | International: ${job.isInternational} | Internship: ${job.isInternship}
Description:
${job.description.slice(0, 5000)}`,
  });

  const rawResult: JobEvaluation = {
    matchScore: Math.max(0, Math.min(100, Math.round(evalResult.matchScore || 0))),
    matchSummary: evalResult.matchSummary || '',
    missingSkills: Array.isArray(evalResult.missingSkills) ? evalResult.missingSkills : [],
    dealbreakerTriggered: Boolean(evalResult.dealbreakerTriggered),
    language,
    erasmusFit: normalizeErasmusFit(evalResult.erasmusFit),
    erasmusNote: String(evalResult.erasmusNote || ''),
  };

  const gated = applyDealbreakerGate(job, rawResult);

  updateJob(job.id, {
    matchScore: gated.evaluation.matchScore,
    matchSummary: gated.evaluation.matchSummary,
    missingSkills: gated.evaluation.missingSkills,
    language: gated.evaluation.language,
    erasmusFit: gated.evaluation.erasmusFit,
    erasmusNote: gated.evaluation.erasmusNote,
    ...(gated.statusPatch ? { status: gated.statusPatch } : {}),
    ...(gated.notesPatch ? { notes: gated.notesPatch } : {}),
  });

  return gated.evaluation;
}

export async function evaluateJobsBatch(jobs: JobRecord[]): Promise<Map<number, JobEvaluation>> {
  const results = new Map<number, JobEvaluation>();
  if (jobs.length === 0) return results;

  if (!isAiConfigured()) {
    for (const job of jobs) {
      const language = detectEmployerLanguage(`${job.title} ${job.description}`, job.isInternational);
      const fallback: JobEvaluation = {
        matchScore: 50,
        matchSummary: 'AI API key not configured; default neutral score.',
        missingSkills: [],
        dealbreakerTriggered: false,
        language,
        erasmusFit: '',
        erasmusNote: '',
      };
      results.set(job.id, fallback);
    }
    return results;
  }

  const profile = getProfile();
  const internshipOnly = getAutomationSettings().internshipOnly;
  const internshipRule = internshipOnly
    ? `\nSTRICT INTERNSHIP-ONLY MODE IS ENABLED: The candidate is ONLY seeking internships / staj / working-student / traineeship roles right now. For any job that is a full-time experienced role (e.g., Uzman, Specialist, Mid-level/Senior Engineer, Analyst requiring 2+ years of experience, or any non-internship full-time job), you MUST set "dealbreakerTriggered": true and "matchScore" <= 20.`
    : '';
  const allMemories = listMemories();

  for (let i = 0; i < jobs.length; i += 5) {
    const chunk = jobs.slice(i, i + 5);
    const combinedQuery = chunk.map((j) => `${j.title} ${j.company}`).join(' ');
    const memories = await searchRelevantMemories(combinedQuery, 15, allMemories);

    try {
      const payload = chunk.map((j) => ({
        jobId: j.id,
        title: j.title,
        company: j.company,
        location: j.location,
        workMode: j.workMode,
        isInternational: j.isInternational,
        isInternship: j.isInternship,
        description: j.description.slice(0, 1800),
      }));

      const batchResp = await generateJson<{
        evaluations?: Array<{
          jobId: number;
          matchScore: number;
          matchSummary: string;
          missingSkills?: string[];
          dealbreakerTriggered?: boolean;
          erasmusFit?: string;
          erasmusNote?: string;
        }>;
      }>({
        tier: 'fast',
        systemInstruction: `You are a strict, honest career advisor evaluating multiple job postings for ${profile.fullName || 'the candidate'}.
Compare each job ONLY against the candidate's verified profile and memories. Never invent skills.
Set "dealbreakerTriggered": true ONLY when a posting explicitly violates a candidate dealbreaker (such as explicitly stating voluntary-only / gönüllü staj without mandatory internship acceptance, or being a non-internship experienced full-time role while internship-only mode is enabled).${internshipRule}
Return strict JSON.`,
        prompt: `Evaluate ALL ${chunk.length} jobs below and return JSON:
{
  "evaluations": [
    {
      "jobId": 123,
      "matchScore": 0-100,
      "matchSummary": "2 concise sentences in English explaining the fit",
      "missingSkills": ["skill1"],
      "dealbreakerTriggered": false,
      "erasmusFit": "high|medium|low| (leave empty string if domestic non-internship)",
      "erasmusNote": "concise note on EU/Erasmus+ traineeship & language feasibility if international/internship"
    }
  ]
}

CANDIDATE PROFILE:
Headline: ${profile.headline}
Target Roles: ${profile.targetRoles.join(', ')}
Target Locations: ${profile.targetLocations.join(', ')}
Target Countries (EU/Intl): ${profile.targetCountries.join(', ')}
University: ${profile.university} (${profile.studyLevel}, GPA: ${profile.gpa})
Languages: ${profile.languages}
Nationality: ${profile.nationality} | Erasmus+ Eligible: ${profile.erasmusEligible}
Dealbreakers: ${profile.dealbreakers.join(', ')}
Bio: ${profile.bio}

MEMORIES:
${memories.map((m) => `- [${m.category}] ${m.title}: ${m.content}`).join('\n')}

JOBS TO EVALUATE:
${JSON.stringify(payload, null, 2)}`,
      });

      const byId = new Map((batchResp.evaluations || []).map((e) => [Number(e.jobId), e]));

      for (const job of chunk) {
        const ev = byId.get(job.id);
        if (!ev) {
          const single = await evaluateJobFit(job);
          results.set(job.id, single);
          continue;
        }
        const language = detectEmployerLanguage(`${job.title} ${job.description}`, job.isInternational);
        const rawMapped: JobEvaluation = {
          matchScore: Math.max(0, Math.min(100, Math.round(ev.matchScore || 0))),
          matchSummary: String(ev.matchSummary || ''),
          missingSkills: Array.isArray(ev.missingSkills) ? ev.missingSkills : [],
          dealbreakerTriggered: Boolean(ev.dealbreakerTriggered),
          language,
          erasmusFit:
            job.isInternational || job.isInternship ? normalizeErasmusFit(ev.erasmusFit) : '',
          erasmusNote:
            job.isInternational || job.isInternship ? String(ev.erasmusNote || '') : '',
        };
        const gated = applyDealbreakerGate(job, rawMapped);

        updateJob(job.id, {
          matchScore: gated.evaluation.matchScore,
          matchSummary: gated.evaluation.matchSummary,
          missingSkills: gated.evaluation.missingSkills,
          language: gated.evaluation.language,
          erasmusFit: gated.evaluation.erasmusFit,
          erasmusNote: gated.evaluation.erasmusNote,
          ...(gated.statusPatch ? { status: gated.statusPatch } : {}),
          ...(gated.notesPatch ? { notes: gated.notesPatch } : {}),
        });
        results.set(job.id, gated.evaluation);
      }
    } catch (err) {
      if (err instanceof QuotaExceededError) throw err;
      if (err instanceof AiAuthOrConfigError || isAuthOrConfigError(err)) {
        throw err instanceof AiAuthOrConfigError
          ? err
          : new AiAuthOrConfigError(err instanceof Error ? err.message : String(err));
      }
      for (const job of chunk) {
        try {
          const single = await evaluateJobFit(job);
          results.set(job.id, single);
        } catch (singleErr) {
          if (singleErr instanceof QuotaExceededError) throw singleErr;
          if (singleErr instanceof AiAuthOrConfigError || isAuthOrConfigError(singleErr)) {
            throw singleErr instanceof AiAuthOrConfigError
              ? singleErr
              : new AiAuthOrConfigError(
                  singleErr instanceof Error ? singleErr.message : String(singleErr)
                );
          }
        }
      }
    }

    if (i + 5 < jobs.length) {
      await new Promise((r) => setTimeout(r, 600));
    }
  }

  return results;
}

export interface TailoredResumeData {
  summary: string;
  experiences: Array<{ title: string; company: string; period: string; bullets: string[] }>;
  projects: Array<{ name: string; description: string }>;
  skills: string[];
  education: string[];
}

/**
 * Generates a tailored, authentic-voice Motivation / Cover Letter (both text + zero-Chromium PDF)
 * while NEVER modifying or rewriting the candidate's CV — instead selecting the static uploaded
 * Master CV PDF (EN or TR slot, or per-job selected CV).
 */
export async function tailorApplicationForJob(job: JobRecord): Promise<{
  coverLetter: string;
  resumePdfPath: string;
  coverLetterPdfPath: string;
  usedCvLabel?: string;
}> {
  const language =
    job.language || detectEmployerLanguage(`${job.title} ${job.description}`, job.isInternational);
  const profile = getProfile();
  const memories = await searchRelevantMemories(
    `${job.title} ${job.description}`,
    15,
    listMemories()
  );
  const voiceSamples = listVoiceSamples();

  const systemInstruction = buildEmployerOutputSystemPrompt({
    profile,
    memories,
    voiceSamples,
    targetLanguage: language,
  });

  const universityLabel = profile.university
    ? ` at ${profile.university}${profile.studyLevel ? ` (${profile.studyLevel})` : ''}`
    : '';
  const erasmusPromptNote =
    job.isInternational && profile.erasmusEligible
      ? `\nERASMUS+ TRAINEESHIP CONTEXT (include naturally in 1-2 sentences ONLY using verified details):
- University: ${profile.university || 'Candidate university'}${profile.studyLevel ? ` (${profile.studyLevel})` : ''}
${profile.erasmusGrantInfo ? `- Grant & Mobility: ${profile.erasmusGrantInfo}\n` : ''}- Preferred Duration: ${profile.internshipDuration || 'Flexible'} | Available Start: ${profile.availableStartDate || 'Flexible'}`
      : !job.isInternational && job.isInternship && profile.university
        ? `\nINTERNSHIP / ACADEMIC CONTEXT:
- Mention naturally your current studies${universityLabel} and internship availability${profile.dealbreakers.some((d) => /zorunlu|mandatory/i.test(d)) ? ' (including university-insured mandatory internship / zorunlu staj eligibility)' : ''}.`
        : '';

  const coverLetter = await generateText({
    tier: 'smart',
    systemInstruction,
    prompt: `Write a tailored, grounded, human motivation / cover letter (160-230 words) for the position below.
STRICT STYLE & INTEGRITY RULES:
- Language: ${language === 'tr' ? 'Turkish (natural, idiomatic professional Turkish)' : 'English'}.
- Sound directly like the candidate: concrete, specific, zero fluff, zero clichés ("I am thrilled", "esteemed company", "heyecanla başvuruyorum"), and no robotic contrast formulas ("not just X, it's Y").
- Reference ONLY verified experience, projects, education, and skills from the candidate's profile and memories that genuinely connect to this role. Do NOT invent qualifications or metrics.
- NEVER mention or claim any item listed under STRICT HOLD-VAULT EXCLUSIONS.${erasmusPromptNote}

Job Title: ${job.title}
Company: ${job.company}
Location: ${job.location}
Job Description:
${job.description.slice(0, 5000)}`,
    temperature: 0.55,
  });

  const safeName = `${job.id}-${job.company}-${job.title}`
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 80);
  const coverLetterPdfPath = path.join(config.pdfDir, `${safeName}-cover-letter.pdf`);

  await writeCoverLetterPdf({
    profile,
    job,
    coverLetter,
    outputPath: coverLetterPdfPath,
  });

  // Pick the candidate's static uploaded CV PDF (NEVER alter the CV!)
  const resolvedCv = resolveCvFileForJob(language, job.selectedCvId);
  const resumePdfPath = resolvedCv ? resolvedCv.filePath : '';

  updateJob(job.id, {
    tailoredCoverLetter: coverLetter,
    tailoredResumePath: resumePdfPath,
    status: job.status === 'discovered' ? 'tailoring' : job.status,
  });

  return {
    coverLetter,
    resumePdfPath,
    coverLetterPdfPath,
    usedCvLabel: resolvedCv?.record.label,
  };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderCoverLetterHtml(
  profile: UserProfile,
  job: Pick<JobRecord, 'title' | 'company'>,
  coverLetter: string,
  language: 'tr' | 'en'
): string {
  const contactParts = [
    profile.email,
    profile.phone,
    [profile.city, profile.country].filter(Boolean).join(', '),
    profile.linkedinUrl,
  ].filter(Boolean);

  const paragraphs = coverLetter
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  return `<!DOCTYPE html>
<html lang="${language}">
<head>
  <meta charset="UTF-8" />
  <style>
    body { font-family: Arial, sans-serif; color: #1e293b; line-height: 1.6; padding: 40px; }
  </style>
</head>
<body>
  <h1>${escapeHtml(profile.fullName || 'Candidate')}</h1>
  <div>${contactParts.map(escapeHtml).join(' • ')}</div>
  <div><strong>${escapeHtml(job.title)} — ${escapeHtml(job.company)}</strong></div>
  ${paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('\n')}
</body>
</html>`;
}
