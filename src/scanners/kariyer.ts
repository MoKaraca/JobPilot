import { openScraperPage } from '../automation/browser.js';
import { DiscoveredJob, JobScanner, ScanContext } from './types.js';
import {
  canonicalExternalId,
  isInternshipPosting,
  isNoiseOrOffTargetPosting,
  isSeniorExclusion,
  matchesAnyQuery,
  politeFetch,
  stripHtml,
} from './utils.js';

export function parseKariyerHtml(html: string): Array<{
  id: string;
  title: string;
  company: string;
  location: string;
  url: string;
}> {
  const items: Array<{ id: string; title: string; company: string; location: string; url: string }> = [];
  const seen = new Set<string>();

  // 1. Check JSON-LD ItemList / JobPosting blocks
  const ldMatches = [
    ...html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi),
  ];
  for (const blk of ldMatches) {
    try {
      const parsed = JSON.parse(blk[1]);
      const list = Array.isArray(parsed)
        ? parsed
        : parsed?.itemListElement
          ? parsed.itemListElement
          : [];
      for (const entry of list) {
        const node = entry?.item || entry;
        const rawUrl = String(node?.url || '');
        const title = String(node?.name || node?.title || '').trim();
        if (!rawUrl || !title || !rawUrl.includes('/is-ilani/')) continue;
        const fullUrl = rawUrl.startsWith('http') ? rawUrl : `https://www.kariyer.net${rawUrl}`;
        const cleanUrl = fullUrl.split('?')[0];
        if (seen.has(cleanUrl)) continue;
        seen.add(cleanUrl);
        const idMatch = cleanUrl.match(/-(\d+)(?:\/)?$/);
        const id = idMatch ? idMatch[1] : canonicalExternalId(cleanUrl);
        const company = String(node?.hiringOrganization?.name || 'Kariyer.net Employer').trim();
        const location = String(
          node?.jobLocation?.address?.addressLocality || 'Türkiye'
        ).trim();
        items.push({
          id,
          title: title.slice(0, 120),
          company: company.slice(0, 80),
          location: location.slice(0, 80),
          url: cleanUrl,
        });
      }
    } catch {
      // Ignore non-JSON-LD blocks
    }
  }

  // 2. Anchor extraction fallback
  const anchorRegex = /<a[^>]*href="([^"]*\/is-ilani\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  for (const m of html.matchAll(anchorRegex)) {
    const rawHref = m[1].split('?')[0];
    const fullUrl = rawHref.startsWith('http') ? rawHref : `https://www.kariyer.net${rawHref}`;
    if (seen.has(fullUrl)) continue;
    seen.add(fullUrl);

    const idMatch = fullUrl.match(/-(\d+)(?:\/)?$/);
    const id = idMatch ? idMatch[1] : canonicalExternalId(fullUrl);
    const inner = stripHtml(m[2]);
    if (!inner || inner.length < 4) continue;

    const lines = inner
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    const badgeRx =
      /^(sponsorlu\s*[iıİ]lan|sponsorlu|acil|yeni|bugün|dün|öne\s*çıkan|uzaktan\s*çalışma|hibrit|[iıİ]ş\s*yerinde|\d+\s*(gün|saat)\s*önce)$/i;
    const cleanLines = lines.filter(
      (l) => !badgeRx.test(l.toLowerCase().replace(/\u0307/g, ''))
    );
    if (cleanLines.length === 0) continue;

    const title = cleanLines[0].slice(0, 120);
    const company = (cleanLines[1] || 'Kariyer.net Employer').slice(0, 80);
    const location = (cleanLines[2] || 'Türkiye').slice(0, 80);

    items.push({ id, title, company, location, url: fullUrl });
    if (items.length >= 65) break;
  }

  return items;
}

export const kariyerScanner: JobScanner = {
  id: 'kariyer',
  name: 'Kariyer.net',
  async scan(ctx: ScanContext): Promise<DiscoveredJob[]> {
    if (ctx.searchScope === 'international') {
      return [];
    }

    const results: DiscoveredJob[] = [];
    const seenIds = new Set<string>();
    const trList = (ctx.trQueries && ctx.trQueries.length > 0 ? ctx.trQueries : ctx.queries).slice(0, 7);
    const enList = (ctx.enQueries || []).slice(0, 2);
    const searchKeywords = Array.from(new Set([...trList, ...enList]));
    const allQueries = Array.from(new Set([...ctx.queries, ...trList, ...enList]));

    const searchUrls: string[] = [];
    if (ctx.internshipOnly) {
      searchUrls.push('https://www.kariyer.net/is-ilanlari/stajyer');
      searchUrls.push('https://www.kariyer.net/is-ilanlari/stajyer?cp=2');
    }
    for (const kw of searchKeywords) {
      searchUrls.push(`https://www.kariyer.net/is-ilanlari?kw=${encodeURIComponent(kw)}`);
    }

    const cityFilters = ctx.locations
      .map((l) => l.toLowerCase().trim())
      .filter((l) => l && !/remote|uzaktan|europe|eu/i.test(l));

    let browserAttempted = false;

    for (const url of searchUrls.slice(0, 12)) {
      let cards: ReturnType<typeof parseKariyerHtml> = [];

      try {
        const res = await politeFetch(url, { timeoutMs: 12000, retries: 1 });
        if (res.ok) {
          cards = parseKariyerHtml(await res.text());
        }
      } catch {
        cards = [];
      }

      // Crucial fix: previously if res.ok returned an empty SPA/Cloudflare shell, `html` was truthy
      // so Playwright fallback never executed! Now fallback triggers when cards.length === 0.
      if (cards.length === 0 && ctx.allowBrowser !== false && !browserAttempted) {
        browserAttempted = true;
        const handle = await openScraperPage({ language: 'tr' }).catch(() => null);
        if (handle) {
          try {
            const resp = await handle.page.goto(url, {
              waitUntil: 'domcontentloaded',
              timeout: 20000,
            });
            if (resp && resp.status() < 400) {
              await handle.page.waitForTimeout(2000);
              cards = parseKariyerHtml(await handle.page.content());
            }
          } catch {
            // Ignore browser fallback error
          } finally {
            await handle.release();
          }
        }
      }

      for (const c of cards) {
        if (seenIds.has(c.id)) continue;
        seenIds.add(c.id);

        if (isNoiseOrOffTargetPosting(c.title)) continue;
        if (ctx.internshipOnly && !isInternshipPosting(c.title)) continue;
        if (ctx.internshipOnly && isSeniorExclusion(c.title)) continue;
        if (!matchesAnyQuery(`${c.title} ${c.company}`, allQueries, ctx.internshipOnly)) continue;

        if (cityFilters.length > 0 && c.location !== 'Türkiye') {
          const locLower = c.location.toLowerCase();
          const matchesCity =
            cityFilters.some((city) => locLower.includes(city)) ||
            locLower.includes('istanbul') ||
            locLower.includes('i̇stanbul') ||
            locLower.includes('uzaktan') ||
            locLower.includes('remote');
          if (!matchesCity && !locLower.includes('türkiye')) continue;
        }

        results.push({
          source: 'kariyer',
          externalId: c.id,
          title: c.title,
          company: c.company,
          location: c.location,
          workMode: /uzaktan|remote/i.test(`${c.title} ${c.location}`) ? 'Remote' : '',
          url: c.url,
          applyUrl: c.url,
          applyStrategy: 'generic_form',
          description: `${c.title} at ${c.company} (${c.location})`,
          isInternational: false,
          isInternship: isInternshipPosting(c.title),
        });
      }
    }

    return results;
  },
};
