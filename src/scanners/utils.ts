import crypto from 'crypto';

export const DEFAULT_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/json, text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7',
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

export function normalizeTrLower(text: string): string {
  return (text || '').toLowerCase().replace(/\u0307/g, '');
}

export function foldTrAscii(text: string): string {
  return normalizeTrLower(text)
    .replace(/ç/g, 'c')
    .replace(/ğ/g, 'g')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ş/g, 's')
    .replace(/ü/g, 'u');
}

const UNICODE_BOUNDARY_START = '(?:^|[^a-z0-9çğıöşüáéíóúäëïöüñß])';
const UNICODE_BOUNDARY_END = '(?:$|[^a-z0-9çğıöşüáéíóúäëïöüñß])';

// Only universal physical-guard / blue-collar / discriminatory spam is blocked unconditionally;
// career-domain exclusions are user-configurable via excludedKeywords in Settings.
const UNIVERSAL_SPAM_TITLE_RX = new RegExp(
  `${UNICODE_BOUNDARY_START}([oö]zel\\s*g[uü]venlik\\s*g[oö]revlisi|g[uü]venlik\\s*g[oö]revlisi|g[uü]venlik\\s*personeli|silahl[ıi]\\s*g[uü]venlik|silahs[ıi]z\\s*g[uü]venlik|bek[çc]i|temizlik\\s*personeli|[şs]of[oö]r|kurye|bayan\\s*stajyer|bayan\\s*eleman)${UNICODE_BOUNDARY_END}`,
  'i'
);

export function isNoiseOrOffTargetPosting(
  title: string,
  description = '',
  excludedKeywords: string[] = [],
  activeQueries: string[] = []
): boolean {
  if (!title) return true;
  const normTitle = normalizeTrLower(title);
  const foldedTitle = foldTrAscii(title);
  const queryBlobFolded = foldTrAscii(activeQueries.join(' '));

  if (UNIVERSAL_SPAM_TITLE_RX.test(normTitle)) {
    return true;
  }

  // Armed / physical guard license ("5188 sayılı kanun" / "ÖGG kimlik kartı") false-positive on "güvenlik" searches
  if (
    description &&
    /\b(5188\s*say[ıi]l[ıi]|[oö]gg\s*kimlik|[oö]zel\s*g[uü]venlik\s*kimlik\s*kart[ıi])\b/i.test(
      normalizeTrLower(description.slice(0, 900))
    )
  ) {
    return true;
  }

  if (excludedKeywords && excludedKeywords.length > 0) {
    for (const rawKw of excludedKeywords) {
      const kwNorm = normalizeTrLower(rawKw.trim());
      const kwFolded = foldTrAscii(rawKw.trim());
      if (!kwNorm || kwNorm.length < 2) continue;
      // Never exclude a term that the user explicitly put in their active search queries
      if (queryBlobFolded && queryBlobFolded.includes(kwFolded)) continue;
      if (normTitle.includes(kwNorm) || foldedTitle.includes(kwFolded)) {
        return true;
      }
    }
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
    /^(careers|jobs|hr|talent|intern|internship|recruit|recruiting|people|apply|hiring|hello|staj|kariyer|ik)@/i.test(
      e
    )
  );
  return recruiting || valid[0];
}

const INTERNSHIP_TITLE_RE = new RegExp(
  `${UNICODE_BOUNDARY_START}(` +
    [
      'intern',
      'internship',
      'internships',
      'trainee',
      'traineeship',
      'staj[a-zçğıöşü]*',
      'werkstudent[a-zäöüß]*',
      'working\\s*student',
      'praktik[a-zäöüß]*',
      'stagiaire',
      'erasmus',
      'apprentice(?:ship)?',
      'co-?op',
      'student\\s*assistant',
      'student\\s*worker',
      'graduate\\s*trainee',
      'management\\s*trainee',
      'early\\s*career',
      'summer\\s*student',
      'smart\\s*start',
      'young\\s*talent[a-z]*',
      'talent\\s*program[a-z]*',
      'gen[çc]\\s*yetenek[a-zçğıöşü]*',
      'yetenek\\s*program[ıia-zçğıöşü]*',
      'kamp[uü]s\\s*program[ıia-zçğıöşü]*',
      'beca',
      'becario',
      'becaria',
      'pr[aá]cticas',
      'afstudeerstage',
      'abschlussarbeit',
      'aday\\s*m[uü]hendis[a-zçğıöşü]*',
      'candidate\\s*engineer',
      'ausbildung',
      'i?[şs]letmede\\s+mesleki\\s+e[ğg]itim',
      'mesleki\\s+e[ğg]itim',
      '[37]\\+1\\s*model[a-zçğıöşü]*',
      'uzun\\s+d[oö]nem[a-zçğıöşü]*',
      'k[ıi]sa\\s+d[oö]nem[a-zçğıöşü]*',
      'd[oö]nem\\s+i[çc]i\\s+staj[a-zçğıöşü]*',
      'zorunlu\\s+staj[a-zçğıöşü]*',
      'part[-\\s]*time\\s+(?:student|working|[oö][ğg]renci|aday|intern|engineer|developer|analyst|staj[a-zçğıöşü]*)',
      'yar[ıi]\\s+zamanl[ıi]\\s+(?:[oö][ğg]renci|aday|m[uü]hendis|staj[a-zçğıöşü]*)',
    ].join('|') +
    `)${UNICODE_BOUNDARY_END}`,
  'i'
);

