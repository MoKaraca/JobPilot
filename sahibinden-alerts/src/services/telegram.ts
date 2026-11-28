import {
  addAlertLog,
  getSettings,
  listFavoriteSearches,
  updateSettings,
} from '../db/database.js';
import type { AlertType, FavoriteSearch, ListingRecord } from '../types.js';
import { formatAttributesSummary, formatTurkishPrice } from './url-utils.js';

export function escapeHtml(input: string): string {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export interface FormattedTelegramAlert {
  alertType: AlertType;
  headerTitle: string;
  htmlBody: string;
  plainTitle: string;
  inlineKeyboard: Array<Array<{ text: string; url: string }>>;
}

export function formatListingTelegramMessage(options: {
  search: FavoriteSearch;
  listing: ListingRecord;
  eventType: 'new_listing' | 'deal' | 'price_drop';
  previousPriceNumeric?: number | null;
}): FormattedTelegramAlert {
  const { search, listing, eventType, previousPriceNumeric } = options;
  const safeSearchName = escapeHtml(search.name);

  let headerTitle: string;
  let plainTitle: string;

  if (eventType === 'price_drop') {
    headerTitle = `📉 <b>PRICE DROP — ${safeSearchName}</b>`;
    plainTitle = `PRICE DROP — ${search.name}`;
  } else if (eventType === 'deal') {
    headerTitle = `🔥 <b>DEAL ALERT — ${safeSearchName}</b>`;
    plainTitle = `DEAL ALERT — ${search.name}`;
  } else {
    headerTitle = `🔔 <b>${safeSearchName}</b>`;
    plainTitle = search.name;
  }

  const lines: string[] = [headerTitle, ''];

  lines.push(`📌 <b>Listing:</b> ${escapeHtml(listing.title)}`);

  if (
    eventType === 'price_drop' &&
    previousPriceNumeric != null &&
    listing.priceNumeric != null &&
    previousPriceNumeric > listing.priceNumeric
  ) {
    const oldFormatted = formatTurkishPrice(previousPriceNumeric, listing.currency);
    const diff = previousPriceNumeric - listing.priceNumeric;
    const diffFormatted = formatTurkishPrice(diff, listing.currency);
    const pct = Math.round((diff / previousPriceNumeric) * 100);
    lines.push(
      `💰 <b>Price:</b> <s>${escapeHtml(oldFormatted)}</s> → <b>${escapeHtml(listing.priceText)}</b> (📉 -${escapeHtml(diffFormatted)} / -${pct}%)`
    );
  } else {
    const dealTag = listing.isDeal ? ' 🎯 <i>Below target price!</i>' : '';
    lines.push(`💰 <b>Price:</b> <b>${escapeHtml(listing.priceText || 'Not specified')}</b>${dealTag}`);
  }

  if (listing.location) {
    lines.push(`📍 <b>Location:</b> ${escapeHtml(listing.location)}`);
  }

  const attrSummary = formatAttributesSummary(listing.attributes);
  if (attrSummary) {
    lines.push(`📋 <b>Details:</b> ${escapeHtml(attrSummary)}`);
  }

  const dateDisplay = listing.dateText || 'Just now';
  lines.push(`🕒 <b>Date:</b> ${escapeHtml(dateDisplay)} • <code>#${escapeHtml(listing.id)}</code>`);

  const inlineKeyboard: Array<Array<{ text: string; url: string }>> = [
    [
      { text: '🔗 Open Listing', url: listing.url },
      { text: '🔍 Open Search', url: search.url },
    ],
  ];

  return {
    alertType: eventType,
    headerTitle,
    htmlBody: lines.join('\n'),
    plainTitle,
    inlineKeyboard,
  };
}

async function callTelegramApi(
  botToken: string,
  method: string,
  payload: Record<string, unknown>
): Promise<{ ok: boolean; result?: unknown; description?: string }> {
  const endpoint = `https://api.telegram.org/bot${botToken}/${method}`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  const data = (await response.json().catch(() => ({ ok: false, description: 'Invalid JSON' }))) as {
    ok: boolean;
    result?: unknown;
    description?: string;
  };
  return data;
}

export async function sendTelegramHtml(options: {
  botToken?: string;
  chatId?: string;
  html: string;
  photoUrl?: string;
  inlineKeyboard?: Array<Array<{ text: string; url: string }>>;
}): Promise<{ ok: boolean; error?: string }> {
  const settings = getSettings();
  const botToken = (options.botToken ?? settings.telegramBotToken).trim();
  const chatId = (options.chatId ?? settings.telegramChatId).trim();

  if (!botToken || !chatId) {
    return { ok: false, error: 'Telegram Bot Token or Chat ID is missing.' };
  }

  const replyMarkup = options.inlineKeyboard
    ? { inline_keyboard: options.inlineKeyboard }
    : undefined;

  // Use sendPhoto when a valid photo URL is provided and caption fits Telegram's 1024-char limit
  if (
    options.photoUrl &&
    options.photoUrl.startsWith('http') &&
    options.html.length <= 1000
  ) {
    try {
      const photoRes = await callTelegramApi(botToken, 'sendPhoto', {
        chat_id: chatId,
        photo: options.photoUrl,
        caption: options.html,
        parse_mode: 'HTML',
        reply_markup: replyMarkup,
      });
      if (photoRes.ok) {
        return { ok: true };
      }
    } catch {
      // Fallback cleanly to text sendMessage below
    }
  }

  try {
    const msgRes = await callTelegramApi(botToken, 'sendMessage', {
      chat_id: chatId,
      text: options.html,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      reply_markup: replyMarkup,
    });

    if (!msgRes.ok) {
      return { ok: false, error: msgRes.description || 'Telegram API error' };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function sendListingTelegramAlert(options: {
  search: FavoriteSearch;
  listing: ListingRecord;
  eventType: 'new_listing' | 'deal' | 'price_drop';
  previousPriceNumeric?: number | null;
}): Promise<boolean> {
  const settings = getSettings();
  const formatted = formatListingTelegramMessage(options);

  let telegramSent = false;
  if (settings.telegramEnabled && settings.telegramBotToken && settings.telegramChatId) {
    const result = await sendTelegramHtml({
      html: formatted.htmlBody,
      photoUrl: settings.includePhoto ? options.listing.imageUrl : undefined,
      inlineKeyboard: formatted.inlineKeyboard,
    });
    telegramSent = result.ok;
    if (!result.ok) {
      console.error('Telegram alert send failed:', result.error);
    }
  }

  addAlertLog({
    searchId: options.search.id,
    searchName: options.search.name,
    listingId: options.listing.id,
    alertType: formatted.alertType,
    title: formatted.plainTitle,
    message: `${options.listing.title} — ${options.listing.priceText}${options.listing.location ? ` (${options.listing.location})` : ''}`,
    telegramSent,
  });

  return telegramSent;
}

export async function sendSystemTelegramNotification(options: {
  searchId?: number | null;
  searchName?: string;
  alertType: 'seed_summary' | 'system';
  title: string;
  html: string;
  plainMessage: string;
}): Promise<boolean> {
  const settings = getSettings();
  let telegramSent = false;

  if (settings.telegramEnabled && settings.telegramBotToken && settings.telegramChatId) {
    const result = await sendTelegramHtml({ html: options.html });
    telegramSent = result.ok;
  }

  addAlertLog({
    searchId: options.searchId ?? null,
    searchName: options.searchName || '',
    listingId: null,
    alertType: options.alertType,
    title: options.title,
    message: options.plainMessage,
    telegramSent,
  });

  return telegramSent;
}

export interface TelegramCommandHandlers {
  onScanNow: () => Promise<string>;
  onSyncFavorites: () => Promise<string>;
}

interface TelegramUpdate {
  update_id: number;
  message?: {
    chat?: { id?: number | string };
    text?: string;
  };
}

let isPollingTelegram = false;

export async function pollTelegramCommands(handlers: TelegramCommandHandlers): Promise<void> {
  if (isPollingTelegram) return;
  const settings = getSettings();
  if (!settings.telegramBotToken.trim()) {
    return;
  }
  // Once paired with a Chat ID, respect explicit disable toggle
  if (settings.telegramChatId.trim() && !settings.telegramEnabled) {
    return;
  }

  isPollingTelegram = true;
  try {
    const res = await callTelegramApi(settings.telegramBotToken, 'getUpdates', {
      offset: settings.telegramUpdateOffset,
      timeout: 0,
      allowed_updates: ['message'],
    });

    if (!res.ok || !Array.isArray(res.result)) return;

    const updates = res.result as TelegramUpdate[];
    let maxOffset = settings.telegramUpdateOffset;

    for (const update of updates) {
      if (update.update_id >= maxOffset) {
        maxOffset = update.update_id + 1;
      }

      const incomingChatId = String(update.message?.chat?.id ?? '');
      const text = (update.message?.text || '').trim();
      if (!incomingChatId) continue;

      let configuredChatId = getSettings().telegramChatId.trim();

      // Auto-pair the very first person who sends /start (or any message) when Chat ID is not yet set
      if (!configuredChatId) {
        updateSettings({
          telegramChatId: incomingChatId,
          telegramEnabled: true,
        });
        configuredChatId = incomingChatId;

        const searches = listFavoriteSearches();
        const welcomeHtml = [
          '✅ <b>Telegram Connected Successfully!</b>',
          '',
          `Your Chat ID (<code>${escapeHtml(incomingChatId)}</code>) has been saved. Currently tracking <b>${searches.length}</b> favorite searches.`,
          '',
          '🤖 <b>Available Commands:</b>',
          '/status — Show system and session status',
          '/list — List tracked favorite searches',
          '/scan — Scan all active searches now',
          '/sync — Sync Favorite Searches from Sahibinden',
          '/pause — Pause automatic scanning',
          '/resume — Resume automatic scanning',
        ].join('\n');

        await sendTelegramHtml({
          botToken: settings.telegramBotToken,
          chatId: incomingChatId,
          html: welcomeHtml,
        });

        // Also send a live sample alert previewing their first Favorite Search (or an example)
        const sampleSearch: FavoriteSearch = searches[0] || {
          id: 0,
          externalId: null,
          name: 'Sample Search: Civic 1.5 VTEC Clean',
          url: 'https://www.sahibinden.com/otomobil?sorting=date_desc',
          category: '',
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
          title: 'Sample Alert — New listings will arrive with the Search Name as the title',
          priceText: '1.295.000 TL',
          priceNumeric: 1295000,
          previousPriceNumeric: null,
          currency: 'TL',
          location: 'İstanbul / Kadıköy',
          dateText: 'Just now',
          url: sampleSearch.url,
          imageUrl: '',
          attributes: [],
          isDeal: Boolean(sampleSearch.targetPrice),
          priceDropped: false,
          notified: true,
          firstSeenAt: new Date().toISOString(),
          lastSeenAt: new Date().toISOString(),
        };

        const formattedSample = formatListingTelegramMessage({
          search: sampleSearch,
          listing: sampleListing,
          eventType: sampleSearch.targetPrice ? 'deal' : 'new_listing',
        });

        await sendTelegramHtml({
          botToken: settings.telegramBotToken,
          chatId: incomingChatId,
          html: formattedSample.htmlBody,
          inlineKeyboard: formattedSample.inlineKeyboard,
        });

        if (text === '/start' || text === '/help' || !text.startsWith('/')) {
          continue;
        }
      }

      if (incomingChatId !== configuredChatId) {
        continue;
      }
      if (!text.startsWith('/')) continue;

      const cmd = text.split(/\s+/)[0].toLowerCase().replace(/@.+$/, '');
      let reply = '';

      if (cmd === '/status') {
        const cur = getSettings();
        const searches = listFavoriteSearches();
        const activeCount = searches.filter((s) => s.enabled).length;
        reply = [
          '📊 <b>Sahibinden Live Alerts Status</b>',
          `• Scanner State: ${cur.paused ? '⏸️ Paused' : '▶️ Active'}`,
          `• Session: <code>${escapeHtml(cur.sessionStatus)}</code>`,
          `• Tracked Searches: <b>${activeCount}</b> / ${searches.length}`,
          `• Poll Interval: Every <b>${cur.pollIntervalMinutes}</b> min (+${cur.randomJitterSeconds}s jitter)`,
          cur.lastSyncAt ? `• Last Sync: ${escapeHtml(cur.lastSyncAt)}` : '',
        ]
          .filter(Boolean)
          .join('\n');
      } else if (cmd === '/list') {
        const searches = listFavoriteSearches();
        if (searches.length === 0) {
          reply = '📭 No favorite searches saved yet.';
        } else {
          const items = searches.map((s, idx) => {
            const state = s.enabled ? '🟢' : '⚪';
            const deal = s.targetPrice ? ` | 🎯 ≤ ${formatTurkishPrice(s.targetPrice)}` : '';
            return `${idx + 1}. ${state} <b>${escapeHtml(s.name)}</b> (${s.totalFound} listings${deal})`;
          });
          reply = `📋 <b>Favorite Searches (${searches.length})</b>\n\n${items.join('\n')}`;
        }
      } else if (cmd === '/pause') {
        updateSettings({ paused: true });
        reply = '⏸️ Automatic Sahibinden scanning paused. Send /resume to restart.';
      } else if (cmd === '/resume') {
        updateSettings({ paused: false });
        reply = '▶️ Automatic Sahibinden scanning resumed.';
      } else if (cmd === '/scan') {
        await sendTelegramHtml({ html: '🔍 Scanning all active Favorite Searches now...' });
        reply = await handlers.onScanNow();
      } else if (cmd === '/sync') {
        await sendTelegramHtml({ html: '🔄 Syncing Sahibinden Favorite Searches...' });
        reply = await handlers.onSyncFavorites();
      } else if (cmd === '/help' || cmd === '/start') {
        reply = [
          '🤖 <b>Sahibinden Live Alerts Commands</b>',
          '/status — Show system and session status',
          '/list — List all saved Favorite Searches',
          '/scan — Scan all active searches now',
          '/sync — Sync Favorite Searches from Sahibinden',
          '/pause — Pause automatic scanning',
          '/resume — Resume automatic scanning',
        ].join('\n');
      }

      if (reply) {
        await sendTelegramHtml({ html: reply });
      }
    }

    if (maxOffset !== settings.telegramUpdateOffset) {
      updateSettings({ telegramUpdateOffset: maxOffset });
    }
  } catch (err) {
    console.error('Telegram command polling error:', err);
  } finally {
    isPollingTelegram = false;
  }
}
