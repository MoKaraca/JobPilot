import { detectApplyStrategy } from '../automation/ats-detector.js';
import { openScraperPage } from '../automation/browser.js';
import { generateJson, isAiConfigured } from '../brain/ai.js';
import { scanSingleAtsTarget } from './ats-boards.js';
import { DiscoveredJob, JobScanner, ScanContext, ScanDiagnostics } from './types.js';
import {
  canonicalExternalId,
  extractEmailFromText,
  isEuropeanOrRemoteLocation,
  isInternshipPosting,
  isNoiseOrOffTargetPosting,
  isTurkeyLocation,
  matchesAnyQuery,
  politeFetch,
  stripHtml,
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

/**
 * Fast, deterministic HTTP HTML & JSON-LD extractor for university career centers,
 * technopark job boards (YTÜ Teknopark, İTÜ ARI Teknokent, ODTÜ Teknokent, Bilkent Cyberpark),
 * and company /careers or /kariyer pages — requires zero browser or LLM calls.
 */
export function extractDeterministicCareerPageJobs(
  html: string,
  baseUrl: string
): Array<{ title: string; company: string; location: string; url: string; description: string }> {
  const out: Array<{
    title: string;
    company: string;
    location: string;
    url: string;
    description: string;
  }> = [];
  const seen = new Set<string>();
  let defaultCompany = 'Career Portal';
  try {
    defaultCompany = new URL(baseUrl).hostname.replace(/^www\./i, '');
  } catch {
    // Keep fallback
  }

  // 1. JSON-LD JobPosting / ItemList
  const ldBlocks = [
    ...html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi),
  ];
  for (const blk of ldBlocks) {
    try {
      const parsed = JSON.parse(blk[1]);
      const nodes = Array.isArray(parsed)
        ? parsed
        : parsed?.['@type'] === 'JobPosting'
          ? [parsed]
          : Array.isArray(parsed?.itemListElement)
            ? parsed.itemListElement.map((e: Record<string, unknown>) => e.item || e)
            : [];
      for (const node of nodes) {
        if (!node || typeof node !== 'object') continue;
        const title = String(node.title || node.name || '').trim();
        const rawHref = String(node.url || '').trim();
        if (!title || !rawHref) continue;
        const fullUrl = new URL(rawHref, baseUrl).toString().split('#')[0];
        if (seen.has(fullUrl)) continue;
        seen.add(fullUrl);
        const company = String(node.hiringOrganization?.name || defaultCompany).trim();
        const location = String(
          node.jobLocation?.address?.addressLocality ||
            node.jobLocation?.address?.addressCountry ||
            ''
        ).trim();
        const description = stripHtml(String(node.description || '')).slice(0, 3500);
        out.push({ title, company, location, url: fullUrl, description });
      }
    } catch {
      // Ignore malformed JSON-LD
    }
  }

  // 2. Career/internship anchor pattern extraction
  const jobPathRx =
    /(?:\/(?:job|jobs|career|careers|kariyer|ilan|ilanlar|is-ilani|staj|stajyer|position|opening|vacancy|opportunity|duyuru)[s\/_-]|gh_jid=|lever\.co\/|ashbyhq\.com\/|workable\.com\/)/i;
  const navNoiseRx =
    /^(apply|başvur|detay|incele|devamını oku|read more|home|ana sayfa|kariyer|careers|jobs|all jobs|tüm ilanlar|login|giriş|kayıt|privacy|gizlilik|çerez|cookie)$/i;

  const anchorRx = /<a[^>]*href="([^"#]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  for (const m of html.matchAll(anchorRx)) {
    const rawHref = m[1].replace(/&amp;/g, '&').trim();
    if (!rawHref || rawHref.startsWith('javascript:') || rawHref.startsWith('mailto:')) continue;
    let fullUrl = '';
    try {
      fullUrl = new URL(rawHref, baseUrl).toString().split('#')[0];
    } catch {
      continue;
    }
    if (fullUrl === baseUrl.split('#')[0] || seen.has(fullUrl)) continue;

    const text = stripHtml(m[2]).replace(/\s+/g, ' ').trim();
    if (!text || text.length < 5 || text.length > 140 || navNoiseRx.test(text)) continue;

    const looksLikeJobLink =
      jobPathRx.test(fullUrl) ||
      isInternshipPosting(text) ||
      /\b(engineer|developer|intern|staj[a-zçğıöşü]*|mühendis[a-zçğıöşü]*|muhendis[a-z]*|analyst|analist|specialist|uzman)\b/i.test(
        text
      );
    if (!looksLikeJobLink) continue;

    seen.add(fullUrl);
    out.push({
      title: text,
      company: defaultCompany,
      location: isTurkeyLocation(`${baseUrl} ${text}`) ? 'Türkiye' : '',
      url: fullUrl,
      description: `${text} (${defaultCompany})`,
    });
    if (out.length >= 40) break;
  }

  return out;
}