const INTERNSHIP_STANDALONE_TITLE_RE = new RegExp(
  `${UNICODE_BOUNDARY_START}(stage|student|[oö][ğg]renci|ime|7\\+1|3\\+1)${UNICODE_BOUNDARY_END}`,
  'i'
);

const SENIOR_OR_EXPERIENCED_TITLE_RE = new RegExp(
  `${UNICODE_BOUNDARY_START}(senior|sr\\.?|staff|principal|director|vp|vice\\s*president|head\\s+of|lead|manager|architect|chief|cto|ciso|ceo|cfo|middle|mid-?level|specialist|uzman[a-zçğıöşü]*|k[ıi]demli|deneyimli|sorumlusu|m[uü]d[uü]r[a-zçğıöşü]*|y[oö]netici[a-zçğıöşü]*|mimar[a-zçğıöşü]*|lider[a-zçğıöşü]*|[şs]ef[i]?)${UNICODE_BOUNDARY_END}`,
  'i'
);

export function isInternshipPosting(
  title: string,
  description = '',
  tags: string[] = []
): boolean {
  if (isSeniorExclusion(title)) return false;

  const normTitle = normalizeTrLower(title);
  const foldedTitle = foldTrAscii(title);
  const titleAndTags = normalizeTrLower(`${title} ${tags.join(' ')}`);
  const foldedTitleAndTags = foldTrAscii(`${title} ${tags.join(' ')}`);

  if (
    INTERNSHIP_TITLE_RE.test(titleAndTags) ||
    INTERNSHIP_TITLE_RE.test(foldedTitleAndTags) ||
    INTERNSHIP_STANDALONE_TITLE_RE.test(normTitle) ||
    INTERNSHIP_STANDALONE_TITLE_RE.test(foldedTitle)
  ) {
    return true;
  }

  const descHead = normalizeTrLower(description.slice(0, 900));
  const descFolded = foldTrAscii(description.slice(0, 900));
  if (/(?:^|[^0-9])([2-9]|[1-9]\d)\+?\s*(years?|yrs?|y[ıi]l)\b/i.test(descHead)) {
    return false;
  }

  const descInternRx =
    /(?:^|[^a-z0-9çğıöşü])(erasmus\+?(\s+traineeship|\s+staj)?|internship\s+program|seeking\s+an?\s+intern|staj\s+program[ıi]|zorunlu\s+staj|uzun\s+d[oö]nem\s+staj|k[ıi]sa\s+d[oö]nem\s+staj|yaz\s+staj[ıi]|k[ıi][şs]\s+staj[ıi]|aday\s+m[uü]hendis\s+program[ıi]|haftada\s+(?:en\s+az\s+)?[234]\s+g[uü]n\s+devam\s+edebilecek|3\.\s*veya\s*4\.\s*s[ıi]n[ıi]f\s+[oö][ğg]renci)(?:$|[^a-z0-9çğıöşü])/i;

  return descInternRx.test(descHead) || descInternRx.test(descFolded);
}

