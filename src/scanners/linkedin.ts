import { detectApplyStrategy } from '../automation/ats-detector.js';
import { DiscoveredJob, JobScanner, ScanContext } from './types.js';
import {
  extractEmailFromText,
  isInternshipPosting,
  isNoiseOrOffTargetPosting,
  isSeniorExclusion,
  matchesAnyQuery,
  politeFetch,
  stripHtml,
} from './utils.js';

export interface LinkedInCard {
  id: string;
  title: string;
  company: string;
  location: string;
  url: string;
  postedAt?: string;
}

export function parseLinkedInGuestCards(html: string): LinkedInCard[] {
  const cards: LinkedInCard[] = [];
  const seen = new Set<string>();
  const blocks = html.split(/<li\b[^>]*>/i).slice(1);

  for (const block of blocks) {
    const lower = block.toLowerCase();
    if (
      lower.includes('no longer accepting applications') ||
      lower.includes('artık başvuru kabul edilmiyor')
    ) {
      continue;
    }

    const linkMatch = block.match(/href="([^"]*\/jobs\/view\/[^"]+)"/i);
    if (!linkMatch) continue;
    const rawUrl = linkMatch[1].split('?')[0];
    const idMatch = rawUrl.match(/(\d{6,})(?:\/)?$/);
    if (!idMatch) continue;
    const id = idMatch[1];
    if (seen.has(id)) continue;
    seen.add(id);

    const titleMatch =
      block.match(/class="[^"]*base-search-card__title[^"]*"[^>]*>([\s\S]*?)<\/h3>/i) ||
      block.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i);
    const companyMatch =
      block.match(/class="[^"]*base-search-card__subtitle[^"]*"[^>]*>([\s\S]*?)<\/h4>/i) ||
      block.match(/<h4[^>]*>([\s\S]*?)<\/h4>/i);
    const locMatch = block.match(
      /class="[^"]*job-search-card__location[^"]*"[^>]*>([\s\S]*?)<\/span>/i
    );
    const timeMatch = block.match(/<time[^>]*datetime="([^"]+)"/i);

    const title = stripHtml(titleMatch?.[1] || '').slice(0, 140);
    const company = stripHtml(companyMatch?.[1] || 'LinkedIn Employer').slice(0, 90);
    const location = stripHtml(locMatch?.[1] || '').slice(0, 90);
    if (!title || title.length < 3) continue;

    cards.push({
      id,
      title,
      company: company || 'LinkedIn Employer',
      location,
      url: `https://www.linkedin.com/jobs/view/${id}/`,
      postedAt: timeMatch?.[1],
    });
    if (cards.length >= 25) break;
  }

  return cards;
}

function unwrapLinkedInRedirect(rawHref: string): string {
  const cleaned = rawHref.replace(/&amp;/g, '&').trim();
  try {
    const parsed = new URL(cleaned);
    if (parsed.hostname.includes('linkedin.com') && parsed.searchParams.has('url')) {
      return parsed.searchParams.get('url') || cleaned;
    }
    return cleaned;
  } catch {
    return cleaned;
  }
}

export function parseLinkedInDetailHtml(html: string): {
  closed: boolean;
  description: string;
  externalApplyUrl: string;
} {
  const lower = html.toLowerCase();
  const closed =
    lower.includes('no longer accepting applications') ||
    lower.includes('artık başvuru kabul edilmiyor') ||
    lower.includes('applications are closed') ||
    lower.includes('başvurular kapandı') ||
    lower.includes('closed-job');

  let externalApplyUrl = '';
  const codeApplyMatch = html.match(/id="applyUrl"[^>]*><!--\s*"([^"]+)"\s*-->/i);
  if (codeApplyMatch?.[1]) {
    externalApplyUrl = unwrapLinkedInRedirect(codeApplyMatch[1]);
  } else {
    const applyHrefMatch = html.match(
      /<a[^>]*class="[^"]*apply-button[^"]*"[^>]*href="([^"]+)"/i
    );
    if (applyHrefMatch?.[1] && !applyHrefMatch[1].includes('linkedin.com/jobs')) {
      externalApplyUrl = unwrapLinkedInRedirect(applyHrefMatch[1]);
    }
  }

  const descBlockMatch =
    html.match(/class="[^"]*show-more-less-html__markup[^"]*"[^>]*>([\s\S]*?)<\/div>/i) ||
    html.match(/class="[^"]*description__text[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
  const description = stripHtml(descBlockMatch?.[1] || html).slice(0, 5000);

  return { closed, description, externalApplyUrl };
}

