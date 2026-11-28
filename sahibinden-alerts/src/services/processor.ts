import {
  addPriceHistory,
  getDb,
  getListing,
  getSettings,
  updateFavoriteSearch,
  upsertListing,
} from '../db/database.js';
import type { FavoriteSearch, ScrapedListingInput } from '../types.js';
import {
  escapeHtml,
  sendListingTelegramAlert,
  sendSystemTelegramNotification,
} from './telegram.js';
import {
  evaluateListingAgainstSearch,
  isValidSahibindenListing,
  normalizeListingUrl,
  parseTurkishPrice,
} from './url-utils.js';

export interface ProcessListingsResult {
  totalScraped: number;
  newListingsCount: number;
  priceDropsCount: number;
  filteredOutCount: number;
  seededNow: boolean;
}

function countListingsForSearch(searchId: number): number {
  const row = getDb()
    .prepare('SELECT COUNT(*) AS cnt FROM listings WHERE search_id = ?')
    .get(searchId) as { cnt: number };
  return Number(row?.cnt || 0);
}

export async function processDiscoveredListings(
  search: FavoriteSearch,
  scrapedItems: ScrapedListingInput[],
  options?: {
    forceNotify?: boolean;
    skipTelegram?: boolean;
  }
): Promise<ProcessListingsResult> {
  const now = new Date().toISOString();
  const settings = getSettings();

  let newListingsCount = 0;
  let priceDropsCount = 0;
  let filteredOutCount = 0;
  let seededNow = false;

  // First-scan baseline seeding: index initial listings silently without flooding Telegram
  if (!search.isSeeded && !options?.forceNotify) {
    let seededCount = 0;

    for (const item of scrapedItems) {
      const { numeric: priceNumeric, currency } = parseTurkishPrice(item.priceText);
      const evalRes = evaluateListingAgainstSearch(item, search, priceNumeric);
      if (!evalRes.allowed) {
        filteredOutCount++;
        continue;
      }

      const listingUrl = normalizeListingUrl(item.url, item.id);
      upsertListing({
        id: item.id,
        searchId: search.id,
        searchName: search.name,
        title: item.title,
        priceText: item.priceText,
        priceNumeric,
        currency,
        location: item.location || '',
        dateText: item.dateText || '',
        url: listingUrl,
        imageUrl: item.imageUrl || '',
        attributes: item.attributes || {},
        isDeal: evalRes.isDeal,
        priceDropped: false,
        notified: true,
        firstSeenAt: now,
        lastSeenAt: now,
      });

      if (priceNumeric != null) {
        addPriceHistory(item.id, search.id, priceNumeric, item.priceText);
      }
      seededCount++;
    }

    const totalFound = countListingsForSearch(search.id);
    updateFavoriteSearch(search.id, {
      isSeeded: true,
      lastCheckedAt: now,
      totalFound,
    });
    seededNow = true;

    if (settings.seedSummaryAlert && !options?.skipTelegram) {
      const title = `New Search Tracked: ${search.name}`;
      const html = [
        `✅ <b>New Search Tracked: ${escapeHtml(search.name)}</b>`,
        '',
        `Indexed <b>${seededCount}</b> existing listings as the baseline during the initial scan.`,
        `Any <b>new listings</b> or <b>price drops</b> added from now on will alert you immediately under this search title.`,
      ].join('\n');

      await sendSystemTelegramNotification({
        searchId: search.id,
        searchName: search.name,
        alertType: 'seed_summary',
        title,
        html,
        plainMessage: `Indexed ${seededCount} baseline listings on first scan. New listings will trigger live alerts.`,
      });
    }

    return {
      totalScraped: scrapedItems.length,
      newListingsCount: 0,
      priceDropsCount: 0,
      filteredOutCount,
      seededNow,
    };
  }

  // Subsequent live scans: detect brand new listings & price drops
  for (const item of scrapedItems) {
    const { numeric: priceNumeric, currency } = parseTurkishPrice(item.priceText);
    const validity = isValidSahibindenListing(item, priceNumeric);
    if (!validity.valid) {
      filteredOutCount++;
      continue;
    }

    const evalRes = evaluateListingAgainstSearch(item, search, priceNumeric);
    const listingUrl = normalizeListingUrl(item.url, item.id);
    const existing = getListing(item.id, search.id);

    if (!existing) {
      if (!evalRes.allowed) {
        filteredOutCount++;
        continue;
      }

      const saved = upsertListing({
        id: item.id,
        searchId: search.id,
        searchName: search.name,
        title: item.title,
        priceText: item.priceText,
        priceNumeric,
        currency,
        location: item.location || '',
        dateText: item.dateText || '',
        url: listingUrl,
        imageUrl: item.imageUrl || '',
        attributes: item.attributes || {},
        isDeal: evalRes.isDeal,
        priceDropped: false,
        notified: true,
        firstSeenAt: now,
        lastSeenAt: now,
      });

      if (priceNumeric != null) {
        addPriceHistory(item.id, search.id, priceNumeric, item.priceText);
      }

      newListingsCount++;

      if (settings.notifyOnNew && !options?.skipTelegram) {
        await sendListingTelegramAlert({
          search,
          listing: saved,
          eventType: evalRes.isDeal ? 'deal' : 'new_listing',
        });
      }
      continue;
    }

    // Existing listing: check for price drop
    if (
      priceNumeric != null &&
      existing.priceNumeric != null &&
      priceNumeric < existing.priceNumeric
    ) {
      const oldPrice = existing.priceNumeric;
      const updated = upsertListing({
        id: item.id,
        searchId: search.id,
        searchName: search.name,
        title: item.title || existing.title,
        priceText: item.priceText,
        priceNumeric,
        previousPriceNumeric: oldPrice,
        currency,
        location: item.location || existing.location,
        dateText: item.dateText || existing.dateText,
        url: listingUrl,
        imageUrl: item.imageUrl || existing.imageUrl,
        attributes: item.attributes || existing.attributes,
        isDeal: evalRes.isDeal,
        priceDropped: true,
        notified: true,
        firstSeenAt: existing.firstSeenAt,
        lastSeenAt: now,
      });

      addPriceHistory(item.id, search.id, priceNumeric, item.priceText);
      priceDropsCount++;

      if (settings.notifyOnPriceDrop && !options?.skipTelegram) {
        await sendListingTelegramAlert({
          search,
          listing: updated,
          eventType: 'price_drop',
          previousPriceNumeric: oldPrice,
        });
      }
    } else {
      // Price unchanged or increased: refresh metadata & record if price increased
      const priceChanged =
        priceNumeric != null &&
        existing.priceNumeric != null &&
        priceNumeric !== existing.priceNumeric;

      upsertListing({
        id: item.id,
        searchId: search.id,
        searchName: search.name,
        title: item.title || existing.title,
        priceText: item.priceText || existing.priceText,
        priceNumeric: priceNumeric ?? existing.priceNumeric,
        previousPriceNumeric: existing.previousPriceNumeric,
        currency,
        location: item.location || existing.location,
        dateText: item.dateText || existing.dateText,
        url: listingUrl,
        imageUrl: item.imageUrl || existing.imageUrl,
        attributes: item.attributes || existing.attributes,
        isDeal: evalRes.isDeal,
        priceDropped: existing.priceDropped,
        notified: existing.notified,
        firstSeenAt: existing.firstSeenAt,
        lastSeenAt: now,
      });

      if (priceChanged && priceNumeric != null) {
        addPriceHistory(item.id, search.id, priceNumeric, item.priceText);
      }
    }
  }

  const totalFound = countListingsForSearch(search.id);
  updateFavoriteSearch(search.id, {
    isSeeded: true,
    lastCheckedAt: now,
    lastMatchAt: newListingsCount > 0 || priceDropsCount > 0 ? now : search.lastMatchAt,
    totalFound,
  });

  return {
    totalScraped: scrapedItems.length,
    newListingsCount,
    priceDropsCount,
    filteredOutCount,
    seededNow,
  };
}
