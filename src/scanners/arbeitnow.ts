import { detectApplyStrategy } from '../automation/ats-detector.js';
import { DiscoveredJob, JobScanner, ScanContext } from './types.js';
import {
  extractEmailFromText,
  isEuropeanOrRemoteLocation,
  isInternshipPosting,
  isNoiseOrOffTargetPosting,
  isSeniorExclusion,
  matchesAnyQuery,
  politeFetch,
  stripHtml,
} from './utils.js';

export const arbeitnowScanner: JobScanner = {
  id: 'arbeitnow',
  name: 'Arbeitnow (EU & Remote)',
  async scan(ctx: ScanContext): Promise<DiscoveredJob[]> {
    if (!ctx.internationalEnabled || ctx.searchScope === 'domestic') {
      return [];
    }

    const results: DiscoveredJob[] = [];
    const seen = new Set<string>();

    for (let page = 1; page <= 3; page++) {
      try {
        const res = await politeFetch(`https://www.arbeitnow.com/api/job-board-api?page=${page}`, {
          timeoutMs: 12000,
        });
        if (!res.ok) break;
        const json = (await res.json()) as {
          data?: Array<{
            slug: string;
            company_name?: string;
            title?: string;
            description?: string;
            remote?: boolean;
            url?: string;
            tags?: string[];
            job_types?: string[];
            location?: string;
            created_at?: number;
          }>;
        };

        const rows = json.data || [];
        if (rows.length === 0) break;

        for (const item of rows) {
          const slug = item.slug;
          if (!slug || seen.has(slug)) continue;
          seen.add(slug);

          const title = (item.title || '').trim();
          const description = stripHtml(item.description || '');
          if (isNoiseOrOffTargetPosting(title, description)) continue;
          const location = (item.location || '').trim();
          const tags = [...(item.tags || []), ...(item.job_types || [])];
          const isIntern = isInternshipPosting(title, description, tags);

          if (ctx.internshipOnly && !isIntern) continue;
          if (ctx.internshipOnly && isSeniorExclusion(title)) continue;

          if (
            location &&
            !item.remote &&
            !isEuropeanOrRemoteLocation(location, ctx.targetCountries)
          ) {
            continue;
          }

          const enQueries = ctx.enQueries && ctx.enQueries.length > 0 ? ctx.enQueries : ctx.queries;
          if (!matchesAnyQuery(`${title} ${tags.join(' ')} ${description.slice(0, 600)}`, enQueries, ctx.internshipOnly)) {
            continue;
          }

          const applyEmail = extractEmailFromText(item.description || description);
          const url = item.url || `https://www.arbeitnow.com/jobs/${slug}`;
          const detected = detectApplyStrategy(url, undefined, applyEmail, 'arbeitnow');

          results.push({
            source: 'arbeitnow',
            externalId: slug,
            title,
            company: (item.company_name || 'EU Employer').trim(),
            location: location || (item.remote ? 'Remote EU' : 'Europe'),
            workMode: item.remote ? 'Remote' : 'On-site/Hybrid',
            url,
            applyUrl: detected.resolvedApplyUrl,
            applyStrategy: detected.strategy,
            applyEmail,
            description: description.slice(0, 5000),
            isInternational: true,
            isInternship: isIntern,
            postedAt: item.created_at ? new Date(item.created_at * 1000).toISOString() : undefined,
          });

          if (results.length >= 25) return results;
        }
      } catch {
        break;
      }
    }

    return results;
  },
};
