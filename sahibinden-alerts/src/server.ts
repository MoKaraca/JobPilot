import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import cors from 'cors';
import express, { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import {
  importCookiesToSahibinden,
  syncFavoriteSearchesFromSahibinden,
  upsertSyncedFavoriteSearches,
} from './automation/sahibinden-browser.js';
import { startGuiChromeService } from './automation/gui-chrome.js';
import { config } from './config.js';
import {
  createFavoriteSearch,
  deleteFavoriteSearch,
  findFavoriteSearchByExternalOrUrlOrName,
  getDb,
  getFavoriteSearchById,
  getPriceHistory,
  getSettings,
  initDatabase,
  listAlertLogs,
  listFavoriteSearches,
  listListings,
  resetSearchBaseline,
  updateFavoriteSearch,
  updateSettings,
} from './db/database.js';
import { processDiscoveredListings } from './services/processor.js';
import {
  getSchedulerStatus,
  rescheduleAutoScan,
  runAllSearchesScan,
  runScanForSearch,
  startScheduler,
} from './services/scheduler.js';
import { formatListingTelegramMessage, sendTelegramHtml } from './services/telegram.js';
import { normalizeSahibindenUrl } from './services/url-utils.js';
import { doesPageUrlMatchSearch, normalizeSahibindenUrl } from './services/url-utils.js';
import { generateUserscript } from './services/userscript.js';
import type { FavoriteSearch, ListingRecord, ScrapedListingInput } from './types.js';

initDatabase(config.dbPath);
startScheduler();

const app = express();
app.use(cors());
app.use(express.json({ limit: '5mb' }));

const activeTokens = new Set<string>();

function isAuthRequired(): boolean {
  return Boolean(
    config.appPassword &&
      config.appPassword !== 'change_me_to_a_strong_password'
  );
}

function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!isAuthRequired()) {
    next();
    return;
  }

  const remoteIp = req.ip || req.socket?.remoteAddress || '';
  if (remoteIp === '127.0.0.1' || remoteIp === '::1' || remoteIp === '::ffff:127.0.0.1') {
    next();
    return;
  }

  const headerPass = req.headers['x-app-password'];
  if (typeof headerPass === 'string' && headerPass === config.appPassword) {
    next();
    return;
  }

  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
  const queryToken = typeof req.query.token === 'string' ? req.query.token : '';

  if (activeTokens.has(token) || activeTokens.has(queryToken)) {
    next();
    return;
  }

  res.status(401).json({ error: 'Unauthorized. Please log in.' });
}

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'sahibinden-live-alerts',
    authRequired: isAuthRequired(),
  });
});

app.post('/api/auth/login', (req, res) => {
  const { password } = req.body as { password?: string };
  if (!isAuthRequired() || password === config.appPassword) {
    const token = crypto.randomBytes(24).toString('hex');
    activeTokens.add(token);
    res.json({ token });
    return;
  }
  res.status(401).json({ error: 'Invalid password' });
});

app.get('/api/status', requireAuth, (_req, res) => {
  const settings = getSettings();
  const scheduler = getSchedulerStatus();
  const searches = listFavoriteSearches();
  const db = getDb();

  const listingCounts = db
    .prepare(
      `SELECT
        COUNT(*) AS totalListings,
        SUM(CASE WHEN is_deal = 1 THEN 1 ELSE 0 END) AS totalDeals,
        SUM(CASE WHEN price_dropped = 1 THEN 1 ELSE 0 END) AS totalPriceDrops
      FROM listings`
    )
    .get() as Record<string, number | null>;

  res.json({
    settings,
    scheduler,
    counts: {
      totalSearches: searches.length,
      activeSearches: searches.filter((s) => s.enabled).length,
      totalListings: Number(listingCounts?.totalListings || 0),
      totalDeals: Number(listingCounts?.totalDeals || 0),
      totalPriceDrops: Number(listingCounts?.totalPriceDrops || 0),
    },
  });
});

