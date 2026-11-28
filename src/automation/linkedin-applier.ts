import { Locator, Page } from 'playwright';
import {
  addApplicationLog,
  ApplicationLog,
  JobRecord,
  MissingQuestion,
  updateJob,
} from '../db/database.js';
import {
  applyWithAshby,
  applyWithGreenhouse,
  applyWithLever,
  applyWithSmartRecruitersOrWorkable,
} from './ats-appliers.js';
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
  detectSubmissionSuccess,
  detectValidationErrors,
  extractRichFormFields,
  planRemainingFieldsWithAi,
} from './dom-engine.js';
import { fillWebsiteFormWithResult } from './universal-filler.js';

const EASY_APPLY_MODAL_SELECTORS = [
  '.jobs-easy-apply-modal',
  '[data-test-modal-id="easy-apply-modal"]',
  '.artdeco-modal[role="dialog"]',
  '[role="dialog"]',
];

const EASY_APPLY_MODAL_SCOPE = EASY_APPLY_MODAL_SELECTORS.join(', ');

const EASY_APPLY_SUBMIT_SELECTORS = [
  'button[data-easy-apply-submit-button]:visible',
  'button[data-live-test-easy-apply-submit-button]:visible',
  'button[aria-label*="Submit"]:visible',
  'button:has-text("Submit application"):visible',
  'button:has-text("Başvuruyu gönder"):visible',
  'button:has-text("Enviar solicitud"):visible',
  'button:has-text("Bewerbung absenden"):visible',
  'button:has-text("Envoyer la candidature"):visible',
  'button:has-text("Sollicitatie verzenden"):visible',
  'button:has-text("Invia candidatura"):visible',
  'button:has-text("Wyślij aplikację"):visible',
];

const EASY_APPLY_NEXT_SELECTORS = [
  'button[data-easy-apply-next-button]:visible',
  'button[data-live-test-easy-apply-next-button]:visible',
  'button[data-easy-apply-review-button]:visible',
  'button[data-live-test-easy-apply-review-button]:visible',
  'button[aria-label*="Continue"]:visible',
  'button[aria-label*="Review"]:visible',
  'button:has-text("Next"):visible',
  'button:has-text("Continue"):visible',
  'button:has-text("Review"):visible',
  'button:has-text("İleri"):visible',
  'button:has-text("Devam"):visible',
  'button:has-text("İncele"):visible',
  'button:has-text("Siguiente"):visible',
  'button:has-text("Revisar"):visible',
  'button:has-text("Weiter"):visible',
  'button:has-text("Prüfen"):visible',
  'button:has-text("Suivant"):visible',
  'button:has-text("Vérifier"):visible',
  'button:has-text("Volgende"):visible',
  'button:has-text("Controleren"):visible',
  'button:has-text("Avanti"):visible',
  'button:has-text("Rivedi"):visible',
  'button:has-text("Dalej"):visible',
];

export async function resolveEasyApplyModalScope(page: Page): Promise<string | undefined> {
  for (const sel of EASY_APPLY_MODAL_SELECTORS) {
    try {
      const loc = page.locator(sel).first();
      if ((await loc.count()) > 0 && (await loc.isVisible())) {
        return sel;
      }
    } catch {
      // Ignore transient modal transitions
    }
  }
  return undefined;
}

export async function detectLinkedInGuestWall(page: Page): Promise<boolean> {
  return page
    .evaluate(() => {
      const isVisible = (el: Element | null): boolean => {
        if (!el) return false;
        const h = el as HTMLElement;
        const style = window.getComputedStyle(h);
        if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
          return false;
        }
        const rect = h.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      };

      const guestOverlay = document.querySelector(
        '.top-level-modal-container .modal__overlay--visible, .contextual-sign-in-modal, #base-contextual-sign-in-modal'
      );
      if (isVisible(guestOverlay)) return true;

      const signUpOutlet = document.querySelector(
        'button.sign-up-modal__outlet, [data-tracking-control-name*="contextual-sign-in-modal"]'
      );
      if (isVisible(signUpOutlet)) return true;

      const hasLoggedInNav = Boolean(document.querySelector('.global-nav__me, img.global-nav__me-photo'));
      if (!hasLoggedInNav) {
        const signInLink = document.querySelector('a.nav__button-secondary, a[href*="linkedin.com/login"]');
        const joinLink = document.querySelector('a.nav__button-tertiary, a[href*="linkedin.com/signup"]');
        if (isVisible(signInLink) && isVisible(joinLink)) return true;
      }

      return false;
    })
    .catch(() => false);
}

