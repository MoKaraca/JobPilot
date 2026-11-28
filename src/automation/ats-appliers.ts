import fs from 'fs';
import { Frame, Page } from 'playwright';
import { addApplicationLog, ApplicationLog, JobRecord, MissingQuestion } from '../db/database.js';
import { detectApplyStrategy } from './ats-detector.js';
import {
  detectAuthOrCaptchaGate,
  dismissCookieBanners,
  getPersistentBrowser,
  newConfiguredPage,
  takeAuditScreenshot,
} from './browser.js';
import {
  applyFieldValues,
  clickApplyEntryIfNeeded,
  detectValidationErrors,
  extractRichFormFields,
  findApplicationFrame,
  planRemainingFieldsWithAi,
  waitForSubmissionConfirmation,
  waitForUploadsAndReady,
} from './dom-engine.js';

export interface AtsApplyOptions {
  job: JobRecord;
  instructions?: string;
  resumePdfPath?: string;
  coverLetterPdfPath?: string;
  autoSubmit: boolean;
}

export interface AtsApplyResult {
  log: ApplicationLog;
  missingQuestions: MissingQuestion[];
}

async function clickSubmitButton(frame: Frame, customSelectors: string[] = []): Promise<boolean> {
  await waitForUploadsAndReady(frame, 15000);
  const selectors = [
    ...customSelectors,
    '#submit_app',
    '#btn-submit',
    'button[type="submit"]:visible',
    'input[type="submit"]:visible',
    'button:has-text("Submit Application"):visible',
    'button:has-text("Submit application"):visible',
    'button:has-text("Submit"):visible',
    'button:has-text("Başvuruyu Gönder"):visible',
    'button:has-text("Başvur"):visible',
    'button:has-text("Apply"):visible',
  ];

  for (const sel of selectors) {
    try {
      const btn = frame.locator(sel).first();
      if ((await btn.count()) > 0 && (await btn.isVisible())) {
        const deadline = Date.now() + 10000;
        let enabled = await btn.isEnabled().catch(() => false);
        while (!enabled && Date.now() < deadline) {
          await frame.waitForTimeout(400).catch(() => {});
          enabled = await btn.isEnabled().catch(() => false);
        }
        if (!enabled) continue;
        await btn.click({ timeout: 5000 });
        return true;
      }
    } catch {
      // Try next submit selector
    }
  }
  return false;
}

async function clickNextStepButton(frame: Frame): Promise<boolean> {
  const selectors = [
    'button:has-text("Next"):visible',
    'button:has-text("Continue"):visible',
    'button:has-text("Save and Continue"):visible',
    'button:has-text("Review"):visible',
    'button:has-text("İleri"):visible',
    'button:has-text("Devam"):visible',
  ];

  for (const sel of selectors) {
    try {
      const btn = frame.locator(sel).first();
      if ((await btn.count()) > 0 && (await btn.isVisible())) {
        await btn.click({ timeout: 3000 });
        return true;
      }
    } catch {
      // Try next selector
    }
  }
  return false;
}

async function fillFrameTwoPass(
  frame: Frame,
  options: AtsApplyOptions,
  allFilled: Record<string, string>,
  stepsLog: string[],
  overwriteExisting: boolean
): Promise<MissingQuestion[]> {
  const missingMap = new Map<string, MissingQuestion>();

  for (let pass = 0; pass < 2; pass++) {
    const extracted = await extractRichFormFields(frame);
    if (extracted.fields.length === 0) break;

    const planned = await planRemainingFieldsWithAi({
      pageTitle: extracted.pageTitle,
      pageTextSnippet: extracted.pageTextSnippet,
      fields: extracted.fields,
      instructions: options.instructions,
      coverLetter: options.job.tailoredCoverLetter,
      isInternational: options.job.isInternational,
    });

    for (const mq of planned.unansweredRequired) {
      missingMap.set(mq.label.toLowerCase(), mq);
    }

    const stepFilled = await applyFieldValues(frame, extracted.fields, planned.values, {
      resumePdfPath: options.resumePdfPath,
      coverLetterPdfPath: options.coverLetterPdfPath,
      overwriteExisting: pass === 0 ? overwriteExisting : false,
    });
    Object.assign(allFilled, stepFilled);
    if (Object.keys(stepFilled).length > 0) {
      stepsLog.push(`Pass ${pass + 1}: filled ${Object.keys(stepFilled).length} field(s)`);
    }

    // Wait briefly in case radio/select triggered conditional fields
    await frame.waitForTimeout(450);
    const nextExtracted = await extractRichFormFields(frame);
    if (nextExtracted.fields.length <= extracted.fields.length) break;
  }

  return Array.from(missingMap.values());
}

