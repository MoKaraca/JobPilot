import { DiscoveredJob, JobScanner, ScanContext, ScanDiagnostics } from './types.js';
import {
  extractEmailFromText,
  isEuropeanOrRemoteLocation,
  isInternshipPosting,
  isNoiseOrOffTargetPosting,
  isSeniorExclusion,
  isTurkeyLocation,
  matchesAnyQuery,
  politeFetch,
  stripHtml,
} from './utils.js';

function shouldKeepPosting(
  ctx: ScanContext,
  title: string,
  description: string,
  location: string,
  workMode: string,
  tags: string[] = [],
  diag?: ScanDiagnostics
): { keep: boolean; isInternational: boolean; isInternship: boolean } {
  if (diag) diag.fetchedRaw++;

  if (isNoiseOrOffTargetPosting(title, description, ctx.excludedKeywords, ctx.queries)) {
    if (diag) diag.droppedNoise++;
    return { keep: false, isInternational: false, isInternship: false };
  }
  const isIntern = isInternshipPosting(title, description, tags);
  if (ctx.internshipOnly && (!isIntern || isSeniorExclusion(title))) {
    if (diag) diag.droppedNonIntern++;
    return { keep: false, isInternational: false, isInternship: false };
  }

  const locSignal = `${location} ${title}`;
  const inTurkey = isTurkeyLocation(locSignal);
  const inEuOrRemote = isEuropeanOrRemoteLocation(`${locSignal} ${workMode}`, ctx.targetCountries);
  const isIntl = !inTurkey;

  if (ctx.searchScope === 'domestic' && !inTurkey) {
    if (diag) diag.droppedLocation++;
    return { keep: false, isInternational: true, isInternship: isIntern };
  }
  if (ctx.searchScope === 'international' && inTurkey) {
    if (diag) diag.droppedLocation++;
    return { keep: false, isInternational: isIntl, isInternship: isIntern };
  }
  if (!ctx.internationalEnabled && !inTurkey) {
    if (diag) diag.droppedLocation++;
    return { keep: false, isInternational: isIntl, isInternship: isIntern };
  }
  if (ctx.internationalEnabled && isIntl && !inEuOrRemote) {
    if (diag) diag.droppedLocation++;
    return { keep: false, isInternational: isIntl, isInternship: isIntern };
  }

  const queryMatch = matchesAnyQuery(
    `${title} ${tags.join(' ')} ${description.slice(0, 700)}`,
    ctx.queries,
    ctx.internshipOnly
  );
  if (!queryMatch) {
    if (diag) diag.droppedQuery++;
    return { keep: false, isInternational: isIntl, isInternship: isIntern };
  }

  return { keep: true, isInternational: isIntl, isInternship: isIntern };
}

async function scanGreenhouseBoard(slug: string, ctx: ScanContext): Promise<DiscoveredJob[]> {
  const res = await politeFetch(
    `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}/jobs?content=true`,
    { timeoutMs: 12000 }
  );
  if (!res.ok) return [];
  const data = (await res.json()) as {
    jobs?: Array<{
      id: number | string;
      title?: string;
      absolute_url?: string;
      location?: { name?: string };
      content?: string;
      updated_at?: string;
      departments?: Array<{ name?: string }>;
    }>;
  };

  const out: DiscoveredJob[] = [];
  const companyName = slug
    .replace(/[-_]/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());

  for (const job of data.jobs || []) {
    const title = (job.title || '').trim();
    const location = (job.location?.name || '').trim();
    const description = stripHtml(job.content || '');
    const tags = (job.departments || []).map((d) => d.name || '').filter(Boolean);
    const filter = shouldKeepPosting(ctx, title, description, location, '', tags, ctx.diagnostics);
    if (!filter.keep) continue;

    const absUrl = job.absolute_url || `https://boards.greenhouse.io/${slug}/jobs/${job.id}`;
    const directGhUrl = absUrl.includes('greenhouse.io')
      ? absUrl
      : `https://job-boards.greenhouse.io/${slug}/jobs/${job.id}`;

    out.push({
      source: 'greenhouse',
      externalId: `${slug}-${job.id}`,
      title,
      company: companyName,
      location: location || (filter.isInternational ? 'Europe' : 'Türkiye'),
      workMode: /remote/i.test(`${title} ${location}`) ? 'Remote' : '',
      url: absUrl,
      applyUrl: directGhUrl,
      applyStrategy: 'greenhouse',
      applyEmail: extractEmailFromText(description),
      description: description || `${title} at ${companyName}`,
      isInternational: filter.isInternational,
      isInternship: filter.isInternship,
      postedAt: job.updated_at,
    });
    if (out.length >= 15) break;
  }
  return out;
}

