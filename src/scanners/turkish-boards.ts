import { openScraperPage } from '../automation/browser.js';
import { DiscoveredJob, JobScanner, ScanContext, ScanDiagnostics } from './types.js';
import {
  canonicalExternalId,
  extractEmailFromText,
  hasGenericInternshipTitleOnly,
  isInternshipPosting,
  isNoiseOrOffTargetPosting,
  matchesAnyQuery,
  politeFetch,
  stripHtml,
} from './utils.js';

function extractJsonLdEmployerAndDescription(html: string): {
  company?: string;
  description?: string;
} {
  const ldBlocks = [
    ...html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi),
  ];
  for (const blk of ldBlocks) {
    try {
      const parsed = JSON.parse(blk[1]) as Record<string, unknown>;
      if (parsed && (parsed['@type'] === 'JobPosting' || typeof parsed.description === 'string')) {
        const org = parsed.hiringOrganization as { name?: string } | undefined;
        const company = org?.name ? String(org.name).trim() : undefined;
        const description = parsed.description
          ? stripHtml(String(parsed.description)).slice(0, 4000)
          : undefined;
        return { company, description };
      }
    } catch {
      // Ignore non-JobPosting JSON-LD
    }
  }
  return {};
}

export const toptalentScanner: JobScanner = {
  id: 'toptalent',
  name: 'Toptalent (TR Internships & Early Career)',
  async scan(ctx: ScanContext, diag?: ScanDiagnostics): Promise<DiscoveredJob[]> {
    const d = diag || ctx.diagnostics;
    if (ctx.searchScope === 'international') return [];

    const results: DiscoveredJob[] = [];
    const seenIds = new Set<string>();
    const queries = Array.from(new Set([...(ctx.trQueries || []), ...ctx.queries]));
    const candidates: Array<{ id: string; title: string; company: string; url: string }> = [];

    const listingUrls = [
      'https://toptalent.co/is-ilanlari/staj-ilanlari',
      'https://toptalent.co/staj-programlari',
      'https://toptalent.co/is-ilanlari/yazilim-is-ilanlari',
      'https://toptalent.co/is-ilanlari/muhendis-is-ilanlari',
    ];

    for (const listUrl of listingUrls) {
      try {
        const res = await politeFetch(listUrl, { timeoutMs: 12000 });
        if (res.status === 429 && d) d.rateLimited = true;
        if (!res.ok) continue;
        const html = await res.text();
        const matches = [
          ...html.matchAll(
            /<a[^>]*href="((?:https:\/\/toptalent\.co)?\/[a-z0-9-]+-(\d{4,}))"[^>]*>([\s\S]*?)<\/a>/gi
          ),
        ];

        for (const m of matches) {
          const rawHref = m[1].split('?')[0];
          const url = rawHref.startsWith('http') ? rawHref : `https://toptalent.co${rawHref}`;
          const id = m[2];
          if (!id || seenIds.has(id)) continue;
          seenIds.add(id);

          const slugTitle = rawHref
            .replace(/^https?:\/\/toptalent\.co\//i, '')
            .replace(/^\/+/, '')
            .replace(/-\d+$/, '')
            .replace(/-/g, ' ');
          const anchorText = stripHtml(m[3]).slice(0, 140);
          const title = anchorText && anchorText.length >= 5 ? anchorText : slugTitle;
          if (!title || title.length < 4) continue;
          candidates.push({ id, title, company: 'Toptalent Employer', url });
          if (candidates.length >= 28) break;
        }
      } catch {
        // Continue to next listing page
      }
    }

    if (candidates.length === 0 && ctx.allowBrowser !== false) {
      const handle = await openScraperPage({ language: 'tr' }).catch(() => null);
      if (handle) {
        try {
          const resp = await handle.page.goto('https://toptalent.co/is-ilanlari/staj-ilanlari', {
            waitUntil: 'domcontentloaded',
            timeout: 20000,
          });
          if (resp && resp.status() < 400) {
            await handle.page.waitForTimeout(1800);
            const domCards = await handle.page.evaluate(() => {
              const links = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href]'));
              const out: Array<{ id: string; title: string; company: string; url: string }> = [];
              const seen = new Set<string>();
              for (const a of links) {
                const href = a.href.split('?')[0];
                const idMatch = href.match(/toptalent\.co\/[a-z0-9-]+-(\d{4,})$/i);
                if (!idMatch) continue;
                const id = idMatch[1];
                if (seen.has(id)) continue;
                seen.add(id);
                const card = a.closest('article, li, .card, div') || a;
                const title = (
                  card.querySelector('h2, h3, h4')?.textContent ||
                  a.textContent ||
                  ''
                )
                  .replace(/\s+/g, ' ')
                  .trim();
                if (!title || title.length < 4) continue;
                const company = (
                  card.querySelector('[class*="company"], span, small')?.textContent ||
                  'Toptalent Employer'
                )
                  .replace(/\s+/g, ' ')
                  .trim();
                out.push({ id, title: title.slice(0, 140), company: company.slice(0, 80), url: href });
                if (out.length >= 22) break;
              }
              return out;
            });
            candidates.push(...domCards);
          }
        } catch {
          // Ignore browser error
        } finally {
          await handle.release();
        }
      }
    }

    for (const c of candidates) {
      if (d) d.fetchedRaw++;
      if (isNoiseOrOffTargetPosting(c.title, '', ctx.excludedKeywords, queries)) {
        if (d) d.droppedNoise++;
        continue;
      }

      let company = c.company;
      let description = `${c.title} (Toptalent Listing)`;
      let closed = false;

      try {
        const dRes = await politeFetch(c.url, { timeoutMs: 9000, retries: 0 });
        if (dRes.ok) {
          const dHtml = await dRes.text();
          const dLower = dHtml.toLowerCase();
          if (
            dLower.includes('başvuruya kapalı') ||
            dLower.includes('yayından kaldırıldı') ||
            dLower.includes('süresi doldu') ||
            dLower.includes('no longer accepting')
          ) {
            closed = true;
          }
          const ldInfo = extractJsonLdEmployerAndDescription(dHtml);
          if (ldInfo.company) {
            company = ldInfo.company.slice(0, 80);
          } else {
            const ogTitle = dHtml.match(/property="og:title"\s+content="([^"]+)"/i)?.[1];
            if (ogTitle && ogTitle.includes(' - ')) {
              const parts = ogTitle.split(' - ').map((s) => s.trim());
              if (parts[1] && !/toptalent/i.test(parts[1])) company = parts[1].slice(0, 80);
            }
          }
          if (ldInfo.description && ldInfo.description.length > 60) {
            description = ldInfo.description;
          } else {
            const mainMatch =
              dHtml.match(/<main[^>]*>([\s\S]*?)<\/main>/i) ||
              dHtml.match(/<article[^>]*>([\s\S]*?)<\/article>/i);
            const descText = stripHtml(mainMatch?.[1] || dHtml).slice(0, 4000);
            if (descText.length > 60) description = descText;
          }
        }
      } catch {
        // Keep summary metadata
      }

      if (closed) continue;
      if (isNoiseOrOffTargetPosting(c.title, description, ctx.excludedKeywords, queries)) {
        if (d) d.droppedNoise++;
        continue;
      }

      const isIntern = isInternshipPosting(c.title, description);
      if (ctx.internshipOnly && !isIntern) {
        if (d) d.droppedNonIntern++;
        continue;
      }

      if (
        queries.length > 0 &&
        !matchesAnyQuery(`${c.title} ${company} ${description.slice(0, 1200)}`, queries, ctx.internshipOnly)
      ) {
        if (d) d.droppedQuery++;
        continue;
      }

      results.push({
        source: 'toptalent',
        externalId: c.id,
        title: c.title,
        company,
        location: 'Türkiye',
        workMode: /remote|uzaktan/i.test(description) ? 'Remote' : '',
        url: c.url,
        applyUrl: c.url,
        applyStrategy: 'generic_form',
        applyEmail: extractEmailFromText(description),
        description,
        isInternational: false,
        isInternship: isIntern,
      });
    }

    return results;
  },
};