export async function applyWithGreenhouse(options: AtsApplyOptions): Promise<AtsApplyResult> {
  const { resolvedApplyUrl } = detectApplyStrategy(options.job.url, options.job.applyUrl);
  const context = await getPersistentBrowser();
  const page = await newConfiguredPage(context, { language: options.job.language });
  const stepsLog: string[] = [`Greenhouse adapter -> ${resolvedApplyUrl}`];

  try {
    await page.goto(resolvedApplyUrl, { waitUntil: 'domcontentloaded', timeout: 35000 });
    await page.waitForTimeout(1200);
    await dismissCookieBanners(page);

    const gate = await detectAuthOrCaptchaGate(page);
    if (gate.blocked) {
      const beforeShot = await takeAuditScreenshot(page, 'greenhouse-blocked');
      return {
        missingQuestions: [],
        log: addApplicationLog({
          jobId: options.job.id,
          targetUrl: resolvedApplyUrl,
          status: 'needs_attention',
          filledFields: {},
          beforeScreenshot: beforeShot,
          afterScreenshot: '',
          notes: gate.reason,
          strategy: 'greenhouse',
          stepsLog,
        }),
      };
    }

    const cta = await clickApplyEntryIfNeeded(page, context, stepsLog);
    if (cta.navigatedUrl) {
      await page.goto(cta.navigatedUrl, { waitUntil: 'domcontentloaded', timeout: 25000 });
      await page.waitForTimeout(1000);
    }

    let frame = await findApplicationFrame(page);

    // Greenhouse sometimes hides file input until clicking "Attach"
    if (options.resumePdfPath && fs.existsSync(options.resumePdfPath)) {
      const fileCount = await frame.locator('input[type="file"]').count().catch(() => 0);
      if (fileCount === 0) {
        const attachBtn = frame
          .locator('button[data-source="attach"], button:has-text("Attach"), a:has-text("Attach")')
          .first();
        if ((await attachBtn.count()) > 0) {
          await attachBtn.click().catch(() => {});
          await page.waitForTimeout(400);
          stepsLog.push('Clicked Greenhouse "Attach" trigger for file input');
        }
      }
    }

    const beforeScreenshot = await takeAuditScreenshot(page, 'greenhouse-before');
    const allFilled: Record<string, string> = {};
    const missingQuestions = await fillFrameTwoPass(frame, options, allFilled, stepsLog, true);

    if (missingQuestions.length > 0) {
      const afterShot = await takeAuditScreenshot(page, 'greenhouse-missing');
      stepsLog.push(`Paused: ${missingQuestions.length} required question(s) need user input`);
      return {
        missingQuestions,
        log: addApplicationLog({
          jobId: options.job.id,
          targetUrl: page.url(),
          status: 'needs_attention',
          filledFields: allFilled,
          beforeScreenshot,
          afterScreenshot: afterShot,
          notes: `Missing answers for required question(s): ${missingQuestions.map((q) => q.label).join('; ')}`,
          strategy: 'greenhouse',
          stepsLog,
        }),
      };
    }

    let status: ApplicationLog['status'] = 'draft';
    let notes = `Greenhouse filled ${Object.keys(allFilled).length} field(s).`;

    if (options.autoSubmit && Object.keys(allFilled).length > 0) {
      const preUrl = page.url();
      const clicked = await clickSubmitButton(frame, ['#submit_app']);
      if (clicked) {
        stepsLog.push('Clicked Greenhouse Submit');
        const confirm = await waitForSubmissionConfirmation(page, preUrl, 9000);
        const errors = await detectValidationErrors(frame);
        const postGate = await detectAuthOrCaptchaGate(page);

        if (postGate.blocked) {
          status = 'needs_attention';
          notes = `${notes} ${postGate.reason}`;
          stepsLog.push(`Post-submit gate: ${postGate.reason}`);
        } else if (confirm.submitted) {
          status = 'success';
          notes = `${notes} ${confirm.evidence}`;
          stepsLog.push(confirm.evidence);
        } else if (errors.length > 0) {
          status = 'needs_attention';
          notes = `${notes} Validation errors: ${errors.join(' | ')}`;
          stepsLog.push(`Validation errors: ${errors.join(' | ')}`);
        } else {
          status = 'needs_attention';
          notes = `${notes} Submit clicked; confirmation not clearly detected — inspect screenshot.`;
          stepsLog.push('Confirmation banner not detected after submit');
        }
      } else {
        status = 'needs_attention';
        notes = `${notes} Submit button not found.`;
      }
    } else if (Object.keys(allFilled).length === 0) {
      status = 'failed';
      notes = 'No visible form fields detected on Greenhouse page.';
    }

    const afterScreenshot = await takeAuditScreenshot(page, 'greenhouse-after');
    return {
      missingQuestions: [],
      log: addApplicationLog({
        jobId: options.job.id,
        targetUrl: page.url(),
        status,
        filledFields: allFilled,
        beforeScreenshot,
        afterScreenshot,
        notes,
        strategy: 'greenhouse',
        stepsLog,
      }),
    };
  } finally {
    await page.close();
  }
}

