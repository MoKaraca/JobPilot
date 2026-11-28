import { Page } from 'playwright';
import { addApplicationLog, ApplicationLog, MissingQuestion } from '../db/database.js';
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

export interface ExtractedFormField {
  key: string;
  tag: string;
  type: string;
  name: string;
  id: string;
  label: string;
  placeholder: string;
  required: boolean;
  options?: string[];
  selector: string;
}

export async function extractFormFields(page: Page): Promise<{
  pageTitle: string;
  pageTextSnippet: string;
  fields: ExtractedFormField[];
}> {
  const rich = await extractRichFormFields(page.mainFrame());
  return {
    pageTitle: rich.pageTitle,
    pageTextSnippet: rich.pageTextSnippet,
    fields: rich.fields.map((f) => ({
      key: f.key,
      tag: f.tag,
      type: f.type,
      name: f.name,
      id: f.id,
      label: f.label,
      placeholder: f.placeholder,
      required: f.required,
      options: f.options?.map((o) => o.label),
      selector: f.selector,
    })),
  };
}

export async function fillWebsiteFormWithResult(options: {
  url: string;
  instructions?: string;
  resumePdfPath?: string;
  coverLetterPdfPath?: string;
  coverLetter?: string;
  autoSubmit?: boolean;
  jobId?: number | null;
  language?: 'tr' | 'en';
  isInternational?: boolean;
  jobContext?: {
    title?: string;
    company?: string;
    location?: string;
  };
}): Promise<{ log: ApplicationLog; missingQuestions: MissingQuestion[] }> {
  const context = await getPersistentBrowser();
  const page = await newConfiguredPage(context, { language: options.language });
  const stepsLog: string[] = [`Universal multi-step filler -> ${options.url}`];

  try {
    await page.goto(options.url, { waitUntil: 'domcontentloaded', timeout: 35000 });
    await page.waitForTimeout(1400);
    await dismissCookieBanners(page);

    const gate = await detectAuthOrCaptchaGate(page);
    if (gate.blocked) {
      const beforeShot = await takeAuditScreenshot(page, 'blocked');
      stepsLog.push(`Gate blocked: ${gate.reason}`);
      return {
        missingQuestions: [],
        log: addApplicationLog({
          jobId: options.jobId ?? null,
          targetUrl: options.url,
          status: 'needs_attention',
          filledFields: {},
          beforeScreenshot: beforeShot,
          afterScreenshot: '',
          notes: gate.reason,
          strategy: 'generic_form',
          stepsLog,
        }),
      };
    }

    const cta = await clickApplyEntryIfNeeded(page, context, stepsLog);
    if (cta.navigatedUrl) {
      await page.goto(cta.navigatedUrl, { waitUntil: 'domcontentloaded', timeout: 25000 });
      await page.waitForTimeout(1200);
      await dismissCookieBanners(page);
    }

    const beforeScreenshot = await takeAuditScreenshot(page, 'before-fill');
    const allFilled: Record<string, string> = {};
    const missingMap = new Map<string, MissingQuestion>();
    let status: ApplicationLog['status'] = 'draft';
    let notes = '';
    let submitted = false;

    for (let step = 0; step < 6; step++) {
      const frame = await findApplicationFrame(page);
      const extracted = await extractRichFormFields(frame);
      if (extracted.fields.length === 0) {
        if (step === 0) {
          stepsLog.push('No visible form fields detected');
          const afterShot = await takeAuditScreenshot(page, 'no-fields');
          return {
            missingQuestions: [],
            log: addApplicationLog({
              jobId: options.jobId ?? null,
              targetUrl: page.url(),
              status: 'failed',
              filledFields: {},
              beforeScreenshot,
              afterScreenshot: afterShot,
              notes: 'No visible form fields were detected on this page (even after checking Apply CTAs & iframes).',
              strategy: 'generic_form',
              stepsLog,
            }),
          };
        }
        break;
      }

      const planned = await planRemainingFieldsWithAi({
        pageTitle: extracted.pageTitle,
        pageTextSnippet: extracted.pageTextSnippet,
        fields: extracted.fields,
        instructions: options.instructions,
        coverLetter: options.coverLetter,
        isInternational: options.isInternational,
        jobContext: options.jobContext,
      });

      for (const mq of planned.unansweredRequired) {
        missingMap.set(mq.label.toLowerCase(), mq);
      }

      const stepFilled = await applyFieldValues(frame, extracted.fields, planned.values, {
        resumePdfPath: options.resumePdfPath,
        coverLetterPdfPath: options.coverLetterPdfPath,
        overwriteExisting: true,
      });
      Object.assign(allFilled, stepFilled);
      stepsLog.push(`Step ${step + 1}: filled ${Object.keys(stepFilled).length} field(s)`);

      if (missingMap.size > 0) {
        status = 'needs_attention';
        const missingList = Array.from(missingMap.values());
        notes = `Filled ${Object.keys(allFilled).length} fields; missing required answer(s): ${missingList.map((m) => m.label).join('; ')}`;
        stepsLog.push(notes);
        break;
      }

      const nextBtn = frame
        .locator(
          'button:has-text("Next"):visible, button:has-text("Continue"):visible, button:has-text("Devam"):visible, button:has-text("İleri"):visible'
        )
        .first();
      const submitBtn = frame
        .locator(
          'button[type="submit"]:visible, input[type="submit"]:visible, button:has-text("Submit Application"):visible, button:has-text("Submit"):visible, button:has-text("Başvuruyu Gönder"):visible, button:has-text("Başvur"):visible, button:has-text("Gönder"):visible, button:has-text("Apply"):visible'
        )
        .first();

      const hasNext = (await nextBtn.count()) > 0;
      const hasSubmit = (await submitBtn.count()) > 0;

      if (hasNext && !hasSubmit) {
        await waitForUploadsAndReady(frame, 15000);
        const preSignature = extracted.fields.map((f) => f.key).join('|');
        await nextBtn.click({ timeout: 3000 }).catch(() => {});
        stepsLog.push(`Step ${step + 1}: clicked Next/Continue`);
        await page.waitForTimeout(1400);

        const errors = await detectValidationErrors(frame);
        if (errors.length > 0) {
          status = 'needs_attention';
          notes = `Validation errors on step ${step + 1}: ${errors.join(' | ')}`;
          stepsLog.push(notes);
          break;
        }

        const nextFrame = await findApplicationFrame(page);
        const nextExtracted = await extractRichFormFields(nextFrame);
        if (nextExtracted.fields.map((f) => f.key).join('|') === preSignature) {
          // Form didn't advance cleanly
          break;
        }
        continue;
      }

      if (options.autoSubmit && hasSubmit) {
        const uploadState = await waitForUploadsAndReady(frame, 15000);
        const enableDeadline = Date.now() + 12000;
        let submitEnabled = await submitBtn.isEnabled().catch(() => false);
        while (!submitEnabled && Date.now() < enableDeadline) {
          await page.waitForTimeout(400);
          submitEnabled = await submitBtn.isEnabled().catch(() => false);
        }

        if (!submitEnabled) {
          status = 'needs_attention';
          notes = `Filled ${Object.keys(allFilled).length} fields, but Submit button remained disabled (${uploadState.reason || 'file upload still pending or required validation incomplete'}) — verify screenshot.`;
          stepsLog.push(notes);
          break;
        }

        const preUrl = page.url();
        let clicked = false;
        let clickErrMsg = '';
        try {
          await submitBtn.click({ timeout: 5000 });
          clicked = true;
        } catch (clickErr) {
          clickErrMsg = clickErr instanceof Error ? clickErr.message : String(clickErr);
        }

        if (!clicked) {
          status = 'needs_attention';
          notes = `Filled ${Object.keys(allFilled).length} fields, but Submit click did not succeed (${clickErrMsg.slice(0, 120)}) — verify screenshot.`;
          stepsLog.push(notes);
          break;
        }

        stepsLog.push(`Step ${step + 1}: clicked Submit`);
        const confirm = await waitForSubmissionConfirmation(page, preUrl, 9000);
        const postGate = await detectAuthOrCaptchaGate(page);
        const errors = await detectValidationErrors(frame);

        if (postGate.blocked) {
          status = 'needs_attention';
          notes = `Filled ${Object.keys(allFilled).length} fields. ${postGate.reason}`;
          stepsLog.push(`Post-submit gate: ${postGate.reason}`);
        } else if (confirm.submitted) {
          status = 'success';
          submitted = true;
          notes = `Filled ${Object.keys(allFilled).length} fields. ${confirm.evidence}`;
          stepsLog.push(confirm.evidence);
        } else if (errors.length > 0) {
          status = 'needs_attention';
          notes = `Validation errors on submit: ${errors.join(' | ')}`;
          stepsLog.push(notes);
        } else {
          status = 'needs_attention';
          notes = `Filled ${Object.keys(allFilled).length} fields and clicked Submit, but no confirmation banner was detected — verify screenshot.`;
          stepsLog.push('Confirmation banner not detected');
        }
      } else if (!options.autoSubmit) {
        status = 'draft';
        notes = `Filled ${Object.keys(allFilled).length} fields (Dry Run).`;
      } else {
        status = 'needs_attention';
        notes = `Filled ${Object.keys(allFilled).length} fields, but no visible Submit button was found.`;
      }
      break;
    }

    if (!notes) {
      notes = submitted
        ? `Submitted (${Object.keys(allFilled).length} fields).`
        : `Filled ${Object.keys(allFilled).length} fields (${status}).`;
    }

    const afterScreenshot = await takeAuditScreenshot(page, 'after-fill');
    return {
      missingQuestions: Array.from(missingMap.values()),
      log: addApplicationLog({
        jobId: options.jobId ?? null,
        targetUrl: page.url(),
        status,
        filledFields: allFilled,
        beforeScreenshot,
        afterScreenshot,
        notes,
        strategy: 'generic_form',
        stepsLog,
      }),
    };
  } finally {
    await page.close();
  }
}

export async function fillWebsiteForm(options: {
  url: string;
  instructions?: string;
  resumePdfPath?: string;
  coverLetterPdfPath?: string;
  coverLetter?: string;
  autoSubmit?: boolean;
  jobId?: number | null;
  language?: 'tr' | 'en';
  isInternational?: boolean;
}): Promise<ApplicationLog> {
  const { log } = await fillWebsiteFormWithResult(options);
  return log;
}
