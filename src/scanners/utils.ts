import crypto from 'crypto';

export const DEFAULT_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/json, text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9,tr;q=0.8',
};

const TRACKING_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'trk',
  'refid',
  'trackingid',
  'gh_src',
  'ref',
  'fbclid',
  'gclid',
]);

export function canonicalizeJobUrl(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed);
    u.hash = '';
    for (const key of Array.from(u.searchParams.keys())) {
      if (TRACKING_PARAMS.has(key.toLowerCase())) {
        u.searchParams.delete(key);
      }
    }
    u.pathname = u.pathname.replace(/\/+$/, '') || '/';
    return u.toString();
  } catch {
    return trimmed.split('#')[0].replace(/\/+$/, '');
  }
}

export function canonicalExternalId(rawUrlOrKey: string, prefix = ''): string {
  const clean = canonicalizeJobUrl(rawUrlOrKey) || rawUrlOrKey.trim();
  const digest = crypto.createHash('sha256').update(clean).digest('hex').slice(0, 24);
  return prefix ? `${prefix}-${digest}` : digest;
}

const UNICODE_BOUNDARY_START = '(?:^|[^a-z0-9çğıöşüáéíóúäëïöüñß])';
const UNICODE_BOUNDARY_END = '(?:$|[^a-z0-9çğıöşüáéíóúäëïöüñß])';

const NOISE_TITLE_RX = new RegExp(
  `${UNICODE_BOUNDARY_START}([oö]zel\\s*g[uü]venlik|g[uü]venlik\\s*g[oö]revlisi|g[uü]venlik\\s*personeli|silahl[ıi]|silahs[ıi]z|bek[çc]i|vardiya\\s*amiri|temizlik|kasiyer|ma[ğg]aza|[şs]of[oö]r|kurye|resepsiyon|[çc]a[ğg]r[ıi]\\s*merkezi|muhasebe|finans|[iı]nsan\\s*kaynaklar[ıi]?|hukuk|avukat|sosyal\\s*medya|grafik\\s*tasar[ıi]m|pazarlama|sat[ıi]n\\s*alma|[iı][şs]\\s*geli[şs]tirme|d[ıi][şs]\\s*ticaret|lojistik|tedarik\\s*zinciri|[iı]klimlendirme|so[ğg]utma|at[oö]lye[a-zçğıöşü]*|ki[şs]isel\\s*bak[ıi]m|mutfak\\s*aletleri|bayan\\s*stajyer|[iı]dari\\s*[iı][şs]ler|people\\s*ops|people\\s*operations|people\\s*team|talent\\s*acquisition|recruiter|human\\s*resources|hr\\s+intern|account\\s*executive|sales\\s*development|sales\\s*intern|marketing\\s*intern|business\\s*development\\s*intern|product\\s*manag[a-z]*\\s*intern|product\\s*management\\s*intern|content\\s*writer|legal\\s*intern|accounting\\s*intern|finance\\s*intern|office\\s*manager|customer\\s*success\\s*intern|foreign\\s*trade|supply\\s*chain\\s*intern|purchasing\\s*intern)${UNICODE_BOUNDARY_END}`,
  'i'
);

export function isNoiseOrOffTargetPosting(title: string, description = ''): boolean {
  if (!title) return true;
  const normTitle = normalizeTrLower(title);
  if (NOISE_TITLE_RX.test(normTitle)) return true;
  // Physical security guard certificate ("5188 sayılı kanun" / "ÖGG kimlik kartı") check in TR descriptions
  if (description && /\b(5188\s*sayılı|ögg\s*kimlik|özel\s*güvenlik\s*kimlik\s*kartı)\b/i.test(normalizeTrLower(description.slice(0, 800)))) {
    return true;
  }
  return false;
}