export async function applyWithLever(options: AtsApplyOptions): Promise<AtsApplyResult> {
  const { resolvedApplyUrl } = detectApplyStrategy(options.job.url, options.job.applyUrl);
  const context = await getPersistentBrowser();
  const page = await newConfiguredPage(context, { language: options.job.language });
  const stepsLog: string[] = [`Lever adapter -> ${resolvedApplyUrl}`];

  try {
    await page.goto(resolvedApplyUrl, { waitUntil: 'domcontentloaded', timeout: 35000 });
    await page.waitForTimeout(1500);
    await dismissCookieBanners(page);

    const gate = await detectAuthOrCaptchaGate(page);
    if (gate.blocked) {
      const beforeShot = await takeAuditScreenshot(page, 'lever-blocked');
      return {
        missingQuestions: [],
        log: addApplicationLog({
          jobId: options.job.id,
          targetUrl: resolvedApplyUrl,
          status: 'needs_attention',
          filledFields: {},
          beforeScreenshot: beforeShot,
          afterScreenshot: '',
          notes: gate.reason,
          strategy: 'lever',
          stepsLog,
        }),
      };
    }

    const beforeScreenshot = await takeAuditScreenshot(page, 'lever-before');
    const frame = await findApplicationFrame(page);
    const allFilled: Record<string, string> = {};

    // Lever auto-parses resume PDF asynchronously and overwrites Name/Email/Phone.
    // Upload PDF FIRST, wait for auto-parse to finish, then overwrite fields cleanly.
    if (options.resumePdfPath && fs.existsSync(options.resumePdfPath)) {
      const fileInput = frame.locator('input[type="file"]').first();
      if ((await fileInput.count()) > 0) {
        await fileInput.setInputFiles(options.resumePdfPath).catch(() => {});
        allFilled['Resume PDF'] = `[Uploaded PDF: ${options.resumePdfPath.split(/[\\/]/).pop()}]`;
        stepsLog.push('Uploaded resume PDF first and waited 2s for Lever auto-parse');
        await page.waitForTimeout(2000);
      }
    }

    const missingQuestions = await fillFrameTwoPass(frame, options, allFilled, stepsLog, true);

    if (missingQuestions.length > 0) {
      const afterShot = await takeAuditScreenshot(page, 'lever-missing');
      return {
        missingQuestions,
        log: addApplicationLog({
          jobId: options.job.id,
          targetUrl: page.url(),
          status: 'needs_attention',
          filledFields: allFilled,
          beforeScreenshot,
          afterScreenshot: afterShot,
          notes: `Missing answers for required question(s): ${missingQuestions.map((q) => q.label).join('; ')}`,
          strategy: 'lever',
          stepsLog,
        }),
      };
    }

    let status: ApplicationLog['status'] = 'draft';
    let notes = `Lever filled ${Object.keys(allFilled).length} field(s).`;

    if (options.autoSubmit && Object.keys(allFilled).length > 0) {
      const preUrl = page.url();
      const clicked = await clickSubmitButton(frame, ['#btn-submit', 'button[data-qa="btn-submit"]']);
      if (clicked) {
        stepsLog.push('Clicked Lever Submit');
        const confirm = await waitForSubmissionConfirmation(page, preUrl, 9000);
        const errors = await detectValidationErrors(frame);
        const postGate = await detectAuthOrCaptchaGate(page);

        if (postGate.blocked) {
          status = 'needs_attention';
          notes = `${notes} ${postGate.reason}`;
        } else if (confirm.submitted) {
          status = 'success';
          notes = `${notes} ${confirm.evidence}`;
        } else if (errors.length > 0) {
          status = 'needs_attention';
          notes = `${notes} Validation errors: ${errors.join(' | ')}`;
        } else {
          status = 'needs_attention';
          notes = `${notes} Submit clicked; confirmation not clearly detected — inspect screenshot.`;
        }
      } else {
        status = 'needs_attention';
        notes = `${notes} Lever submit button not found.`;
      }
    }

    const afterScreenshot = await takeAuditScreenshot(page, 'lever-after');
    return {
      missingQuestions: [],
      log: addApplicationLog({
        jobId: options.job.id,
        targetUrl: page.url(),
        status,
        filledFields: allFilled,
        beforeScreenshot,
        afterScreenshot,
        notes,
        strategy: 'lever',
        stepsLog,
      }),
    };
  } finally {
    await page.close();
  }
}

