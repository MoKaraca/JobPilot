import { ApplyStrategy } from '../db/database.js';

export const AUTO_APPLY_STRATEGIES: ReadonlySet<ApplyStrategy> = new Set([
  'greenhouse',
  'lever',
  'ashby',
  'smartrecruiters',
  'workable',
  'linkedin_easy_apply',
  'email',
]);

export function isAutoApplyReady(strategy: ApplyStrategy): boolean {
  return AUTO_APPLY_STRATEGIES.has(strategy);
}

function appendPathSuffix(rawUrl: string, suffix: string): string {
  try {
    const parsed = new URL(rawUrl);
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    if (!cleanPath.toLowerCase().endsWith(suffix.toLowerCase())) {
      parsed.pathname = `${cleanPath}${suffix}`;
    } else {
      parsed.pathname = cleanPath;
    }
    return parsed.toString();
  } catch {
    const base = rawUrl.split('?')[0].replace(/\/+$/, '');
    return base.toLowerCase().endsWith(suffix.toLowerCase()) ? rawUrl : `${base}${suffix}`;
  }
}

function checkAtsUrl(candidate: string): { strategy: ApplyStrategy; resolvedApplyUrl: string } | null {
  if (!candidate) return null;
  const lower = candidate.toLowerCase();

  if (lower.startsWith('mailto:')) {
    return { strategy: 'email', resolvedApplyUrl: candidate };
  }

  if (
    lower.includes('boards.greenhouse.io') ||
    lower.includes('job-boards.greenhouse.io') ||
    lower.includes('job-boards.eu.greenhouse.io') ||
    lower.includes('gh_jid=')
  ) {
    return { strategy: 'greenhouse', resolvedApplyUrl: candidate };
  }

  if (lower.includes('jobs.lever.co') || lower.includes('jobs.eu.lever.co')) {
    return { strategy: 'lever', resolvedApplyUrl: appendPathSuffix(candidate, '/apply') };
  }

  if (lower.includes('jobs.ashbyhq.com')) {
    return { strategy: 'ashby', resolvedApplyUrl: appendPathSuffix(candidate, '/application') };
  }

  if (lower.includes('jobs.smartrecruiters.com')) {
    return { strategy: 'smartrecruiters', resolvedApplyUrl: candidate };
  }

  if (lower.includes('apply.workable.com')) {
    return { strategy: 'workable', resolvedApplyUrl: candidate };
  }

  if (lower.includes('linkedin.com/jobs')) {
    return { strategy: 'linkedin_easy_apply', resolvedApplyUrl: candidate };
  }

  return null;
}

export function detectApplyStrategy(
  url: string,
  applyUrl?: string,
  applyEmail?: string,
  source?: string
): { strategy: ApplyStrategy; resolvedApplyUrl: string } {
  const cleanApplyUrl = (applyUrl || '').trim();
  const cleanUrl = (url || '').trim();
  const cleanEmail = (applyEmail || '').trim();

  // Prioritize explicit applyUrl if it points to a known ATS or mailto
  if (cleanApplyUrl) {
    const atsFromApply = checkAtsUrl(cleanApplyUrl);
    if (atsFromApply) return atsFromApply;
  }

  // Fallback to primary listing URL for ATS matching
  if (cleanUrl) {
    const atsFromUrl = checkAtsUrl(cleanUrl);
    if (atsFromUrl) return atsFromUrl;
  }

  const preferredUrl = cleanApplyUrl || cleanUrl;
  const isAggregatorHost =
    /arbeitnow\.com|remotive\.com|jobicy\.com|himalayas\.app|erasmusintern\.org|erasmuscareers\.org/i.test(
      preferredUrl
    );

  if (cleanEmail && (!preferredUrl || source === 'email' || isAggregatorHost)) {
    return {
      strategy: 'email',
      resolvedApplyUrl: `mailto:${cleanEmail}`,
    };
  }

  return {
    strategy: 'generic_form',
    resolvedApplyUrl: preferredUrl,
  };
}
