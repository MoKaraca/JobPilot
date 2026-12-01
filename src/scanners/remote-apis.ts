import { detectApplyStrategy } from '../automation/ats-detector.js';
import { DiscoveredJob, JobScanner, ScanContext, ScanDiagnostics } from './types.js';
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
  async scan(ctx: ScanContext, diag?: ScanDiagnostics): Promise<DiscoveredJob[]> {
    const d = diag || ctx.diagnostics;
    if (!ctx.internationalEnabled || ctx.searchScope === 'domestic') {
      return [];
    }

    const results: DiscoveredJob[] = [];
    const seen = new Set<string>();

    // Query user's English search terms directly (no hardcoded tech-only prefix)
    const enQueries =
      ctx.enQueries && ctx.enQueries.length > 0
        ? ctx.enQueries
        : ctx.queries.filter((q) => !/[çğıöşüÇĞİÖŞÜ]|\bstaj/i.test(q));
    const cleanedStems = enQueries
      .map((q) => q.replace(/\b(intern|internship|trainee|working\s*student)\b/gi, '').trim())
      .filter((s) => s.length >= 2);
    const remotiveTerms = Array.from(
      new Set(cleanedStems.length > 0 ? cleanedStems : ['intern'])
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
            if (d) d.fetchedRaw++;

            if (isNoiseOrOffTargetPosting(j.title, '', ctx.excludedKeywords, enQueries)) {
              if (d) d.droppedNoise++;
              continue;
            }
            const loc = j.candidate_required_location || 'Worldwide';
            if (
              !isEuropeanOrRemoteLocation(loc, ctx.targetCountries) &&
              !/worldwide|anywhere|emea|europe/i.test(loc)
            ) {
              if (d) d.droppedLocation++;
              continue;
            }
            const desc = stripHtml(j.description || '');
            const isIntern = isInternshipPosting(j.title, desc, [
              j.job_type || '',
              ...(j.tags || []),
            ]);
            if (ctx.internshipOnly && (!isIntern || isSeniorExclusion(j.title))) {
              if (d) d.droppedNonIntern++;
              continue;
            }
            if (
              !matchesAnyQuery(
                `${j.title} ${(j.tags || []).join(' ')} ${desc.slice(0, 500)}`,
                enQueries,
                ctx.internshipOnly
              )
            ) {
              if (d) d.droppedQuery++;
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
          if (d) d.fetchedRaw++;

          if (isNoiseOrOffTargetPosting(j.title, '', ctx.excludedKeywords, enQueries)) {
            if (d) d.droppedNoise++;
            continue;
          }
          const locStr =
            j.locationRestrictions && j.locationRestrictions.length > 0
              ? j.locationRestrictions.join(', ')
              : 'Worldwide';
          if (
            j.locationRestrictions &&
            j.locationRestrictions.length > 0 &&
            !isEuropeanOrRemoteLocation(locStr, ctx.targetCountries)
          ) {
            if (d) d.droppedLocation++;
            continue;
          }

          const desc = stripHtml(j.description || j.excerpt || '');
          const isIntern = isInternshipPosting(j.title, desc, [
            j.employmentType || '',
            ...(j.categories || []),
          ]);
          if (ctx.internshipOnly && (!isIntern || isSeniorExclusion(j.title))) {
            if (d) d.droppedNonIntern++;
            continue;
          }
          if (
            !matchesAnyQuery(
              `${j.title} ${(j.categories || []).join(' ')} ${desc.slice(0, 500)}`,
              enQueries,
              ctx.internshipOnly
            )
          ) {
            if (d) d.droppedQuery++;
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
          if (d) d.fetchedRaw++;

          if (isNoiseOrOffTargetPosting(j.jobTitle, '', ctx.excludedKeywords, enQueries)) {
            if (d) d.droppedNoise++;
            continue;
          }
          const loc = j.jobGeo || 'Anywhere';
          if (!isEuropeanOrRemoteLocation(loc, ctx.targetCountries) && !/anywhere|worldwide|europe|emea/i.test(loc)) {
            if (d) d.droppedLocation++;
            continue;
          }
          const desc = stripHtml(j.jobDescription || '');
          const isIntern = isInternshipPosting(j.jobTitle, desc, j.jobType || []);
          if (ctx.internshipOnly && (!isIntern || isSeniorExclusion(j.jobTitle))) {
            if (d) d.droppedNonIntern++;
            continue;
          }
          if (!matchesAnyQuery(`${j.jobTitle} ${desc.slice(0, 500)}`, ctx.queries, ctx.internshipOnly)) {
            if (d) d.droppedQuery++;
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