// Favorite Searches CRUD
const createSearchSchema = z.object({
  name: z.string().min(1),
  url: z.string().min(1),
  category: z.string().optional(),
  targetPrice: z.number().positive().nullable().optional(),
  minPrice: z.number().nonnegative().nullable().optional(),
  maxPrice: z.number().positive().nullable().optional(),
  excludeKeywords: z.array(z.string()).optional(),
  includeKeywords: z.array(z.string()).optional(),
  enabled: z.boolean().optional(),
});

app.get('/api/searches', requireAuth, (_req, res) => {
  res.json({ searches: listFavoriteSearches() });
});

app.post('/api/searches', requireAuth, (req, res) => {
  const parsed = createSearchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid search payload', details: parsed.error.flatten() });
    return;
  }

  const normalizedUrl = normalizeSahibindenUrl(parsed.data.url);
  const search = createFavoriteSearch({
    name: parsed.data.name,
    url: normalizedUrl,
    category: parsed.data.category || '',
    targetPrice: parsed.data.targetPrice ?? null,
    minPrice: parsed.data.minPrice ?? null,
    maxPrice: parsed.data.maxPrice ?? null,
    excludeKeywords: parsed.data.excludeKeywords || [],
    includeKeywords: parsed.data.includeKeywords || [],
    enabled: parsed.data.enabled ?? true,
    source: 'manual',
  });

  res.status(201).json({ search });
});

app.put('/api/searches/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) {
    res.status(400).json({ error: 'Invalid search ID' });
    return;
  }

  const body = req.body as Record<string, unknown>;
  const updated = updateFavoriteSearch(id, {
    name: typeof body.name === 'string' ? body.name : undefined,
    url: typeof body.url === 'string' ? normalizeSahibindenUrl(body.url) : undefined,
    category: typeof body.category === 'string' ? body.category : undefined,
    targetPrice:
      body.targetPrice === null
        ? null
        : typeof body.targetPrice === 'number'
          ? body.targetPrice
          : undefined,
    minPrice:
      body.minPrice === null
        ? null
        : typeof body.minPrice === 'number'
          ? body.minPrice
          : undefined,
    maxPrice:
      body.maxPrice === null
        ? null
        : typeof body.maxPrice === 'number'
          ? body.maxPrice
          : undefined,
    excludeKeywords: Array.isArray(body.excludeKeywords)
      ? body.excludeKeywords.map(String)
      : undefined,
    includeKeywords: Array.isArray(body.includeKeywords)
      ? body.includeKeywords.map(String)
      : undefined,
    enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
  });

  if (!updated) {
    res.status(404).json({ error: 'Favorite search not found' });
    return;
  }
  res.json({ search: updated });
});

app.delete('/api/searches/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const ok = deleteFavoriteSearch(id);
  if (!ok) {
    res.status(404).json({ error: 'Favorite search not found' });
    return;
  }
  res.json({ ok: true });
});

app.post('/api/searches/:id/reset', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const search = getFavoriteSearchById(id);
  if (!search) {
    res.status(404).json({ error: 'Favorite search not found' });
    return;
  }
  resetSearchBaseline(id);
  res.json({ search: getFavoriteSearchById(id) });
});

app.post('/api/searches/:id/scan', requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const result = await runScanForSearch(id);
  res.status(result.ok ? 200 : 422).json(result);
});

app.post('/api/searches/scan-all', requireAuth, async (_req, res) => {
  const result = await runAllSearchesScan('manual');
  res.json(result);
});

app.post('/api/searches/sync', requireAuth, async (_req, res) => {
  const result = await syncFavoriteSearchesFromSahibinden();
  res.status(result.ok ? 200 : 422).json(result);
});

