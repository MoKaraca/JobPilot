import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  closeDatabase,
  createFavoriteSearch,
  getListing,
  getPriceHistory,
  initDatabase,
  listAlertLogs,
} from '../src/db/database.js';
import { processDiscoveredListings } from '../src/services/processor.js';
import { formatListingTelegramMessage } from '../src/services/telegram.js';
import {
  doesPageUrlMatchSearch,
  isWithinQuietHours,
  normalizeSahibindenUrl,
  parseTurkishPrice,
} from '../src/services/url-utils.js';
import type { AppSettings, FavoriteSearch, ListingRecord } from '../src/types.js';

let tempDir: string;

beforeEach(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sahibinden-alerts-test-'));
  initDatabase(path.join(tempDir, 'test.db'));
});

afterEach(() => {
  closeDatabase();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe('normalizeSahibindenUrl', () => {
  it('forces sorting=date_desc while preserving filter params and resolving relative URLs', () => {
    const relative = normalizeSahibindenUrl('/otomobil/honda-civic?a5_min=2020&sorting=price_asc');
    expect(relative).toBe(
      'https://www.sahibinden.com/otomobil/honda-civic?a5_min=2020&sorting=date_desc'
    );

    const absolute = normalizeSahibindenUrl(
      'http://www.sahibinden.com/kiralik-daire/istanbul-kadikoy?price_max=40000#top'
    );
    expect(absolute).toBe(
      'https://www.sahibinden.com/kiralik-daire/istanbul-kadikoy?price_max=40000&sorting=date_desc'
    );
  });
});

describe('parseTurkishPrice', () => {
  it('parses Turkish formatted prices and currencies accurately', () => {
    expect(parseTurkishPrice('1.850.000 TL')).toEqual({ numeric: 1850000, currency: 'TL' });
    expect(parseTurkishPrice('925.500 ₺')).toEqual({ numeric: 925500, currency: 'TL' });
    expect(parseTurkishPrice('25.000 EUR')).toEqual({ numeric: 25000, currency: 'EUR' });
    expect(parseTurkishPrice('30.000 $')).toEqual({ numeric: 30000, currency: 'USD' });
    expect(parseTurkishPrice('1.250,50 TL')).toEqual({ numeric: 1250.5, currency: 'TL' });
    expect(parseTurkishPrice('')).toEqual({ numeric: null, currency: 'TL' });
  });
});

describe('formatListingTelegramMessage', () => {
  const sampleSearch: FavoriteSearch = {
    id: 1,
    externalId: null,
    name: 'Civic 1.5 VTEC Hatasız',
    url: 'https://www.sahibinden.com/otomobil/honda-civic?sorting=date_desc',
    category: 'Otomobil',
    targetPrice: 1350000,
    minPrice: null,
    maxPrice: null,
    excludeKeywords: [],
    includeKeywords: [],
    enabled: true,
    isSeeded: true,
    lastCheckedAt: null,
    lastMatchAt: null,
    totalFound: 1,
    source: 'manual',
    createdAt: '2026-11-14T10:00:00.000Z',
  };

  const sampleListing: ListingRecord = {
    id: '998877665',
    searchId: 1,
    searchName: 'Civic 1.5 VTEC Hatasız',
    title: '2021 Honda Civic Elegance Otomatik',
    priceText: '1.290.000 TL',
    priceNumeric: 1290000,
    previousPriceNumeric: 1380000,
    currency: 'TL',
    location: 'İstanbul / Kadıköy',
    dateText: '14 Kasım 2026',
    url: 'https://www.sahibinden.com/ilan/vasita-otomobil-honda-998877665/detay',
    imageUrl: '',
    attributes: ['2021', '45.000 km'],
    isDeal: true,
    priceDropped: true,
    notified: true,
    firstSeenAt: '2026-11-14T10:00:00.000Z',
    lastSeenAt: '2026-11-14T10:05:00.000Z',
  };

  it('uses the Arama Name as the bold title at the top and keeps listing URL out of the title/body', () => {
    const normal = formatListingTelegramMessage({
      search: sampleSearch,
      listing: sampleListing,
      eventType: 'new_listing',
    });
    expect(normal.headerTitle).toBe('🔔 <b>Civic 1.5 VTEC Hatasız</b>');
    expect(normal.htmlBody.startsWith('🔔 <b>Civic 1.5 VTEC Hatasız</b>')).toBe(true);
    expect(normal.htmlBody).not.toContain(sampleListing.url);
    expect(normal.inlineKeyboard[0][0]).toEqual({
      text: '🔗 Open Listing',
      url: sampleListing.url,
    });
    expect(normal.inlineKeyboard[0][1]).toEqual({
      text: '🔍 Open Search',
      url: sampleSearch.url,
    });

    const deal = formatListingTelegramMessage({
      search: sampleSearch,
      listing: sampleListing,
      eventType: 'deal',
    });
    expect(deal.headerTitle).toBe('🔥 <b>DEAL ALERT — Civic 1.5 VTEC Hatasız</b>');

    const drop = formatListingTelegramMessage({
      search: sampleSearch,
      listing: sampleListing,
      eventType: 'price_drop',
      previousPriceNumeric: 1380000,
    });
    expect(drop.headerTitle).toBe('📉 <b>PRICE DROP — Civic 1.5 VTEC Hatasız</b>');
    expect(drop.htmlBody).toContain('1.380.000 TL');
    expect(drop.htmlBody).toContain('-7%');
  });
});

describe('processDiscoveredListings', () => {
  it('seeds baseline on first scan, filters negative keywords, detects deals and price drops', async () => {
    const search = createFavoriteSearch({
      name: 'Kadıköy 2+1 Kiralık',
      url: 'https://www.sahibinden.com/kiralik-daire/istanbul-kadikoy?sorting=date_desc',
      targetPrice: 30000,
      excludeKeywords: ['bodrum kat', 'eşyalı'],
    });

    // 1. First scan -> silent baseline seeding (no new listing alerts)
    const firstRun = await processDiscoveredListings(
      search,
      [
        {
          id: '101',
          title: 'Moda 2+1 Kombili Temiz Daire',
          priceText: '35.000 TL',
          location: 'İstanbul / Kadıköy',
          dateText: '14 Kasım',
          url: '/ilan/101',
        },
        {
          id: '102',
          title: 'Bodrum Kat Ucuz 2+1',
          priceText: '20.000 TL',
          location: 'İstanbul / Kadıköy',
          dateText: '14 Kasım',
          url: '/ilan/102',
        },
      ],
      { skipTelegram: true }
    );

    expect(firstRun.seededNow).toBe(true);
    expect(firstRun.newListingsCount).toBe(0);
    expect(firstRun.filteredOutCount).toBe(1);
    expect(getListing('101', search.id)?.priceNumeric).toBe(35000);
    expect(getListing('102', search.id)).toBeNull();

    // Reload search from DB (now isSeeded = true)
    const seededSearch: FavoriteSearch = { ...search, isSeeded: true };

    // 2. Second scan -> 1 new deal listing + 1 excluded listing + 1 price drop on #101
    const secondRun = await processDiscoveredListings(
      seededSearch,
      [
        {
          id: '101',
          title: 'Moda 2+1 Kombili Temiz Daire',
          priceText: '31.500 TL',
          location: 'İstanbul / Kadıköy',
          dateText: '14 Kasım',
          url: '/ilan/101',
        },
        {
          id: '103',
          title: 'Fenerbahçe 2+1 Fırsat Daire',
          priceText: '28.500 TL',
          location: 'İstanbul / Kadıköy',
          dateText: 'Bugün',
          url: '/ilan/103',
        },
        {
          id: '104',
          title: 'Caddebostan Eşyalı 2+1',
          priceText: '29.000 TL',
          location: 'İstanbul / Kadıköy',
          dateText: 'Bugün',
          url: '/ilan/104',
        },
      ],
      { skipTelegram: true }
    );

    expect(secondRun.seededNow).toBe(false);
    expect(secondRun.newListingsCount).toBe(1);
    expect(secondRun.priceDropsCount).toBe(1);
    expect(secondRun.filteredOutCount).toBe(1);

    const dropped = getListing('101', search.id)!;
    expect(dropped.priceDropped).toBe(true);
    expect(dropped.previousPriceNumeric).toBe(35000);
    expect(dropped.priceNumeric).toBe(31500);

    const deal = getListing('103', search.id)!;
    expect(deal.isDeal).toBe(true);
    expect(deal.priceNumeric).toBe(28500);

    expect(getPriceHistory('101', search.id).length).toBe(2);
    expect(listAlertLogs().length).toBeGreaterThanOrEqual(0);
  });

  it('rejects honeypot (-sb2f- / 846xxxxxx) and priceless listings while accepting valid priced ones', async () => {
    const search = createFavoriteSearch({
      name: 'MacBook pro 16',
      url: 'https://www.sahibinden.com/arama/ara?query_text=macbook+pro&sorting=date_desc',
    });

    // Mark as already seeded so valid new items would count as newListingsCount
    const seededRun = await processDiscoveredListings(
      { ...search, isSeeded: true },
      [
        {
          id: '846833164',
          title: 'Orjinal Garantili Mağazadan Dizüstü (Notebook) 16 GB Acele edin!',
          priceText: '',
          location: '',
          dateText: '',
          url: 'https://www.sahibinden.com/ilan/ikinci-el-ve-sifir-alisveris-bilgisayar-dizustu-notebook-orjinal-garantili-sb2f-846833164/detay',
        },
        {
          id: '1324999999',
          title: 'Fake listing with sb2f slug even with price',
          priceText: '35.000 TL',
          location: 'İstanbul',
          dateText: '15 Kasım 2026',
          url: 'https://www.sahibinden.com/ilan/fake-sb2f-1324999999/detay',
        },
        {
          id: '846795919',
          title: 'Honeypot ID starting with 846',
          priceText: '35.000 TL',
          location: 'İstanbul',
          dateText: '15 Kasım 2026',
          url: 'https://www.sahibinden.com/ilan/fake-123-846795919/detay',
        },
        {
          id: '1324945744',
          title: 'Priceless real-looking recommendation row',
          priceText: '',
          location: '',
          dateText: '',
          url: 'https://www.sahibinden.com/ilan/ikinci-el-razer-laptop-1324945744/detay',
        },
        {
          id: '1348780936',
          title: 'MACBOOK PRO 16" m1 PRO 16 GB RAM 1 TB',
          priceText: '35.000 TL',
          location: 'Beylikdüzü / Gürpınar',
          dateText: '31 Ekim 2026',
          url: 'https://www.sahibinden.com/ilan/ikinci-el-macbook-pro-16-1348780936/detay',
        },
      ],
      { skipTelegram: true }
    );

    expect(seededRun.totalScraped).toBe(5);
    expect(seededRun.filteredOutCount).toBe(4);
    expect(seededRun.newListingsCount).toBe(1);
    expect(getListing('846833164', search.id)).toBeNull();
    expect(getListing('1324999999', search.id)).toBeNull();
    expect(getListing('846795919', search.id)).toBeNull();
    expect(getListing('1324945744', search.id)).toBeNull();
    expect(getListing('1348780936', search.id)?.priceNumeric).toBe(35000);
  });
});

describe('isWithinQuietHours', () => {
  it('detects overnight quiet windows accurately', () => {
    const baseSettings: AppSettings = {
      telegramBotToken: '',
      telegramChatId: '',
      telegramEnabled: false,
      notifyOnNew: true,
      notifyOnPriceDrop: true,
      includePhoto: true,
      seedSummaryAlert: true,
      pollIntervalMinutes: 5,
      randomJitterSeconds: 45,
      quietHoursEnabled: true,
      quietHoursStart: '02:00',
      quietHoursEnd: '07:00',
      paused: false,
      lastSyncAt: null,
      sessionStatus: 'unknown',
      sessionMessage: '',
      telegramUpdateOffset: 0,
    };

    expect(isWithinQuietHours(baseSettings, new Date('2026-11-14T03:30:00'))).toBe(true);
    expect(isWithinQuietHours(baseSettings, new Date('2026-11-14T14:00:00'))).toBe(false);

    const overnight = { ...baseSettings, quietHoursStart: '23:30', quietHoursEnd: '07:00' };
    expect(isWithinQuietHours(overnight, new Date('2026-11-14T23:45:00'))).toBe(true);
    expect(isWithinQuietHours(overnight, new Date('2026-11-14T06:59:00'))).toBe(true);
    expect(isWithinQuietHours(overnight, new Date('2026-11-14T07:05:00'))).toBe(false);
  });
});

describe('doesPageUrlMatchSearch', () => {
  it('accepts redirected category URLs with matching parameters and rejects mismatched searches', () => {
    const macbookSaved =
      'https://www.sahibinden.com/arama/ara?address_country=1&address_city=34&category=13203&price_max=40000.0&query_text=macbook+pro&sorting=date_desc';
    const macbookRedirected =
      'https://www.sahibinden.com/apple-macbook-laptop?address_country=1&address_city=34&price_max=40000&query_text=macbook+pro&sorting=date_desc';
    const pixelFoldRedirected =
      'https://www.sahibinden.com/cep-telefonu-modelleri?address_country=1&price_max=20000.0&query_text=pixel+9+fold&sorting=date_desc';
    const razerLaptopSaved =
      'https://www.sahibinden.com/arama/ara?category=2&price_max=80000.0&query_text=razer+laptop&sorting=date_desc';
    const s25EdgeSaved =
      'https://www.sahibinden.com/arama/ara?address_country=1&address_city=34&category=256691&price_max=40000&sorting=date_desc';
    const tufSaved =
      'https://www.sahibinden.com/arama/ara?address_country=1&sorting=date_desc&language=tr&price_min=20000&category=7&query_text_mf=asus+tuf+f16&price_max=35000&query_text=asus+tuf+f16&address_city=34';
    const tufRedirected =
      'https://www.sahibinden.com/ikinci-el-ve-sifir-alisveris/istanbul?sorting=date_desc&price_min=20000&query_text_mf=asus+tuf+f16&price_max=35000&query_text=asus+tuf+f16';

    expect(doesPageUrlMatchSearch(macbookSaved, macbookRedirected)).toBe(true);
    expect(doesPageUrlMatchSearch(tufSaved, tufRedirected)).toBe(true);
    expect(doesPageUrlMatchSearch(macbookSaved, pixelFoldRedirected)).toBe(false);
    expect(doesPageUrlMatchSearch(s25EdgeSaved, razerLaptopSaved)).toBe(false);
  });
});