async function scanLeverBoard(slug: string, ctx: ScanContext): Promise<DiscoveredJob[]> {
  let res = await politeFetch(
    `https://api.lever.co/v0/postings/${encodeURIComponent(slug)}?mode=json`,
    { timeoutMs: 10000 }
  );
  if (res.status === 404) {
    res = await politeFetch(
      `https://api.eu.lever.co/v0/postings/${encodeURIComponent(slug)}?mode=json`,
      { timeoutMs: 10000 }
    );
  }
  if (!res.ok) return [];

  const postings = (await res.json()) as Array<{
    id: string;
    text?: string;
    hostedUrl?: string;
    applyUrl?: string;
    workplaceType?: string;
    categories?: { location?: string; commitment?: string; team?: string };
    descriptionPlain?: string;
    description?: string;
    createdAt?: number;
  }>;
  if (!Array.isArray(postings)) return [];

  const out: DiscoveredJob[] = [];
  const companyName = slug
    .replace(/[-_]/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());

  for (const post of postings) {
    const title = (post.text || '').trim();
    const location = (post.categories?.location || '').trim();
    const workMode = (post.workplaceType || post.categories?.commitment || '').trim();
    const description =
      (post.descriptionPlain || '').trim() || stripHtml(post.description || '');
    const tags = [post.categories?.commitment || '', post.categories?.team || ''].filter(Boolean);

    const filter = shouldKeepPosting(ctx, title, description, location, workMode, tags, ctx.diagnostics);
    if (!filter.keep) continue;

    const url = post.hostedUrl || `https://jobs.lever.co/${slug}/${post.id}`;
    const applyUrl = post.applyUrl || `${url.replace(/\/+$/, '')}/apply`;

    out.push({
      source: 'lever',
      externalId: `${slug}-${post.id}`,
      title,
      company: companyName,
      location: location || (filter.isInternational ? 'Europe' : 'Türkiye'),
      workMode,
      url,
      applyUrl,
      applyStrategy: 'lever',
      applyEmail: extractEmailFromText(description),
      description: description || `${title} at ${companyName}`,
      isInternational: filter.isInternational,
      isInternship: filter.isInternship,
      postedAt: post.createdAt ? new Date(post.createdAt).toISOString() : undefined,
    });
    if (out.length >= 15) break;
  }
  return out;
}

async function scanAshbyBoard(slug: string, ctx: ScanContext): Promise<DiscoveredJob[]> {
  const res = await politeFetch(
    `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(slug)}`,
    { timeoutMs: 10000 }
  );
  if (!res.ok) return [];
  const data = (await res.json()) as {
    jobs?: Array<{
      id: string;
      title?: string;
      location?: string;
      workplaceType?: string;
      isRemote?: boolean;
      employmentType?: string;
      jobUrl?: string;
      applyUrl?: string;
      descriptionPlain?: string;
      descriptionHtml?: string;
      publishedAt?: string;
      department?: string;
    }>;
  };

  const out: DiscoveredJob[] = [];
  const companyName = slug
    .replace(/[-_]/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());

  for (const job of data.jobs || []) {
    const title = (job.title || '').trim();
    const location = (job.location || '').trim();
    const workMode = job.workplaceType || (job.isRemote ? 'Remote' : '');
    const description =
      (job.descriptionPlain || '').trim() || stripHtml(job.descriptionHtml || '');
    const tags = [job.employmentType || '', job.department || ''].filter(Boolean);

    const filter = shouldKeepPosting(ctx, title, description, location, workMode, tags, ctx.diagnostics);
    if (!filter.keep) continue;

    const jobUrl = job.jobUrl || `https://jobs.ashbyhq.com/${slug}/${job.id}`;
    const applyUrl = job.applyUrl || `${jobUrl.replace(/\/+$/, '')}/application`;

    out.push({
      source: 'ashby',
      externalId: `${slug}-${job.id}`,
      title,
      company: companyName,
      location: location || (filter.isInternational ? 'Europe' : 'Remote'),
      workMode,
      url: jobUrl,
      applyUrl,
      applyStrategy: 'ashby',
      applyEmail: extractEmailFromText(description),
      description: description || `${title} at ${companyName}`,
      isInternational: filter.isInternational,
      isInternship: filter.isInternship,
      postedAt: job.publishedAt,
    });
    if (out.length >= 15) break;
  }
  return out;
}

