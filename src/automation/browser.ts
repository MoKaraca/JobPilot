import path from 'path';
import { Browser, BrowserContext, chromium, Cookie, Page } from 'playwright';
import { config } from '../config.js';

let sharedContext: BrowserContext | null = null;
let contextLaunchPromise: Promise<BrowserContext> | null = null;
let activePageCount = 0;
let idleReapTimer: ReturnType<typeof setTimeout> | null = null;

const IDLE_BROWSER_REAP_MS = 90_000;
const MAX_CONCURRENT_SCRAPER_PAGES = 2;
let activeScraperSlots = 0;
const scraperWaitQueue: Array<() => void> = [];

export const CHROME_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const CHROMIUM_ARGS = [
  '--no-sandbox',
  '--disable-setuid-sandbox',
  '--disable-dev-shm-usage',
  '--disable-gpu',
  '--disable-blink-features=AutomationControlled',
  '--js-flags=--max-old-space-size=256',
];

function cancelIdleBrowserReap(): void {
  if (idleReapTimer) {
    clearTimeout(idleReapTimer);
    idleReapTimer = null;
  }
}

function scheduleIdleBrowserReap(): void {
  cancelIdleBrowserReap();
  if (activePageCount > 0 || !sharedContext) return;
  idleReapTimer = setTimeout(() => {
    idleReapTimer = null;
    if (activePageCount <= 0 && sharedContext) {
      closePersistentBrowser().catch(() => {});
    }
  }, IDLE_BROWSER_REAP_MS);
  idleReapTimer.unref?.();
}

function acquireScraperSlot(): Promise<void> {
  if (activeScraperSlots < MAX_CONCURRENT_SCRAPER_PAGES) {
    activeScraperSlots++;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    scraperWaitQueue.push(() => {
      activeScraperSlots++;
      resolve();
    });
  });
}

function releaseScraperSlot(): void {
  activeScraperSlots = Math.max(0, activeScraperSlots - 1);
  const next = scraperWaitQueue.shift();
  if (next) next();
}