export const youthallScanner: JobScanner = {
  id: 'youthall',
  name: 'Youthall (TR Internships & Talent Programs)',
  async scan(ctx: ScanContext, diag?: ScanDiagnostics): Promise<DiscoveredJob[]> {
    const d = diag || ctx.diagnostics;
    if (ctx.searchScope === 'international') return [];

    const results: DiscoveredJob[] = [];
    const seenIds = new Set<string>();
    const queries = Array.from(new Set([...(ctx.trQueries || []), ...ctx.queries]));
    const rawCandidates: Array<{ extId: string; title: string; company: string; url: string; roleSlug: string }> = [];

    const feedUrls = [
      'https://www.youthall.com/tr/jobs/?employment=internship',
      'https://www.youthall.com/tr/is-ilanlari/stajyer/',
      'https://www.youthall.com/tr/talent-programs/',
    ];

    for (const feedUrl of feedUrls) {
      try {
        const res = await politeFetch(feedUrl, { timeoutMs: 12000 });
        if (res.status === 429 && d) d.rateLimited = true;
        if (!res.ok) continue;
        const html = await res.text();

        // Match both absolute and relative Youthall job & talent-program URLs
        const yhUrlRx =
          /href="((?:https?:\/\/www\.youthall\.com)?\/tr\/([A-Za-z0-9_-]+)\/([a-z0-9-]+)_(\d+)\/?)"[^>]*>([\s\S]*?)<\/a>/gi;
        for (const m of html.matchAll(yhUrlRx)) {
          const rawHref = m[1].split('?')[0];
          const fullUrl = rawHref.startsWith('http') ? rawHref : `https://www.youthall.com${rawHref}`;
          const compSlug = m[2];
          const roleSlug = m[3];
          if (/^(etkinlikler|okullar|araclar|rehber|blog|youth-awards|is-ilanlari|jobs)$/i.test(compSlug)) {
            continue;
          }
          const extId = canonicalExternalId(fullUrl);
          if (seenIds.has(extId)) continue;
          seenIds.add(extId);

          const innerText = stripHtml(m[5]).replace(/\s+/g, ' ').trim();
          const slugReadable = roleSlug
            .replace(/-/g, ' ')
            .replace(/\b\w/g, (c) => c.toUpperCase());
          const title = (
            innerText && innerText.length >= 5 && innerText.length <= 120 ? innerText : slugReadable
          ).slice(0, 130);
          const company =
            compSlug.toLowerCase() === 'talent-programs'
              ? 'Youthall Talent Program'
              : compSlug.replace(/[-_]/g, ' ');

          rawCandidates.push({ extId, title, company, url: fullUrl, roleSlug });
        }

        const ldBlocks = [
          ...html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi),
        ];
        for (const blk of ldBlocks) {
          try {
            const parsed = JSON.parse(blk[1]) as {
              itemListElement?: Array<{
                url?: string;
                name?: string;
                item?: {
                  url?: string;
                  name?: string;
                  title?: string;
                  hiringOrganization?: { name?: string };
                };
              }>;
            };
            const items = !Array.isArray(parsed) && parsed.itemListElement ? parsed.itemListElement : [];
            for (const entry of items) {
              const rawUrl = entry.url || entry.item?.url || '';
              const title = (entry.name || entry.item?.name || entry.item?.title || '').trim();
              if (!rawUrl || !title) continue;
              const fullUrl = rawUrl.startsWith('http') ? rawUrl : `https://www.youthall.com${rawUrl}`;
              const extId = canonicalExternalId(fullUrl);
              if (seenIds.has(extId)) continue;
              seenIds.add(extId);
              const company = entry.item?.hiringOrganization?.name?.trim() || 'Youthall Employer';
              rawCandidates.push({ extId, title, company, url: fullUrl, roleSlug: title.toLowerCase() });
            }
          } catch {
            // Ignore non-JobPosting JSON-LD block
          }
        }
      } catch {
        // Continue to next Youthall feed URL
      }
    }

    if (rawCandidates.length === 0 && ctx.allowBrowser !== false) {
      const handle = await openScraperPage({ language: 'tr' }).catch(() => null);
      if (handle) {
        try {
          const resp = await handle.page.goto('https://www.youthall.com/tr/is-ilanlari/stajyer/', {
            waitUntil: 'domcontentloaded',
            timeout: 20000,
          });
          if (resp && resp.status() < 400) {
            await handle.page.waitForTimeout(2000);
            const cards = await handle.page.evaluate(() => {
              const links = Array.from(
                document.querySelectorAll<HTMLAnchorElement>(
                  'a[href*="/ilan/"], a[href*="/is-ilani/"], a[href*="/jobs/"], a[href*="/talent-program"], a[href*="_"]'
                )
              );
              const seen = new Set<string>();
              const out: Array<{ title: string; company: string; url: string }> = [];
              for (const a of links) {
                const href = a.href.split('?')[0];
                if (
                  !href ||
                  seen.has(href) ||
                  href.endsWith('/jobs/') ||
                  href.endsWith('/stajyer/') ||
                  !/youthall\.com\/tr\/[A-Za-z0-9_-]+\/[a-z0-9-]+_\d+/i.test(href)
                ) {
                  continue;
                }
                seen.add(href);
                const card = a.closest('article, li, div') || a;
                const title = (card.querySelector('h2, h3, h4')?.textContent || a.textContent || '')
                  .replace(/\s+/g, ' ')
                  .trim();
                if (!title || title.length < 4) continue;
                const company = (
                  card.querySelector('[class*="company"], span, small')?.textContent ||
                  'Youthall Employer'
                )
                  .replace(/\s+/g, ' ')
                  .trim();
                out.push({ title: title.slice(0, 120), company: company.slice(0, 80), url: href });
                if (out.length >= 25) break;
              }
              return out;
            });
            for (const c of cards) {
              const extId = canonicalExternalId(c.url);
              if (seenIds.has(extId)) continue;
              seenIds.add(extId);
              rawCandidates.push({ extId, title: c.title, company: c.company, url: c.url, roleSlug: '' });
            }
          }
        } catch {
          // Ignore browser error
        } finally {
          await handle.release();
        }
      }
    }

    let detailFetches = 0;
    const maxDetailFetches = 12;

    for (const c of rawCandidates.slice(0, 35)) {
      if (d) d.fetchedRaw++;
      if (isNoiseOrOffTargetPosting(c.title, '', ctx.excludedKeywords, queries)) {
        if (d) d.droppedNoise++;
        continue;
      }

      let company = c.company;
      let description = `${c.title} at ${company} (Youthall Internship)`;
      let matched =
        queries.length === 0 ||
        matchesAnyQuery(`${c.title} ${c.roleSlug} ${company}`, queries, ctx.internshipOnly);

      // Branded corporate staj/talent programs on Youthall ("Genç Yetenek", "CampUs", "Uzun Dönem Staj")
      // list engineering/business departments inside the detail body.
      if (
        !matched &&
        (hasGenericInternshipTitleOnly(c.title) || c.url.includes('/talent-programs/')) &&
        detailFetches < maxDetailFetches
      ) {
        detailFetches++;
        try {
          const dRes = await politeFetch(c.url, { timeoutMs: 9000, retries: 0 });
          if (dRes.ok) {
            const dHtml = await dRes.text();
            const ld = extractJsonLdEmployerAndDescription(dHtml);
            if (ld.company && /Youthall/i.test(company)) company = ld.company.slice(0, 80);
            if (ld.description && ld.description.length > 50) {
              description = ld.description;
            } else {
              const bodySnippet = stripHtml(
                dHtml.match(/<main[^>]*>([\s\S]*?)<\/main>/i)?.[1] || dHtml
              ).slice(0, 3500);
              if (bodySnippet.length > 60) description = bodySnippet;
            }
            matched = matchesAnyQuery(
              `${c.title} ${company} ${description.slice(0, 1800)}`,
              queries,
              ctx.internshipOnly
            );
          }
        } catch {
          // Keep card metadata
        }
      }

      if (!matched) {
        if (d) d.droppedQuery++;
        continue;
      }

      results.push({
        source: 'youthall',
        externalId: c.extId,
        title: c.title,
        company,
        location: 'Türkiye',
        workMode: /uzaktan|remote/i.test(description) ? 'Remote' : '',
        url: c.url,
        applyUrl: c.url,
        applyStrategy: 'generic_form',
        applyEmail: extractEmailFromText(description),
        description,
        isInternational: false,
        isInternship: true,
      });
      if (results.length >= 25) break;
    }

    return results;
  },
};

