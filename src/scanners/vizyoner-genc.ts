import https from 'https';
import { openScraperPage } from '../automation/browser.js';
import { DiscoveredJob, JobScanner, ScanContext, ScanDiagnostics } from './types.js';
import {
  canonicalExternalId,
  isInternshipPosting,
  isNoiseOrOffTargetPosting,
  matchesAnyQuery,
  normalizeTrLower,
  stripHtml,
} from './utils.js';

function postJsonInsecure(
  urlStr: string,
  body: Record<string, unknown>,
  timeoutMs = 12000
): Promise<string> {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const payload = JSON.stringify(body);
    const req = https.request(
      {
        hostname: u.hostname,
        port: u.port || 443,
        path: `${u.pathname}${u.search}`,
        method: 'POST',
        rejectUnauthorized: false, // savunmakariyer.com omits intermediate CA in chain
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36',
        },
        timeout: timeoutMs,
      },
      (res) => {
        if ((res.statusCode || 500) >= 400) {
          res.resume();
          reject(new Error(`HTTP ${res.statusCode}`));
          return;
        }
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(Buffer.from(c)));
        res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('timeout'));
    });
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

export function parseVizyonerGencHtml(html: string): Array<{
  id: string;
  title: string;
  company: string;
  location: string;
  url: string;
}> {
  const out: Array<{ id: string; title: string; company: string; location: string; url: string }> = [];
  const seen = new Set<string>();

  const anchorRx =
    /<a[^>]*href="([^"]*(?:\/ilan\/[^"#?]+|selectedJob=[a-f0-9]{12,})[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
  for (const m of html.matchAll(anchorRx)) {
    const rawHref = m[1].replace(/&amp;/g, '&').trim();
    const url = rawHref.startsWith('http')
      ? rawHref
      : `https://savunmakariyer.com${rawHref.startsWith('/') ? '' : '/'}${rawHref}`;
    if (seen.has(url)) continue;
    seen.add(url);

    const text = stripHtml(m[2]);
    if (!text || text.length < 4) continue;
    const lines = text
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const title = (lines[0] || text).slice(0, 140);
    if (/^(detay|başvur|incele|tümü|ilanlar)$/i.test(title)) continue;

    const company =
      lines.find(
        (l, i) =>
          i > 0 &&
          /aselsan|havelsan|tusaş|roketsan|stm|tei|baykar|tübitak|aspilsan|fnss|ulak|biyoteksan|savunma|havacılık/i.test(
            normalizeTrLower(l)
          )
      ) ||
      lines[1] ||
      'Savunma Kariyer (SSB)';
    const location =
      lines.find((l) =>
        /ankara|istanbul|eskişehir|eskisehir|kocaeli|izmir|kayseri|sivas|türkiye/i.test(
          normalizeTrLower(l)
        )
      ) || 'Türkiye';

    const selMatch = url.match(/selectedJob=([a-f0-9]+)/i);
    out.push({
      id: selMatch ? `savunma-${selMatch[1]}` : canonicalExternalId(url),
      title,
      company: company.slice(0, 90),
      location: location.slice(0, 80),
      url,
    });
    if (out.length >= 35) break;
  }

  return out;
}

export interface SavunmaKariyerParsedCard {
  id: string;
  title: string;
  company: string;
  location: string;
  url: string;
  description?: string;
}

export function parseSavunmaKariyerApiPayload(
  parsed: Record<string, unknown>
): SavunmaKariyerParsedCard[] {
  const dataObj = parsed.data as Record<string, unknown> | undefined;
  const items = (
    Array.isArray(dataObj?.content)
      ? dataObj.content
      : Array.isArray(parsed.data)
        ? parsed.data
        : Array.isArray(parsed.content)
          ? parsed.content
          : []
  ) as Array<Record<string, unknown>>;

  const cards: SavunmaKariyerParsedCard[] = [];
  for (const item of items) {
    if (item.deleted === true || item.visible === false) continue;
    const id = String(item.id || item._id || '').trim();
    const title = String(item.jobTitle || item.title || item.positionName || item.name || '').trim();
    if (!id || !title) continue;

    const rawDescParts = [
      stripHtml(String(item.jobDescription || item.description || '')),
      stripHtml(String(item.requirements || item.qualifications || '')),
    ];
    if (Array.isArray(item.departments)) {
      rawDescParts.push(
        item.departments
          .map((dep) =>
            typeof dep === 'string'
              ? dep
              : String((dep as Record<string, unknown>)?.name || '')
          )
          .filter(Boolean)
          .join(', ')
      );
    }
    const rawDesc = rawDescParts.filter(Boolean).join('\n').slice(0, 4500);

    const company = String(
      (item.company as Record<string, unknown>)?.name ||
        item.companyName ||
        item.corporateName ||
        'Savunma Kariyer (SSB)'
    ).trim();
    const location = String(
      (item.city as Record<string, unknown>)?.name ||
        item.cityName ||
        item.jobLocation ||
        'Türkiye'
    ).trim();
    const empType = String(item.jobType || item.employmentType || item.type || '');
    const fullTitle =
      empType && /staj|aday|intern|part/i.test(empType) && !/staj|aday|intern/i.test(title)
        ? `${title} (${empType})`
        : title;
    const redirectUrl = String(item.redirectUrl || '').trim();
    const url =
      redirectUrl && redirectUrl.startsWith('http')
        ? redirectUrl
        : `https://savunmakariyer.com/ilanlar?selectedJob=${id}`;

    cards.push({
      id: `savunma-${id}`,
      title: fullTitle.slice(0, 140),
      company: company.slice(0, 90),
      location: location.slice(0, 80),
      url,
      description: rawDesc,
    });
  }
  return cards;
}

export const vizyonerGencScanner: JobScanner = {
  id: 'vizyoner_genc',
  name: 'Savunma Kariyer / Vizyoner Genç (ASELSAN / HAVELSAN / TUSAŞ / STM)',
  async scan(ctx: ScanContext, diag?: ScanDiagnostics): Promise<DiscoveredJob[]> {
    const d = diag || ctx.diagnostics;
    if (ctx.searchScope === 'international') return [];

    let parsedCards: SavunmaKariyerParsedCard[] = [];

    // 1. Fast zero-browser POST against savunmakariyer.com public JSON API (1-indexed pagination)
    try {
      for (let page = 1; page <= 4; page++) {
        const rawJson = await postJsonInsecure(
          'https://savunmakariyer.com/api/career-core/public/jobs',
          { page, size: 50 },
          10000
        );
        const parsed = JSON.parse(rawJson) as Record<string, unknown>;
        const batch = parseSavunmaKariyerApiPayload(parsed);
        if (batch.length === 0) break;
        parsedCards.push(...batch);
        const totalPages = Number((parsed.data as Record<string, unknown>)?.totalPages || 1);
        if (page >= totalPages) break;
      }
    } catch {
      // Fallback to Playwright DOM on savunmakariyer.com/ilanlar
    }

    // 2. Playwright SPA fallback on https://savunmakariyer.com/ilanlar
    if (parsedCards.length === 0 && ctx.allowBrowser !== false) {
      const handle = await openScraperPage({ language: 'tr' }).catch(() => null);
      if (handle) {
        try {
          await handle.page
            .goto('https://savunmakariyer.com/ilanlar', {
              waitUntil: 'networkidle',
              timeout: 22000,
            })
            .catch(() => {});
          const domCards = await handle.page.evaluate(() => {
            const anchors = Array.from(
              document.querySelectorAll<HTMLAnchorElement>('a[href*="selectedJob="]')
            );
            const seen = new Set<string>();
            const items: Array<{ id: string; title: string; company: string; location: string; url: string }> = [];
            for (const a of anchors) {
              const href = a.href;
              const m = href.match(/selectedJob=([a-f0-9]+)/i);
              if (!m || seen.has(m[1])) continue;
              seen.add(m[1]);
              const lines = (a.innerText || a.textContent || '')
                .split('\n')
                .map((s) => s.trim())
                .filter(Boolean);
              const title = (lines[0] || '').slice(0, 140);
              if (!title || title.length < 4) continue;
              const company = (lines[1] || 'Savunma Kariyer (SSB)').slice(0, 90);
              const location =
                lines.find((l) =>
                  /ankara|istanbul|i̇stanbul|eskişehir|kocaeli|izmir|kayseri|sivas/i.test(l)
                ) || 'Türkiye';
              items.push({ id: `savunma-${m[1]}`, title, company, location, url: href });
              if (items.length >= 40) break;
            }
            return items;
          });
          parsedCards = domCards;
        } catch {
          // Ignore browser error
        } finally {
          await handle.release();
        }
      }
    }

    const queries = Array.from(new Set([...(ctx.trQueries || []), ...ctx.queries]));
    const results: DiscoveredJob[] = [];
    const seenIds = new Set<string>();

    for (const c of parsedCards) {
      if (seenIds.has(c.id)) {
        if (d) d.droppedDuplicate++;
        continue;
      }
      seenIds.add(c.id);
      if (d) d.fetchedRaw++;

      const desc = c.description || '';
      if (isNoiseOrOffTargetPosting(c.title, desc, ctx.excludedKeywords, queries)) {
        if (d) d.droppedNoise++;
        continue;
      }

      const normTitle = normalizeTrLower(c.title);
      const isIntern =
        isInternshipPosting(c.title, desc) ||
        /\b(kök|aday\s*mühendis|yetenek|kampüs|staj|öğrenci|işletmede\s+mesleki|7\+1|3\+1)\b/i.test(
          normTitle
        );
      if (ctx.internshipOnly && !isIntern) {
        if (d) d.droppedNonIntern++;
        continue;
      }

      if (
        queries.length > 0 &&
        !matchesAnyQuery(`${c.title} ${c.company} ${desc}`, queries, ctx.internshipOnly)
      ) {
        if (d) d.droppedQuery++;
        continue;
      }

      results.push({
        source: 'vizyoner_genc',
        externalId: c.id,
        title: c.title,
        company: c.company,
        location: c.location,
        workMode: 'On-site/Hybrid',
        url: c.url,
        applyUrl: c.url,
        applyStrategy: 'external_manual',
        description:
          desc.length > 40
            ? desc
            : `${c.title} — ${c.company} (${c.location}) via Savunma Kariyer / Vizyoner Genç`,
        isInternational: false,
        isInternship: isIntern,
      });
    }

    return results;
  },
};
