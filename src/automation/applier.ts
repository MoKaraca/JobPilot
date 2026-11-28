import fs from 'fs';
import path from 'path';
import { config } from '../config.js';
import { QuotaExceededError } from '../brain/ai.js';
import { writeCoverLetterPdf } from '../brain/pdf-writer.js';
import { tailorApplicationForJob } from '../brain/tailor.js';
import {
  ApplicationLog,
  countTodayApplies,
  getAutomationSettings,
  getJob,
   getProfile,
  listCvFiles,
  listJobs,
  MissingQuestion,
  resolveCvFileForJob,
  updateJob,
} from '../db/database.js';
import { sendAlert } from '../services/notifier.js';
import {
  applyWithAshby,
  applyWithGreenhouse,
  applyWithLever,
  applyWithSmartRecruitersOrWorkable,
} from './ats-appliers.js';
import { detectApplyStrategy, isAutoApplyReady } from './ats-detector.js';
import { applyByEmail } from './email-applier.js';
import { applyToLinkedInJobWithResult } from './linkedin-applier.js';
import { fillWebsiteFormWithResult } from './universal-filler.js';

// CAPTCHA-free boards suitable for unattended background auto-submission
export const FRICTIONLESS_AUTO_STRATEGIES = new Set<string>([
  'lever',
  'ashby',
  'workable',
  'email',
]);

