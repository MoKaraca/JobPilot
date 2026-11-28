import { openScraperPage } from '../automation/browser.js';
import { DiscoveredJob, JobScanner, ScanContext } from './types.js';
import {
  canonicalExternalId,
  extractEmailFromText,
  isInternshipPosting,
  isNoiseOrOffTargetPosting,
  matchesAnyQuery,
  politeFetch,
  stripHtml,
} from './utils.js';

export const toptalentScanner: JobScanner = {
  id: 'toptalent',
  name: 'Toptalent (TR Internships)',
  async scan(ctx: ScanContext): Promise<DiscoveredJob[]> {
    if (ctx.searchScope === 'international') return [];

    const results: DiscoveredJob[] = [];
    const seenIds = new Set<string>();
    const queries = ctx.trQueries && ctx.trQueries.length > 0 ? ctx.trQueries : ctx.queries;
    const candidates: Array<{ id: string; title: string; company: string; url: string }> = [];

    const listingUrls = [
      'https://toptalent.co/is-ilanlari/staj-ilanlari',
      'https://toptalent.co/is-ilanlari/yazilim-is-ilanlari',
      'https://toptalent.co/is-ilanlari/muhendis-is-ilanlari',
    ];

    for (const listUrl of listingUrls) {
      try {
        const res = await politeFetch(listUrl, { timeoutMs: 12000 });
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
          if (ctx.internshipOnly && !isInternshipPosting(title) && !listUrl.includes('staj-ilanlari')) {
            continue;
          }
          candidates.push({ id, title, company: 'Toptalent Employer', url });
          if (candidates.length >= 24) break;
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
                if (out.length >= 20) break;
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
      if (isNoiseOrOffTargetPosting(c.title)) continue;
      let company = c.company;
      let description = `${c.title} (Toptalent Internship Listing)`;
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
          const h2Match = dHtml.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i);
          const compCandidate = stripHtml(h2Match?.[1] || '').slice(0, 80);
          if (compCandidate.length >= 2) company = compCandidate;
          const mainMatch =
            dHtml.match(/<main[^>]*>([\s\S]*?)<\/main>/i) ||
            dHtml.match(/<article[^>]*>([\s\S]*?)<\/article>/i);
          const descText = stripHtml(mainMatch?.[1] || dHtml).slice(0, 4000);
          if (descText.length > 60) description = descText;
        }
      } catch {
        // Keep summary metadata
      }

      if (closed || isNoiseOrOffTargetPosting(c.title, description)) continue;
      if (
        queries.length > 0 &&
        !matchesAnyQuery(`${c.title} ${description.slice(0, 700)}`, queries, true)
      ) {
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
        isInternship: true,
      });
    }

    return results;
  },
};

