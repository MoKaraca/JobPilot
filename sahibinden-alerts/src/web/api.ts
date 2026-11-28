export interface FavoriteSearch {
  id: number;
  externalId: string | null;
  name: string;
  url: string;
  category: string;
  targetPrice: number | null;
  minPrice: number | null;
  maxPrice: number | null;
  excludeKeywords: string[];
  includeKeywords: string[];
  enabled: boolean;
  isSeeded: boolean;
  lastCheckedAt: string | null;
  lastMatchAt: string | null;
  totalFound: number;
  source: 'sahibinden_sync' | 'manual' | 'userscript';
  createdAt: string;
}

export interface ListingRecord {
  id: string;
  searchId: number;
  searchName: string;
  title: string;
  priceText: string;
  priceNumeric: number | null;
  previousPriceNumeric: number | null;
  currency: string;
  location: string;
  dateText: string;
  url: string;
  imageUrl: string;
  attributes: Record<string, string> | string[];
  isDeal: boolean;
  priceDropped: boolean;
  notified: boolean;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface AppSettings {
  telegramBotToken: string;
  telegramChatId: string;
  telegramEnabled: boolean;
  notifyOnNew: boolean;
  notifyOnPriceDrop: boolean;
  includePhoto: boolean;
  seedSummaryAlert: boolean;
  pollIntervalMinutes: number;
  randomJitterSeconds: number;
  quietHoursEnabled: boolean;
  quietHoursStart: string;
  quietHoursEnd: string;
  paused: boolean;
  lastSyncAt: string | null;
  sessionStatus: 'unknown' | 'ok' | 'captcha_blocked' | 'login_required';
  sessionMessage: string;
  telegramUpdateOffset: number;
}

export interface AlertLogEntry {
  id: number;
  searchId: number | null;
  searchName: string;
  listingId: string | null;
  alertType: 'new_listing' | 'deal' | 'price_drop' | 'seed_summary' | 'system';
  title: string;
  message: string;
  telegramSent: boolean;
  createdAt: string;
}

export interface StatusPayload {
  settings: AppSettings;
  scheduler: {
    scanInProgress: boolean;
    nextRunAt: string | null;
    lastRunAt: string | null;
    lastRunSummary: string;
  };
  counts: {
    totalSearches: number;
    activeSearches: number;
    totalListings: number;
    totalDeals: number;
    totalPriceDrops: number;
  };
}

const TOKEN_KEY = 'sla_auth_token';

export function getStoredToken(): string {
  return localStorage.getItem(TOKEN_KEY) || '';
}

export function setStoredToken(token: string): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(init?.headers as Record<string, string> | undefined),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(path, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error((data as { error?: string }).error || `HTTP ${res.status}`) as Error & {
      status?: number;
    };
    err.status = res.status;
    throw err;
  }
  return data as T;
}

export const api = {
  health: () => apiRequest<{ ok: boolean; authRequired: boolean }>('/api/health'),
  login: (password: string) =>
    apiRequest<{ token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),
  status: () => apiRequest<StatusPayload>('/api/status'),
  listSearches: () => apiRequest<{ searches: FavoriteSearch[] }>('/api/searches'),
  createSearch: (payload: {
    name: string;
    url: string;
    category?: string;
    targetPrice?: number | null;
    minPrice?: number | null;
    maxPrice?: number | null;
    excludeKeywords?: string[];
    includeKeywords?: string[];
  }) =>
    apiRequest<{ search: FavoriteSearch }>('/api/searches', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateSearch: (id: number, patch: Partial<FavoriteSearch>) =>
    apiRequest<{ search: FavoriteSearch }>(`/api/searches/${id}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),
  deleteSearch: (id: number) =>
    apiRequest<{ ok: boolean }>(`/api/searches/${id}`, { method: 'DELETE' }),
  resetSearch: (id: number) =>
    apiRequest<{ search: FavoriteSearch }>(`/api/searches/${id}/reset`, { method: 'POST' }),
  scanSearch: (id: number) =>
    apiRequest<{ ok: boolean; blocked: boolean; message: string }>(`/api/searches/${id}/scan`, {
      method: 'POST',
    }),
  scanAll: () =>
    apiRequest<{ ok: boolean; summary: string }>('/api/searches/scan-all', { method: 'POST' }),
  syncFavorites: () =>
    apiRequest<{
      ok: boolean;
      imported: number;
      updated: number;
      totalParsed: number;
      message: string;
    }>('/api/searches/sync', { method: 'POST' }),
  listListings: (params?: {
    searchId?: number;
    onlyDeals?: boolean;
    onlyPriceDrops?: boolean;
  }) => {
    const qs = new URLSearchParams();
    if (params?.searchId != null) qs.set('searchId', String(params.searchId));
    if (params?.onlyDeals) qs.set('onlyDeals', 'true');
    if (params?.onlyPriceDrops) qs.set('onlyPriceDrops', 'true');
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<{ listings: ListingRecord[] }>(`/api/listings${suffix}`);
  },
  listAlerts: () => apiRequest<{ alerts: AlertLogEntry[] }>('/api/alerts'),
  updateSettings: (patch: Partial<AppSettings>) =>
    apiRequest<{ settings: AppSettings }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),
  testTelegram: (payload: {
    botToken?: string;
    chatId?: string;
    sampleSearchName?: string;
  }) =>
    apiRequest<{
      ok: boolean;
      error?: string;
      previewHtml: string;
      headerTitle: string;
    }>('/api/telegram/test', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  importCookies: (cookiesJsonText: string) =>
    apiRequest<{ ok: boolean; importedCount: number }>('/api/cookies/import', {
      method: 'POST',
      body: JSON.stringify({ cookies: cookiesJsonText }),
    }),
};