export async function applyToJobById(
  jobId: number,
  autoSubmit = true
): Promise<{
  status: string;
  notes: string;
  application?: ApplicationLog;
  missingQuestions?: MissingQuestion[];
}> {
  const job = getJob(jobId);
  if (!job) throw new Error(`Job ${jobId} not found.`);

  updateJob(jobId, { status: 'applying' });

  try {
    let coverLetter = job.tailoredCoverLetter;
    let coverLetterPdfPath = '';

    // Always resolve static Master CV PDF from uploaded CV slots (never alter CV!)
    const resolvedCv = resolveCvFileForJob(job.language, job.selectedCvId);
    let resumePdfPath = resolvedCv?.filePath || (job.tailoredResumePath && fs.existsSync(job.tailoredResumePath) ? job.tailoredResumePath : '');

    if (!coverLetter) {
      const tailored = await tailorApplicationForJob(job);
      coverLetter = tailored.coverLetter;
      coverLetterPdfPath = tailored.coverLetterPdfPath;
      if (tailored.resumePdfPath) resumePdfPath = tailored.resumePdfPath;
    } else {
      const safeName = `${job.id}-${job.company}-${job.title}`
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 80);
      coverLetterPdfPath = path.join(config.pdfDir, `${safeName}-cover-letter.pdf`);
      if (!fs.existsSync(coverLetterPdfPath)) {
        await writeCoverLetterPdf({
          profile: getProfile(),
          job,
          coverLetter,
          outputPath: coverLetterPdfPath,
        });
      }
      if (resumePdfPath && resumePdfPath !== job.tailoredResumePath) {
        updateJob(jobId, { tailoredResumePath: resumePdfPath });
      }
    }

    // Safety gate: never submit an application without an uploaded static CV file!
    if (autoSubmit && (!resumePdfPath || !fs.existsSync(resumePdfPath))) {
      const msg =
        'Motivation/cover letter is ready, but no static CV PDF is uploaded yet. Upload your EN/TR CV PDF in Profile & Brain -> Master CV Files, then retry.';
      updateJob(jobId, { status: 'needs_attention', notes: msg });
      return { status: 'needs_attention', notes: msg, missingQuestions: [] };
    }

    const detected = detectApplyStrategy(job.url, job.applyUrl, job.applyEmail, job.source);
    const strategy = job.applyStrategy || detected.strategy;
    const targetApplyUrl = job.applyUrl || detected.resolvedApplyUrl;
    const effectiveJob = { ...job, applyUrl: targetApplyUrl, applyStrategy: strategy };

    const instructions = `Apply to "${job.title}" at "${job.company}". Use the tailored motivation/cover letter if a cover letter or motivation field is present:\n\n${coverLetter}`;

    let log: ApplicationLog;
    let missingQuestions: MissingQuestion[] = [];

    if (strategy === 'email') {
      log = await applyByEmail({
        job: effectiveJob,
        resumePdfPath,
        autoSubmit,
      });
    } else if (strategy === 'greenhouse') {
      const res = await applyWithGreenhouse({
        job: effectiveJob,
        instructions,
        resumePdfPath,
        coverLetterPdfPath,
        autoSubmit,
      });
      log = res.log;
      missingQuestions = res.missingQuestions;
    } else if (strategy === 'lever') {
      const res = await applyWithLever({
        job: effectiveJob,
        instructions,
        resumePdfPath,
        coverLetterPdfPath,
        autoSubmit,
      });
      log = res.log;
      missingQuestions = res.missingQuestions;
    } else if (strategy === 'ashby') {
      const res = await applyWithAshby({
        job: effectiveJob,
        instructions,
        resumePdfPath,
        coverLetterPdfPath,
        autoSubmit,
      });
      log = res.log;
      missingQuestions = res.missingQuestions;
    } else if (strategy === 'smartrecruiters' || strategy === 'workable') {
      const res = await applyWithSmartRecruitersOrWorkable(
        {
          job: effectiveJob,
          instructions,
          resumePdfPath,
          coverLetterPdfPath,
          autoSubmit,
        },
        strategy
      );
      log = res.log;
      missingQuestions = res.missingQuestions;
    } else if (strategy === 'linkedin_easy_apply' || targetApplyUrl.includes('linkedin.com/jobs')) {
      const res = await applyToLinkedInJobWithResult({
        job: effectiveJob,
        instructions,
        resumePdfPath,
        coverLetterPdfPath,
        autoSubmit,
      });
      log = res.log;
      missingQuestions = res.missingQuestions;
    } else {
      const res = await fillWebsiteFormWithResult({
        url: targetApplyUrl,
        instructions,
        resumePdfPath,
        coverLetterPdfPath,
        coverLetter,
        autoSubmit,
        jobId: job.id,
        language: job.language,
        isInternational: job.isInternational,
        jobContext: {
          title: job.title,
          company: job.company,
          location: job.location,
        },
      });
      log = res.log;
      missingQuestions = res.missingQuestions;
    }

    if (log.status === 'success') {
      updateJob(jobId, { status: 'applied', notes: log.notes, missingQuestions: [] });
      await sendAlert({
        type: 'success',
        title: `Applied (${strategy}): ${job.title} @ ${job.company}`,
        message: `Your bot attached your static CV + tailored motivation letter and submitted your application.\n\nURL: ${targetApplyUrl}\nDetails: ${log.notes}`,
      });
      return { status: 'applied', notes: log.notes, application: log, missingQuestions: [] };
    }

    if (log.status === 'needs_attention') {
      updateJob(jobId, {
        status: 'needs_attention',
        notes: log.notes,
        missingQuestions,
      });
      await sendAlert({
        type: 'warning',
        title: `Action Needed: ${job.title} @ ${job.company}`,
        message: `Your bot paused this application because it needs your quick input:\n\nReason: ${log.notes}\nURL: ${targetApplyUrl}`,
      });
      return {
        status: 'needs_attention',
        notes: log.notes,
        application: log,
        missingQuestions,
      };
    }

    updateJob(jobId, {
      status: autoSubmit ? 'failed' : 'queued',
      notes: log.notes,
      missingQuestions: [],
    });
    return { status: log.status, notes: log.notes, application: log, missingQuestions: [] };
  } catch (err) {
    if (err instanceof QuotaExceededError) {
      updateJob(jobId, {
        status: 'queued',
        notes: 'Paused: Mistral API rate/quota limit reached. Will retry automatically.',
      });
      throw err;
    }
    const msg = err instanceof Error ? err.message : String(err);
    const isTransient = /503|429|UNAVAILABLE|high demand|ECONNRESET|ETIMEDOUT/i.test(msg);
    updateJob(jobId, {
      status: isTransient ? 'queued' : 'failed',
      notes: isTransient ? `Paused (temporary error, will retry): ${msg.slice(0, 220)}` : msg,
    });
    return { status: isTransient ? 'queued' : 'failed', notes: msg };
  }
}