export function isSeniorExclusion(title: string): boolean {
  const lower = normalizeTrLower(title);
  const folded = foldTrAscii(title);
  if (
    INTERNSHIP_TITLE_RE.test(lower) ||
    INTERNSHIP_TITLE_RE.test(folded) ||
    INTERNSHIP_STANDALONE_TITLE_RE.test(lower) ||
    INTERNSHIP_STANDALONE_TITLE_RE.test(folded)
  ) {
    return false;
  }
  return SENIOR_OR_EXPERIENCED_TITLE_RE.test(lower) || SENIOR_OR_EXPERIENCED_TITLE_RE.test(folded);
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
  'staji',
  'stajı',
  'zorunlu',
  'gonullu',
  'gönüllü',
  'mandatory',
  'erasmus',
  'junior',
  'jr',
  'entry',
  'level',
  'and',
  've',
  'veya',
  'or',
  'the',
  'for',
  'with',
  'remote',
  'uzaktan',
  'hybrid',
  'hibrit',
  'eu',
  'europe',
  'turkey',
  'türkiye',
  'turkiye',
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
  'uzmanı',
  'uzmani',
  'uzun',
  'kısa',
  'kisa',
  'yaz',
  'kış',
  'kis',
  'dönem',
  'donem',
  'dönemi',
  'donemi',
  'dönemli',
  'donemli',
  'aday',
  'part',
  'time',
  'yarı',
  'yari',
  'zamanlı',
  'zamanli',
  'working',
  'student',
  'öğrenci',
  'ogrenci',
  'öğrencisi',
  'ogrencisi',
  'genç',
  'genc',
  'young',
  'yetenek',
  'talent',
  'kampüs',
  'kampus',
  'campus',
  'program',
  'programı',
  'programi',
  'işletmede',
  'isletmede',
  'mesleki',
  'eğitim',
  'egitim',
  'ime',
]);

/**
 * Returns true when a title is an internship / candidate-engineer / talent program
 * ("Uzun Dönem Stajyer", "Aday Mühendis", "Zorunlu Stajyer", "Genç Yetenek Programı")
 * without naming a specific department/domain in the title itself — used by Turkish scanners
 * to fetch the detail page body before running domain query filters.
 */