export async function scanCustomCareerUrl(
  careerUrl: string,
  ctx?: ScanContext,
  diag?: ScanDiagnostics
): Promise<DiscoveredJob[]> {
  const d = diag || ctx?.diagnostics;
  const subCtx = ctx && d ? { ...ctx, diagnostics: d } : ctx;

  // 1. Fast zero-browser ATS API path
  const atsTarget = tryParseAtsTargetFromUrl(careerUrl);
  if (atsTarget && subCtx) {
    const atsJobs = await scanSingleAtsTarget(atsTarget, subCtx);
    if (atsJobs.length > 0) return atsJobs;
  }

  const filterAndMapCandidates = (
    rawItems: Array<{
      title: string;
      company: string;
      location: string;
      url: string;
      description?: string;
    }>
  ): DiscoveredJob[] => {
    const mapped: DiscoveredJob[] = [];
    for (const j of rawItems) {
      if (!j.title || !j.url) continue;
      if (d) d.fetchedRaw++;
      const desc = j.description || `${j.title} at ${j.company || careerUrl}`;
      if (isNoiseOrOffTargetPosting(j.title, desc, ctx?.excludedKeywords, ctx?.queries)) {
        if (d) d.droppedNoise++;
        continue;
      }
      const isIntern = isInternshipPosting(j.title, desc);
      if (ctx?.internshipOnly && !isIntern) {
        if (d) d.droppedNonIntern++;
        continue;
      }
      if (
        ctx &&
        ctx.queries.length > 0 &&
        !matchesAnyQuery(`${j.title} ${j.company} ${desc}`, ctx.queries, ctx.internshipOnly)
      ) {
        if (d) d.droppedQuery++;
        continue;
      }
      const detected = detectApplyStrategy(j.url, undefined, extractEmailFromText(desc));
      const inTr = isTurkeyLocation(`${j.location} ${careerUrl} ${j.title}`);
      const intl = !inTr && isEuropeanOrRemoteLocation(j.location || '', ctx?.targetCountries || []);
      mapped.push({
        source: 'custom_url',
        externalId: canonicalExternalId(j.url),
        title: j.title,
        company: j.company || new URL(careerUrl).hostname,
        location: j.location || (inTr ? 'Türkiye' : intl ? 'Europe' : 'Remote'),
        workMode: /remote|uzaktan/i.test(`${j.title} ${j.location}`) ? 'Remote' : '',
        url: j.url,
        applyUrl: detected.resolvedApplyUrl,
        applyStrategy: detected.strategy,
        applyEmail: extractEmailFromText(desc),
        description: desc,
        isInternational: intl,
        isInternship: isIntern,
      });
    }
    return mapped;
  };

  // 2. Fast HTTP HTML / JSON-LD extraction (works for university career centers, technoparks & SSR pages without browser/AI)
  try {
    const res = await politeFetch(careerUrl, { timeoutMs: 12000, retries: 1 });
    if (res.ok) {
      const html = await res.text();
      const deterministic = extractDeterministicCareerPageJobs(html, careerUrl);
      if (deterministic.length > 0) {
        const filtered = filterAndMapCandidates(deterministic);
        if (filtered.length > 0 || ctx?.allowBrowser === false || !isAiConfigured()) {
          return filtered;
        }
      }
    }
  } catch {
    // Fall through to browser + AI extractor if allowed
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

    return filterAndMapCandidates(parsed.jobs || []);
  } catch {
    return [];
  } finally {
    await handle.release();
  }
}

export const erasmusCareersScanner: JobScanner = {
  id: 'erasmus_careers',
  name: 'Erasmus Careers (Best-Effort)',
  async scan(ctx: ScanContext, diag?: ScanDiagnostics): Promise<DiscoveredJob[]> {
    const d = diag || ctx.diagnostics;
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
          document.querySelectorAll<HTMLAnchorElement>(
            'a[href*="/traineeship"], a[href*="/offer"], a[href*="/job"]'
          )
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
        if (d) d.fetchedRaw++;
        if (isNoiseOrOffTargetPosting(c.title, '', ctx.excludedKeywords, enQueries)) {
          if (d) d.droppedNoise++;
          continue;
        }
        if (enQueries.length > 0 && !matchesAnyQuery(`${c.title} ${c.company}`, enQueries, true)) {
          if (d) d.droppedQuery++;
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