app.post('/api/searches/import', requireAuth, (req, res) => {
  const body = req.body as {
    searches?: Array<{
      externalId?: string | null;
      name: string;
      url: string;
      category?: string;
    }>;
    source?: 'sahibinden_sync' | 'userscript';
    pruneMissing?: boolean;
  };

  if (!Array.isArray(body.searches)) {
    res.status(400).json({ error: 'searches array is required' });
    return;
  }

  const items = body.searches
    .filter((s) => s && typeof s.name === 'string' && typeof s.url === 'string')
    .map((s) => ({
      externalId: s.externalId ?? null,
      name: s.name,
      url: s.url,
      category: s.category || '',
    }));

  const counts = upsertSyncedFavoriteSearches(items, body.source || 'userscript', {
    pruneMissing: Boolean(body.pruneMissing),
  });
  updateSettings({ lastSyncAt: new Date().toISOString(), sessionStatus: 'ok' });
  res.json({ ok: true, ...counts, totalReceived: items.length });
});

// Userscript live browser ingestion endpoint
app.post('/api/ingest/listings', requireAuth, async (req, res) => {
  const body = req.body as {
    searchId?: number;
    searchUrl?: string;
    searchName?: string;
    pageUrl?: string;
    listings?: ScrapedListingInput[];
  };

  if (!Array.isArray(body.listings)) {
    res.status(400).json({ error: 'listings array is required' });
    return;
  }

  let search: FavoriteSearch | null = null;
  if (typeof body.searchId === 'number') {
    search = getFavoriteSearchById(body.searchId);
  }
  const normalizedUrl = body.searchUrl ? normalizeSahibindenUrl(body.searchUrl) : '';

  if (!search && (normalizedUrl || body.searchName)) {
    search = findFavoriteSearchByExternalOrUrlOrName({
      url: normalizedUrl || undefined,
      name: body.searchName || undefined,
    });
  }

  if (!search) {
    if (!normalizedUrl || !body.searchName) {
      res.status(400).json({
        error: 'Matching search not found; provide searchName and searchUrl to auto-create.',
      });
      return;
    }
    search = createFavoriteSearch({
      name: body.searchName,
      url: normalizedUrl,
      source: 'userscript',
      enabled: true,
    });
  }

  if (
    body.pageUrl &&
    Array.isArray(body.listings) &&
    body.listings.length > 0 &&
    !doesPageUrlMatchSearch(search.url, body.pageUrl)
  ) {
    res.status(409).json({
      error: `Page URL does not match target search [${search.name}].`,
    });
    return;
  }

  const result = await processDiscoveredListings(search, body.listings);
  updateSettings({
    sessionStatus: 'ok',
    sessionMessage: `Received ${body.listings.length} listings for [${search.name}] via Chrome Bridge.`,
  });

  res.json({
    ok: true,
    searchId: search.id,
    searchName: search.name,
    result,
  });
});

// Listings & Price History
app.get('/api/listings', requireAuth, (req, res) => {
  const searchId = req.query.searchId ? Number(req.query.searchId) : undefined;
  const onlyDeals = req.query.onlyDeals === 'true';
  const onlyPriceDrops = req.query.onlyPriceDrops === 'true';
  const limit = req.query.limit ? Number(req.query.limit) : 150;

  res.json({
    listings: listListings({
      searchId: Number.isFinite(searchId) ? searchId : undefined,
      onlyDeals,
      onlyPriceDrops,
      limit: Number.isFinite(limit) ? limit : 150,
    }),
  });
});

app.get('/api/listings/:searchId/:id/history', requireAuth, (req, res) => {
  const searchId = Number(req.params.searchId);
  const id = String(req.params.id);
  res.json({ history: getPriceHistory(id, searchId) });
});

// Alert Logs
app.get('/api/alerts', requireAuth, (req, res) => {
  const limit = req.query.limit ? Number(req.query.limit) : 100;
  res.json({ alerts: listAlertLogs(Number.isFinite(limit) ? limit : 100) });
});

// Settings & Telegram Test
app.get('/api/settings', requireAuth, (_req, res) => {
  res.json({ settings: getSettings() });
});

app.put('/api/settings', requireAuth, (req, res) => {
  const patch = req.body as Partial<ReturnType<typeof getSettings>>;
  const prev = getSettings();
  const updated = updateSettings(patch);

  if (
    updated.pollIntervalMinutes !== prev.pollIntervalMinutes ||
    updated.randomJitterSeconds !== prev.randomJitterSeconds
  ) {
    rescheduleAutoScan();
  }

  res.json({ settings: updated });
});