async function detectLinkedInSignInModal(page: Page): Promise<boolean> {
  return page
    .evaluate(() => {
      const explicit = document.querySelector(
        '#base-contextual-sign-in-modal, [data-test-modal-id="sign-in-modal"], [data-test-modal-id="authwall-modal"]'
      );
      if (explicit) {
        const style = window.getComputedStyle(explicit);
        const rect = explicit.getBoundingClientRect();
        if (style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0) {
          return true;
        }
      }

      const dialogs = Array.from(document.querySelectorAll<HTMLElement>('.artdeco-modal[role="dialog"], [role="dialog"]'));
      for (const dlg of dialogs) {
        const style = window.getComputedStyle(dlg);
        const rect = dlg.getBoundingClientRect();
        if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0) {
          continue;
        }
        if (dlg.classList.contains('jobs-easy-apply-modal')) continue;
        const hasPassword = Boolean(dlg.querySelector('input[type="password"]'));
        const txt = (dlg.textContent || '').toLowerCase();
        const hasEasyApplyControls =
          dlg.querySelectorAll('fieldset, select, textarea, input[type="radio"], input[type="file"]').length > 0;
        if ((hasPassword || /\bsign\s*in\b|\boturum\s*aç\b|\bjoin\s+linkedin\b/i.test(txt)) && !hasEasyApplyControls) {
          return true;
        }
      }
      return false;
    })
    .catch(() => false);
}

async function findFirstVisibleActionButton(
  root: Page | Locator,
  selectors: string[],
  allowPrimaryFooterFallback = false
): Promise<Locator | null> {
  for (const sel of selectors) {
    try {
      const loc = root.locator(sel).first();
      if ((await loc.count()) > 0 && (await loc.isVisible())) {
        return loc;
      }
    } catch {
      // Try next selector
    }
  }

  if (allowPrimaryFooterFallback) {
    const fallback = root.locator('footer button.artdeco-button--primary:visible');
    const count = await fallback.count().catch(() => 0);
    for (let i = 0; i < count; i++) {
      const btn = fallback.nth(i);
      const text = ((await btn.textContent().catch(() => '')) || '').trim();
      const aria = ((await btn.getAttribute('aria-label').catch(() => '')) || '').trim();
      if (/submit|cancel|dismiss|close|back|geri|volver|zurück|iptal/i.test(`${text} ${aria}`)) {
        continue;
      }
      return btn;
    }
  }

  return null;
}

export function normalizeLinkedInJobUrl(url: string): string {
  const m = url.match(/(\d{6,})(?:\/|\?|$)/);
  if (m) {
    return `https://www.linkedin.com/jobs/view/${m[1]}/`;
  }
  return url.replace('https://tr.linkedin.com/', 'https://www.linkedin.com/');
}

export function unwrapExternalApplyHref(rawHref: string): string {
  const cleaned = (rawHref || '').replace(/&amp;/g, '&').trim();
  if (!cleaned) return '';

  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    const host = parsed.hostname.toLowerCase();
    if (host.includes('linkedin.com')) {
      const targetParam = parsed.searchParams.get('url') || parsed.searchParams.get('session_redirect');
      if (targetParam && !targetParam.toLowerCase().includes('linkedin.com')) {
        return targetParam;
      }
      if (parsed.pathname.toLowerCase().includes('/jobs/externalapply')) {
        return cleaned;
      }
      return '';
    }
    return cleaned;
  } catch {
    return '';
  }
}

