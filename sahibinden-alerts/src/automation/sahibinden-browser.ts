import path from 'path';
import { BrowserContext, chromium, Cookie, Page } from 'playwright';
import { config } from '../config.js';
import {
  createFavoriteSearch,
  deleteFavoriteSearch,
  findFavoriteSearchByExternalOrUrlOrName,
  getSettings,
  listFavoriteSearches,
  updateFavoriteSearch,
  updateSettings,
} from '../db/database.js';
import { escapeHtml, sendSystemTelegramNotification } from '../services/telegram.js';
import { normalizeListingUrl, normalizeSahibindenUrl } from '../services/url-utils.js';
import type { FavoriteSearch, ScrapedListingInput, SessionStatus } from '../types.js';

let sharedContext: BrowserContext | null = null;

export const CHROME_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export async function getSahibindenBrowser(): Promise<BrowserContext> {
  if (sharedContext) return sharedContext;

  sharedContext = await chromium.launchPersistentContext(config.browserProfileDir, {
    headless: config.headless,
    locale: 'tr-TR',
    timezoneId: 'Europe/Istanbul',
    userAgent: CHROME_USER_AGENT,
    viewport: { width: 1366, height: 860 },
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-blink-features=AutomationControlled',
    ],
  });

  sharedContext.on('close', () => {
    sharedContext = null;
  });

  return sharedContext;
}

export async function closeSahibindenBrowser(): Promise<void> {
  if (sharedContext) {
    await sharedContext.close();
    sharedContext = null;
  }
}

export async function takeAuditScreenshot(page: Page, prefix: string): Promise<string> {
  const filename = `${prefix}-${Date.now()}.png`.replace(/[^a-zA-Z0-9_.-]/g, '_');
  const fullPath = path.join(config.screenshotDir, filename);
  await page.screenshot({ path: fullPath, fullPage: false }).catch(() => {});
  return filename;
}

/**
 * Normalizes cookie objects from browser extensions (Cookie-Editor, EditThisCookie, Playwright)
 * into valid Playwright Cookie records.
 */
export function normalizeIncomingCookies(rawCookies: unknown[]): Cookie[] {
  const normalized: Cookie[] = [];
  for (const item of rawCookies) {
    if (!item || typeof item !== 'object') continue;
    const c = item as Record<string, unknown>;
    const name = typeof c.name === 'string' ? c.name.trim() : '';
    const value = typeof c.value === 'string' ? c.value : String(c.value ?? '');
    if (!name) continue;

    let sameSite: 'Strict' | 'Lax' | 'None' = 'Lax';
    const rawSameSite = String(c.sameSite || '').toLowerCase();
    if (rawSameSite === 'strict') sameSite = 'Strict';
    else if (rawSameSite === 'no_restriction' || rawSameSite === 'none') sameSite = 'None';
    else sameSite = 'Lax';

    const expiresRaw = Number(c.expires ?? c.expirationDate);
    const expires =
      Number.isFinite(expiresRaw) && expiresRaw > 0 ? Math.floor(expiresRaw) : undefined;

    const domain =
      typeof c.domain === 'string' && c.domain.trim()
        ? c.domain.trim()
        : '.sahibinden.com';

    const cookie: Cookie = {
      name,
      value,
      domain,
      path: typeof c.path === 'string' && c.path.trim() ? c.path.trim() : '/',
      httpOnly: Boolean(c.httpOnly),
      secure: sameSite === 'None' ? true : Boolean(c.secure ?? true),
      sameSite,
      expires: expires ?? -1,
    };

    normalized.push(cookie);
  }
  return normalized;
}

export async function importCookiesToSahibinden(rawCookies: unknown[]): Promise<number> {
  const cookies = normalizeIncomingCookies(rawCookies);
  if (cookies.length === 0) return 0;

  const context = await getSahibindenBrowser();
  await context.addCookies(cookies);

  updateSettings({
    sessionStatus: 'unknown',
    sessionMessage: `${cookies.length} cookies imported. Will be verified on next scan.`,
  });

  return cookies.length;
}