app.post('/api/telegram/test', requireAuth, async (req, res) => {
  const body = req.body as {
    botToken?: string;
    chatId?: string;
    sampleSearchName?: string;
  };
  const settings = getSettings();
  const searches = listFavoriteSearches();
  const sampleSearch: FavoriteSearch = searches[0] || {
    id: 0,
    externalId: null,
    name: body.sampleSearchName?.trim() || 'Sample Search: Civic 1.5 VTEC Clean',
    url: 'https://www.sahibinden.com/otomobil?sorting=date_desc',
    category: 'Vehicles > Cars',
    targetPrice: 1350000,
    minPrice: null,
    maxPrice: null,
    excludeKeywords: [],
    includeKeywords: [],
    enabled: true,
    isSeeded: true,
    lastCheckedAt: null,
    lastMatchAt: null,
    totalFound: 0,
    source: 'manual',
    createdAt: new Date().toISOString(),
  };

  const sampleListing: ListingRecord = {
    id: '1234567890',
    searchId: sampleSearch.id,
    searchName: sampleSearch.name,
    title: '2021 Honda Civic 1.5 VTEC Elegance Automatic Unpainted',
    priceText: '1.295.000 TL',
    priceNumeric: 1295000,
    previousPriceNumeric: null,
    currency: 'TL',
    location: 'İstanbul / Kadıköy',
    dateText: 'Just now',
    url: 'https://www.sahibinden.com/',
    imageUrl: '',
    attributes: ['2021', '42.000 km', 'White'],
    isDeal: true,
    priceDropped: false,
    notified: true,
    firstSeenAt: new Date().toISOString(),
    lastSeenAt: new Date().toISOString(),
  };

  const formatted = formatListingTelegramMessage({
    search: sampleSearch,
    listing: sampleListing,
    eventType: 'deal',
  });

  const result = await sendTelegramHtml({
    botToken: body.botToken || settings.telegramBotToken,
    chatId: body.chatId || settings.telegramChatId,
    html: formatted.htmlBody,
    inlineKeyboard: formatted.inlineKeyboard,
  });

  res.status(result.ok ? 200 : 400).json({
    ok: result.ok,
    error: result.error,
    previewHtml: formatted.htmlBody,
    headerTitle: formatted.plainTitle,
  });
});

// Cookie Import
app.post('/api/cookies/import', requireAuth, async (req, res) => {
  try {
    const body = req.body as { cookies?: unknown[] | string };
    let parsed: unknown[] = [];

    if (typeof body.cookies === 'string') {
      parsed = JSON.parse(body.cookies) as unknown[];
    } else if (Array.isArray(body.cookies)) {
      parsed = body.cookies;
    }

    if (!Array.isArray(parsed) || parsed.length === 0) {
      res.status(400).json({ error: 'Please provide a valid cookie JSON array.' });
      return;
    }

    const importedCount = await importCookiesToSahibinden(parsed);
    res.json({ ok: true, importedCount });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to parse cookie JSON.',
    });
  }
});

// Userscript download (intentionally accessible so Tampermonkey can install/update cleanly)
app.get('/api/userscript.user.js', (req, res) => {
  const host = req.get('host') || `localhost:${config.port}`;
  const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
  const serverOrigin = `${proto}://${host}`;
  const script = generateUserscript(serverOrigin, isAuthRequired());

  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Content-Disposition', 'inline; filename="sahibinden-live-alerts.user.js"');
  res.send(script);
});

app.use('/screenshots', requireAuth, express.static(config.screenshotDir));

// Serve built React frontend in production
const webDistDir = path.resolve(process.cwd(), 'dist/web');
if (fs.existsSync(webDistDir)) {
  app.use(express.static(webDistDir));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(webDistDir, 'index.html'));
  });
}

app.listen(config.port, '0.0.0.0', () => {
  console.log(`Sahibinden Live Alerts running on http://0.0.0.0:${config.port}`);
  startGuiChromeService(config.port);
});
