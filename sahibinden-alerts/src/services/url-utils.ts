import type { AppSettings, FavoriteSearch, ScrapedListingInput } from '../types.js';

export function normalizeSahibindenUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';

  let parsed: URL;
  try {
    parsed = trimmed.startsWith('http://') || trimmed.startsWith('https://')
      ? new URL(trimmed)
      : new URL(trimmed.startsWith('/') ? trimmed : `/${trimmed}`, 'https://www.sahibinden.com');
  } catch {
    return trimmed;
  }

  // Upgrade http -> https and drop hash fragment
  parsed.protocol = 'https:';
  parsed.hash = '';

  // Always force newest-first sorting so newly published listings appear on page 1
  if (!parsed.pathname.startsWith('/ilan/')) {
    parsed.searchParams.set('sorting', 'date_desc');
  }

  return parsed.toString();
}

export function normalizeListingUrl(rawUrl: string, id?: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return id ? `https://www.sahibinden.com/ilan/${id}` : 'https://www.sahibinden.com';
  }
  try {
    const parsed = trimmed.startsWith('http')
      ? new URL(trimmed)
      : new URL(trimmed.startsWith('/') ? trimmed : `/${trimmed}`, 'https://www.sahibinden.com');
    parsed.protocol = 'https:';
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return trimmed;
  }
}

export function parseTurkishPrice(raw: string): { numeric: number | null; currency: string } {
  const text = (raw || '').trim();
  if (!text) return { numeric: null, currency: 'TL' };

  const upper = text.toUpperCase();
  let currency = 'TL';
  if (upper.includes('EUR') || text.includes('€')) currency = 'EUR';
  else if (upper.includes('USD') || text.includes('$')) currency = 'USD';
  else if (upper.includes('GBP') || text.includes('£')) currency = 'GBP';

  // Extract digits, dots, and commas
  const match = text.match(/[\d.,]+/);
  if (!match) return { numeric: null, currency };

  let numStr = match[0];

  // Turkish number format: dots are thousand separators, comma is decimal separator
  if (numStr.includes(',')) {
    numStr = numStr.replace(/\./g, '').replace(',', '.');
  } else {
    // Handle multiple dots (e.g. 1.850.000) or single thousands dot (e.g. 950.000)
    const parts = numStr.split('.');
    if (parts.length > 1 && parts[parts.length - 1].length === 3) {
      numStr = numStr.replace(/\./g, '');
    } else if (parts.length > 2) {
      numStr = numStr.replace(/\./g, '');
    }
  }

  const parsed = Number(numStr);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return { numeric: null, currency };
  }

  return { numeric: parsed, currency };
}

export function formatTurkishPrice(amount: number, currency = 'TL'): string {
  const formatted = new Intl.NumberFormat('tr-TR', {
    maximumFractionDigits: 0,
  }).format(Math.round(amount));
  return `${formatted} ${currency}`;
}

export function formatAttributesSummary(
  attributes?: Record<string, string> | string[]
): string {
  if (!attributes) return '';
  if (Array.isArray(attributes)) {
    return attributes.map((a) => a.trim()).filter(Boolean).join(' • ');
  }
  return Object.entries(attributes)
    .map(([k, v]) => {
      const val = String(v || '').trim();
      if (!val) return '';
      return k.startsWith('attr_') ? val : `${k}: ${val}`;
    })
    .filter(Boolean)
    .join(' • ');
}

/**
 * Rejects anti-scraper honeypot rows (-sb2f-, 846xxxxxx) and listings without a valid price.
 */
export function isValidSahibindenListing(
  listing: ScrapedListingInput,
  priceNumeric: number | null
): { valid: boolean; reason?: string } {
  const id = (listing.id || '').trim();
  const title = (listing.title || '').trim();
  if (!id || !title) {
    return { valid: false, reason: 'Missing listing ID or title' };
  }

  const lowerUrl = (listing.url || '').toLowerCase();
  if (lowerUrl.includes('sb2f')) {
    return { valid: false, reason: 'Honeypot listing URL detected (sb2f)' };
  }

  if (!/^\d+$/.test(id) || id.startsWith('846')) {
    return { valid: false, reason: 'Invalid or honeypot listing ID' };
  }

  if (
    !listing.priceText?.trim() ||
    priceNumeric == null ||
    !Number.isFinite(priceNumeric) ||
    priceNumeric <= 0
  ) {
    return { valid: false, reason: 'Missing or invalid listing price' };
  }

  return { valid: true };
}

