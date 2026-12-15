import { openScraperPage } from '../automation/browser.js';
import { DiscoveredJob, JobScanner, ScanContext, ScanDiagnostics } from './types.js';
import {
  canonicalExternalId,
  extractEmailFromText,
  foldTrAscii,
  hasGenericInternshipTitleOnly,
  isInternshipPosting,
  isNoiseOrOffTargetPosting,
  isSeniorExclusion,
  matchesAnyQuery,
  normalizeTrLower,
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
  const extractByAttr = (fragment: string, pattern: string): string => {
    const rx = new RegExp(
      `<([a-z0-9]+)[^>]*?(?:class|data-test)=["'][^"']*(?:${pattern})[^"']*["'][^>]*>([\\s\\S]*?)<\\/\\1>`,
      'i'
    );
    const match = fragment.match(rx);
    return match ? stripHtml(match[2]).replace(/\s+/g, ' ').trim() : '';
  };

  const anchorRegex = /<a[^>]*href="([^"]*\/is-ilani\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  for (const m of html.matchAll(anchorRegex)) {
    const rawHref = m[1].split('?')[0];
    const fullUrl = rawHref.startsWith('http') ? rawHref : `https://www.kariyer.net${rawHref}`;
    if (seen.has(fullUrl)) continue;
    seen.add(fullUrl);

    const idMatch = fullUrl.match(/-(\d+)(?:\/)?$/);
    const id = idMatch ? idMatch[1] : canonicalExternalId(fullUrl);
    const cardHtml = m[2];
    const inner = stripHtml(cardHtml);
    if (!inner || inner.length < 4) continue;

    const lines = inner
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    const badgeRx =
      /^(sponsorlu\s*ilan|sponsorlu|acil|yeni|bugün|dün|öne\s*çıkan|uzaktan\s*çalışma|hibrit|iş\s*yerinde|\d+\s*(gün|saat)\s*önce)$/i;
    const cleanLines = lines.filter(
      (l) =>
        !badgeRx.test(normalizeTrLower(l)) &&
        !(l.length <= 2 && /^[a-zçğıöşü0-9.+_-]{1,2}$/i.test(l))
    );

    const explicitTitle =
      extractByAttr(cardHtml, 'k-ad-card-title|position-name|job-title|ad-title') ||
      (() => {
        const hMatch = cardHtml.match(/<h[1-4][^>]*>([\s\S]*?)<\/h[1-4]>/i);
        return hMatch ? stripHtml(hMatch[1]).replace(/\s+/g, ' ').trim() : '';
      })();
    const explicitCompany = extractByAttr(cardHtml, 'company-name|subtitle|employer-name');
    const explicitLocation = extractByAttr(cardHtml, 'location|city|work-place');

    const titleRaw = explicitTitle.length > 2 ? explicitTitle : cleanLines[0] || '';
    if (!titleRaw) continue;
    const title = titleRaw.slice(0, 120);

    const remainingAfterTitle = cleanLines.filter((l) => l !== titleRaw);
    const companyRaw = explicitCompany || remainingAfterTitle[0] || 'Kariyer.net Employer';
    const company = companyRaw.slice(0, 80);

    const remainingAfterCompany = remainingAfterTitle.filter((l) => l !== companyRaw);
    const location = (explicitLocation || remainingAfterCompany[0] || 'Türkiye').slice(0, 80);

    items.push({ id, title, company, location, url: fullUrl });
    if (items.length >= 65) break;
  }

  return items;
}

export function parseKariyerDetailHtml(html: string): {
  description: string;
  company?: string;
} {
  const ldMatches = [
    ...html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi),
  ];
  for (const blk of ldMatches) {
    try {
      const parsed = JSON.parse(blk[1]) as Record<string, unknown>;
      if (parsed && (parsed['@type'] === 'JobPosting' || typeof parsed.description === 'string')) {
        const desc = stripHtml(String(parsed.description || '')).slice(0, 4500);
        const org = parsed.hiringOrganization as { name?: string } | undefined;
        const company = org?.name ? String(org.name).trim() : undefined;
        if (desc.length > 40) {
          return { description: desc, company };
        }
      }
    } catch {
      // Ignore malformed JSON-LD
    }
  }

  const mainMatch =
    html.match(/<main[^>]*>([\s\S]*?)<\/main>/i) ||
    html.match(/class="[^"]*job-detail[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
  return {
    description: stripHtml(mainMatch?.[1] || html).slice(0, 4000),
  };
}