async function scanSmartRecruitersBoard(slug: string, ctx: ScanContext): Promise<DiscoveredJob[]> {
  type SrPosting = {
    id: string;
    name?: string;
    company?: { name?: string };
    location?: { city?: string; country?: string; remote?: boolean };
    typeOfEmployment?: { label?: string };
    releasedDate?: string;
  };
  const urls: string[] = [];
  if (ctx.searchScope !== 'international') {
    urls.push(
      `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(slug)}/postings?country=tr&limit=60`
    );
  }
  if (ctx.internationalEnabled && ctx.searchScope !== 'domestic') {
    urls.push(
      `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(slug)}/postings?limit=60`
    );
  }

  const allItems: SrPosting[] = [];
  const seenIds = new Set<string>();
  for (const url of urls) {
    try {
      const res = await politeFetch(url, { timeoutMs: 10000 });
      if (!res.ok) continue;
      const data = (await res.json()) as { content?: SrPosting[] };
      for (const item of data.content || []) {
        if (!item.id || seenIds.has(item.id)) continue;
        seenIds.add(item.id);
        allItems.push(item);
      }
    } catch {
      // Continue
    }
  }

  const out: DiscoveredJob[] = [];
  for (const item of allItems) {
    const title = (item.name || '').trim();
    const country = item.location?.country || '';
    const city = item.location?.city || '';
    const location = [city, country].filter(Boolean).join(', ');
    const workMode = item.location?.remote ? 'Remote' : '';
    const tags = [item.typeOfEmployment?.label || ''].filter(Boolean);

    const filter = shouldKeepPosting(ctx, title, '', location, workMode, tags, ctx.diagnostics);
    if (!filter.keep) continue;

    let description = `${title} at ${item.company?.name || slug} (${location})`;
    let applyUrl = `https://jobs.smartrecruiters.com/${slug}/${item.id}`;
    try {
      const detailRes = await politeFetch(
        `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(slug)}/postings/${item.id}`,
        { timeoutMs: 8000 }
      );
      if (detailRes.ok) {
        const detail = (await detailRes.json()) as {
          postingUrl?: string;
          applyUrl?: string;
          jobAd?: { sections?: Record<string, { title?: string; text?: string }> };
        };
        if (detail.applyUrl || detail.postingUrl) {
          applyUrl = detail.applyUrl || detail.postingUrl || applyUrl;
        }
        const sections = Object.values(detail.jobAd?.sections || {})
          .map((s) => `${s.title || ''}\n${stripHtml(s.text || '')}`)
          .join('\n\n')
          .trim();
        if (sections) description = sections.slice(0, 5000);
      }
    } catch {
      // Keep summary description
    }

    out.push({
      source: 'smartrecruiters',
      externalId: `${slug}-${item.id}`,
      title,
      company: item.company?.name || slug,
      location: location || 'Europe',
      workMode,
      url: `https://jobs.smartrecruiters.com/${slug}/${item.id}`,
      applyUrl,
      applyStrategy: 'smartrecruiters',
      applyEmail: extractEmailFromText(description),
      description,
      isInternational: filter.isInternational,
      isInternship: filter.isInternship,
      postedAt: item.releasedDate,
    });
    if (out.length >= 10) break;
  }
  return out;
}

