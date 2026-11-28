import {
  getFavoriteSearchById,
  getSettings,
  listFavoriteSearches,
} from '../db/database.js';
import {
  scrapeSearchPage,
  syncFavoriteSearchesFromSahibinden,
} from '../automation/sahibinden-browser.js';
import { processDiscoveredListings } from './processor.js';
import { pollTelegramCommands } from './telegram.js';
import { isWithinQuietHours } from './url-utils.js';

let scanInProgress = false;
let nextRunAt: string | null = null;
let lastRunAt: string | null = null;
let lastRunSummary = '';
let scanTimer: ReturnType<typeof setTimeout> | null = null;
let telegramPollTimer: ReturnType<typeof setInterval> | null = null;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function getSchedulerStatus(): {
  scanInProgress: boolean;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastRunSummary: string;
} {
  return {
    scanInProgress,
    nextRunAt,
    lastRunAt,
    lastRunSummary,
  };
}

export async function runScanForSearch(searchId: number): Promise<{
  ok: boolean;
  blocked: boolean;
  message: string;
  newListingsCount?: number;
  priceDropsCount?: number;
}> {
  const search = getFavoriteSearchById(searchId);
  if (!search) {
    return { ok: false, blocked: false, message: 'Search not found.' };
  }

  const scrapeRes = await scrapeSearchPage(search);
  if (!scrapeRes.ok) {
    return {
      ok: false,
      blocked: scrapeRes.blocked,
      message: scrapeRes.error || 'Failed to scrape search page.',
    };
  }

  const processed = await processDiscoveredListings(search, scrapeRes.listings);
  const summary = processed.seededNow
    ? `[${search.name}] Indexed ${processed.totalScraped} baseline listings on initial scan.`
    : `[${search.name}] Checked ${processed.totalScraped} listings (${processed.newListingsCount} new, ${processed.priceDropsCount} price drops).`;

  return {
    ok: true,
    blocked: false,
    message: summary,
    newListingsCount: processed.newListingsCount,
    priceDropsCount: processed.priceDropsCount,
  };
}

export async function runAllSearchesScan(trigger: 'auto' | 'manual' | 'telegram' = 'manual'): Promise<{
  ok: boolean;
  summary: string;
}> {
  if (scanInProgress) {
    return { ok: false, summary: 'A scan is already in progress.' };
  }

  const settings = getSettings();
  if (trigger === 'auto') {
    if (process.env.ENABLE_HEADLESS_SCAN !== 'true') {
      return {
        ok: false,
        summary: 'Headless background scan is disabled; using Chrome Userscript Bridge.',
      };
    }
    if (settings.paused) {
      return { ok: false, summary: 'Scanning is paused by user.' };
    }
    if (settings.sessionStatus === 'captcha_blocked') {
      return {
        ok: false,
        summary: 'Automatic scan paused while waiting for Cloudflare / CAPTCHA resolution.',
      };
    }
    if (isWithinQuietHours(settings)) {
      return { ok: false, summary: 'Skipped automatic scan during Quiet Hours.' };
    }
  }

  scanInProgress = true;
  let checked = 0;
  let totalNew = 0;
  let totalDrops = 0;
  let blockedReason = '';

  try {
    const syncRes = await syncFavoriteSearchesFromSahibinden({
      silentOnAuth: trigger === 'auto',
    });

    if (syncRes.blockedStatus === 'captcha_blocked') {
      lastRunAt = new Date().toISOString();
      lastRunSummary = `Scan stopped: ${syncRes.message}`;
      return { ok: false, summary: lastRunSummary };
    }

    const searches = listFavoriteSearches().filter((s) => s.enabled);
    if (searches.length === 0) {
      lastRunAt = new Date().toISOString();
      lastRunSummary = 'No active favorite searches found.';
      return { ok: true, summary: lastRunSummary };
    }

    for (let i = 0; i < searches.length; i++) {
      const search = searches[i];
      const res = await runScanForSearch(search.id);

      if (res.blocked) {
        blockedReason = res.message;
        break;
      }

      if (res.ok) {
        checked++;
        totalNew += res.newListingsCount || 0;
        totalDrops += res.priceDropsCount || 0;
      }

      // Polite random delay (3-7s) between different searches to avoid triggering rate limits
      if (i < searches.length - 1) {
        await sleep(3000 + Math.floor(Math.random() * 4000));
      }
    }

    lastRunAt = new Date().toISOString();
    if (blockedReason) {
      lastRunSummary = `Scan stopped (${checked}/${searches.length} completed): ${blockedReason}`;
      return { ok: false, summary: lastRunSummary };
    }

    const syncParts: string[] = [];
    if (syncRes.imported > 0) syncParts.push(`+${syncRes.imported} new`);
    if (syncRes.deleted > 0) syncParts.push(`-${syncRes.deleted} removed`);
    const syncSuffix = syncParts.length > 0 ? ` (Sync: ${syncParts.join(', ')})` : '';

    lastRunSummary = `Scanned ${checked} searches — ${totalNew} new listings, ${totalDrops} price drops.${syncSuffix}`;
    return { ok: true, summary: lastRunSummary };
  } finally {
    scanInProgress = false;
  }
}

function scheduleNextAutoScan(): void {
  if (scanTimer) {
    clearTimeout(scanTimer);
    scanTimer = null;
  }

  const settings = getSettings();
  const baseMs = Math.max(1, settings.pollIntervalMinutes) * 60 * 1000;
  const jitterMs = Math.floor(Math.random() * Math.max(0, settings.randomJitterSeconds) * 1000);
  const delayMs = baseMs + jitterMs;

  nextRunAt = new Date(Date.now() + delayMs).toISOString();

  scanTimer = setTimeout(async () => {
    try {
      await runAllSearchesScan('auto');
    } catch (err) {
      console.error('Scheduled scan error:', err);
    } finally {
      scheduleNextAutoScan();
    }
  }, delayMs);
}

export function rescheduleAutoScan(): void {
  scheduleNextAutoScan();
}

export function startScheduler(): void {
  scheduleNextAutoScan();

  if (!telegramPollTimer) {
    telegramPollTimer = setInterval(() => {
      void pollTelegramCommands({
        onScanNow: async () => {
          const res = await runAllSearchesScan('telegram');
          return `✅ ${res.summary}`;
        },
        onSyncFavorites: async () => {
          const syncRes = await syncFavoriteSearchesFromSahibinden();
          return syncRes.ok ? `✅ ${syncRes.message}` : `⚠️ ${syncRes.message}`;
        },
      });
    }, 10_000);
  }
}

export function stopScheduler(): void {
  if (scanTimer) {
    clearTimeout(scanTimer);
    scanTimer = null;
  }
  if (telegramPollTimer) {
    clearInterval(telegramPollTimer);
    telegramPollTimer = null;
  }
}