async function setSessionStatusAndNotifyIfChanged(
  status: SessionStatus,
  message: string
): Promise<void> {
  const prev = getSettings();
  const changedToBlocked =
    prev.sessionStatus !== status &&
    (status === 'captcha_blocked' || status === 'login_required');

  updateSettings({
    sessionStatus: status,
    sessionMessage: message,
  });

  if (changedToBlocked) {
    const label =
      status === 'login_required'
        ? 'Sahibinden Session Expired (Login Required)'
        : 'Sahibinden Verification / CAPTCHA Detected';
    await sendSystemTelegramNotification({
      alertType: 'system',
      title: label,
      html: [
        `⚠️ <b>${escapeHtml(label)}</b>`,
        '',
        escapeHtml(message),
        '',
        'Solution: Use the Chrome Userscript bridge on sahibinden.com or import fresh cookies in the Web UI.',
      ].join('\n'),
      plainMessage: message,
    });
  }
}

export async function detectSahibindenGate(page: Page): Promise<{
  blocked: boolean;
  status: SessionStatus;
  reason: string;
}> {
  const info = await page.evaluate(() => {
    const title = (document.title || '').toLowerCase();
    const text = (document.body?.innerText || '').toLowerCase().slice(0, 4000);
    const url = location.href.toLowerCase();

    const captchaEls = Array.from(
      document.querySelectorAll<HTMLElement>(
        'iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"], iframe[src*="challenges.cloudflare"], .g-recaptcha, .h-captcha, #cf-turnstile'
      )
    );
    const hasVisibleCaptcha = captchaEls.some((el) => {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 90 && rect.height > 40;
    });

    const hasLoginForm = Boolean(
      document.querySelector('input[type="password"], #loginForm, form[action*="giris"]')
    );

    return { title, text, url, hasVisibleCaptcha, hasLoginForm };
  });

  if (
    info.url.includes('secure.sahibinden.com/giris') ||
    info.url.includes('/giris') ||
    info.hasLoginForm
  ) {
    return {
      blocked: true,
      status: 'login_required',
      reason: 'Sahibinden login screen detected. Please import updated cookies or use Chrome Userscript.',
    };
  }

  const cfMarkers = [
    'just a moment',
    'checking your browser',
    'attention required',
    'olağandışı erişim',
    'güvenlik doğrulaması',
    'robot olmadığınızı',
    'verify you are human',
    'access denied',
  ];

  if (
    info.hasVisibleCaptcha ||
    cfMarkers.some((m) => info.title.includes(m) || info.text.includes(m))
  ) {
    return {
      blocked: true,
      status: 'captcha_blocked',
      reason:
        'Cloudflare / CAPTCHA challenge detected. Background scanning is paused; please use the Chrome Userscript bridge.',
    };
  }

  return { blocked: false, status: 'ok', reason: '' };
}

export interface SyncedFavoriteItem {
  externalId: string | null;
  name: string;
  url: string;
  category: string;
}