async function scanWorkableBoard(slug: string, ctx: ScanContext): Promise<DiscoveredJob[]> {
  const out: DiscoveredJob[] = [];
  const res = await politeFetch(
    `https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(slug)}`,
    { timeoutMs: 10000 }
  );
  if (res.ok) {
    const data = (await res.json()) as {
      name?: string;
      jobs?: Array<{
        title?: string;
        shortcode?: string;
        url?: string;
        application_url?: string;
        city?: string;
        country?: string;
        telecommuting?: boolean;
        department?: string;
      }>;
    };

    const companyName = data.name || slug;
    for (const job of data.jobs || []) {
      const title = (job.title || '').trim();
      const location = [job.city, job.country].filter(Boolean).join(', ');
      const workMode = job.telecommuting ? 'Remote' : '';
      const tags = [job.department || ''].filter(Boolean);
      const filter = shouldKeepPosting(ctx, title, '', location, workMode, tags, ctx.diagnostics);
      if (!filter.keep) continue;

      const url = job.url || `https://apply.workable.com/${slug}/j/${job.shortcode}/`;
      out.push({
        source: 'workable',
        externalId: `${slug}-${job.shortcode || title}`,
        title,
        company: companyName,
        location: location || (filter.isInternational ? 'Europe' : 'Türkiye'),
        workMode,
        url,
        applyUrl: job.application_url || url,
        applyStrategy: 'workable',
        description: `${title} at ${companyName} (${location})`,
        isInternational: filter.isInternational,
        isInternship: filter.isInternship,
      });
      if (out.length >= 12) break;
    }
    if ((data.jobs || []).length > 0) return out;
  }

  // Fallback to Workable v3 POST API used by newer accounts
  try {
    const v3Res = await politeFetch(
      `https://apply.workable.com/api/v3/accounts/${encodeURIComponent(slug)}/jobs`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: '', location: [], department: [], worktype: [], remote: [] }),
        timeoutMs: 10000,
      }
    );
    if (!v3Res.ok) return out;
    const v3Data = (await v3Res.json()) as {
      results?: Array<{
        shortcode?: string;
        title?: string;
        remote?: boolean;
        location?: { city?: string; country?: string };
        locations?: Array<{ city?: string; country?: string }>;
        department?: string[];
      }>;
    };
    const companyName = slug.replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    for (const job of v3Data.results || []) {
      const title = (job.title || '').trim();
      const locObj = job.location || job.locations?.[0];
      const location = [locObj?.city, locObj?.country].filter(Boolean).join(', ');
      const workMode = job.remote ? 'Remote' : '';
      const tags = Array.isArray(job.department) ? job.department : [];
      const filter = shouldKeepPosting(ctx, title, '', location, workMode, tags, ctx.diagnostics);
      if (!filter.keep) continue;

      const url = `https://apply.workable.com/${slug}/j/${job.shortcode}/`;
      out.push({
        source: 'workable',
        externalId: `${slug}-${job.shortcode || title}`,
        title,
        company: companyName,
        location: location || (filter.isInternational ? 'Europe' : 'Türkiye'),
        workMode,
        url,
        applyUrl: url,
        applyStrategy: 'workable',
        description: `${title} at ${companyName} (${location})`,
        isInternational: filter.isInternational,
        isInternship: filter.isInternship,
      });
      if (out.length >= 12) break;
    }
  } catch {
    // Ignore v3 fallback error
  }
  return out;
}

export async function scanSingleAtsTarget(
  target: string,
  ctx: ScanContext
): Promise<DiscoveredJob[]> {
  const [providerRaw, ...rest] = target.split(':');
  const provider = (providerRaw || '').trim().toLowerCase();
  const slug = rest.join(':').trim();
  if (!provider || !slug) return [];

  switch (provider) {
    case 'greenhouse':
      return scanGreenhouseBoard(slug, ctx);
    case 'lever':
      return scanLeverBoard(slug, ctx);
    case 'ashby':
      return scanAshbyBoard(slug, ctx);
    case 'smartrecruiters':
      return scanSmartRecruitersBoard(slug, ctx);
    case 'workable':
      return scanWorkableBoard(slug, ctx);
    default:
      return [];
  }
}

export const atsBoardsScanner: JobScanner = {
  id: 'ats_boards',
  name: 'Direct ATS Boards (Greenhouse / Lever / Ashby / SmartRecruiters)',
  async scan(ctx: ScanContext, diag?: ScanDiagnostics): Promise<DiscoveredJob[]> {
    const subCtx = diag ? { ...ctx, diagnostics: diag } : ctx;
    const slugs = (subCtx.atsCompanySlugs || []).map((s) => s.trim()).filter(Boolean);
    if (slugs.length === 0) return [];

    const results: DiscoveredJob[] = [];
    for (let i = 0; i < slugs.length; i += 6) {
      const batch = slugs.slice(i, i + 6);
      const settled = await Promise.allSettled(
        batch.map((target) => scanSingleAtsTarget(target, subCtx))
      );
      for (const s of settled) {
        if (s.status === 'fulfilled') {
          results.push(...s.value);
        }
      }
    }
    return results;
  },
};