export function evaluateListingAgainstSearch(
  listing: ScrapedListingInput,
  search: FavoriteSearch,
  priceNumeric: number | null
): { allowed: boolean; reason?: string; isDeal: boolean } {
  const validity = isValidSahibindenListing(listing, priceNumeric);
  if (!validity.valid) {
    return { allowed: false, reason: validity.reason, isDeal: false };
  }

  const haystack = [
    listing.title,
    listing.location || '',
    formatAttributesSummary(listing.attributes),
  ]
    .join(' ')
    .toLocaleLowerCase('tr-TR');

  for (const rawKw of search.excludeKeywords) {
    const kw = rawKw.trim().toLocaleLowerCase('tr-TR');
    if (kw && haystack.includes(kw)) {
      return { allowed: false, reason: `Excluded keyword: "${rawKw}"`, isDeal: false };
    }
  }

  if (search.includeKeywords.length > 0) {
    const activeInclude = search.includeKeywords
      .map((k) => k.trim().toLocaleLowerCase('tr-TR'))
      .filter(Boolean);
    if (activeInclude.length > 0 && !activeInclude.some((kw) => haystack.includes(kw))) {
      return {
        allowed: false,
        reason: 'Missing required include keyword',
        isDeal: false,
      };
    }
  }

  if (priceNumeric != null) {
    if (search.minPrice != null && priceNumeric < search.minPrice) {
      return {
        allowed: false,
        reason: `Price ${priceNumeric} below minPrice ${search.minPrice}`,
        isDeal: false,
      };
    }
    if (search.maxPrice != null && priceNumeric > search.maxPrice) {
      return {
        allowed: false,
        reason: `Price ${priceNumeric} above maxPrice ${search.maxPrice}`,
        isDeal: false,
      };
    }
  }

  const isDeal =
    search.targetPrice != null &&
    priceNumeric != null &&
    priceNumeric <= search.targetPrice;

  return { allowed: true, isDeal };
}

export function isWithinQuietHours(settings: AppSettings, now = new Date()): boolean {
  if (!settings.quietHoursEnabled) return false;

  const parseMinutes = (hhmm: string): number | null => {
    const match = hhmm.trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!match) return null;
    const h = Number(match[1]);
    const m = Number(match[2]);
    if (h < 0 || h > 23 || m < 0 || m > 59) return null;
    return h * 60 + m;
  };

  const startMin = parseMinutes(settings.quietHoursStart);
  const endMin = parseMinutes(settings.quietHoursEnd);
  if (startMin == null || endMin == null || startMin === endMin) return false;

  const curMin = now.getHours() * 60 + now.getMinutes();

  if (startMin < endMin) {
    return curMin >= startMin && curMin < endMin;
  }
  // Overnight window (e.g., 02:00 to 07:00 or 23:00 to 07:00)
  return curMin >= startMin || curMin < endMin;
}

/**
 * Verifies that the browser page URL actually corresponds to the target saved search
 * (checking query_text, price bounds, city, and category if still present after redirect)
 * so listings from one search are never ingested under a different search.
 */
export function doesPageUrlMatchSearch(expectedSearchUrl: string, actualPageUrl: string): boolean {
  if (!expectedSearchUrl || !actualPageUrl) return true;
  try {
    const expected = new URL(expectedSearchUrl, 'https://www.sahibinden.com');
    const actual = new URL(actualPageUrl, 'https://www.sahibinden.com');
    const norm = (val: string | null) =>
      (val || '').replace(/\+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();

    const expQuery = norm(
      expected.searchParams.get('query_text') || expected.searchParams.get('query_text_mf')
    );
    const actQuery = norm(
      actual.searchParams.get('query_text') || actual.searchParams.get('query_text_mf')
    );
    if (expQuery !== actQuery) {
      return false;
    }

    const expMax = Number(expected.searchParams.get('price_max') || 0);
    const actMax = Number(actual.searchParams.get('price_max') || 0);
    if (expMax !== actMax) {
      return false;
    }

    const expMin = Number(expected.searchParams.get('price_min') || 0);
    const actMin = Number(actual.searchParams.get('price_min') || 0);
    if (expMin !== actMin) {
      return false;
    }

    const expCity = norm(expected.searchParams.get('address_city'));
    const actCity = norm(actual.searchParams.get('address_city'));
    if (expCity && actCity && expCity !== actCity) {
      return false;
    }

    const expCat = norm(expected.searchParams.get('category'));
    const actCat = norm(actual.searchParams.get('category'));
    if (expCat && actCat && expCat !== actCat) {
      return false;
    }

    return true;
  } catch {
    return true;
  }
}