export async function processAutoApplyQueue(forceRun = false): Promise<{
  processed: number;
  applied: number;
  preparedPackets: number;
  needsAttention: number;
  failed: number;
}> {
  const settings = getAutomationSettings();
  if (!forceRun && !settings.autoApplyEnabled) {
    return { processed: 0, applied: 0, preparedPackets: 0, needsAttention: 0, failed: 0 };
  }

  const hasStaticCv = listCvFiles().length > 0;
  const todayCount = countTodayApplies();
  const remaining = Math.max(0, settings.maxDailyApplies - todayCount);
  if (remaining === 0) {
    return { processed: 0, applied: 0, preparedPackets: 0, needsAttention: 0, failed: 0 };
  }

  const strategyPriority: Record<string, number> = {
    lever: 1,
    ashby: 2,
    workable: 3,
    email: 4,
    greenhouse: 5,
    smartrecruiters: 6,
    linkedin_easy_apply: 7,
    generic_form: 8,
    external_manual: 9,
  };

  const candidates = listJobs()
    .filter((j) => {
      if (!['discovered', 'queued', 'tailoring'].includes(j.status)) return false;
      if (j.matchScore < settings.minMatchScore) return false;
      if (j.applyStrategy === 'email' && !settings.emailAutoApplyEnabled) return false;
      if (
        settings.autoApplyMode === 'ats_only' &&
        !settings.frictionlessAutoApplyOnly &&
        !isAutoApplyReady(j.applyStrategy)
      ) {
        return false;
      }
      return true;
    })
    .sort((a, b) => {
      const pDiff = (strategyPriority[a.applyStrategy] ?? 9) - (strategyPriority[b.applyStrategy] ?? 9);
      if (pDiff !== 0) return pDiff;
      return b.matchScore - a.matchScore;
    })
    .slice(0, remaining);

  let applied = 0;
  let preparedPackets = 0;
  let needsAttention = 0;
  let failed = 0;

  for (const job of candidates) {
    const isFrictionless = FRICTIONLESS_AUTO_STRATEGIES.has(job.applyStrategy);

    try {
      // Hybrid Triage Mode: On CAPTCHA/auth boards (Greenhouse, LinkedIn, Vizyoner Genç, portals)
      // or when no CV PDF is uploaded yet, pre-tailor the Motivation Letter + select static CV
      // for 1-click assisted apply instead of hitting CAPTCHAs!
      if ((settings.frictionlessAutoApplyOnly && !isFrictionless) || !hasStaticCv) {
        if (!job.tailoredCoverLetter && preparedPackets < 6) {
          const tailored = await tailorApplicationForJob(job);
          updateJob(job.id, {
            status: 'queued',
            notes: hasStaticCv
              ? `Ready for 1-Click Assisted Submit (${tailored.usedCvLabel || 'Static CV'} + Tailored Motivation Letter prepared — manual submit avoids CAPTCHA/login wall).`
              : 'Tailored Motivation Letter prepared — upload your static EN/TR CV PDF in Profile & Brain to submit.',
          });
          preparedPackets++;
          await new Promise((r) => setTimeout(r, 900));
        }
        continue;
      }

      const res = await applyToJobById(job.id, true);
      if (res.status === 'applied') applied++;
      else if (res.status === 'needs_attention') needsAttention++;
      else failed++;
      await new Promise((r) => setTimeout(r, 2500));
    } catch (err) {
      if (err instanceof QuotaExceededError) {
        await sendAlert({
          type: 'warning',
          title: 'AI Rate Limit Reached — Auto-Apply Paused',
          message: `Paused while processing "${job.title}" @ ${job.company}. Your progress is saved and will resume automatically.`,
        });
        break;
      }
      failed++;
    }
  }

  return {
    processed: candidates.length,
    applied,
    preparedPackets,
    needsAttention,
    failed,
  };
}
