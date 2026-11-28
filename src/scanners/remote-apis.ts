import { detectApplyStrategy } from '../automation/ats-detector.js';
import { DiscoveredJob, JobScanner, ScanContext } from './types.js';
import {
  canonicalExternalId,
  extractEmailFromText,
  isEuropeanOrRemoteLocation,
  isInternshipPosting,
  isNoiseOrOffTargetPosting,
  isSeniorExclusion,
  matchesAnyQuery,
  politeFetch,
  stripHtml,
} from './utils.js';

export const remoteApisScanner: JobScanner = {
  id: 'remote_apis',
  name: 'Remotive / Himalayas / Jobicy (Remote EU & Global)',
  async scan(ctx: ScanContext): Promise<DiscoveredJob[]> {
    if (!ctx.internationalEnabled || ctx.searchScope === 'domestic') {
      return [];
    }

    const results: DiscoveredJob[] = [];
    const seen = new Set<string>();

    // Always query English tech terms on English-only remote APIs (never send Turkish queries!)
    const enQueries =
      ctx.enQueries && ctx.enQueries.length > 0
        ? ctx.enQueries
        : ctx.queries.filter((q) => !/[çğıöşüÇĞİÖŞÜ]|\bstaj/i.test(q));
    const remotiveTerms = Array.from(
      new Set(['security', 'devops', ...enQueries.slice(0, 2).map((q) => q.replace(/\bintern\w*\b/gi, '').trim())].filter(Boolean))
    ).slice(0, 3);

    const tasks = [
      // 1. Remotive across top English domain terms
      (async () => {
        for (const term of remotiveTerms) {
          const res = await politeFetch(
            `https://remotive.com/api/remote-jobs?search=${encodeURIComponent(term)}&limit=35`,
            { timeoutMs: 12000 }
          );
          if (!res.ok) continue;
          const data = (await res.json()) as {
            jobs?: Array<{
              id: number;
              url: string;
              title: string;
              company_name: string;
              category?: string;
              tags?: string[];
              job_type?: string;
              candidate_required_location?: string;
              description?: string;
              publication_date?: string;
            }>;
          };
          for (const j of data.jobs || []) {
            const extId = `remotive-${j.id}`;
            if (seen.has(extId)) continue;
            seen.add(extId);

            if (isNoiseOrOffTargetPosting(j.title)) continue;
            const loc = j.candidate_required_location || 'Worldwide';
            if (
              !isEuropeanOrRemoteLocation(loc, ctx.targetCountries) &&
              !/worldwide|anywhere|emea|europe/i.test(loc)
            ) {
              continue;
            }
            const desc = stripHtml(j.description || '');
            const isIntern = isInternshipPosting(j.title, desc, [
              j.job_type || '',
              ...(j.tags || []),
            ]);
            if (ctx.internshipOnly && !isIntern) continue;
            if (ctx.internshipOnly && isSeniorExclusion(j.title)) continue;
            if (
              !matchesAnyQuery(
                `${j.title} ${(j.tags || []).join(' ')} ${desc.slice(0, 500)}`,
                enQueries,
                ctx.internshipOnly
              )
            ) {
              continue;
            }

            const applyEmail = extractEmailFromText(j.description || desc);
            const detected = detectApplyStrategy(j.url, undefined, applyEmail, 'remotive');
            results.push({
              source: 'remote_apis',
              externalId: extId,
              title: j.title,
              company: j.company_name,
              location: loc,
              workMode: 'Remote',
              url: j.url,
              applyUrl: detected.resolvedApplyUrl,
              applyStrategy: detected.strategy,
              applyEmail,
              description: desc.slice(0, 5000),
              isInternational: true,
              isInternship: isIntern,
              postedAt: j.publication_date,
            });
          }
        }
      })(),

      // 2. Himalayas (fixed SHA-256 externalId instead of broken Base64 prefix!)
      (async () => {
        const res = await politeFetch('https://himalayas.app/jobs/api?limit=80', {
          timeoutMs: 12000,
        });
        if (!res.ok) return;
        const data = (await res.json()) as {
          jobs?: Array<{
            guid?: string;
            title: string;
            companyName: string;
            description?: string;
            excerpt?: string;
            employmentType?: string;
            locationRestrictions?: string[];
            applicationLink?: string;
            pubDate?: number;
            categories?: string[];
          }>;
        };
        for (const j of data.jobs || []) {
          const url = j.applicationLink || j.guid || '';
          const extId = canonicalExternalId(url || `${j.companyName}-${j.title}`, 'himalayas');
          if (seen.has(extId)) continue;
          seen.add(extId);

          if (isNoiseOrOffTargetPosting(j.title)) continue;
          const locStr =
            j.locationRestrictions && j.locationRestrictions.length > 0
              ? j.locationRestrictions.join(', ')
              : 'Worldwide';
          if (
            j.locationRestrictions &&
            j.locationRestrictions.length > 0 &&
            !isEuropeanOrRemoteLocation(locStr, ctx.targetCountries)
          ) {
            continue;
          }

          const desc = stripHtml(j.description || j.excerpt || '');
          const isIntern = isInternshipPosting(j.title, desc, [
            j.employmentType || '',
            ...(j.categories || []),
          ]);
          if (ctx.internshipOnly && !isIntern) continue;
          if (ctx.internshipOnly && isSeniorExclusion(j.title)) continue;
          if (
            !matchesAnyQuery(
              `${j.title} ${(j.categories || []).join(' ')} ${desc.slice(0, 500)}`,
              enQueries,
              ctx.internshipOnly
            )
          ) {
            continue;
          }

          const applyEmail = extractEmailFromText(j.description || desc);
          const detected = detectApplyStrategy(url, j.applicationLink, applyEmail, 'himalayas');
          results.push({
            source: 'remote_apis',
            externalId: extId,
            title: j.title,
            company: j.companyName,
            location: locStr,
            workMode: 'Remote',
            url,
            applyUrl: detected.resolvedApplyUrl,
            applyStrategy: detected.strategy,
            applyEmail,
            description: desc.slice(0, 5000),
            isInternational: true,
            isInternship: isIntern,
            postedAt: j.pubDate ? new Date(j.pubDate * 1000).toISOString() : undefined,
          });
        }
      })(),

      // 3. Jobicy
      (async () => {
        const res = await politeFetch('https://jobicy.com/api/v2/remote-jobs?count=50', {
          timeoutMs: 12000,
        });
        if (!res.ok) return;
        const data = (await res.json()) as {
          jobs?: Array<{
            id: number;
            url: string;
            jobTitle: string;
            companyName: string;
            jobGeo?: string;
            jobType?: string[];
            jobDescription?: string;
            pubDate?: string;
          }>;
        };
        for (const j of data.jobs || []) {
          const extId = `jobicy-${j.id}`;
          if (seen.has(extId)) continue;
          seen.add(extId);

          const loc = j.jobGeo || 'Anywhere';
          if (!isEuropeanOrRemoteLocation(loc, ctx.targetCountries) && !/anywhere|worldwide|europe|emea/i.test(loc)) {
            continue;
          }
          const desc = stripHtml(j.jobDescription || '');
          const isIntern = isInternshipPosting(j.jobTitle, desc, j.jobType || []);
          if (ctx.internshipOnly && !isIntern) continue;
          if (ctx.internshipOnly && isSeniorExclusion(j.jobTitle)) continue;
          if (!matchesAnyQuery(`${j.jobTitle} ${desc.slice(0, 500)}`, ctx.queries, ctx.internshipOnly)) {
            continue;
          }

          const applyEmail = extractEmailFromText(j.jobDescription || desc);
          const detected = detectApplyStrategy(j.url, undefined, applyEmail, 'jobicy');
          results.push({
            source: 'remote_apis',
            externalId: extId,
            title: j.jobTitle,
            company: j.companyName,
            location: loc,
            workMode: 'Remote',
            url: j.url,
            applyUrl: detected.resolvedApplyUrl,
            applyStrategy: detected.strategy,
            applyEmail,
            description: desc.slice(0, 5000),
            isInternational: true,
            isInternship: isIntern,
            postedAt: j.pubDate,
          });
        }
      })(),
    ];

    await Promise.allSettled(tasks);
    return results.slice(0, 30);
  },
};