export async function syncFavoriteSearchesFromSahibinden(options?: {
  silentOnAuth?: boolean;
}): Promise<{
  ok: boolean;
  blockedStatus?: SessionStatus;
  imported: number;
  updated: number;
  deleted: number;
  totalParsed: number;
  message: string;
}> {
  const context = await getSahibindenBrowser();
  const page = await context.newPage();

  try {
    await page.goto('https://banaozel.sahibinden.com/favori-aramalarim', {
      waitUntil: 'domcontentloaded',
      timeout: 35000,
    });
    await page.waitForTimeout(2500);

    const gate = await detectSahibindenGate(page);
    if (gate.blocked) {
      if (!(options?.silentOnAuth && gate.status === 'login_required')) {
        await takeAuditScreenshot(page, 'sync-blocked');
        await setSessionStatusAndNotifyIfChanged(gate.status, gate.reason);
      }
      return {
        ok: false,
        blockedStatus: gate.status,
        imported: 0,
        updated: 0,
        deleted: 0,
        totalParsed: 0,
        message: gate.reason,
      };
    }

    const parsedData = await page.evaluate(() => {
      const results: Array<{
        externalId: string | null;
        name: string;
        url: string;
        category: string;
      }> = [];
      let skippedInactive = 0;
      const seenKeys = new Set<string>();

      const isIgnoredHref = (href: string): boolean => {
        const lower = href.toLowerCase();
        return (
          !href ||
          lower.startsWith('javascript:') ||
          lower.startsWith('#') ||
          lower.includes('banaozel.sahibinden.com') ||
          lower.includes('yardim.sahibinden.com') ||
          lower.includes('/giris') ||
          lower.includes('/cikis') ||
          lower.includes('/kayit') ||
          lower.includes('/favori-ilanlar') ||
          lower.includes('/ilan/')
        );
      };

      const hasActiveAlertStatus = (itemText: string): boolean => {
        const lower = itemText.toLocaleLowerCase('tr-TR');
        if (
          lower.includes('kapalı') ||
          lower.includes('kapali') ||
          lower.includes('sona erdi') ||
          lower.includes('notifications off') ||
          lower.includes('alerts off') ||
          lower.includes('expired')
        ) {
          return false;
        }
        if (
          lower.includes('bildirim') ||
          lower.includes('notification') ||
          lower.includes('alert')
        ) {
          return (
            lower.includes('açık') ||
            lower.includes('acik') ||
            /\b(on|active|enabled)\b/.test(lower)
          );
        }
        return true;
      };

      const findSingleItemContainer = (anchor: HTMLAnchorElement): HTMLElement | null => {
        const explicitRow = anchor.closest<HTMLElement>(
          'li, tr, [data-id], [data-search-id], .favorite-search-item, .saved-search-item, .search-list-item, .favoriteSearchItem'
        );
        if (explicitRow && explicitRow.querySelectorAll('a[href*="/arama/"]').length === 1) {
          return explicitRow;
        }

        let curr: HTMLElement | null = anchor.parentElement;
        let best: HTMLElement | null = null;
        for (let depth = 0; depth < 6 && curr; depth++) {
          if (curr.tagName === 'MAIN' || curr.tagName === 'BODY') break;
          if (curr.querySelectorAll('a[href*="/arama/"]').length === 1) {
            best = curr;
            curr = curr.parentElement;
          } else {
            break;
          }
        }
        return best;
      };

      const extractTextLines = (rootNode: Node | null): string[] => {
        const lines: string[] = [];
        if (!rootNode) return lines;
        try {
          const walker = document.createTreeWalker(rootNode, NodeFilter.SHOW_TEXT);
          let node: Node | null;
          while ((node = walker.nextNode())) {
            const t = (node.nodeValue || '').replace(/\s+/g, ' ').trim();
            if (!t || /^[\ue000-\uf8ff\s.…]+$/.test(t)) continue;
            lines.push(t);
          }
        } catch {
          // ignore
        }
        return lines;
      };

      const queryAllAramaLinks = (startRoot: ParentNode): HTMLAnchorElement[] => {
        const found: HTMLAnchorElement[] = [];
        const visited = new Set<HTMLAnchorElement>();
        const walk = (node: ParentNode | null) => {
          if (!node || typeof node.querySelectorAll !== 'function') return;
          node.querySelectorAll<HTMLAnchorElement>('a[href*="/arama/"]').forEach((el) => {
            if (!visited.has(el)) {
              visited.add(el);
              found.push(el);
            }
          });
          node.querySelectorAll<HTMLElement>('*').forEach((el) => {
            if (el.shadowRoot) walk(el.shadowRoot);
          });
        };
        walk(startRoot);
        return found;
      };

      const extractCategoryFromContainer = (
        container: HTMLElement | null,
        name: string,
        rangeLines?: string[]
      ): string => {
        if (container) {
          const catEl = container.querySelector<HTMLElement>(
            '.category, .breadcrumb, small, .sub-title'
          );
          if (catEl?.innerText?.trim()) {
            return catEl.innerText.replace(/\s+/g, ' ').trim();
          }
        }
        const candidates = [
          ...(Array.isArray(rangeLines) ? rangeLines : []),
          ...(container ? extractTextLines(container) : []),
        ];
        for (const line of candidates) {
          const lower = line.toLowerCase();
          if (
            line === name ||
            lower.includes('bildirim') ||
            lower.includes('notification') ||
            line.length < 3 ||
            /^[\ue000-\uf8ff\s.…]+$/.test(line)
          ) {
            continue;
          }
          return line;
        }
        return '';
      };

      // Primary extraction: links pointing to /arama/ (including open shadow DOM & empty overlay links)
      const aramaLinks = queryAllAramaLinks(document);

      for (let i = 0; i < aramaLinks.length; i++) {
        const a = aramaLinks[i];
        const rawHref = a.getAttribute('href') || '';
        if (isIgnoredHref(rawHref)) continue;
        const absUrl = a.href || rawHref;
        if (!absUrl) continue;

        const container = findSingleItemContainer(a);
        let rangeLines: string[] = [];
        let rangeText = '';
        try {
          const range = document.createRange();
          range.setStartAfter(a);
          const nextLink = i + 1 < aramaLinks.length ? aramaLinks[i + 1] : null;
          if (nextLink && (!a.getRootNode || a.getRootNode() === nextLink.getRootNode())) {
            range.setEndBefore(nextLink);
          } else {
            const footer = document.querySelector('footer, [role="contentinfo"]');
            const endScope =
              container || a.closest('main, [role="main"], .content, #container') || document.body;
            if (
              footer &&
              endScope &&
              endScope.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_CONTAINED_BY
            ) {
              range.setEndBefore(footer);
            } else if (endScope) {
              range.setEndAfter(endScope);
            }
          }
          rangeLines = extractTextLines(range.cloneContents());
          rangeText =
            rangeLines.length > 0 ? rangeLines.join('\n') : (range.toString() || '').slice(0, 400);
        } catch {
          rangeLines = [];
          rangeText = '';
        }

        const containerLines = container ? extractTextLines(container) : [];
        let name = (
          a.innerText ||
          a.textContent ||
          a.getAttribute('title') ||
          a.getAttribute('aria-label') ||
          ''
        )
          .replace(/\s+/g, ' ')
          .trim();
        if (name.length < 2) {
          for (const candidateLine of [...rangeLines, ...containerLines]) {
            if (
              !candidateLine.toLocaleLowerCase('tr-TR').includes('bildirim') &&
              candidateLine.length >= 2
            ) {
              name = candidateLine;
              break;
            }
          }
        }
        if (name.length < 2) continue;

        const dedupKey = `${name.toLowerCase()}::${absUrl}`;
        if (seenKeys.has(dedupKey)) continue;
        seenKeys.add(dedupKey);

        const containerText =
          containerLines.length > 0 ? containerLines.join('\n') : container?.innerText || '';
        const itemContextText = `${containerText}\n${rangeText}`;
        if (!hasActiveAlertStatus(itemContextText)) {
          skippedInactive++;
          continue;
        }

        const category = extractCategoryFromContainer(container, name, rangeLines);
        const externalId =
          container?.getAttribute('data-id') ||
          container?.getAttribute('data-search-id') ||
          a.getAttribute('data-id') ||
          null;

        results.push({ externalId, name, url: absUrl, category });
      }

      // Secondary fallback: structured table/list rows if no /arama/ links matched at all
      if (results.length === 0 && skippedInactive === 0) {
        const rows = Array.from(
          document.querySelectorAll<HTMLElement>(
            'tr[data-id], .favorite-search-item, .saved-search-item, .search-list-item, .favoriteSearchItem, table tbody tr, ul.searchList li'
          )
        );

        for (const row of rows) {
          if (!hasActiveAlertStatus(row.innerText || '')) {
            skippedInactive++;
            continue;
          }
          const links = Array.from(row.querySelectorAll<HTMLAnchorElement>('a[href]'));
          const candidateLink = links.find((a) => {
            const href = a.getAttribute('href') || '';
            if (isIgnoredHref(href)) return false;
            const text = (a.innerText || a.textContent || '').trim();
            return text.length >= 2;
          });
          if (!candidateLink) continue;

          const rawHref = candidateLink.getAttribute('href') || '';
          const absUrl = candidateLink.href || rawHref;

          const titleEl =
            row.querySelector<HTMLElement>(
              '.search-name, .favorite-name, .searchTitle, h3, h4, strong'
            ) || candidateLink;

          const name = (titleEl.innerText || titleEl.textContent || '')
            .replace(/\s+/g, ' ')
            .trim();
          if (!name || name.length < 2) continue;

          const dedupKey = `${name.toLowerCase()}::${absUrl}`;
          if (seenKeys.has(dedupKey)) continue;
          seenKeys.add(dedupKey);

          const catEl = row.querySelector<HTMLElement>('.category, .breadcrumb, small, .sub-title');
          const category = (catEl?.innerText || '').replace(/\s+/g, ' ').trim();
          const externalId =
            row.getAttribute('data-id') ||
            row.getAttribute('data-search-id') ||
            candidateLink.getAttribute('data-id') ||
            null;

          results.push({ externalId, name, url: absUrl, category });
        }
      }

      return { results, skippedInactive };
    });

    const parsed = parsedData.results;
    const skippedInactive = parsedData.skippedInactive;

    await setSessionStatusAndNotifyIfChanged(
      'ok',
      `Sahibinden session active. ${parsed.length} active favorite searches synced (${skippedInactive} with alerts off skipped).`
    );

    const { imported, updated, deleted } = upsertSyncedFavoriteSearches(parsed, 'sahibinden_sync', {
      pruneMissing: parsed.length > 0,
    });
    updateSettings({ lastSyncAt: new Date().toISOString() });

    const deletedPart = deleted > 0 ? `, ${deleted} removed` : '';
    const skippedPart = skippedInactive > 0 ? `, ${skippedInactive} skipped (alerts off)` : '';
    return {
      ok: true,
      imported,
      updated,
      deleted,
      totalParsed: parsed.length,
      message:
        parsed.length > 0
          ? `${parsed.length} active searches synced (${imported} added, ${updated} updated${deletedPart}${skippedPart}).`
          : skippedInactive > 0
            ? `Accessed Sahibinden, found 0 active searches (${skippedInactive} had alerts turned off).`
            : 'Accessed page, but no favorite searches were found.',
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await takeAuditScreenshot(page, 'sync-error');
    return {
      ok: false,
      imported: 0,
      updated: 0,
      deleted: 0,
      totalParsed: 0,
      message: `Failed to sync favorite searches: ${msg}`,
    };
  } finally {
    await page.close().catch(() => {});
  }
}

export function upsertSyncedFavoriteSearches(
  items: SyncedFavoriteItem[],
  source: 'sahibinden_sync' | 'userscript',
  options?: { pruneMissing?: boolean }
): { imported: number; updated: number; deleted: number } {
  let imported = 0;
  let updated = 0;
  let deleted = 0;
  const seenSearchIds = new Set<number>();

  for (const item of items) {
    const normalizedUrl = normalizeSahibindenUrl(item.url);
    if (!normalizedUrl || !item.name.trim()) continue;

    const existing = findFavoriteSearchByExternalOrUrlOrName({
      externalId: item.externalId,
      url: normalizedUrl,
      name: item.name.trim(),
    });

    if (!existing) {
      const created = createFavoriteSearch({
        externalId: item.externalId,
        name: item.name.trim(),
        url: normalizedUrl,
        category: item.category || '',
        source,
        enabled: true,
      });
      seenSearchIds.add(created.id);
      imported++;
    } else {
      updateFavoriteSearch(existing.id, {
        externalId: item.externalId ?? existing.externalId,
        name: item.name.trim(),
        url: normalizedUrl,
        category: item.category || existing.category,
      });
      seenSearchIds.add(existing.id);
      updated++;
    }
  }

  if (options?.pruneMissing && items.length > 0 && seenSearchIds.size > 0) {
    for (const s of listFavoriteSearches()) {
      if (s.source !== 'manual' && !seenSearchIds.has(s.id)) {
        if (deleteFavoriteSearch(s.id)) {
          deleted++;
        }
      }
    }
  }

  return { imported, updated, deleted };
}

export interface ScrapeSearchResult {
  ok: boolean;
  blocked: boolean;
  listings: ScrapedListingInput[];
  error?: string;
}

export async function scrapeSearchPage(search: FavoriteSearch): Promise<ScrapeSearchResult> {
  const context = await getSahibindenBrowser();
  const page = await context.newPage();

  try {
    const targetUrl = normalizeSahibindenUrl(search.url);
    await page.goto(targetUrl, {
      waitUntil: 'domcontentloaded',
      timeout: 35000,
    });

    // Wait briefly for search table or anti-bot screen
    await Promise.race([
      page.waitForSelector('tr.searchResultsItem[data-id], [data-listing-id]', {
        timeout: 10000,
      }),
      page.waitForTimeout(4000),
    ]).catch(() => {});

    const gate = await detectSahibindenGate(page);
    if (gate.blocked) {
      await takeAuditScreenshot(page, `blocked-search-${search.id}`);
      await setSessionStatusAndNotifyIfChanged(gate.status, gate.reason);
      return {
        ok: false,
        blocked: true,
        listings: [],
        error: gate.reason,
      };
    }

    const listings = await page.evaluate(() => {
      const items: ScrapedListingInput[] = [];
      const seenIds = new Set<string>();
      const pricePattern = /[\d.,]+\s*(TL|₺|EUR|USD|\$|£)/i;

      const isElementHidden = (el: HTMLElement | null): boolean => {
        if (!el) return false;
        if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return true;
        const inlineStyle = (el.getAttribute('style') || '').replace(/\s+/g, '').toLowerCase();
        if (inlineStyle.includes('display:none') || inlineStyle.includes('visibility:hidden')) {
          return true;
        }
        const computed = window.getComputedStyle(el);
        return computed.display === 'none' || computed.visibility === 'hidden';
      };

      // Primary Sahibinden desktop search results table
      const rows = Array.from(
        document.querySelectorAll<HTMLTableRowElement>(
          '#searchResultsTable tbody.searchResultsRowClass > tr, tr.searchResultsItem[data-id]'
        )
      );

      for (const row of rows) {
        if (
          row.classList.contains('searchResultsSubHeader') ||
          row.classList.contains('searchResultsGate')
        ) {
          break;
        }
        if (!row.matches('tr.searchResultsItem[data-id]')) {
          continue;
        }
        if (
          row.classList.contains('nativeAd') ||
          row.classList.contains('searchResultsPromoToplist') ||
          isElementHidden(row)
        ) {
          continue;
        }

        const id = (row.getAttribute('data-id') || '').trim();
        if (
          !/^\d{9,12}$/.test(id) ||
          id.startsWith('846') ||
          Number(id) < 900000000 ||
          seenIds.has(id)
        ) {
          continue;
        }

        const titleAnchor = row.querySelector<HTMLAnchorElement>(
          'a.classifiedTitle, a[href*="/ilan/"]'
        );
        const rawHref = titleAnchor?.getAttribute('href') || '';
        const href = rawHref || titleAnchor?.href || '';
        if (!href || href.toLowerCase().includes('sb2f')) continue;

        const title = (titleAnchor?.innerText || titleAnchor?.textContent || '')
          .replace(/\s+/g, ' ')
          .trim();
        if (!title) continue;

        const priceEl = row.querySelector<HTMLElement>(
          'td.searchResultsPriceValue, .searchResultsPriceValue'
        );
        const priceText = (priceEl?.innerText || priceEl?.textContent || '')
          .replace(/\s+/g, ' ')
          .trim();
        if (!priceText || !pricePattern.test(priceText)) continue;

        const dateEl = row.querySelector<HTMLElement>(
          'td.searchResultsDateValue, .searchResultsDateValue'
        );
        const dateText = (dateEl?.innerText || dateEl?.textContent || '')
          .replace(/\s+/g, ' ')
          .trim();

        const locEl = row.querySelector<HTMLElement>(
          'td.searchResultsLocationValue, .searchResultsLocationValue'
        );
        const location = (locEl?.innerText || locEl?.textContent || '')
          .replace(/\s+/g, ' ')
          .trim();
        if (!dateText && !location) continue;

        const imgEl = row.querySelector<HTMLImageElement>(
          'td.searchResultsLargeThumbnail img, img'
        );
        const imageUrl =
          imgEl?.getAttribute('data-src') ||
          imgEl?.getAttribute('src') ||
          '';

        const attrCells = Array.from(
          row.querySelectorAll<HTMLElement>('td.searchResultsAttributeValue')
        );
        const attrs: string[] = attrCells
          .map((el) => (el.innerText || '').replace(/\s+/g, ' ').trim())
          .filter(Boolean);

        seenIds.add(id);
        items.push({
          id,
          title,
          priceText,
          location,
          dateText,
          url: href,
          imageUrl: imageUrl.startsWith('data:') ? '' : imageUrl,
          attributes: attrs,
        });
      }

      // Fallback for card-based/gallery layouts
      if (items.length === 0) {
        const cards = Array.from(
          document.querySelectorAll<HTMLElement>('[data-listing-id], .classified-card')
        );
        for (const card of cards) {
          if (isElementHidden(card)) continue;
          const id = (card.getAttribute('data-listing-id') || card.getAttribute('data-id') || '').trim();
          if (
            !/^\d{9,12}$/.test(id) ||
            id.startsWith('846') ||
            Number(id) < 900000000 ||
            seenIds.has(id)
          ) {
            continue;
          }
          const anchor = card.querySelector<HTMLAnchorElement>('a[href*="/ilan/"]');
          const href = anchor?.getAttribute('href') || anchor?.href || '';
          if (!href || href.toLowerCase().includes('sb2f')) continue;

          const title = (anchor?.innerText || card.querySelector('h2, h3')?.textContent || '')
            .replace(/\s+/g, ' ')
            .trim();
          if (!title) continue;

          const priceText = (
            card.querySelector('.searchResultsPriceValue, .price, [class*="price"]')?.textContent || ''
          )
            .replace(/\s+/g, ' ')
            .trim();
          if (!priceText || !pricePattern.test(priceText)) continue;

          const location = (card.querySelector('[class*="location"]')?.textContent || '')
            .replace(/\s+/g, ' ')
            .trim();
          const dateText = (card.querySelector('[class*="date"]')?.textContent || '')
            .replace(/\s+/g, ' ')
            .trim();
          if (!dateText && !location) continue;

          seenIds.add(id);
          items.push({
            id,
            title,
            priceText,
            location,
            dateText,
            url: href,
            imageUrl: card.querySelector('img')?.getAttribute('src') || '',
          });
        }
      }

      return items;
    });

    const normalizedListings = listings.map((item) => ({
      ...item,
      url: normalizeListingUrl(item.url, item.id),
    }));

    await setSessionStatusAndNotifyIfChanged(
      'ok',
      `Last scan succeeded (${normalizedListings.length} listings scraped).`
    );

    return {
      ok: true,
      blocked: false,
      listings: normalizedListings,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await takeAuditScreenshot(page, `scrape-error-${search.id}`);
    return {
      ok: false,
      blocked: false,
      listings: [],
      error: msg,
    };
  } finally {
    await page.close().catch(() => {});
  }
}