export function hasGenericInternshipTitleOnly(title: string): boolean {
  if (!isInternshipPosting(title)) return false;
  const tokens = normalizeTrLower(title)
    .split(/[^a-z0-9çğıöşü+#.]+/i)
    .filter((t) => t.length >= 2);
  const domainTokens = tokens.filter(
    (t) => !GENERIC_QUERY_MODIFIERS.has(t) && !GENERIC_QUERY_MODIFIERS.has(foldTrAscii(t))
  );
  return domainTokens.length === 0;
}

const BILINGUAL_SYNONYM_GROUPS: string[][] = [
  [
    'cybersecurity',
    'cyber',
    'security',
    'infosec',
    'soc',
    'siem',
    'pentest',
    'blueteam',
    'monitoring',
    'izleme',
    'siber',
    'güvenlik',
    'guvenlik',
    'güvenliği',
    'guvenligi',
    'bilgi güvenliği',
    'bilgi guvenligi',
    'sızma',
    'sizma',
  ],
  [
    'network',
    'networking',
    'ccna',
    'telecom',
    'routing',
    'ağ',
    'ag',
    'haberleşme',
    'haberlesme',
    'telekomünikasyon',
    'telekomunikasyon',
  ],
  [
    'devops',
    'cloud',
    'sre',
    'platform',
    'infrastructure',
    'linux',
    'kubernetes',
    'docker',
    'bulut',
    'altyapı',
    'altyapi',
    'sistem',
    'it',
    'bt',
    'bilgi işlem',
    'bilgi islem',
    'bilgi teknolojileri',
    'otomasyon',
    'automation',
    'server',
    'sunucu',
  ],
  [
    'software',
    'backend',
    'frontend',
    'fullstack',
    'web',
    'mobile',
    'computer',
    'embedded',
    'yazılım',
    'yazilim',
    'bilgisayar',
    'gömülü',
    'gomulu',
    'bilişim',
    'bilisim',
    'ar-ge',
    'arge',
  ],
  [
    'data',
    'ai',
    'ml',
    'analytics',
    'veri',
    'yapay zeka',
    'yapay',
    'makine öğrenmesi',
    'makine ogrenmesi',
    'iş zekası',
    'is zekasi',
  ],
  [
    'electrical',
    'electronics',
    'hardware',
    'elektrik',
    'elektronik',
    'donanım',
    'donanim',
    'avionics',
    'aviyonik',
  ],
  ['mechanical', 'mechatronics', 'makine', 'mekatronik', 'automotive', 'otomotiv'],
  ['industrial', 'endüstri', 'endustri', 'operations', 'operasyon', 'planlama', 'planning'],
  ['finance', 'financial', 'accounting', 'finans', 'muhasebe', 'denetim', 'audit', 'hazine'],
  ['marketing', 'pazarlama', 'growth', 'dijital pazarlama', 'digital marketing', 'brand', 'marka'],
  ['product', 'ürün', 'urun', 'ux', 'ui', 'design', 'tasarım', 'tasarim'],
  ['human resources', 'hr', 'people', 'talent acquisition', 'insan kaynakları', 'insan kaynaklari'],
  ['legal', 'law', 'hukuk', 'avukat', 'compliance', 'uyum'],
];

function singleWordMatch(haystack: string, word: string): boolean {
  if (word.length <= 3) {
    return new RegExp(`(?:^|[^a-z0-9çğıöşü])${word}(?:$|[^a-z0-9çğıöşü])`, 'i').test(haystack);
  }
  return haystack.includes(word);
}

function tokenMatchesWithSynonyms(
  haystackNorm: string,
  haystackFolded: string,
  tokenNorm: string
): boolean {
  const tokenFolded = foldTrAscii(tokenNorm);
  if (singleWordMatch(haystackNorm, tokenNorm) || singleWordMatch(haystackFolded, tokenFolded)) {
    return true;
  }

  for (const grp of BILINGUAL_SYNONYM_GROUPS) {
    const inGroup = grp.some((g) => g === tokenNorm || foldTrAscii(g) === tokenFolded);
    if (inGroup) {
      return grp.some((syn) => {
        const synFolded = foldTrAscii(syn);
        return singleWordMatch(haystackNorm, syn) || singleWordMatch(haystackFolded, synFolded);
      });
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

  const haystackNorm = normalizeTrLower(text);
  const haystackFolded = foldTrAscii(text);

  const parsedQueries = cleanQueries.map((q) => {
    const qLower = normalizeTrLower(q);
    const qFolded = foldTrAscii(q);
    const allTokens = qLower.split(/[^a-z0-9çğıöşü+#.]+/i).filter((t) => t.length >= 2);
    const domainTokens = allTokens.filter(
      (t) => !GENERIC_QUERY_MODIFIERS.has(t) && !GENERIC_QUERY_MODIFIERS.has(foldTrAscii(t))
    );
    return { qLower, qFolded, allTokens, domainTokens };
  });

  const hasAnyDomainQuery = parsedQueries.some((pq) => pq.domainTokens.length > 0);

  for (const pq of parsedQueries) {
    if (pq.domainTokens.length === 0) {
      // Do not allow purely generic queries like "Uzun Dönem Stajyer" or "Aday Mühendis"
      // to wildcard-match unrelated internships when domain queries exist.
      if (hasAnyDomainQuery) continue;
      if (
        internshipOnly &&
        pq.allTokens.some(
          (t) => haystackNorm.includes(t) || haystackFolded.includes(foldTrAscii(t))
        )
      ) {
        return true;
      }
      if (
        !internshipOnly &&
        pq.allTokens.every(
          (t) => haystackNorm.includes(t) || haystackFolded.includes(foldTrAscii(t))
        )
      ) {
        return true;
      }
      continue;
    }

    if (haystackNorm.includes(pq.qLower) || haystackFolded.includes(pq.qFolded)) return true;

    const matchedCount = pq.domainTokens.filter((t) =>
      tokenMatchesWithSynonyms(haystackNorm, haystackFolded, t)
    ).length;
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
  'darmstadt',
  'karlsruhe',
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

const TURKEY_CITIES = [
  'turkey',
  'türkiye',
  'turkiye',
  'istanbul',
  'ankara',
  'izmir',
  'bursa',
  'antalya',
  'kocaeli',
  'gebze',
  'manisa',
  'eskişehir',
  'eskisehir',
  'kayseri',
  'konya',
  'sivas',
  'adana',
  'sakarya',
  'mersin',
  'gaziantep',
  'teknopark',
  'teknokent',
];

export function isTurkeyLocation(location: string): boolean {
  const l = normalizeTrLower(location || '');
  const f = foldTrAscii(location || '');
  if (!l) return false;
  if (TURKEY_CITIES.some((c) => l.includes(c) || f.includes(c))) {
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

  if (NON_EU_EXCLUSION_MARKERS.some((m) => lower.includes(m))) {
    return false;
  }

  return false;
}