export async function launchHeadlessChromium(headless = true): Promise<Browser> {
  const attempts: Array<{ channel?: 'chrome' | 'msedge' }> = [
    {},
    { channel: 'chrome' },
    { channel: 'msedge' },
  ];
  let lastErr: unknown = null;
  for (const opts of attempts) {
    try {
      return await chromium.launch({
        headless,
        args: CHROMIUM_ARGS,
        ...(opts.channel ? { channel: opts.channel } : {}),
      });
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

export async function getPersistentBrowser(): Promise<BrowserContext> {
  cancelIdleBrowserReap();
  if (sharedContext) return sharedContext;
  if (contextLaunchPromise) return contextLaunchPromise;

  contextLaunchPromise = (async () => {
    const attempts: Array<{ channel?: 'chrome' | 'msedge' }> = [
      {},
      { channel: 'chrome' },
      { channel: 'msedge' },
    ];
    let lastErr: unknown = null;

    for (const opts of attempts) {
      try {
        const ctx = await chromium.launchPersistentContext(config.browserProfileDir, {
          headless: config.headless,
          ignoreHTTPSErrors: true,
          locale: 'en-US',
          userAgent: CHROME_USER_AGENT,
          viewport: { width: 1366, height: 860 },
          args: CHROMIUM_ARGS,
          ...(opts.channel ? { channel: opts.channel } : {}),
        });
        ctx.on('close', () => {
          if (sharedContext === ctx) {
            sharedContext = null;
          }
          activePageCount = 0;
          cancelIdleBrowserReap();
        });
        sharedContext = ctx;
        return ctx;
      } catch (err) {
        lastErr = err;
      }
    }

    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  })();

  try {
    return await contextLaunchPromise;
  } finally {
    contextLaunchPromise = null;
  }
}

function trackManagedPage(page: Page): void {
  cancelIdleBrowserReap();
  activePageCount++;
  let closed = false;
  page.once('close', () => {
    if (closed) return;
    closed = true;
    activePageCount = Math.max(0, activePageCount - 1);
    scheduleIdleBrowserReap();
  });
}

export async function newConfiguredPage(
  context: BrowserContext,
  options?: { language?: 'tr' | 'en' }
): Promise<Page> {
  const page = await context.newPage();
  trackManagedPage(page);
  const acceptLang =
    options?.language === 'tr'
      ? 'tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7'
      : 'en-US,en;q=0.9,tr;q=0.7';
  await page.setExtraHTTPHeaders({ 'Accept-Language': acceptLang }).catch(() => {});
  return page;
}

export async function openScraperPage(options?: {
  language?: 'tr' | 'en';
}): Promise<{ page: Page; release: () => Promise<void> }> {
  await acquireScraperSlot();
  try {
    const context = await getPersistentBrowser();
    const page = await newConfiguredPage(context, options);
    // Block heavy images, fonts, and media during DOM scraping to save RAM on TrueNAS
    await page
      .route('**/*', (route) => {
        const resourceType = route.request().resourceType();
        if (resourceType === 'image' || resourceType === 'media' || resourceType === 'font') {
          route.abort().catch(() => {});
        } else {
          route.continue().catch(() => {});
        }
      })
      .catch(() => {});

    let released = false;
    return {
      page,
      release: async () => {
        if (released) return;
        released = true;
        try {
          await page.close().catch(() => {});
        } finally {
          releaseScraperSlot();
          scheduleIdleBrowserReap();
        }
      },
    };
  } catch (err) {
    releaseScraperSlot();
    scheduleIdleBrowserReap();
    throw err;
  }
}

export async function closePersistentBrowser(): Promise<void> {
  cancelIdleBrowserReap();
  if (sharedContext) {
    const ctx = sharedContext;
    sharedContext = null;
    activePageCount = 0;
    await ctx.close().catch(() => {});
  }
}

export async function importBrowserCookies(cookies: Cookie[]): Promise<number> {
  const context = await getPersistentBrowser();
  await context.addCookies(cookies);
  scheduleIdleBrowserReap();
  return cookies.length;
}

export async function takeAuditScreenshot(page: Page, prefix: string): Promise<string> {
  const filename = `${prefix}-${Date.now()}.png`.replace(/[^a-zA-Z0-9_.-]/g, '_');
  const fullPath = path.join(config.screenshotDir, filename);
  await page.screenshot({ path: fullPath, fullPage: false });
  return filename;
}

export async function dismissCookieBanners(page: Page): Promise<boolean> {
  const selectors = [
    '#onetrust-accept-btn-handler',
    'button#onetrust-accept-btn-handler',
    '[data-testid="uc-accept-all-button"]',
    '#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll',
    'button:has-text("Accept All")',
    'button:has-text("Accept all cookies")',
    'button:has-text("Allow all")',
    'button:has-text("Tümünü Kabul Et")',
    'button:has-text("Kabul Et")',
  ];

  for (const sel of selectors) {
    try {
      const btn = page.locator(sel).first();
      if ((await btn.count()) > 0 && (await btn.isVisible())) {
        await btn.click({ timeout: 500 });
        await page.waitForTimeout(250);
        return true;
      }
    } catch {
      // Ignore transient cookie overlay errors
    }
  }
  return false;
}

export async function detectAuthOrCaptchaGate(page: Page): Promise<{
  blocked: boolean;
  reason: string;
}> {
  const info = await page.evaluate(() => {
    const title = (document.title || '').toLowerCase();
    const text = (document.body?.innerText || '').toLowerCase();
    const url = location.href.toLowerCase();
    const captchaEls = Array.from(
      document.querySelectorAll<HTMLElement>(
        'iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"], .g-recaptcha, .h-captcha, #cf-turnstile'
      )
    );
    const hasVisibleCaptcha = captchaEls.some((el) => {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 120 && rect.height > 50;
    });

    const isCloudflareChallenge =
      title.includes('just a moment') ||
      text.includes('verify you are human') ||
      text.includes('checking your browser before accessing');

    const passwordInputs = Array.from(
      document.querySelectorAll<HTMLInputElement>('input[type="password"]')
    ).filter((el) => {
      const style = window.getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
    });

    const hasApplicationFields =
      document.querySelectorAll('input[type="file"], textarea').length > 0 ||
      document.querySelectorAll('input[type="text"], input[type="email"]').length >= 3;

    return {
      text: text.slice(0, 3500),
      url,
      hasVisibleCaptcha,
      isCloudflareChallenge,
      hasVisiblePassword: passwordInputs.length > 0,
      hasApplicationFields,
    };
  });

  if (info.hasVisibleCaptcha || info.isCloudflareChallenge) {
    return {
      blocked: true,
      reason: 'CAPTCHA / anti-bot challenge detected on page. Please complete it manually.',
    };
  }

  const twoFaKeywords = [
    'two-factor',
    '2fa',
    'doğrulama kodu',
    'verification code',
    'tek kullanımlık',
    'security verification',
  ];
  if (twoFaKeywords.some((kw) => info.text.includes(kw)) && info.url.includes('linkedin.com/checkpoint')) {
    return {
      blocked: true,
      reason: 'Two-factor / security verification prompt detected. Manual confirmation required.',
    };
  }
  if (
    twoFaKeywords.some((kw) => info.text.includes(kw)) &&
    !info.hasApplicationFields
  ) {
    return {
      blocked: true,
      reason: 'Two-factor / verification code prompt detected. Manual confirmation required.',
    };
  }

  const isAuthUrl =
    info.url.includes('linkedin.com/login') ||
    info.url.includes('linkedin.com/authwall') ||
    info.url.includes('linkedin.com/signup') ||
    info.url.includes('linkedin.com/uas/login') ||
    /\/(login|signin|sign-in)\b/.test(info.url);

  if (isAuthUrl || (info.hasVisiblePassword && !info.hasApplicationFields)) {
    return {
      blocked: true,
      reason:
        'Login required on this site. Import your browser session cookie (or apply manually in browser).',
    };
  }

  return { blocked: false, reason: '' };
}