export async function politeFetch(
  url: string,
  opts: RequestInit & { timeoutMs?: number; retries?: number } = {}
): Promise<Response> {
  const timeoutMs = opts.timeoutMs ?? 12000;
  const maxRetries = opts.retries ?? 2;
  const headers = new Headers(DEFAULT_HEADERS);
  if (opts.headers) {
    new Headers(opts.headers).forEach((v, k) => headers.set(k, v));
  }

  let lastErr: unknown = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(url, {
        ...opts,
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
        const delayMs = 900 * (attempt + 1);
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
      }
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

export function stripHtml(html: string): string {
  if (!html) return '';
  return html
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)\b[^>]*>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n• ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function extractEmailFromText(text: string): string {
  if (!text) return '';
  const candidates: string[] = [];

  for (const m of text.matchAll(/mailto:([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/gi)) {
    candidates.push(m[1].toLowerCase());
  }
  for (const m of text.matchAll(/\b([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\b/g)) {
    candidates.push(m[1].toLowerCase());
  }

  const ignored =
    /^(noreply|no-reply|donotreply|privacy|gdpr|dpo|legal|support|abuse|postmaster|webmaster|mailer)@|example\.|sentry\.io|wixpress\.com|\.(png|jpg|jpeg|gif|svg|webp)$/i;

  const valid = candidates.filter((email) => !ignored.test(email));
  if (valid.length === 0) return '';

  const recruiting = valid.find((e) =>
    /^(careers|jobs|hr|talent|intern|internship|recruit|recruiting|people|apply|hiring|hello)@/i.test(
      e
    )
  );
  return recruiting || valid[0];
}

function normalizeTrLower(text: string): string {
  return text.toLowerCase().replace(/\u0307/g, '');
}

const INTERNSHIP_TITLE_RE = new RegExp(
  `${UNICODE_BOUNDARY_START}(intern|internship|internships|trainee|traineeship|staj[a-zçğıöşü]*|werkstudent[a-zäöüß]*|working\\s*student|praktik[a-zäöüß]*|stagiaire|erasmus|apprentice(?:ship)?|co-?op|student\\s*assistant|graduate\\s*program|early\\s*career|summer\\s*student|smart\\s*start|beca|becario|becaria|pr[aá]cticas|afstudeerstage|abschlussarbeit|aday\\s*m[uü]hendis[a-zçğıöşü]*|ausbildung|i?[şs]letmede\\s+mesleki\\s+e[ğg]itim|mesleki\\s+e[ğg]itim|[37]\\+1\\s*model[a-zçğıöşü]*|uzun\\s+d[oö]nem)${UNICODE_BOUNDARY_END}`,
  'i'
);

const INTERNSHIP_STANDALONE_TITLE_RE = new RegExp(
  `${UNICODE_BOUNDARY_START}(stage|student|ime)${UNICODE_BOUNDARY_END}`,
  'i'
);

const SENIOR_OR_EXPERIENCED_TITLE_RE = new RegExp(
  `${UNICODE_BOUNDARY_START}(senior|sr\\.?|staff|principal|director|vp|vice\\s*president|head\\s+of|lead|manager|architect|chief|cto|ciso|ceo|cfo|middle|mid-?level|specialist|uzman[a-zçğıöşü]*|k[ıi]demli|deneyimli|sorumlusu|m[uü]d[uü]r[a-zçğıöşü]*|y[oö]netici[a-zçğıöşü]*|mimar[a-zçğıöşü]*|lider[a-zçğıöşü]*)${UNICODE_BOUNDARY_END}`,
  'i'
);

export function isInternshipPosting(
  title: string,
  description = '',
  tags: string[] = []
): boolean {
  if (isSeniorExclusion(title)) return false;

  const normTitle = normalizeTrLower(title);
  const titleAndTags = normalizeTrLower(`${title} ${tags.join(' ')}`);
  if (
    INTERNSHIP_TITLE_RE.test(titleAndTags) ||
    INTERNSHIP_STANDALONE_TITLE_RE.test(normTitle)
  ) {
    return true;
  }

  const descHead = normalizeTrLower(description.slice(0, 700));
  if (/(?:^|[^0-9])([2-9]|[1-9]\d)\+?\s*(years?|yrs?|y[ıi]l)\b/i.test(descHead)) {
    return false;
  }
  return /(?:^|[^a-z0-9çğıöşü])(erasmus\+?(\s+traineeship|\s+staj)?|internship\s+program|seeking\s+an?\s+intern|staj\s+program[ıi]|zorunlu\s+staj|uzun\s+d[oö]nem\s+staj|yaz\s+staj[ıi])(?:$|[^a-z0-9çğıöşü])/i.test(
    descHead
  );
}

export function isSeniorExclusion(title: string): boolean {
  const lower = normalizeTrLower(title);
  if (INTERNSHIP_TITLE_RE.test(lower) || INTERNSHIP_STANDALONE_TITLE_RE.test(lower)) {
    return false;
  }
  return SENIOR_OR_EXPERIENCED_TITLE_RE.test(lower);
}

const GENERIC_QUERY_MODIFIERS = new Set([
  'intern',
  'internship',
  'internships',
  'trainee',
  'traineeship',
  'staj',
  'stajyer',
  'stajyeri',
  'zorunlu',
  'mandatory',
  'erasmus',
  'junior',
  'jr',
  'entry',
  'level',
  'and',
  'or',
  'the',
  'for',
  'with',
  'remote',
  'eu',
  'europe',
  'turkey',
  'türkiye',
  'engineer',
  'engineering',
  'developer',
  'mühendis',
  'mühendisi',
  'mühendisliği',
  'muhendis',
  'muhendisi',
  'muhendisligi',
  'specialist',
  'uzman',
  'uzun',
  'dönem',
  'donem',
  'dönemli',
  'donemli',
  'aday',
  'part',
  'time',
  'working',
  'student',
  'program',
  'programı',
  'programi',
]);

const BILINGUAL_SYNONYM_GROUPS: string[][] = [
  ['cybersecurity', 'cyber', 'security', 'infosec', 'soc', 'siem', 'pentest', 'blueteam', 'monitoring', 'izleme', 'siber', 'güvenlik', 'güvenliği', 'bilgi güvenliği', 'sızma'],
  ['network', 'networking', 'ccna', 'telecom', 'routing', 'ağ', 'haberleşme', 'telekomünikasyon'],
  ['devops', 'cloud', 'sre', 'platform', 'infrastructure', 'linux', 'kubernetes', 'docker', 'bulut', 'altyapı', 'sistem', 'it', 'bt', 'bilgi işlem', 'otomasyon', 'automation', 'server', 'sunucu'],
  ['software', 'backend', 'fullstack', 'computer', 'embedded', 'yazılım', 'bilgisayar', 'gömülü', 'ai', 'yapay', 'data', 'veri'],
];

function tokenMatchesWithSynonyms(haystack: string, token: string): boolean {
  if (token.length <= 3) {
    if (new RegExp(`(?:^|[^a-z0-9çğıöşü])${token}(?:$|[^a-z0-9çğıöşü])`, 'i').test(haystack)) {
      return true;
    }
  } else if (haystack.includes(token)) {
    return true;
  }
  for (const grp of BILINGUAL_SYNONYM_GROUPS) {
    if (grp.includes(token)) {
      return grp.some((syn) =>
        syn.length <= 3
          ? new RegExp(`(?:^|[^a-z0-9çğıöşü])${syn}(?:$|[^a-z0-9çğıöşü])`, 'i').test(haystack)
          : haystack.includes(syn)
      );
    }
  }
  return false;
}

export function matchesAnyQuery(
  text: string,
  queries: string[],
  internshipOnly = false
): boolean {
  const cleanQueries = queries
    .map((q) => q.replace(/\([^)]*\)/g, ' ').trim())
    .filter(Boolean);
  if (cleanQueries.length === 0) return true;

  const haystack = normalizeTrLower(text);

  const parsedQueries = cleanQueries.map((q) => {
    const qLower = normalizeTrLower(q);
    const allTokens = qLower.split(/[^a-z0-9çğıöşü+#.]+/i).filter((t) => t.length >= 2);
    const domainTokens = allTokens.filter((t) => !GENERIC_QUERY_MODIFIERS.has(t));
    return { qLower, allTokens, domainTokens };
  });

  const hasAnyDomainQuery = parsedQueries.some((pq) => pq.domainTokens.length > 0);

  for (const pq of parsedQueries) {
    if (pq.domainTokens.length === 0) {
      // Do not allow purely generic queries like "Uzun Dönem Stajyer" or "Aday Mühendis"
      // to wildcard-match unrelated HR/Finance/Ops internships when domain queries exist!
      if (hasAnyDomainQuery) continue;
      if (internshipOnly && pq.allTokens.some((t) => haystack.includes(t))) {
        return true;
      }
      if (!internshipOnly && pq.allTokens.every((t) => haystack.includes(t))) {
        return true;
      }
      continue;
    }

    if (haystack.includes(pq.qLower)) return true;

    const matchedCount = pq.domainTokens.filter((t) => tokenMatchesWithSynonyms(haystack, t)).length;
    if (pq.domainTokens.length === 1 && matchedCount === 1) return true;
    if (pq.domainTokens.length >= 2 && matchedCount >= Math.ceil(pq.domainTokens.length * 0.5)) {
      return true;
    }
  }

  return false;
}

const EU_CITY_AND_COUNTRY_MARKERS = [
  'europe',
  'emea',
  'eu ',
  'european union',
  'germany',
  'deutschland',
  'berlin',
  'munich',
  'münchen',
  'hamburg',
  'frankfurt',
  'cologne',
  'stuttgart',
  'netherlands',
  'amsterdam',
  'rotterdam',
  'utrecht',
  'eindhoven',
  'poland',
  'warsaw',
  'krakow',
  'wroclaw',
  'gdansk',
  'spain',
  'madrid',
  'barcelona',
  'valencia',
  'czech',
  'prague',
  'brno',
  'austria',
  'vienna',
  'graz',
  'italy',
  'milan',
  'rome',
  'turin',
  'belgium',
  'brussels',
  'antwerp',
  'ghent',
  'france',
  'paris',
  'lyon',
  'toulouse',
  'ireland',
  'dublin',
  'portugal',
  'lisbon',
  'porto',
  'sweden',
  'stockholm',
  'gothenburg',
  'finland',
  'helsinki',
  'denmark',
  'copenhagen',
  'switzerland',
  'zurich',
  'geneva',
  'uk',
  'united kingdom',
  'london',
  'manchester',
  'edinburgh',
  'estonia',
  'tallinn',
  'lithuania',
  'vilnius',
  'romania',
  'bucharest',
  'hungary',
  'budapest',
  'greece',
  'athens',
  'norway',
  'oslo',
  'luxembourg',
];

const NON_EU_EXCLUSION_MARKERS = [
  'united states',
  ', usa',
  'u.s.',
  'new york',
  'san francisco',
  'los angeles',
  'seattle',
  'austin',
  'chicago',
  'boston',
  'california',
  'canada',
  'toronto',
  'vancouver',
  'montreal',
  'india',
  'bengaluru',
  'bangalore',
  'hyderabad',
  'mumbai',
  'singapore',
  'australia',
  'sydney',
  'melbourne',
  'japan',
  'tokyo',
  'brazil',
  'mexico',
];

export function isTurkeyLocation(location: string): boolean {
  const l = normalizeTrLower(location || '');
  if (!l) return false;
  if (
    l.includes('turkey') ||
    l.includes('türkiye') ||
    l.includes('turkiye') ||
    l.includes('istanbul') ||
    l.includes('ankara') ||
    l.includes('izmir') ||
    l.includes('bursa') ||
    l.includes('antalya') ||
    l.includes('kocaeli') ||
    l.includes('gebze') ||
    l.includes('manisa') ||
    l.includes('eskişehir') ||
    l.includes('eskisehir') ||
    l.includes('kayseri') ||
    l.includes('konya') ||
    l.includes('sivas') ||
    l.includes('adana') ||
    l.includes('sakarya') ||
    l.includes('mersin') ||
    l.includes('gaziantep')
  ) {
    return true;
  }
  return /(?:^|,\s*)tr$/i.test(l.trim());
}

export function isEuropeanOrRemoteLocation(
  location: string,
  targetCountries: string[] = []
): boolean {
  const lower = normalizeTrLower(location || '');
  if (!lower) return false;

  const hasEuOrWorldwide =
    EU_CITY_AND_COUNTRY_MARKERS.some((m) => lower.includes(m)) ||
    targetCountries.some((c) => lower.includes(normalizeTrLower(c))) ||
    /(?:^|,\s*)(de|nl|pl|es|cz|at|it|be|fr|ie|pt|se|fi|dk|ch|gb|uk|ee|lt|ro|hu|gr|no|lu)$/i.test(
      lower.trim()
    ) ||
    /\b(worldwide|anywhere|global|remote\s*-?\s*(eu|emea|europe))\b/i.test(lower);

  if (hasEuOrWorldwide) return true;

  // Exclude explicit US/India/APAC-only tags when "remote" doesn't specify EU
  if (NON_EU_EXCLUSION_MARKERS.some((m) => lower.includes(m))) {
    return false;
  }

  return false;
}
