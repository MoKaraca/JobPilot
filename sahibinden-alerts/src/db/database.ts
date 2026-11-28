import { DatabaseSync } from 'node:sqlite';
import { config } from '../config.js';
import type {
  AlertLogEntry,
  AlertType,
  AppSettings,
  FavoriteSearch,
  ListingRecord,
  PriceHistoryEntry,
  SearchSource,
  SessionStatus,
} from '../types.js';

let dbInstance: DatabaseSync | null = null;
let currentDbPath: string | null = null;

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function initDatabase(customDbPath?: string): DatabaseSync {
  const targetPath = customDbPath || config.dbPath;
  if (dbInstance && currentDbPath === targetPath) {
    return dbInstance;
  }
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }

  const db = new DatabaseSync(targetPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS favorite_searches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      external_id TEXT,
      name TEXT NOT NULL,
      url TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '',
      target_price REAL,
      min_price REAL,
      max_price REAL,
      exclude_keywords TEXT NOT NULL DEFAULT '[]',
      include_keywords TEXT NOT NULL DEFAULT '[]',
      enabled INTEGER NOT NULL DEFAULT 1,
      is_seeded INTEGER NOT NULL DEFAULT 0,
      last_checked_at TEXT,
      last_match_at TEXT,
      total_found INTEGER NOT NULL DEFAULT 0,
      source TEXT NOT NULL DEFAULT 'manual',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS listings (
      id TEXT NOT NULL,
      search_id INTEGER NOT NULL,
      search_name TEXT NOT NULL,
      title TEXT NOT NULL,
      price_text TEXT NOT NULL DEFAULT '',
      price_numeric REAL,
      previous_price_numeric REAL,
      currency TEXT NOT NULL DEFAULT 'TL',
      location TEXT NOT NULL DEFAULT '',
      date_text TEXT NOT NULL DEFAULT '',
      url TEXT NOT NULL,
      image_url TEXT NOT NULL DEFAULT '',
      attributes_json TEXT NOT NULL DEFAULT '{}',
      is_deal INTEGER NOT NULL DEFAULT 0,
      price_dropped INTEGER NOT NULL DEFAULT 0,
      notified INTEGER NOT NULL DEFAULT 0,
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      PRIMARY KEY (id, search_id),
      FOREIGN KEY (search_id) REFERENCES favorite_searches(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS price_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      listing_id TEXT NOT NULL,
      search_id INTEGER NOT NULL,
      price_numeric REAL NOT NULL,
      price_text TEXT NOT NULL,
      recorded_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      telegram_bot_token TEXT NOT NULL DEFAULT '',
      telegram_chat_id TEXT NOT NULL DEFAULT '',
      telegram_enabled INTEGER NOT NULL DEFAULT 0,
      notify_on_new INTEGER NOT NULL DEFAULT 1,
      notify_on_price_drop INTEGER NOT NULL DEFAULT 1,
      include_photo INTEGER NOT NULL DEFAULT 1,
      seed_summary_alert INTEGER NOT NULL DEFAULT 1,
      poll_interval_minutes INTEGER NOT NULL DEFAULT 5,
      random_jitter_seconds INTEGER NOT NULL DEFAULT 45,
      quiet_hours_enabled INTEGER NOT NULL DEFAULT 0,
      quiet_hours_start TEXT NOT NULL DEFAULT '02:00',
      quiet_hours_end TEXT NOT NULL DEFAULT '07:00',
      paused INTEGER NOT NULL DEFAULT 0,
      last_sync_at TEXT,
      session_status TEXT NOT NULL DEFAULT 'unknown',
      session_message TEXT NOT NULL DEFAULT '',
      telegram_update_offset INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS alert_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      search_id INTEGER,
      search_name TEXT NOT NULL DEFAULT '',
      listing_id TEXT,
      alert_type TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      telegram_sent INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_listings_search_seen ON listings(search_id, first_seen_at DESC);
    CREATE INDEX IF NOT EXISTS idx_price_history_listing ON price_history(listing_id, search_id, recorded_at DESC);
    CREATE INDEX IF NOT EXISTS idx_alert_logs_created ON alert_logs(created_at DESC);
  `);

  // Purge any previously ingested anti-scraper honeypot or priceless listings
  db.exec(`
    DELETE FROM listings
    WHERE price_numeric IS NULL
       OR price_numeric <= 0
       OR trim(price_text) = ''
       OR lower(url) LIKE '%sb2f%'
       OR id LIKE '846%';

    DELETE FROM price_history
    WHERE listing_id NOT IN (SELECT id FROM listings);

    DELETE FROM alert_logs
    WHERE listing_id LIKE '846%'
       OR lower(message) LIKE '%sb2f%'
       OR message LIKE '% — ';

    UPDATE favorite_searches
    SET total_found = (
      SELECT COUNT(*) FROM listings WHERE listings.search_id = favorite_searches.id
    );
  `);

  const existingSettings = db.prepare('SELECT id FROM settings WHERE id = 1').get();
  if (!existingSettings) {
    const hasEnvTelegram = Boolean(config.telegramBotToken && config.telegramChatId);
    db.prepare(
      `INSERT INTO settings (
        id, telegram_bot_token, telegram_chat_id, telegram_enabled,
        poll_interval_minutes
      ) VALUES (1, ?, ?, ?, ?)`
    ).run(
      config.telegramBotToken,
      config.telegramChatId,
      hasEnvTelegram ? 1 : 0,
      config.defaultPollIntervalMinutes
    );
  }

  dbInstance = db;
  currentDbPath = targetPath;
  return db;
}

export function getDb(): DatabaseSync {
  return dbInstance || initDatabase();
}

export function closeDatabase(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
    currentDbPath = null;
  }
}

function mapSearchRow(row: Record<string, unknown>): FavoriteSearch {
  return {
    id: Number(row.id),
    externalId: row.external_id ? String(row.external_id) : null,
    name: String(row.name),
    url: String(row.url),
    category: String(row.category || ''),
    targetPrice: row.target_price != null ? Number(row.target_price) : null,
    minPrice: row.min_price != null ? Number(row.min_price) : null,
    maxPrice: row.max_price != null ? Number(row.max_price) : null,
    excludeKeywords: parseJsonSafe<string[]>(row.exclude_keywords, []),
    includeKeywords: parseJsonSafe<string[]>(row.include_keywords, []),
    enabled: Boolean(row.enabled),
    isSeeded: Boolean(row.is_seeded),
    lastCheckedAt: row.last_checked_at ? String(row.last_checked_at) : null,
    lastMatchAt: row.last_match_at ? String(row.last_match_at) : null,
    totalFound: Number(row.total_found || 0),
    source: (String(row.source || 'manual') as SearchSource),
    createdAt: String(row.created_at),
  };
}

function mapListingRow(row: Record<string, unknown>): ListingRecord {
  return {
    id: String(row.id),
    searchId: Number(row.search_id),
    searchName: String(row.search_name),
    title: String(row.title),
    priceText: String(row.price_text || ''),
    priceNumeric: row.price_numeric != null ? Number(row.price_numeric) : null,
    previousPriceNumeric: row.previous_price_numeric != null ? Number(row.previous_price_numeric) : null,
    currency: String(row.currency || 'TL'),
    location: String(row.location || ''),
    dateText: String(row.date_text || ''),
    url: String(row.url),
    imageUrl: String(row.image_url || ''),
    attributes: parseJsonSafe<Record<string, string> | string[]>(row.attributes_json, {}),
    isDeal: Boolean(row.is_deal),
    priceDropped: Boolean(row.price_dropped),
    notified: Boolean(row.notified),
    firstSeenAt: String(row.first_seen_at),
    lastSeenAt: String(row.last_seen_at),
  };
}

export function listFavoriteSearches(): FavoriteSearch[] {
  const rows = getDb()
    .prepare('SELECT * FROM favorite_searches ORDER BY enabled DESC, id DESC')
    .all() as Record<string, unknown>[];
  return rows.map(mapSearchRow);
}

export function getFavoriteSearchById(id: number): FavoriteSearch | null {
  const row = getDb()
    .prepare('SELECT * FROM favorite_searches WHERE id = ?')
    .get(id) as Record<string, unknown> | undefined;
  return row ? mapSearchRow(row) : null;
}

export function findFavoriteSearchByExternalOrUrlOrName(params: {
  externalId?: string | null;
  url?: string;
  name?: string;
}): FavoriteSearch | null {
  const db = getDb();
  if (params.externalId) {
    const byExt = db
      .prepare('SELECT * FROM favorite_searches WHERE external_id = ? LIMIT 1')
      .get(params.externalId) as Record<string, unknown> | undefined;
    if (byExt) return mapSearchRow(byExt);
  }
  if (params.url) {
    const byUrl = db
      .prepare('SELECT * FROM favorite_searches WHERE url = ? LIMIT 1')
      .get(params.url) as Record<string, unknown> | undefined;
    if (byUrl) return mapSearchRow(byUrl);
  }
  if (params.name) {
    const byName = db
      .prepare('SELECT * FROM favorite_searches WHERE lower(name) = lower(?) LIMIT 1')
      .get(params.name) as Record<string, unknown> | undefined;
    if (byName) return mapSearchRow(byName);
  }
  return null;
}

export interface CreateFavoriteSearchInput {
  externalId?: string | null;
  name: string;
  url: string;
  category?: string;
  targetPrice?: number | null;
  minPrice?: number | null;
  maxPrice?: number | null;
  excludeKeywords?: string[];
  includeKeywords?: string[];
  enabled?: boolean;
  source?: SearchSource;
}

export function createFavoriteSearch(input: CreateFavoriteSearchInput): FavoriteSearch {
  const now = new Date().toISOString();
  const result = getDb()
    .prepare(
      `INSERT INTO favorite_searches (
        external_id, name, url, category, target_price, min_price, max_price,
        exclude_keywords, include_keywords, enabled, is_seeded, source, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
    )
    .run(
      input.externalId ?? null,
      input.name.trim(),
      input.url.trim(),
      input.category?.trim() || '',
      input.targetPrice ?? null,
      input.minPrice ?? null,
      input.maxPrice ?? null,
      JSON.stringify(input.excludeKeywords || []),
      JSON.stringify(input.includeKeywords || []),
      input.enabled === false ? 0 : 1,
      input.source || 'manual',
      now
    );

  return getFavoriteSearchById(Number(result.lastInsertRowid))!;
}

export function updateFavoriteSearch(
  id: number,
  patch: Partial<{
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
  }>
): FavoriteSearch | null {
  const current = getFavoriteSearchById(id);
  if (!current) return null;

  const next = {
    externalId: patch.externalId !== undefined ? patch.externalId : current.externalId,
    name: patch.name !== undefined ? patch.name.trim() : current.name,
    url: patch.url !== undefined ? patch.url.trim() : current.url,
    category: patch.category !== undefined ? patch.category.trim() : current.category,
    targetPrice: patch.targetPrice !== undefined ? patch.targetPrice : current.targetPrice,
    minPrice: patch.minPrice !== undefined ? patch.minPrice : current.minPrice,
    maxPrice: patch.maxPrice !== undefined ? patch.maxPrice : current.maxPrice,
    excludeKeywords: patch.excludeKeywords !== undefined ? patch.excludeKeywords : current.excludeKeywords,
    includeKeywords: patch.includeKeywords !== undefined ? patch.includeKeywords : current.includeKeywords,
    enabled: patch.enabled !== undefined ? patch.enabled : current.enabled,
    isSeeded: patch.isSeeded !== undefined ? patch.isSeeded : current.isSeeded,
    lastCheckedAt: patch.lastCheckedAt !== undefined ? patch.lastCheckedAt : current.lastCheckedAt,
    lastMatchAt: patch.lastMatchAt !== undefined ? patch.lastMatchAt : current.lastMatchAt,
    totalFound: patch.totalFound !== undefined ? patch.totalFound : current.totalFound,
  };

  getDb()
    .prepare(
      `UPDATE favorite_searches SET
        external_id = ?, name = ?, url = ?, category = ?,
        target_price = ?, min_price = ?, max_price = ?,
        exclude_keywords = ?, include_keywords = ?,
        enabled = ?, is_seeded = ?, last_checked_at = ?, last_match_at = ?, total_found = ?
      WHERE id = ?`
    )
    .run(
      next.externalId,
      next.name,
      next.url,
      next.category,
      next.targetPrice,
      next.minPrice,
      next.maxPrice,
      JSON.stringify(next.excludeKeywords),
      JSON.stringify(next.includeKeywords),
      next.enabled ? 1 : 0,
      next.isSeeded ? 1 : 0,
      next.lastCheckedAt,
      next.lastMatchAt,
      next.totalFound,
      id
    );

  // Keep denormalized search_name in listings in sync if renamed
  if (next.name !== current.name) {
    getDb().prepare('UPDATE listings SET search_name = ? WHERE search_id = ?').run(next.name, id);
  }

  return getFavoriteSearchById(id);
}

export function deleteFavoriteSearch(id: number): boolean {
  const result = getDb().prepare('DELETE FROM favorite_searches WHERE id = ?').run(id);
  return Number(result.changes) > 0;
}

export function resetSearchBaseline(id: number): void {
  const db = getDb();
  db.prepare('DELETE FROM listings WHERE search_id = ?').run(id);
  db.prepare('DELETE FROM price_history WHERE search_id = ?').run(id);
  db.prepare('UPDATE favorite_searches SET is_seeded = 0, total_found = 0 WHERE id = ?').run(id);
}

export function getListing(id: string, searchId: number): ListingRecord | null {
  const row = getDb()
    .prepare('SELECT * FROM listings WHERE id = ? AND search_id = ?')
    .get(id, searchId) as Record<string, unknown> | undefined;
  return row ? mapListingRow(row) : null;
}

export function upsertListing(record: {
  id: string;
  searchId: number;
  searchName: string;
  title: string;
  priceText: string;
  priceNumeric: number | null;
  previousPriceNumeric?: number | null;
  currency: string;
  location: string;
  dateText: string;
  url: string;
  imageUrl: string;
  attributes: Record<string, string> | string[];
  isDeal: boolean;
  priceDropped?: boolean;
  notified: boolean;
  firstSeenAt?: string;
  lastSeenAt?: string;
}): ListingRecord {
  const now = new Date().toISOString();
  const existing = getListing(record.id, record.searchId);

  if (!existing) {
    getDb()
      .prepare(
        `INSERT INTO listings (
          id, search_id, search_name, title, price_text, price_numeric, previous_price_numeric,
          currency, location, date_text, url, image_url, attributes_json,
          is_deal, price_dropped, notified, first_seen_at, last_seen_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        record.id,
        record.searchId,
        record.searchName,
        record.title,
        record.priceText,
        record.priceNumeric,
        record.previousPriceNumeric ?? null,
        record.currency,
        record.location,
        record.dateText,
        record.url,
        record.imageUrl,
        JSON.stringify(record.attributes || {}),
        record.isDeal ? 1 : 0,
        record.priceDropped ? 1 : 0,
        record.notified ? 1 : 0,
        record.firstSeenAt || now,
        record.lastSeenAt || now
      );
  } else {
    getDb()
      .prepare(
        `UPDATE listings SET
          search_name = ?, title = ?, price_text = ?, price_numeric = ?, previous_price_numeric = ?,
          currency = ?, location = ?, date_text = ?, url = ?, image_url = ?, attributes_json = ?,
          is_deal = ?, price_dropped = ?, notified = ?, last_seen_at = ?
        WHERE id = ? AND search_id = ?`
      )
      .run(
        record.searchName,
        record.title,
        record.priceText,
        record.priceNumeric,
        record.previousPriceNumeric !== undefined
          ? record.previousPriceNumeric
          : existing.previousPriceNumeric,
        record.currency,
        record.location || existing.location,
        record.dateText || existing.dateText,
        record.url,
        record.imageUrl || existing.imageUrl,
        JSON.stringify(record.attributes || existing.attributes),
        record.isDeal ? 1 : 0,
        record.priceDropped !== undefined ? (record.priceDropped ? 1 : 0) : existing.priceDropped ? 1 : 0,
        record.notified ? 1 : 0,
        record.lastSeenAt || now,
        record.id,
        record.searchId
      );
  }

  return getListing(record.id, record.searchId)!;
}

export function addPriceHistory(
  listingId: string,
  searchId: number,
  priceNumeric: number,
  priceText: string
): void {
  getDb()
    .prepare(
      `INSERT INTO price_history (listing_id, search_id, price_numeric, price_text, recorded_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(listingId, searchId, priceNumeric, priceText, new Date().toISOString());
}

export function getPriceHistory(listingId: string, searchId: number): PriceHistoryEntry[] {
  const rows = getDb()
    .prepare(
      'SELECT * FROM price_history WHERE listing_id = ? AND search_id = ? ORDER BY recorded_at DESC'
    )
    .all(listingId, searchId) as Record<string, unknown>[];
  return rows.map((r) => ({
    id: Number(r.id),
    listingId: String(r.listing_id),
    searchId: Number(r.search_id),
    priceNumeric: Number(r.price_numeric),
    priceText: String(r.price_text),
    recordedAt: String(r.recorded_at),
  }));
}

export function listListings(filters?: {
  searchId?: number;
  onlyDeals?: boolean;
  onlyPriceDrops?: boolean;
  limit?: number;
}): ListingRecord[] {
  const clauses: string[] = [];
  const params: (string | number)[] = [];

  if (filters?.searchId != null) {
    clauses.push('search_id = ?');
    params.push(filters.searchId);
  }
  if (filters?.onlyDeals) {
    clauses.push('is_deal = 1');
  }
  if (filters?.onlyPriceDrops) {
    clauses.push('price_dropped = 1');
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = filters?.limit && filters.limit > 0 ? Math.min(filters.limit, 500) : 150;

  const rows = getDb()
    .prepare(`SELECT * FROM listings ${where} ORDER BY first_seen_at DESC LIMIT ?`)
    .all(...params, limit) as Record<string, unknown>[];
  return rows.map(mapListingRow);
}

export function getSettings(): AppSettings {
  const row = getDb().prepare('SELECT * FROM settings WHERE id = 1').get() as Record<string, unknown>;
  return {
    telegramBotToken: String(row.telegram_bot_token || ''),
    telegramChatId: String(row.telegram_chat_id || ''),
    telegramEnabled: Boolean(row.telegram_enabled),
    notifyOnNew: Boolean(row.notify_on_new),
    notifyOnPriceDrop: Boolean(row.notify_on_price_drop),
    includePhoto: Boolean(row.include_photo),
    seedSummaryAlert: Boolean(row.seed_summary_alert),
    pollIntervalMinutes: Number(row.poll_interval_minutes || 5),
    randomJitterSeconds: Number(row.random_jitter_seconds ?? 45),
    quietHoursEnabled: Boolean(row.quiet_hours_enabled),
    quietHoursStart: String(row.quiet_hours_start || '02:00'),
    quietHoursEnd: String(row.quiet_hours_end || '07:00'),
    paused: Boolean(row.paused),
    lastSyncAt: row.last_sync_at ? String(row.last_sync_at) : null,
    sessionStatus: String(row.session_status || 'unknown') as SessionStatus,
    sessionMessage: String(row.session_message || ''),
    telegramUpdateOffset: Number(row.telegram_update_offset || 0),
  };
}

export function updateSettings(patch: Partial<AppSettings>): AppSettings {
  const cur = getSettings();
  const next: AppSettings = { ...cur, ...patch };
  getDb()
    .prepare(
      `UPDATE settings SET
        telegram_bot_token = ?, telegram_chat_id = ?, telegram_enabled = ?,
        notify_on_new = ?, notify_on_price_drop = ?, include_photo = ?, seed_summary_alert = ?,
        poll_interval_minutes = ?, random_jitter_seconds = ?,
        quiet_hours_enabled = ?, quiet_hours_start = ?, quiet_hours_end = ?,
        paused = ?, last_sync_at = ?, session_status = ?, session_message = ?,
        telegram_update_offset = ?
      WHERE id = 1`
    )
    .run(
      next.telegramBotToken,
      next.telegramChatId,
      next.telegramEnabled ? 1 : 0,
      next.notifyOnNew ? 1 : 0,
      next.notifyOnPriceDrop ? 1 : 0,
      next.includePhoto ? 1 : 0,
      next.seedSummaryAlert ? 1 : 0,
      Math.max(1, next.pollIntervalMinutes),
      Math.max(0, next.randomJitterSeconds),
      next.quietHoursEnabled ? 1 : 0,
      next.quietHoursStart,
      next.quietHoursEnd,
      next.paused ? 1 : 0,
      next.lastSyncAt,
      next.sessionStatus,
      next.sessionMessage,
      next.telegramUpdateOffset
    );

  return getSettings();
}

export function addAlertLog(entry: {
  searchId?: number | null;
  searchName?: string;
  listingId?: string | null;
  alertType: AlertType;
  title: string;
  message: string;
  telegramSent: boolean;
}): AlertLogEntry {
  const now = new Date().toISOString();
  const result = getDb()
    .prepare(
      `INSERT INTO alert_logs (search_id, search_name, listing_id, alert_type, title, message, telegram_sent, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      entry.searchId ?? null,
      entry.searchName || '',
      entry.listingId ?? null,
      entry.alertType,
      entry.title,
      entry.message,
      entry.telegramSent ? 1 : 0,
      now
    );

  const row = getDb()
    .prepare('SELECT * FROM alert_logs WHERE id = ?')
    .get(Number(result.lastInsertRowid)) as Record<string, unknown>;

  return {
    id: Number(row.id),
    searchId: row.search_id != null ? Number(row.search_id) : null,
    searchName: String(row.search_name || ''),
    listingId: row.listing_id ? String(row.listing_id) : null,
    alertType: String(row.alert_type) as AlertType,
    title: String(row.title),
    message: String(row.message),
    telegramSent: Boolean(row.telegram_sent),
    createdAt: String(row.created_at),
  };
}

export function listAlertLogs(limit = 100): AlertLogEntry[] {
  const rows = getDb()
    .prepare('SELECT * FROM alert_logs ORDER BY created_at DESC LIMIT ?')
    .all(Math.min(Math.max(limit, 1), 500)) as Record<string, unknown>[];
  return rows.map((r) => ({
    id: Number(r.id),
    searchId: r.search_id != null ? Number(r.search_id) : null,
    searchName: String(r.search_name || ''),
    listingId: r.listing_id ? String(r.listing_id) : null,
    alertType: String(r.alert_type) as AlertType,
    title: String(r.title),
    message: String(r.message),
    telegramSent: Boolean(r.telegram_sent),
    createdAt: String(r.created_at),
  }));
}