export async function findLinkedInApplyButton(
  page: Page,
  timeoutMs = 6000
): Promise<{ locator: Locator; text: string; href: string } | null> {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() <= deadline) {
    // 1 & 2: Explicit LinkedIn Apply classes & SDUI view-names
    const explicitSelectors = [
      'button.jobs-apply-button:visible, a.jobs-apply-button:visible',
      '[data-view-name="job-apply-button"]:visible, [data-view-name*="apply-button"]:visible',
    ];
    for (const sel of explicitSelectors) {
      const loc = page.locator(sel).first();
      if ((await loc.count().catch(() => 0)) > 0) {
        const text = ((await loc.textContent().catch(() => '')) || '').replace(/\s+/g, ' ').trim();
        const href = (await loc.getAttribute('href').catch(() => '')) || '';
        return { locator: loc, text, href };
      }
    }

    // 3: aria-label matches (excluding filter/alert/save/how to)
    const ariaCandidates = page.locator(
      'a[aria-label*="Apply"]:visible, button[aria-label*="Apply"]:visible, a[aria-label*="Başvur"]:visible, button[aria-label*="Başvur"]:visible, [role="button"][aria-label*="Apply"]:visible'
    );
    const ariaCount = await ariaCandidates.count().catch(() => 0);
    for (let i = 0; i < Math.min(ariaCount, 8); i++) {
      const candidate = ariaCandidates.nth(i);
      const aria = ((await candidate.getAttribute('aria-label').catch(() => '')) || '').toLowerCase();
      if (/filter|alert|save|how\s+to|post\s+a\s+job|tailor/i.test(aria)) continue;
      const text = ((await candidate.textContent().catch(() => '')) || '').replace(/\s+/g, ' ').trim();
      const href = (await candidate.getAttribute('href').catch(() => '')) || '';
      return { locator: candidate, text: text || aria, href };
    }

    // 4: Visible <a>, <button>, or [role="button"] matching Apply text across LinkedIn SDUI & locales
    const matchedViaEval = await page
      .evaluate(() => {
        const rx =
          /^(easy\s*apply|kolay\s*başvuru|apply|apply\s*now|apply\s*on\s*company\s*website|başvur|şimdi\s*başvur|şirket\s*web\s*sitesinde\s*başvur|bewerben|solliciteren|postuler|solicitar)$/i;

        document.querySelectorAll('[data-bot-apply]').forEach((el) => el.removeAttribute('data-bot-apply'));
        const candidates = Array.from(document.querySelectorAll<HTMLElement>('a, button, [role="button"]'));

        for (const el of candidates) {
          const style = window.getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue;
          const rect = el.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) continue;

          const text = (el.textContent || '')
            .replace(/[\u2190-\u21ff]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
          if (!rx.test(text)) continue;

          const href = el instanceof HTMLAnchorElement ? el.href : el.getAttribute('href') || '';
          el.setAttribute('data-bot-apply', '1');
          return { text, href };
        }
        return null;
      })
      .catch(() => null);

    if (matchedViaEval) {
      return {
        locator: page.locator('[data-bot-apply="1"]').first(),
        text: matchedViaEval.text,
        href: matchedViaEval.href,
      };
    }

    if (Date.now() + 300 > deadline) break;
    await page.waitForTimeout(300);
  }

  return null;
}