export const yenibirisScanner: JobScanner = {
  id: 'yenibiris',
  name: 'Yenibiriş (Legacy)',
  async scan(ctx: ScanContext, diag?: ScanDiagnostics): Promise<DiscoveredJob[]> {
    const d = diag || ctx.diagnostics;
    if (ctx.searchScope === 'international' || ctx.allowBrowser === false) return [];
    const results: DiscoveredJob[] = [];
    const handle = await openScraperPage({ language: 'tr' }).catch(() => null);
    if (!handle) return [];

    try {
      const queries = (ctx.trQueries && ctx.trQueries.length > 0 ? ctx.trQueries : ctx.queries).slice(
        0,
        3
      );
      for (const query of queries) {
        const kw = encodeURIComponent(query);
        const url = `https://www.yenibiris.com/is-ilanlari?q=${kw}`;
        try {
          const resp = await handle.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
          if (!resp || resp.status() === 403) break;
          await handle.page.waitForTimeout(1500);

          const cards = await handle.page.evaluate(() => {
            const links = Array.from(
              document.querySelectorAll<HTMLAnchorElement>('a[href*="/ilan/"]')
            );
            const seen = new Set<string>();
            const items: Array<{ title: string; company: string; url: string }> = [];
            for (const a of links) {
              const href = a.href.split('?')[0];
              if (seen.has(href)) continue;
              seen.add(href);
              const title = (a.textContent || '').replace(/\s+/g, ' ').trim();
              if (!title || title.length < 3) continue;
              const card = a.closest('div, li, article') || a;
              const company = (
                card.querySelector('[class*="company"], span')?.textContent || 'Yenibiriş Employer'
              ).trim();
              items.push({ title: title.slice(0, 120), company: company.slice(0, 80), url: href });
              if (items.length >= 12) break;
            }
            return items;
          });

          for (const c of cards) {
            if (d) d.fetchedRaw++;
            if (isNoiseOrOffTargetPosting(c.title, '', ctx.excludedKeywords, ctx.queries)) {
              if (d) d.droppedNoise++;
              continue;
            }
            if (ctx.internshipOnly && !isInternshipPosting(c.title)) {
              if (d) d.droppedNonIntern++;
              continue;
            }
            results.push({
              source: 'yenibiris',
              externalId: canonicalExternalId(c.url),
              title: c.title,
              company: c.company,
              location: 'Türkiye',
              workMode: '',
              url: c.url,
              applyUrl: c.url,
              applyStrategy: 'generic_form',
              description: `${c.title} at ${c.company}`,
              isInternational: false,
              isInternship: isInternshipPosting(c.title),
            });
          }
        } catch {
          // Continue
        }
      }
    } finally {
      await handle.release();
    }

    return results;
  },
};

