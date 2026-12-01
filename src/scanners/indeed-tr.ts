import { openScraperPage } from '../automation/browser.js';
import { DiscoveredJob, JobScanner, ScanContext, ScanDiagnostics } from './types.js';
import { isInternshipPosting, isNoiseOrOffTargetPosting } from './utils.js';

export const indeedTrScanner: JobScanner = {
  id: 'indeed_tr',
  name: 'Indeed Turkey (Legacy)',
  async scan(ctx: ScanContext, diag?: ScanDiagnostics): Promise<DiscoveredJob[]> {
    const d = diag || ctx.diagnostics;
    if (ctx.searchScope === 'international' || ctx.allowBrowser === false) return [];
    const results: DiscoveredJob[] = [];
    const handle = await openScraperPage({ language: 'tr' }).catch(() => null);
    if (!handle) return [];
    const page = handle.page;

    try {
      const queries = (ctx.trQueries && ctx.trQueries.length > 0 ? ctx.trQueries : ctx.queries).slice(0, 3);
      for (const query of queries) {
        const kw = encodeURIComponent(query);
        const loc = encodeURIComponent(ctx.locations[0] || 'İstanbul');
        const url = `https://tr.indeed.com/jobs?q=${kw}&l=${loc}`;

        try {
          const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
          if (!resp || resp.status() === 403) break;
          await page.waitForTimeout(1500);

          const cards = await page.evaluate(() => {
            const items: Array<{ title: string; company: string; location: string; url: string; jk: string }> = [];
            const links = Array.from(
              document.querySelectorAll<HTMLAnchorElement>('a[data-jk], a[href*="jk="]')
            );
            const seen = new Set<string>();

            for (const a of links) {
              const jk = a.getAttribute('data-jk') || new URL(a.href).searchParams.get('jk') || '';
              if (!jk || seen.has(jk)) continue;
              seen.add(jk);

              const card = a.closest('td, li, div.job_seen_beacon') || a;
              const companyEl = card.querySelector('[data-testid="company-name"], .companyName');
              const locEl = card.querySelector('[data-testid="text-location"], .companyLocation');
              const title = (a.textContent || '').replace(/\s+/g, ' ').trim();
              if (!title || title.length < 3) continue;

              items.push({
                jk,
                title: title.slice(0, 120),
                company: (companyEl?.textContent || 'Indeed Employer').trim().slice(0, 80),
                location: (locEl?.textContent || 'Türkiye').trim().slice(0, 80),
                url: `https://tr.indeed.com/viewjob?jk=${jk}`,
              });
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
              source: 'indeed_tr',
              externalId: c.jk,
              title: c.title,
              company: c.company,
              location: c.location,
              workMode: '',
              url: c.url,
              applyUrl: c.url,
              applyStrategy: 'generic_form',
              description: `${c.title} at ${c.company} (${c.location})`,
              isInternational: false,
              isInternship: isInternshipPosting(c.title),
            });
          }
        } catch {
          // Continue on error
        }
      }
    } finally {
      await handle.release();
    }

    return results;
  },
};