export async function applyWithAshby(options: AtsApplyOptions): Promise<AtsApplyResult> {
  const { resolvedApplyUrl } = detectApplyStrategy(options.job.url, options.job.applyUrl);
  const context = await getPersistentBrowser();
  const page = await newConfiguredPage(context, { language: options.job.language });
  const stepsLog: string[] = [`Ashby adapter -> ${resolvedApplyUrl}`];

  try {
    await page.goto(resolvedApplyUrl, { waitUntil: 'domcontentloaded', timeout: 35000 });
    await page.locator('form, input, button[type="submit"]').first().waitFor({ timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(1000);
    await dismissCookieBanners(page);

    const gate = await detectAuthOrCaptchaGate(page);
    if (gate.blocked) {
      const beforeShot = await takeAuditScreenshot(page, 'ashby-blocked');
      return {
        missingQuestions: [],
        log: addApplicationLog({
          jobId: options.job.id,
          targetUrl: resolvedApplyUrl,
          status: 'needs_attention',
          filledFields: {},
          beforeScreenshot: beforeShot,
          afterScreenshot: '',
          notes: gate.reason,
          strategy: 'ashby',
          stepsLog,
        }),
      };
    }

    const beforeScreenshot = await takeAuditScreenshot(page, 'ashby-before');
    const frame = await findApplicationFrame(page);
    const allFilled: Record<string, string> = {};
    const missingQuestions = await fillFrameTwoPass(frame, options, allFilled, stepsLog, true);

    if (missingQuestions.length > 0) {
      const afterShot = await takeAuditScreenshot(page, 'ashby-missing');
      return {
        missingQuestions,
        log: addApplicationLog({
          jobId: options.job.id,
          targetUrl: page.url(),
          status: 'needs_attention',
          filledFields: allFilled,
          beforeScreenshot,
          afterScreenshot: afterShot,
          notes: `Missing answers for required question(s): ${missingQuestions.map((q) => q.label).join('; ')}`,
          strategy: 'ashby',
          stepsLog,
        }),
      };
    }

    let status: ApplicationLog['status'] = 'draft';
    let notes = `Ashby filled ${Object.keys(allFilled).length} field(s).`;

    if (options.autoSubmit && Object.keys(allFilled).length > 0) {
      const preUrl = page.url();
      const clicked = await clickSubmitButton(frame, [
        'button:has-text("Submit Application")',
        'button[type="submit"]',
      ]);
      if (clicked) {
        stepsLog.push('Clicked Ashby Submit');
        const confirm = await waitForSubmissionConfirmation(page, preUrl, 9000);
        const errors = await detectValidationErrors(frame);
        const postGate = await detectAuthOrCaptchaGate(page);

        if (postGate.blocked) {
          status = 'needs_attention';
          notes = `${notes} ${postGate.reason}`;
        } else if (confirm.submitted) {
          status = 'success';
          notes = `${notes} ${confirm.evidence}`;
        } else if (errors.length > 0) {
          status = 'needs_attention';
          notes = `${notes} Validation errors: ${errors.join(' | ')}`;
        } else {
          status = 'needs_attention';
          notes = `${notes} Submit clicked; confirmation not clearly detected.`;
        }
      } else {
        status = 'needs_attention';
        notes = `${notes} Ashby submit button not found.`;
      }
    }

    const afterScreenshot = await takeAuditScreenshot(page, 'ashby-after');
    return {
      missingQuestions: [],
      log: addApplicationLog({
        jobId: options.job.id,
        targetUrl: page.url(),
        status,
        filledFields: allFilled,
        beforeScreenshot,
        afterScreenshot,
        notes,
        strategy: 'ashby',
        stepsLog,
      }),
    };
  } finally {
    await page.close();
  }
}

export async function applyWithSmartRecruitersOrWorkable(
  options: AtsApplyOptions,
  strategy: 'smartrecruiters' | 'workable'
): Promise<AtsApplyResult> {
  const { resolvedApplyUrl } = detectApplyStrategy(options.job.url, options.job.applyUrl);
  const context = await getPersistentBrowser();
  const page = await newConfiguredPage(context, { language: options.job.language });
  const stepsLog: string[] = [`${strategy} adapter -> ${resolvedApplyUrl}`];

  try {
    await page.goto(resolvedApplyUrl, { waitUntil: 'domcontentloaded', timeout: 35000 });
    await page.waitForTimeout(1500);
    await dismissCookieBanners(page);

    const gate = await detectAuthOrCaptchaGate(page);
    if (gate.blocked) {
      const beforeShot = await takeAuditScreenshot(page, `${strategy}-blocked`);
      return {
        missingQuestions: [],
        log: addApplicationLog({
          jobId: options.job.id,
          targetUrl: resolvedApplyUrl,
          status: 'needs_attention',
          filledFields: {},
          beforeScreenshot: beforeShot,
          afterScreenshot: '',
          notes: gate.reason,
          strategy,
          stepsLog,
        }),
      };
    }

    const cta = await clickApplyEntryIfNeeded(page, context, stepsLog);
    if (cta.navigatedUrl) {
      await page.goto(cta.navigatedUrl, { waitUntil: 'domcontentloaded', timeout: 25000 });
      await page.waitForTimeout(1200);
    }

    const beforeScreenshot = await takeAuditScreenshot(page, `${strategy}-before`);
    const allFilled: Record<string, string> = {};
    const missingMap = new Map<string, MissingQuestion>();
    let submitted = false;
    let confirmEvidence = '';

    for (let step = 0; step < 5; step++) {
      const frame = await findApplicationFrame(page);
      const stepMissing = await fillFrameTwoPass(frame, options, allFilled, stepsLog, true);
      for (const mq of stepMissing) missingMap.set(mq.label.toLowerCase(), mq);

      if (missingMap.size > 0) break;

      const preUrl = page.url();
      const hasSubmit =
        (await frame
          .locator('button[type="submit"]:visible, button:has-text("Submit"):visible')
          .count()) > 0;
      const hasNext =
        (await frame
          .locator('button:has-text("Next"):visible, button:has-text("Continue"):visible')
          .count()) > 0;

      if (hasNext && !hasSubmit) {
        const moved = await clickNextStepButton(frame);
        if (!moved) break;
        stepsLog.push(`Step ${step + 1}: clicked Next/Continue`);
        await page.waitForTimeout(1400);
        const errors = await detectValidationErrors(frame);
        if (errors.length > 0) {
          stepsLog.push(`Validation issue after Next: ${errors.join(' | ')}`);
          break;
        }
        continue;
      }

      if (hasSubmit) {
        if (options.autoSubmit) {
          const clicked = await clickSubmitButton(frame);
          if (clicked) {
            stepsLog.push(`Step ${step + 1}: clicked Submit`);
            const confirm = await waitForSubmissionConfirmation(page, preUrl, 9000);
            if (confirm.submitted) {
              submitted = true;
              confirmEvidence = confirm.evidence;
            }
          }
        }
        break;
      }

      break;
    }

    const missingQuestions = Array.from(missingMap.values());
    const afterScreenshot = await takeAuditScreenshot(page, `${strategy}-after`);
    const status: ApplicationLog['status'] =
      missingQuestions.length > 0
        ? 'needs_attention'
        : submitted
          ? 'success'
          : Object.keys(allFilled).length > 0
            ? options.autoSubmit
              ? 'needs_attention'
              : 'draft'
            : 'failed';

    const notes =
      missingQuestions.length > 0
        ? `Missing answers: ${missingQuestions.map((q) => q.label).join('; ')}`
        : submitted
          ? `${strategy} submitted (${Object.keys(allFilled).length} fields). ${confirmEvidence}`
          : `${strategy} filled ${Object.keys(allFilled).length} fields (${status}).`;

    return {
      missingQuestions,
      log: addApplicationLog({
        jobId: options.job.id,
        targetUrl: page.url(),
        status,
        filledFields: allFilled,
        beforeScreenshot,
        afterScreenshot,
        notes,
        strategy,
        stepsLog,
      }),
    };
  } finally {
    await page.close();
  }
}