export const secretcvScanner: JobScanner = {
  id: 'secretcv',
  name: 'Secretcv (Legacy)',
  async scan(ctx: ScanContext, diag?: ScanDiagnostics): Promise<DiscoveredJob[]> {
    const d = diag || ctx.diagnostics;
    if (ctx.searchScope === 'international' || ctx.allowBrowser === false) return [];
    const results: DiscoveredJob[] = [];
    const seenIds = new Set<string>();
    const handle = await openScraperPage({ language: 'tr' }).catch(() => null);
    if (!handle) return [];

    try {
      const queries = (ctx.trQueries && ctx.trQueries.length > 0 ? ctx.trQueries : ctx.queries).slice(
        0,
        3
      );
      for (const query of queries) {
        const kw = encodeURIComponent(query);
        const url = `https://www.secretcv.com/is-ilanlari?k=${kw}`;
        try {
          const resp = await handle.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
          if (!resp || resp.status() >= 400) continue;
          await handle.page.waitForTimeout(1500);

          const cards = await handle.page.evaluate(() => {
            const links = Array.from(
              document.querySelectorAll<HTMLAnchorElement>('a[href*="-is-ilanlari-"]')
            );
            const seen = new Set<string>();
            const items: Array<{ id: string; title: string; company: string; url: string }> = [];
            for (const a of links) {
              const href = a.href.split('?')[0];
              if (href.includes('/firma/')) continue;
              const idMatch = href.match(/-is-ilanlari-(\d+)$/);
              if (!idMatch) continue;
              const id = idMatch[1];
              if (seen.has(id)) continue;
              seen.add(id);
              const title = (a.textContent || '').replace(/\s+/g, ' ').trim();
              if (!title || title.length < 3) continue;
              const card = a.closest('div, li, article') || a;
              const companyEl = card.querySelector('[class*="company"], .company-name, small');
              const company =
                (companyEl?.textContent || '').replace(/\s+/g, ' ').trim() || 'Secretcv Employer';
              items.push({ id, title: title.slice(0, 120), company: company.slice(0, 80), url: href });
              if (items.length >= 12) break;
            }
            return items;
          });

          for (const c of cards) {
            if (seenIds.has(c.id)) {
              if (d) d.droppedDuplicate++;
              continue;
            }
            seenIds.add(c.id);
            if (d) d.fetchedRaw++;
            if (isNoiseOrOffTargetPosting(c.title, '', ctx.excludedKeywords, ctx.queries)) {
              if (d) d.droppedNoise++;
              continue;
            }
            if (ctx.internshipOnly && !isInternshipPosting(c.title)) {
              if (d) d.droppedNonIntern++;
              continue;
            }
            results.push({
              source: 'secretcv',
              externalId: c.id,
              title: c.title,
              company: c.company,
              location: 'Türkiye',
              workMode: '',
              url: c.url,
              applyUrl: c.url,
              applyStrategy: 'generic_form',
              description: `${c.title} at ${c.company}`,
              isInternational: false,
              isInternship: isInternshipPosting(c.title),
            });
          }
        } catch {
          // Continue
        }
      }
    } finally {
      await handle.release();
    }

    return results;
  },
};