export const youthallScanner: JobScanner = {
  id: 'youthall',
  name: 'Youthall (TR Internships)',
  async scan(ctx: ScanContext): Promise<DiscoveredJob[]> {
    if (ctx.searchScope === 'international') return [];

    const results: DiscoveredJob[] = [];
    const seenIds = new Set<string>();
    const queries = ctx.trQueries && ctx.trQueries.length > 0 ? ctx.trQueries : ctx.queries;

    // 1. Fast HTTP + JSON-LD extraction (with SHA-256 canonicalExternalId instead of broken Base64 slice!)
    try {
      const res = await politeFetch('https://www.youthall.com/tr/jobs/?employment=internship', {
        timeoutMs: 12000,
      });
      const fallbackRes = !res.ok
        ? await politeFetch('https://www.youthall.com/tr/is-ilanlari/stajyer/', { timeoutMs: 12000 })
        : res;

      if (fallbackRes.ok) {
        const html = await fallbackRes.text();

        // Youthall SSR job URLs follow: https://www.youthall.com/tr/<CompanySlug>/<role-slug>_<id>/
        const yhUrlRx =
          /href="(https?:\/\/www\.youthall\.com\/tr\/([A-Za-z0-9_-]+)\/([a-z0-9-]+)_(\d+)\/?)"[^>]*>([\s\S]*?)<\/a>/gi;
        for (const m of html.matchAll(yhUrlRx)) {
          const rawUrl = m[1].split('?')[0];
          const compSlug = m[2];
          const roleSlug = m[3];
          if (/^(etkinlikler|okullar|araclar|rehber|blog|youth-awards|is-ilanlari)$/i.test(compSlug)) {
            continue;
          }
          const extId = canonicalExternalId(rawUrl);
          if (seenIds.has(extId)) continue;
          seenIds.add(extId);

          const innerText = stripHtml(m[5]).replace(/\s+/g, ' ').trim();
          const slugReadable = roleSlug
            .replace(/-/g, ' ')
            .replace(/\b\w/g, (c) => c.toUpperCase());
          const title = (innerText && innerText.length >= 5 && innerText.length <= 120 ? innerText : slugReadable).slice(
            0,
            130
          );
          const company = compSlug.replace(/[-_]/g, ' ');

          if (isNoiseOrOffTargetPosting(title)) continue;
          if (queries.length > 0 && !matchesAnyQuery(`${title} ${roleSlug} ${company}`, queries, true)) {
            continue;
          }

          results.push({
            source: 'youthall',
            externalId: extId,
            title,
            company,
            location: 'Türkiye',
            workMode: '',
            url: rawUrl,
            applyUrl: rawUrl,
            applyStrategy: 'generic_form',
            description: `${title} at ${company} (Youthall Internship)`,
            isInternational: false,
            isInternship: true,
          });
        }

        const ldBlocks = [
          ...html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi),
        ];
        for (const blk of ldBlocks) {
          try {
            const parsed = JSON.parse(blk[1]) as
              | {
                  '@type'?: string;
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
                }
              | Array<Record<string, unknown>>;
            const items = !Array.isArray(parsed) && parsed.itemListElement ? parsed.itemListElement : [];
            for (const entry of items) {
              const rawUrl = entry.url || entry.item?.url || '';
              const title = (entry.name || entry.item?.name || entry.item?.title || '').trim();
              if (!rawUrl || !title) continue;
              const extId = canonicalExternalId(rawUrl);
              if (seenIds.has(extId)) continue;
              seenIds.add(extId);

              if (isNoiseOrOffTargetPosting(title)) continue;
              if (queries.length > 0 && !matchesAnyQuery(title, queries, true)) continue;
              const company = entry.item?.hiringOrganization?.name?.trim() || 'Youthall Employer';

              results.push({
                source: 'youthall',
                externalId: extId,
                title,
                company,
                location: 'Türkiye',
                workMode: '',
                url: rawUrl,
                applyUrl: rawUrl,
                applyStrategy: 'generic_form',
                description: `${title} at ${company} (Youthall Internship)`,
                isInternational: false,
                isInternship: true,
              });
            }
          } catch {
            // Ignore non-JobPosting JSON-LD block
          }
        }
      }
    } catch {
      // Fallback to Playwright DOM below
    }

    if (results.length > 0 || ctx.allowBrowser === false) return results.slice(0, 20);

    // 2. Playwright DOM fallback with media/image blocking
    const handle = await openScraperPage({ language: 'tr' }).catch(() => null);
    if (handle) {
      try {
        const resp = await handle.page.goto('https://www.youthall.com/tr/is-ilanlari/stajyer/', {
          waitUntil: 'domcontentloaded',
          timeout: 20000,
        });
        if (!resp || resp.status() >= 400) return [];
        await handle.page.waitForTimeout(2000);

        const cards = await handle.page.evaluate(() => {
          const links = Array.from(
            document.querySelectorAll<HTMLAnchorElement>(
              'a[href*="/ilan/"], a[href*="/is-ilani/"], a[href*="/jobs/"], a[href*="/talent-program"]'
            )
          );
          const seen = new Set<string>();
          const out: Array<{ title: string; company: string; url: string }> = [];
          for (const a of links) {
            const href = a.href.split('?')[0];
            if (!href || seen.has(href) || href.endsWith('/jobs/') || href.endsWith('/stajyer/')) {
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
            if (out.length >= 22) break;
          }
          return out;
        });

        for (const c of cards) {
          const extId = canonicalExternalId(c.url);
          if (seenIds.has(extId)) continue;
          seenIds.add(extId);
          if (isNoiseOrOffTargetPosting(c.title)) continue;
          if (queries.length > 0 && !matchesAnyQuery(`${c.title} ${c.company}`, queries, true)) {
            continue;
          }
          results.push({
            source: 'youthall',
            externalId: extId,
            title: c.title,
            company: c.company,
            location: 'Türkiye',
            workMode: '',
            url: c.url,
            applyUrl: c.url,
            applyStrategy: 'generic_form',
            description: `${c.title} at ${c.company} (Youthall Internship)`,
            isInternational: false,
            isInternship: true,
          });
        }
      } catch {
        // Ignore fallback error
      } finally {
        await handle.release();
      }
    }

    return results;
  },
};

export const yenibirisScanner: JobScanner = {
  id: 'yenibiris',
  name: 'Yenibiriş (Legacy)',
  async scan(ctx: ScanContext): Promise<DiscoveredJob[]> {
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
            if (isNoiseOrOffTargetPosting(c.title)) continue;
            if (ctx.internshipOnly && !isInternshipPosting(c.title)) continue;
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
  async scan(ctx: ScanContext): Promise<DiscoveredJob[]> {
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
            if (seenIds.has(c.id)) continue;
            seenIds.add(c.id);
            if (isNoiseOrOffTargetPosting(c.title)) continue;
            if (ctx.internshipOnly && !isInternshipPosting(c.title)) continue;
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