async function resolveRedirectedTabUrl(tab: Page): Promise<string> {
  await tab.waitForLoadState('domcontentloaded', { timeout: 20000 }).catch(() => {});
  const deadline = Date.now() + 8000;

  while (Date.now() < deadline) {
    const current = tab.url();
    const unwrapped = unwrapExternalApplyHref(current);
    if (unwrapped && !unwrapped.toLowerCase().includes('linkedin.com/jobs/externalapply')) {
      return unwrapped;
    }
    if (current && current !== 'about:blank' && !current.toLowerCase().includes('linkedin.com')) {
      return current;
    }

    // Handle LinkedIn "You are leaving LinkedIn" interstitial if present inside new tab
    if (current.toLowerCase().includes('linkedin.com')) {
      const extLink = tab
        .locator('a[href^="http"]:not([href*="linkedin.com"]):visible, button:has-text("Continue"):visible')
        .first();
      if ((await extLink.count().catch(() => 0)) > 0) {
        const href = (await extLink.getAttribute('href').catch(() => '')) || '';
        if (href && !href.toLowerCase().includes('linkedin.com')) {
          return href;
        }
      }
    }

    await tab.waitForTimeout(350);
  }

  const finalUrl = tab.url();
  return unwrapExternalApplyHref(finalUrl) || finalUrl;
}

async function dispatchExternalAtsUrl(
  externalUrl: string,
  options: {
    job: JobRecord;
    instructions: string;
    resumePdfPath?: string;
    coverLetterPdfPath?: string;
    autoSubmit: boolean;
  }
): Promise<{ log: ApplicationLog; missingQuestions: MissingQuestion[] }> {
  const cleanUrl = unwrapExternalApplyHref(externalUrl) || externalUrl;
  const detected = detectApplyStrategy(cleanUrl);
  const patchedJob: JobRecord = {
    ...options.job,
    applyUrl: detected.resolvedApplyUrl,
    applyStrategy: detected.strategy,
  };

  try {
    updateJob(options.job.id, {
      applyUrl: detected.resolvedApplyUrl,
      applyStrategy: detected.strategy,
    });
  } catch {
    // Ignore DB update error in stateless unit tests
  }

  switch (detected.strategy) {
    case 'greenhouse':
      return applyWithGreenhouse({ ...options, job: patchedJob });
    case 'lever':
      return applyWithLever({ ...options, job: patchedJob });
    case 'ashby':
      return applyWithAshby({ ...options, job: patchedJob });
    case 'smartrecruiters':
    case 'workable':
      return applyWithSmartRecruitersOrWorkable({ ...options, job: patchedJob }, detected.strategy);
    default:
      return fillWebsiteFormWithResult({
        url: detected.resolvedApplyUrl,
        instructions: options.instructions,
        resumePdfPath: options.resumePdfPath,
        coverLetterPdfPath: options.coverLetterPdfPath,
        coverLetter: options.job.tailoredCoverLetter,
        autoSubmit: options.autoSubmit,
        jobId: options.job.id,
        language: options.job.language,
        isInternational: options.job.isInternational,
        jobContext: {
          title: options.job.title,
          company: options.job.company,
          location: options.job.location,
        },
      });
  }
}

