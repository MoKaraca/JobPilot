export type SearchSource = 'sahibinden_sync' | 'manual' | 'userscript';
export type SessionStatus = 'unknown' | 'ok' | 'captcha_blocked' | 'login_required';
export type AlertType = 'new_listing' | 'deal' | 'price_drop' | 'seed_summary' | 'system';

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
  source: SearchSource;
  createdAt: string;
}

export interface ScrapedListingInput {
  id: string;
  title: string;
  priceText: string;
  location?: string;
  dateText?: string;
  url: string;
  imageUrl?: string;
  attributes?: Record<string, string> | string[];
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

export interface PriceHistoryEntry {
  id: number;
  listingId: string;
  searchId: number;
  priceNumeric: number;
  priceText: string;
  recordedAt: string;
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
  sessionStatus: SessionStatus;
  sessionMessage: string;
  telegramUpdateOffset: number;
}

export interface AlertLogEntry {
  id: number;
  searchId: number | null;
  searchName: string;
  listingId: string | null;
  alertType: AlertType;
  title: string;
  message: string;
  telegramSent: boolean;
  createdAt: string;
}
