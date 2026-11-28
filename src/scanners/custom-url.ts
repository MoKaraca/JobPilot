import { detectApplyStrategy } from '../automation/ats-detector.js';
import { openScraperPage } from '../automation/browser.js';
import { generateJson, isAiConfigured } from '../brain/ai.js';
import { scanSingleAtsTarget } from './ats-boards.js';
import { DiscoveredJob, JobScanner, ScanContext } from './types.js';
import {
  canonicalExternalId,
  isEuropeanOrRemoteLocation,
  isInternshipPosting,
  isNoiseOrOffTargetPosting,
  matchesAnyQuery,
} from './utils.js';

function tryParseAtsTargetFromUrl(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    const parts = u.pathname.split('/').filter(Boolean);
    if (
      (host.includes('boards.greenhouse.io') || host.includes('job-boards.greenhouse.io')) &&
      parts[0]
    ) {
      return `greenhouse:${parts[0]}`;
    }
    if ((host.includes('jobs.lever.co') || host.includes('jobs.eu.lever.co')) && parts[0]) {
      return `lever:${parts[0]}`;
    }
    if (host.includes('jobs.ashbyhq.com') && parts[0]) {
      return `ashby:${parts[0]}`;
    }
    if (host.includes('jobs.smartrecruiters.com') && parts[0]) {
      return `smartrecruiters:${parts[0]}`;
    }
    if (host.includes('apply.workable.com') && parts[0]) {
      return `workable:${parts[0]}`;
    }
  } catch {
    // Ignore invalid URL
  }
  return null;
}

export async function scanCustomCareerUrl(
  careerUrl: string,
  ctx?: ScanContext
): Promise<DiscoveredJob[]> {
  // Fast zero-browser path if user pasted a Greenhouse/Lever/Ashby/SmartRecruiters/Workable board URL
  const atsTarget = tryParseAtsTargetFromUrl(careerUrl);
  if (atsTarget && ctx) {
    const atsJobs = await scanSingleAtsTarget(atsTarget, ctx);
    if (atsJobs.length > 0) return atsJobs;
  }

  if (!isAiConfigured() || ctx?.allowBrowser === false) return [];
  const handle = await openScraperPage({ language: 'en' }).catch(() => null);
  if (!handle) return [];
  const page = handle.page;

  try {
    await page.goto(careerUrl, { waitUntil: 'domcontentloaded', timeout: 25000 });
    await page.waitForTimeout(1500);

    const extracted = await page.evaluate(() => {
      const links = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href]'))
        .map((a) => ({
          text: (a.textContent || '').replace(/\s+/g, ' ').trim(),
          href: a.href,
        }))
        .filter((l) => l.text.length > 3 && l.href.startsWith('http'))
        .slice(0, 100);
      return {
        title: document.title || '',
        bodySnippet: (document.body?.innerText || '').slice(0, 4000),
        links,
      };
    });

    const parsed = await generateJson<{
      jobs: Array<{ title: string; company: string; location: string; url: string }>;
    }>({
      tier: 'fast',
      systemInstruction:
        'Extract open job postings from the provided career page links and text. Return JSON {"jobs": []}.',
      prompt: `Career Page URL: ${careerUrl}\nTitle: ${extracted.title}\nLinks:\n${JSON.stringify(
        extracted.links
      )}\n\nReturn JSON: {"jobs": [{"title": "...", "company": "...", "location": "...", "url": "..."}]}`,
    });

    return (parsed.jobs || [])
      .filter((j) => {
        if (!j.title || !j.url) return false;
        if (isNoiseOrOffTargetPosting(j.title)) return false;
        if (ctx?.internshipOnly && !isInternshipPosting(j.title)) return false;
        if (ctx && ctx.queries.length > 0 && !matchesAnyQuery(`${j.title} ${j.company}`, ctx.queries, ctx.internshipOnly)) {
          return false;
        }
        return true;
      })
      .map((j) => {
        const detected = detectApplyStrategy(j.url);
        const intl = isEuropeanOrRemoteLocation(j.location || '', ctx?.targetCountries || []);
        return {
          source: 'custom_url',
          externalId: canonicalExternalId(j.url),
          title: j.title,
          company: j.company || new URL(careerUrl).hostname,
          location: j.location || (intl ? 'Europe' : 'Türkiye'),
          workMode: /remote/i.test(j.location || '') ? 'Remote' : '',
          url: j.url,
          applyUrl: detected.resolvedApplyUrl,
          applyStrategy: detected.strategy,
          description: `${j.title} at ${j.company || careerUrl}`,
          isInternational: intl,
          isInternship: isInternshipPosting(j.title),
        };
      });
  } catch {
    return [];
  } finally {
    await handle.release();
  }
}

export const erasmusCareersScanner: JobScanner = {
  id: 'erasmus_careers',
  name: 'Erasmus Careers (Best-Effort)',
  async scan(ctx: ScanContext): Promise<DiscoveredJob[]> {
    if (!ctx.internationalEnabled || ctx.searchScope === 'domestic' || ctx.allowBrowser === false) {
      return [];
    }
    const results: DiscoveredJob[] = [];
    const handle = await openScraperPage({ language: 'en' }).catch(() => null);
    if (!handle) return [];
    const page = handle.page;

    try {
      const resp = await page.goto('https://www.erasmuscareers.org/traineeships', {
        waitUntil: 'domcontentloaded',
        timeout: 18000,
      });
      await page.waitForTimeout(1500);
      const title = (await page.title()).toLowerCase();
      if ((resp && resp.status() === 403) || title.includes('just a moment')) {
        throw new Error('Cloudflare challenge active on erasmuscareers.org (manual browser check recommended).');
      }

      const cards = await page.evaluate(() => {
        const links = Array.from(
          document.querySelectorAll<HTMLAnchorElement>('a[href*="/traineeship"], a[href*="/offer"], a[href*="/job"]')
        );
        const seen = new Set<string>();
        const out: Array<{ title: string; company: string; location: string; url: string }> = [];
        for (const a of links) {
          const href = a.href.split('?')[0];
          if (!href || seen.has(href)) continue;
          seen.add(href);
          const card = a.closest('article, li, div') || a;
          const t = (card.querySelector('h2, h3, h4')?.textContent || a.textContent || '')
            .replace(/\s+/g, ' ')
            .trim();
          if (!t || t.length < 4) continue;
          const comp = (card.querySelector('[class*="company"], span')?.textContent || 'Erasmus Host').trim();
          out.push({ title: t.slice(0, 120), company: comp.slice(0, 80), location: 'Europe', url: href });
          if (out.length >= 15) break;
        }
        return out;
      });

      const enQueries = ctx.enQueries && ctx.enQueries.length > 0 ? ctx.enQueries : ctx.queries;
      for (const c of cards) {
        if (isNoiseOrOffTargetPosting(c.title)) continue;
        if (enQueries.length > 0 && !matchesAnyQuery(`${c.title} ${c.company}`, enQueries, true)) {
          continue;
        }
        results.push({
          source: 'erasmus_careers',
          externalId: canonicalExternalId(c.url),
          title: c.title,
          company: c.company,
          location: c.location,
          workMode: 'On-site',
          url: c.url,
          applyUrl: c.url,
          applyStrategy: 'generic_form',
          description: `${c.title} at ${c.company} (Erasmus+ Traineeship)`,
          isInternational: true,
          isInternship: true,
        });
      }
    } finally {
      await handle.release();
    }

    return results;
  },
};