export const kariyerScanner: JobScanner = {
  id: 'kariyer',
  name: 'Kariyer.net',
  async scan(ctx: ScanContext, diag?: ScanDiagnostics): Promise<DiscoveredJob[]> {
    const d = diag || ctx.diagnostics;
    if (ctx.searchScope === 'international') {
      return [];
    }

    const results: DiscoveredJob[] = [];
    const seenIds = new Set<string>();
    const trList = (ctx.trQueries && ctx.trQueries.length > 0 ? ctx.trQueries : ctx.queries).slice(0, 8);
    const enList = (ctx.enQueries || []).slice(0, 3);
    const searchKeywords = Array.from(new Set([...trList, ...enList]));
    const allQueries = Array.from(new Set([...ctx.queries, ...trList, ...enList]));

    const searchUrls: string[] = [];
    if (ctx.internshipOnly) {
      searchUrls.push('https://www.kariyer.net/is-ilanlari/stajyer');
      searchUrls.push('https://www.kariyer.net/is-ilanlari/stajyer?cp=2');
      searchUrls.push('https://www.kariyer.net/is-ilanlari/stajyer?cp=3');
    }
    for (const kw of searchKeywords) {
      searchUrls.push(`https://www.kariyer.net/is-ilanlari?kw=${encodeURIComponent(kw)}`);
    }

    const cityFilters = ctx.locations
      .map((l) => foldTrAscii(l).trim())
      .filter((l) => l && !/^(remote|uzaktan|europe|eu|turkiye|turkey)$/i.test(l));

    let browserAttempted = false;
    let detailFetches = 0;
    const maxDetailFetches = 14;

    for (const url of searchUrls.slice(0, 14)) {
      let cards: ReturnType<typeof parseKariyerHtml> = [];

      try {
        const res = await politeFetch(url, { timeoutMs: 12000, retries: 1 });
        if (res.status === 429 && d) d.rateLimited = true;
        if (res.ok) {
          cards = parseKariyerHtml(await res.text());
        }
      } catch {
        cards = [];
      }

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
        if (seenIds.has(c.id)) {
          if (d) d.droppedDuplicate++;
          continue;
        }
        seenIds.add(c.id);
        if (d) d.fetchedRaw++;

        if (isNoiseOrOffTargetPosting(c.title, '', ctx.excludedKeywords, allQueries)) {
          if (d) d.droppedNoise++;
          continue;
        }

        const cardIsIntern = isInternshipPosting(c.title);
        if (ctx.internshipOnly && (!cardIsIntern || isSeniorExclusion(c.title))) {
          if (d) d.droppedNonIntern++;
          continue;
        }

        if (cityFilters.length > 0 && c.location !== 'Türkiye') {
          const locFolded = foldTrAscii(c.location);
          const matchesCity =
            cityFilters.some((city) => locFolded.includes(city)) ||
            locFolded.includes('uzaktan') ||
            locFolded.includes('remote') ||
            locFolded.includes('turkiye');
          if (!matchesCity) {
            if (d) d.droppedLocation++;
            continue;
          }
        }

        let company = c.company;
        let description = `${c.title} at ${c.company} (${c.location})`;
        let queryMatched = matchesAnyQuery(`${c.title} ${company}`, allQueries, ctx.internshipOnly);

        // Many Turkish employers title internships generically ("Uzun Dönem Stajyer", "Aday Mühendis",
        // "Zorunlu Stajyer") and list target departments inside the body — inspect detail HTML before dropping!
        if (!queryMatched && hasGenericInternshipTitleOnly(c.title) && detailFetches < maxDetailFetches) {
          detailFetches++;
          try {
            const dRes = await politeFetch(c.url, { timeoutMs: 9000, retries: 0 });
            if (dRes.ok) {
              const detail = parseKariyerDetailHtml(await dRes.text());
              if (detail.company && company === 'Kariyer.net Employer') {
                company = detail.company.slice(0, 80);
              }
              if (detail.description.length > 40) {
                description = detail.description;
              }
              queryMatched = matchesAnyQuery(
                `${c.title} ${company} ${description.slice(0, 1800)}`,
                allQueries,
                ctx.internshipOnly
              );
            }
          } catch {
            // Keep card-level metadata if detail request fails
          }
        }

        if (!queryMatched) {
          if (d) d.droppedQuery++;
          continue;
        }

        if (isNoiseOrOffTargetPosting(c.title, description, ctx.excludedKeywords, allQueries)) {
          if (d) d.droppedNoise++;
          continue;
        }

        results.push({
          source: 'kariyer',
          externalId: c.id,
          title: c.title,
          company,
          location: c.location,
          workMode: /uzaktan|remote/i.test(`${c.title} ${c.location} ${description.slice(0, 400)}`)
            ? 'Remote'
            : '',
          url: c.url,
          applyUrl: c.url,
          applyStrategy: 'generic_form',
          applyEmail: extractEmailFromText(description),
          description,
          isInternational: false,
          isInternship: isInternshipPosting(c.title, description),
        });
      }
    }

    return results;
  },
};