export const linkedinScanner: JobScanner = {
  id: 'linkedin',
  name: 'LinkedIn (TR & EU Internships)',
  async scan(ctx: ScanContext): Promise<DiscoveredJob[]> {
    const results: DiscoveredJob[] = [];
    const seenIds = new Set<string>();
    const searchTasks: Array<{
      query: string;
      location: string;
      isIntl: boolean;
      useExpFilter: boolean;
      start: string;
      tpr: string;
    }> = [];

    const trOnly = (ctx.trQueries || []).filter((q) =>
      /[çğıöşüÇĞİÖŞÜ]|\b(staj|stajyer|stajyeri|mühendis|aday)\b/i.test(q)
    );
    const enQueries = (ctx.enQueries && ctx.enQueries.length > 0 ? ctx.enQueries : ctx.queries).slice(0, 6);
    const trQueries = Array.from(
      new Set([
        ...(trOnly.length > 0 ? trOnly : ctx.trQueries || ctx.queries).slice(0, 6),
        ...enQueries.slice(0, 5),
      ])
    );

    if (ctx.searchScope !== 'international') {
      const trLoc = 'Turkey';
      const domesticList = trQueries.length > 0 ? trQueries : ctx.queries.slice(0, 8);
      for (const [idx, q] of domesticList.entries()) {
        searchTasks.push({
          query: q,
          location: trLoc,
          isIntl: false,
          useExpFilter: ctx.internshipOnly || /\b(intern|staj|stajyer|trainee)\b/i.test(q),
          start: '0',
          tpr: 'r2592000',
        });
        // LinkedIn Guest API returns 10 cards per page; fetch page 2 (start=10) on top domestic queries
        if (idx < 4) {
          searchTasks.push({
            query: q,
            location: trLoc,
            isIntl: false,
            useExpFilter: ctx.internshipOnly || /\b(intern|staj|stajyer|trainee)\b/i.test(q),
            start: '10',
            tpr: 'r2592000',
          });
        }
      }
      if (ctx.internshipOnly) {
        const explicitInternQueries = domesticList
          .filter((q) => /\b(intern|internship|staj|stajyer|stajyeri)\b/i.test(q))
          .slice(0, 3);
        for (const q of explicitInternQueries) {
          searchTasks.push({
            query: q,
            location: trLoc,
            isIntl: false,
            useExpFilter: false,
            start: '0',
            tpr: 'r2592000',
          });
        }
      }
    }

    if (ctx.internationalEnabled && ctx.searchScope !== 'domestic') {
      const countries = (
        ctx.targetCountries.length > 0 ? ctx.targetCountries : ['Germany', 'Netherlands', 'Poland']
      )
        .filter((c) => !/turkey|türkiye|remote\s*eu/i.test(c))
        .slice(0, 5);

      for (const q of enQueries.slice(0, 4)) {
        const internQuery = /\b(intern|trainee|werkstudent)\b/i.test(q) ? q : `${q} Intern`;
        for (const country of countries) {
          searchTasks.push({
            query: internQuery,
            location: country,
            isIntl: true,
            useExpFilter: true,
            start: '0',
            tpr: 'r604800',
          });
        }
      }
    }

    let detailFetches = 0;
    const maxDetailsPerScan = ctx.searchScope === 'domestic' ? 35 : 24;
    let consecutive429 = 0;

    for (const task of searchTasks) {
      if (consecutive429 >= 2) break;

      const params = new URLSearchParams({
        keywords: task.query,
        location: task.location,
        f_TPR: task.tpr,
        sortBy: 'DD',
        start: task.start,
      });
      if (task.useExpFilter) params.set('f_E', '1');
      if (ctx.linkedinEasyApplyOnly) params.set('f_AL', 'true');

      const searchUrl = `https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?${params.toString()}`;
      try {
        const res = await politeFetch(searchUrl, { timeoutMs: 12000, retries: 1 });
        if (res.status === 429) {
          consecutive429++;
          await new Promise((r) => setTimeout(r, 3200));
          continue;
        }
        consecutive429 = 0;
        if (!res.ok) continue;

        const html = await res.text();
        const cards = parseLinkedInGuestCards(html);

        for (const c of cards) {
          if (seenIds.has(c.id)) continue;
          seenIds.add(c.id);

          if (isNoiseOrOffTargetPosting(c.title)) continue;
          if (ctx.internshipOnly && isSeniorExclusion(c.title)) continue;
          const allQueries = Array.from(new Set([...ctx.queries, ...enQueries, ...trQueries]));
          if (!matchesAnyQuery(`${c.title} ${c.company}`, allQueries, ctx.internshipOnly)) continue;

          let description = `${c.title} at ${c.company} (${c.location || task.location})`;
          let externalApplyUrl = '';

          if (detailFetches < maxDetailsPerScan && consecutive429 === 0) {
            detailFetches++;
            try {
              await new Promise((r) => setTimeout(r, 950));
              const dRes = await politeFetch(
                `https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${c.id}`,
                { timeoutMs: 10000, retries: 0 }
              );
              if (dRes.status === 429) {
                consecutive429++;
              } else if (dRes.ok) {
                const detail = parseLinkedInDetailHtml(await dRes.text());
                if (detail.closed) continue;
                if (detail.description.length > 60) description = detail.description;
                if (detail.externalApplyUrl) externalApplyUrl = detail.externalApplyUrl;
              }
            } catch {
              // Keep card summary on transient detail error
            }
          }

          if (isNoiseOrOffTargetPosting(c.title, description)) continue;
          const isIntern = isInternshipPosting(c.title, description);
          if (ctx.internshipOnly && (!isIntern || isSeniorExclusion(c.title))) continue;

          const applyEmail = extractEmailFromText(description);
          const detected = detectApplyStrategy(c.url, externalApplyUrl, applyEmail, 'linkedin');

          results.push({
            source: 'linkedin',
            externalId: c.id,
            title: c.title,
            company: c.company,
            location: c.location || task.location,
            workMode: /remote|uzaktan/i.test(`${c.title} ${c.location}`) ? 'Remote' : '',
            url: c.url,
            applyUrl: detected.resolvedApplyUrl,
            applyStrategy: detected.strategy,
            applyEmail,
            description,
            isInternational: task.isIntl,
            isInternship: isIntern,
            postedAt: c.postedAt,
          });
        }

        await new Promise((r) => setTimeout(r, 1100));
      } catch {
        // Continue to next search task
      }
    }

    return results;
  },
};