export async function applyToLinkedInJobWithResult(options: {
  job: JobRecord;
  instructions: string;
  resumePdfPath?: string;
  coverLetterPdfPath?: string;
  autoSubmit: boolean;
}): Promise<{ log: ApplicationLog; missingQuestions: MissingQuestion[] }> {
  const targetUrl = normalizeLinkedInJobUrl(options.job.url);
  const context = await getPersistentBrowser();
  const page = await newConfiguredPage(context, { language: options.job.language });
  const stepsLog: string[] = [`LinkedIn applier -> ${targetUrl}`];

  try {
    try {
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 35000 });
    } catch (navErr) {
      const msg = navErr instanceof Error ? navErr.message : String(navErr);
      if (/ERR_TOO_MANY_REDIRECTS/i.test(msg)) {
        await context.clearCookies({ domain: /linkedin\.com$/ }).catch(() => {});
        stepsLog.push('Cleared expired LinkedIn session cookies after redirect loop');
        return {
          missingQuestions: [],
          log: addApplicationLog({
            jobId: options.job.id,
            targetUrl,
            status: 'needs_attention',
            filledFields: {},
            beforeScreenshot: '',
            afterScreenshot: '',
            notes:
              'Your LinkedIn session cookie (li_at) expired and caused a redirect loop. Stale cookies were cleared automatically — paste a fresh li_at cookie in Settings & Mistral -> LinkedIn Session, then retry.',
            strategy: 'linkedin_easy_apply',
            stepsLog,
          }),
        };
      }
      throw navErr;
    }

    await page.waitForTimeout(2200);
    await dismissCookieBanners(page);

    const gate = await detectAuthOrCaptchaGate(page);
    if (gate.blocked) {
      const beforeShot = await takeAuditScreenshot(page, 'linkedin-blocked');
      stepsLog.push(`Gate blocked: ${gate.reason}`);
      return {
        missingQuestions: [],
        log: addApplicationLog({
          jobId: options.job.id,
          targetUrl,
          status: 'needs_attention',
          filledFields: {},
          beforeScreenshot: beforeShot,
          afterScreenshot: '',
          notes: gate.reason,
          strategy: 'linkedin_easy_apply',
          stepsLog,
        }),
      };
    }

    if (await detectLinkedInGuestWall(page)) {
      const html = await page.content().catch(() => '');
      const applyCodeMatch = html.match(/id="applyUrl"[^>]*><!--\s*"([^"]+)"\s*-->/i);
      const guestExternalUrl = applyCodeMatch?.[1] ? unwrapExternalApplyHref(applyCodeMatch[1]) : '';
      if (guestExternalUrl && !guestExternalUrl.toLowerCase().includes('linkedin.com')) {
        stepsLog.push(`Extracted external Apply URL from LinkedIn guest page -> ${guestExternalUrl}`);
        return dispatchExternalAtsUrl(guestExternalUrl, options);
      }

      const guestShot = await takeAuditScreenshot(page, 'linkedin-guest-wall');
      stepsLog.push('LinkedIn showed logged-out guest sign-in wall');
      return {
        missingQuestions: [],
        log: addApplicationLog({
          jobId: options.job.id,
          targetUrl,
          status: 'needs_attention',
          filledFields: {},
          beforeScreenshot: guestShot,
          afterScreenshot: '',
          notes:
            'LinkedIn session is logged out (guest sign-in wall shown). Paste a fresh li_at cookie in Settings & Mistral -> LinkedIn Session, then retry.',
          strategy: 'linkedin_easy_apply',
          stepsLog,
        }),
      };
    }

    const beforeScreenshot = await takeAuditScreenshot(page, 'linkedin-before');
    const found = await findLinkedInApplyButton(page, 7000);

    if (!found) {
      return {
        missingQuestions: [],
        log: addApplicationLog({
          jobId: options.job.id,
          targetUrl,
          status: 'needs_attention',
          filledFields: {},
          beforeScreenshot,
          afterScreenshot: '',
          notes: 'No Apply button found on LinkedIn page (session may have expired or applications closed).',
          strategy: 'linkedin_easy_apply',
          stepsLog,
        }),
      };
    }

    const directExternalHref = unwrapExternalApplyHref(found.href);
    stepsLog.push(
      `Found Apply control "${found.text}"${directExternalHref ? ` (href -> ${directExternalHref})` : ''}`
    );

    let newTab: Page | null = null;
    let clickedApply = false;
    for (let attempt = 0; attempt < 2; attempt++) {
      const newPagePromise = context.waitForEvent('page', { timeout: 8000 }).catch(() => null);
      try {
        await found.locator.scrollIntoViewIfNeeded().catch(() => {});
        await found.locator.click({ timeout: 5000 });
        clickedApply = true;
        newTab = await newPagePromise;
        break;
      } catch {
        const dismissBtn = page
          .locator('.modal__dismiss:visible, button[aria-label="Dismiss"]:visible, [data-tracking-control-name*="modal_dismiss"]:visible')
          .first();
        if (attempt === 0 && (await dismissBtn.count().catch(() => 0)) > 0) {
          await dismissBtn.click({ timeout: 1500 }).catch(() => {});
          await page.waitForTimeout(400);
          continue;
        }
        break;
      }
    }

    if (!clickedApply) {
      if (directExternalHref) {
        stepsLog.push(`Apply button intercepted; using direct external href -> ${directExternalHref}`);
        return dispatchExternalAtsUrl(directExternalHref, options);
      }
      const blockedByAuth = (await detectLinkedInGuestWall(page)) || (await detectLinkedInSignInModal(page));
      const clickShot = await takeAuditScreenshot(page, 'linkedin-click-blocked');
      stepsLog.push('Apply button click was intercepted by a page overlay/modal');
      return {
        missingQuestions: [],
        log: addApplicationLog({
          jobId: options.job.id,
          targetUrl,
          status: 'needs_attention',
          filledFields: {},
          beforeScreenshot,
          afterScreenshot: clickShot,
          notes: blockedByAuth
            ? 'LinkedIn session is logged out (sign-in modal blocked Apply). Paste a fresh li_at cookie in Settings & Mistral -> LinkedIn Session, then retry.'
            : 'LinkedIn overlay blocked the Apply button. Check screenshot or apply manually in browser.',
          strategy: 'linkedin_easy_apply',
          stepsLog,
        }),
      };
    }

    if (newTab) {
      const externalUrl = await resolveRedirectedTabUrl(newTab);
      await newTab.close().catch(() => {});
      stepsLog.push(`LinkedIn opened external tab -> ${externalUrl}`);
      return dispatchExternalAtsUrl(externalUrl, options);
    }

    await page.waitForTimeout(1800);

    if (!page.url().includes('linkedin.com/jobs')) {
      const externalUrl = unwrapExternalApplyHref(page.url()) || page.url();
      stepsLog.push(`LinkedIn redirected same tab -> ${externalUrl}`);
      return dispatchExternalAtsUrl(externalUrl, options);
    }

    if (await detectLinkedInSignInModal(page)) {
      const authShot = await takeAuditScreenshot(page, 'linkedin-signin-modal');
      stepsLog.push('LinkedIn prompted for Sign In modal after clicking Apply');
      return {
        missingQuestions: [],
        log: addApplicationLog({
          jobId: options.job.id,
          targetUrl,
          status: 'needs_attention',
          filledFields: {},
          beforeScreenshot,
          afterScreenshot: authShot,
          notes:
            'LinkedIn asked to Sign In after clicking Apply. Paste a fresh li_at cookie in Settings & Mistral -> LinkedIn Session, then retry.',
          strategy: 'linkedin_easy_apply',
          stepsLog,
        }),
      };
    }

    // Check if an external-redirect interstitial dialog opened without form inputs
    const initialModalScope = await resolveEasyApplyModalScope(page);
    if (initialModalScope) {
      const interstitialTarget = await page
        .evaluate((scopeSel) => {
          const dialog = document.querySelector(scopeSel);
          if (!dialog) return '';
          const formControls = dialog.querySelectorAll('input, textarea, select').length;
          if (formControls > 0) return '';
          const links = Array.from(dialog.querySelectorAll<HTMLAnchorElement>('a[href^="http"]'));
          const ext = links.find((a) => !a.href.toLowerCase().includes('linkedin.com'));
          return ext?.href || '';
        }, initialModalScope)
        .catch(() => '');

      if (interstitialTarget) {
        stepsLog.push(`Followed LinkedIn interstitial dialog link -> ${interstitialTarget}`);
        return dispatchExternalAtsUrl(interstitialTarget, options);
      }

      const continueBtn = page
        .locator(initialModalScope)
        .first()
        .locator('button:has-text("Continue"):visible, a:has-text("Continue"):visible, button:has-text("Devam"):visible')
        .first();
      const hasFormInDialog =
        (await page
          .locator(initialModalScope)
          .first()
          .locator('input, textarea, select')
          .count()
          .catch(() => 0)) > 0;
      if (!hasFormInDialog && (await continueBtn.count().catch(() => 0)) > 0) {
        const subTabPromise = context.waitForEvent('page', { timeout: 6000 }).catch(() => null);
        await continueBtn.click().catch(() => {});
        const subTab = await subTabPromise;
        if (subTab) {
          const extUrl = await resolveRedirectedTabUrl(subTab);
          await subTab.close().catch(() => {});
          stepsLog.push(`LinkedIn interstitial Continue opened -> ${extUrl}`);
          return dispatchExternalAtsUrl(extUrl, options);
        }
        await page.waitForTimeout(1500);
        if (!page.url().includes('linkedin.com/jobs')) {
          const extUrl = unwrapExternalApplyHref(page.url()) || page.url();
          stepsLog.push(`LinkedIn interstitial navigated -> ${extUrl}`);
          return dispatchExternalAtsUrl(extUrl, options);
        }
      }
    } else if (directExternalHref) {
      stepsLog.push(`Fallback to direct external Apply href -> ${directExternalHref}`);
      return dispatchExternalAtsUrl(directExternalHref, options);
    }

    // LinkedIn Easy Apply modal loop (strictly scoped to prioritized modal!)
    const allFilled: Record<string, string> = {};
    const missingMap = new Map<string, MissingQuestion>();
    let submitted = false;
    let reachedSubmit = false;

    for (let step = 0; step < 8; step++) {
      if (await detectLinkedInSignInModal(page)) {
        stepsLog.push('Sign-in modal appeared inside Easy Apply flow');
        missingMap.set('auth', {
          label: 'LinkedIn Session',
          reason: 'LinkedIn requested login. Paste a fresh li_at cookie in Settings & Mistral -> LinkedIn Session.',
        });
        break;
      }

      const scope = await resolveEasyApplyModalScope(page);
      const actionRoot = scope ? page.locator(scope).first() : page;

      const extracted = await extractRichFormFields(page.mainFrame(), scope);
      const modalFields = extracted.fields.filter(
        (f) => f.key !== 'language-selector' && !f.label.toLowerCase().includes('select language')
      );

      if (modalFields.length > 0) {
        const planned = await planRemainingFieldsWithAi({
          pageTitle: extracted.pageTitle,
          pageTextSnippet: extracted.pageTextSnippet,
          fields: modalFields,
          instructions: options.instructions,
          coverLetter: options.job.tailoredCoverLetter,
          isInternational: options.job.isInternational,
          skipAlreadyFilled: true,
          jobContext: {
            title: options.job.title,
            company: options.job.company,
            location: options.job.location,
          },
        });

        for (const mq of planned.unansweredRequired) {
          missingMap.set(mq.label.toLowerCase(), mq);
        }

        const stepFilled = await applyFieldValues(page.mainFrame(), modalFields, planned.values, {
          resumePdfPath: options.resumePdfPath,
          coverLetterPdfPath: options.coverLetterPdfPath,
          overwriteExisting: false,
        });
        Object.assign(allFilled, stepFilled);
        stepsLog.push(`Easy Apply step ${step + 1}: filled ${Object.keys(stepFilled).length} field(s)`);
      }

      if (missingMap.size > 0) {
        stepsLog.push(`Paused: missing ${missingMap.size} required answer(s)`);
        break;
      }

      const submitBtn = await findFirstVisibleActionButton(actionRoot, EASY_APPLY_SUBMIT_SELECTORS, false);
      if (submitBtn) {
        reachedSubmit = true;
        if (options.autoSubmit) {
          const preUrl = page.url();
          await submitBtn.click();
          stepsLog.push(`Step ${step + 1}: clicked Submit application`);
          await page.waitForTimeout(2200);
          const confirm = await detectSubmissionSuccess(page, preUrl);
          const errors = await detectValidationErrors(page.mainFrame());
          if (confirm.submitted || errors.length === 0) {
            submitted = true;
          } else {
            stepsLog.push(`Submit validation errors: ${errors.join(' | ')}`);
            missingMap.set('validation', {
              label: errors[0],
              reason: 'LinkedIn Easy Apply validation error prevented submission.',
            });
          }
        } else {
          stepsLog.push(`Step ${step + 1}: reached Submit button (dry run)`);
        }
        break;
      }

      const nextBtn = await findFirstVisibleActionButton(actionRoot, EASY_APPLY_NEXT_SELECTORS, true);
      if (nextBtn) {
        await nextBtn.click();
        stepsLog.push(`Step ${step + 1}: clicked Next/Review`);
        await page.waitForTimeout(1400);

        const errors = await detectValidationErrors(page.mainFrame());
        if (errors.length > 0) {
          stepsLog.push(`Easy Apply validation error: ${errors.join(' | ')}`);
          const retryExtracted = await extractRichFormFields(page.mainFrame(), scope);
          const retryPlanned = await planRemainingFieldsWithAi({
            pageTitle: retryExtracted.pageTitle,
            pageTextSnippet: `${retryExtracted.pageTextSnippet}\nValidation Errors: ${errors.join('; ')}`,
            fields: retryExtracted.fields,
            instructions: `${options.instructions}\nFix validation errors: ${errors.join('; ')}`,
            coverLetter: options.job.tailoredCoverLetter,
            isInternational: options.job.isInternational,
            skipAlreadyFilled: false,
            jobContext: {
              title: options.job.title,
              company: options.job.company,
              location: options.job.location,
            },
          });
          for (const mq of retryPlanned.unansweredRequired) {
            missingMap.set(mq.label.toLowerCase(), mq);
          }
          await applyFieldValues(page.mainFrame(), retryExtracted.fields, retryPlanned.values, {
            resumePdfPath: options.resumePdfPath,
            coverLetterPdfPath: options.coverLetterPdfPath,
            overwriteExisting: true,
          });
          const retryNextBtn = await findFirstVisibleActionButton(actionRoot, EASY_APPLY_NEXT_SELECTORS, true);
          if (retryNextBtn) {
            await retryNextBtn.click().catch(() => {});
          }
          await page.waitForTimeout(1200);
          const postRetryErrors = await detectValidationErrors(page.mainFrame());
          if (postRetryErrors.length > 0) {
            missingMap.set('validation', {
              label: postRetryErrors[0],
              reason: 'LinkedIn Easy Apply validation error could not be resolved automatically.',
            });
            break;
          }
        }
      } else {
        break;
      }
    }

    const missingQuestions = Array.from(missingMap.values());
    const afterScreenshot = await takeAuditScreenshot(page, 'linkedin-after');
    const status: ApplicationLog['status'] =
      missingQuestions.length > 0
        ? 'needs_attention'
        : submitted
          ? 'success'
          : reachedSubmit || Object.keys(allFilled).length > 0
            ? 'draft'
            : 'needs_attention';

    return {
      missingQuestions,
      log: addApplicationLog({
        jobId: options.job.id,
        targetUrl,
        status,
        filledFields: allFilled,
        beforeScreenshot,
        afterScreenshot,
        notes:
          missingQuestions.length > 0
            ? `LinkedIn Easy Apply paused: ${missingQuestions.map((m) => m.label).join('; ')}`
            : submitted
              ? `LinkedIn Easy Apply submitted (${Object.keys(allFilled).length} fields).`
              : reachedSubmit
                ? `LinkedIn Easy Apply ready at Submit (dry run, ${Object.keys(allFilled).length} new fields filled).`
                : `LinkedIn Easy Apply paused/draft (${Object.keys(allFilled).length} fields filled).`,
        strategy: 'linkedin_easy_apply',
        stepsLog,
      }),
    };
  } finally {
    await page.close();
  }
}

export async function applyToLinkedInJob(options: {
  job: JobRecord;
  instructions: string;
  resumePdfPath?: string;
  coverLetterPdfPath?: string;
  autoSubmit: boolean;
}): Promise<ApplicationLog> {
  const { log } = await applyToLinkedInJobWithResult(options);
  return log;
}
