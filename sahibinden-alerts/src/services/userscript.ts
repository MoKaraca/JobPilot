export function generateUserscript(serverOrigin: string, hasAppPassword: boolean): string {
  const cleanOrigin = serverOrigin.replace(/\/+$/, '');

  return `// ==UserScript==
// @name         Sahibinden Live Alerts — TrueNAS Bridge
// @namespace    https://sahibinden-live-alerts.local
// @version      1.5.5
// @description  Syncs active Favorite Searches from Sahibinden to TrueNAS and streams live listings from your trusted Chrome session.
// @match        https://www.sahibinden.com/*
// @match        https://banaozel.sahibinden.com/*
// @grant        GM_xmlhttpRequest
// @connect      *
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  if (window.top !== window.self) return;

  const SERVER_URL = ${JSON.stringify(cleanOrigin)};
  const REQUIRES_PASSWORD = ${JSON.stringify(hasAppPassword)};
  const STORAGE_PASS_KEY = 'sla_app_password';
  const STORAGE_AUTO_ALL_KEY = 'sla_auto_all_enabled';
  const STORAGE_AUTO_QUEUE_KEY = 'sla_auto_queue';
  const STORAGE_AUTO_INDEX_KEY = 'sla_auto_index';

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function getHeaders(interactiveAuth) {
    const headers = { 'Content-Type': 'application/json' };
    if (REQUIRES_PASSWORD) {
      let pwd = localStorage.getItem(STORAGE_PASS_KEY) || '';
      if (!pwd && interactiveAuth !== false) {
        pwd = window.prompt('Enter Sahibinden Live Alerts APP_PASSWORD:') || '';
        if (pwd) localStorage.setItem(STORAGE_PASS_KEY, pwd);
      }
      if (pwd) headers['x-app-password'] = pwd;
    }
    return headers;
  }

  function requestJson(method, path, body, interactiveAuth) {
    const url = SERVER_URL + path;
    const headers = getHeaders(interactiveAuth);
    const payload = body !== undefined ? JSON.stringify(body) : undefined;

    if (typeof GM_xmlhttpRequest === 'function') {
      return new Promise((resolve, reject) => {
        GM_xmlhttpRequest({
          method,
          url,
          headers,
          data: payload,
          onload: (res) => {
            try {
              const parsed = JSON.parse(res.responseText || '{}');
              if (res.status >= 200 && res.status < 300) {
                resolve(parsed);
              } else {
                reject(new Error(parsed.error || 'HTTP ' + res.status));
              }
            } catch (e) {
              reject(new Error('HTTP ' + res.status));
            }
          },
          onerror: (err) => reject(new Error(err?.error || 'Connection error')),
        });
      });
    }

    if (
      typeof chrome !== 'undefined' &&
      chrome.runtime &&
      typeof chrome.runtime.sendMessage === 'function'
    ) {
      return new Promise((resolve, reject) => {
        chrome.runtime.sendMessage(
          { type: 'SLA_API_REQUEST', url, method, headers, body: payload },
          (res) => {
            if (chrome.runtime.lastError) {
              reject(new Error(chrome.runtime.lastError.message || 'Extension messaging error'));
              return;
            }
            if (!res) {
              reject(new Error('No response from extension background worker'));
              return;
            }
            if (res.ok) {
              resolve(res.data || {});
            } else {
              reject(new Error(res.error || 'HTTP ' + (res.status || 0)));
            }
          }
        );
      });
    }

    return Promise.reject(
      new Error('No supported transport (GM_xmlhttpRequest or Chrome extension).')
    );
  }

  function getJson(path, interactiveAuth) {
    return requestJson('GET', path, undefined, interactiveAuth);
  }

  function postJson(path, body, interactiveAuth) {
    return requestJson('POST', path, body, interactiveAuth);
  }

  function resolveSahibindenUrl(rawHref) {
    if (!rawHref) return '';
    try {
      return new URL(rawHref, 'https://www.sahibinden.com').toString();
    } catch {
      return rawHref;
    }
  }

  function createPanel() {
    const existing = document.getElementById('sla-bridge-panel');
    if (existing) existing.remove();

    const panel = document.createElement('div');
    panel.id = 'sla-bridge-panel';
    panel.style.cssText = [
      'position:fixed',
      'bottom:18px',
      'right:18px',
      'z-index:2147483647',
      'background:#0f172a',
      'color:#f8fafc',
      'border:1px solid #334155',
      'border-radius:12px',
      'padding:12px 14px',
      'font-family:system-ui,-apple-system,sans-serif',
      'font-size:12px',
      'box-shadow:0 10px 30px rgba(0,0,0,0.45)',
      'width:310px',
    ].join(';');

    panel.innerHTML = \`
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;">
        <strong style="color:#facc15;font-size:13px;">🔔 Sahibinden Live Alerts</strong>
        <span id="sla-status-dot" style="font-size:11px;color:#94a3b8;">v1.5.3 • TrueNAS</span>
        <span id="sla-status-dot" style="font-size:11px;color:#94a3b8;">v1.5.5 • TrueNAS</span>
      </div>
      <div id="sla-actions" style="display:flex;flex-direction:column;gap:6px;"></div>
      <div id="sla-msg" style="margin-top:8px;font-size:11px;color:#cbd5e1;line-height:1.4;word-break:break-word;">Ready. Use the buttons above to test or start auto-scanning.</div>
    \`;
    document.body.appendChild(panel);
    return {
      actions: panel.querySelector('#sla-actions'),
      msg: panel.querySelector('#sla-msg'),
    };
  }

  function makeBtn(label, bg) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = label;
    btn.style.cssText = [
      'cursor:pointer',
      'border:none',
      'border-radius:8px',
      'padding:8px 10px',
      'font-weight:600',
      'font-size:12px',
      'color:#ffffff',
      'background:' + bg,
      'text-align:left',
      'width:100%',
      'line-height:1.3',
    ].join(';');
    return btn;
  }

  function extractFavoriteSearchesFromDoc(doc) {
    const root = doc || document;
    const items = [];
    let skippedInactive = 0;
    const seen = new Set();

    const isIgnored = (href) => {
      const l = (href || '').toLowerCase();
      return (
        !l ||
        l.startsWith('javascript:') ||
        l.startsWith('#') ||
        l.includes('banaozel.sahibinden.com') ||
        l.includes('yardim.sahibinden.com') ||
        l.includes('/giris') ||
        l.includes('/cikis') ||
        l.includes('/favori-ilanlar') ||
        l.includes('/ilan/')
      );
    };

    const hasActiveAlertStatus = (itemText) => {
      const lower = (itemText || '').toLocaleLowerCase('tr-TR');
      if (
        lower.includes('kapalı') ||
        lower.includes('kapali') ||
        lower.includes('sona erdi') ||
        lower.includes('notifications off') ||
        lower.includes('alerts off') ||
        lower.includes('expired')
      ) {
        return false;
      }
      if (
        lower.includes('bildirim') ||
        lower.includes('notification') ||
        lower.includes('alert')
      ) {
        return (
          lower.includes('açık') ||
          lower.includes('acik') ||
          /\\b(on|active|enabled)\\b/.test(lower)
        );
      }
      return true;
    };

    const findContainer = (anchor) => {
      const explicitRow = anchor.closest(
        'li, tr, [data-id], [data-search-id], .favorite-search-item, .saved-search-item, .search-list-item'
      );
      if (explicitRow && explicitRow.querySelectorAll('a[href*="/arama/"]').length === 1) {
        return explicitRow;
      }
      let curr = anchor.parentElement;
      let best = null;
      for (let d = 0; d < 6 && curr; d++) {
        if (curr.tagName === 'MAIN' || curr.tagName === 'BODY') break;
        if (curr.querySelectorAll('a[href*="/arama/"]').length === 1) {
          best = curr;
          curr = curr.parentElement;
        } else {
          break;
        }
      }
      return best;
    };

    const extractTextLines = (rootNode) => {
      const lines = [];
      if (!rootNode) return lines;
      try {
        const walker = (root.createTreeWalker || document.createTreeWalker).call(
          root.createTreeWalker ? root : document,
          rootNode,
          NodeFilter.SHOW_TEXT
        );
        let node;
        while ((node = walker.nextNode())) {
          const t = (node.nodeValue || '').replace(/\\s+/g, ' ').trim();
          if (!t || /^[\\ue000-\\uf8ff\\s.…]+$/.test(t)) continue;
          lines.push(t);
        }
      } catch {
        // ignore
      }
      return lines;
    };

    const queryAllAramaLinks = (startRoot) => {
      const found = [];
      const visited = new Set();
      const walk = (node) => {
        if (!node || typeof node.querySelectorAll !== 'function') return;
        node.querySelectorAll('a[href*="/arama/"]').forEach((el) => {
          if (!visited.has(el)) {
            visited.add(el);
            found.push(el);
          }
        });
        node.querySelectorAll('*').forEach((el) => {
          if (el.shadowRoot) walk(el.shadowRoot);
        });
      };
      walk(startRoot);
      return found;
    };

    const extractCategory = (container, name, rangeLines) => {
      if (container) {
        const catEl = container.querySelector('.category, .breadcrumb, small, .sub-title');
        if (catEl?.textContent?.trim()) return catEl.textContent.replace(/\\s+/g, ' ').trim();
      }
      const candidates = [
        ...(Array.isArray(rangeLines) ? rangeLines : []),
        ...(container ? extractTextLines(container) : []),
      ];
      for (const line of candidates) {
        const lower = line.toLowerCase();
        if (
          line === name ||
          lower.includes('bildirim') ||
          lower.includes('notification') ||
          line.length < 3 ||
          /^[\\ue000-\\uf8ff\\s.…]+$/.test(line)
        ) {
          continue;
        }
        return line;
      }
      return '';
    };

    const aramaLinks = queryAllAramaLinks(root);

    for (let i = 0; i < aramaLinks.length; i++) {
      const a = aramaLinks[i];
      const rawHref = a.getAttribute('href') || '';
      if (isIgnored(rawHref)) continue;
      const absUrl = resolveSahibindenUrl(rawHref);
      if (!absUrl) continue;

      const container = findContainer(a);
      let rangeLines = [];
      let rangeText = '';
      try {
        const range = (root.createRange || document.createRange).call(
          root.createRange ? root : document
        );
        range.setStartAfter(a);
        const nextLink = i + 1 < aramaLinks.length ? aramaLinks[i + 1] : null;
        if (nextLink && (!a.getRootNode || a.getRootNode() === nextLink.getRootNode())) {
          range.setEndBefore(nextLink);
        } else {
          const footer = root.querySelector('footer, [role="contentinfo"]');
          const endScope =
            container || a.closest('main, [role="main"], .content, #container') || root.body;
          if (
            footer &&
            endScope &&
            (endScope.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_CONTAINED_BY)
          ) {
            range.setEndBefore(footer);
          } else if (endScope) {
            range.setEndAfter(endScope);
          }
        }
        rangeLines = extractTextLines(range.cloneContents());
        rangeText = rangeLines.length > 0 ? rangeLines.join('\\n') : (range.toString() || '').slice(0, 400);
      } catch {
        rangeLines = [];
        rangeText = '';
      }

      const containerLines = container ? extractTextLines(container) : [];
      let name = (
        a.textContent ||
        a.getAttribute('title') ||
        a.getAttribute('aria-label') ||
        ''
      )
        .replace(/\\s+/g, ' ')
        .trim();
      if (name.length < 2) {
        for (const candidateLine of [...rangeLines, ...containerLines]) {
          if (!candidateLine.toLocaleLowerCase('tr-TR').includes('bildirim') && candidateLine.length >= 2) {
            name = candidateLine;
            break;
          }
        }
      }
      if (name.length < 2) continue;

      const key = name.toLowerCase() + '::' + absUrl;
      if (seen.has(key)) continue;
      seen.add(key);

      const containerText = containerLines.length > 0 ? containerLines.join('\\n') : (container?.textContent || '');
      const itemContextText = containerText + '\\n' + rangeText;
      if (!hasActiveAlertStatus(itemContextText)) {
        skippedInactive++;
        continue;
      }

      const category = extractCategory(container, name, rangeLines);
      const externalId =
        container?.getAttribute('data-id') ||
        container?.getAttribute('data-search-id') ||
        a.getAttribute('data-id') ||
        null;
      items.push({ externalId, name, url: absUrl, category });
    }

    if (items.length === 0 && skippedInactive === 0) {
      const rows = root.querySelectorAll(
        'tr[data-id], .favorite-search-item, .saved-search-item, .search-list-item, table tbody tr, ul.searchList li'
      );
      rows.forEach((row) => {
        if (!hasActiveAlertStatus(row.textContent || '')) {
          skippedInactive++;
          return;
        }
        const links = Array.from(row.querySelectorAll('a[href]'));
        const candidate = links.find((a) => {
          const href = a.getAttribute('href') || '';
          return !isIgnored(href) && (a.textContent || '').trim().length >= 2;
        });
        if (!candidate) return;
        const absUrl = resolveSahibindenUrl(candidate.getAttribute('href') || '');
        const titleEl =
          row.querySelector('.search-name, .favorite-name, .searchTitle, h3, h4, strong') ||
          candidate;
        const name = (titleEl.textContent || '').replace(/\\s+/g, ' ').trim();
        if (!name) return;
        const key = name.toLowerCase() + '::' + absUrl;
        if (seen.has(key)) return;
        seen.add(key);

        const catEl = row.querySelector('.category, .breadcrumb, small, .sub-title');
        const category = (catEl?.textContent || '').replace(/\\s+/g, ' ').trim();
        const externalId = row.getAttribute('data-id') || row.getAttribute('data-search-id') || null;
        items.push({ externalId, name, url: absUrl, category });
      });
    }

    return { items, skippedInactive };
  }

  function extractListingsFromDoc(doc) {
    const root = doc || document;
    const items = [];
    const seenIds = new Set();
    const pricePattern = /[\\d.,]+\\s*(TL|₺|EUR|USD|\\$|£)/i;

    const pageText = root.body?.innerText || root.documentElement?.textContent || '';
    if (/kriterlerinize uygun ilan bulunamad[ıi]/i.test(pageText)) {
      return items;
    }

    const isElementHidden = (el) => {
      if (!el) return false;
      if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return true;
      const style = (el.getAttribute('style') || '').replace(/\\s+/g, '').toLowerCase();
      return style.includes('display:none') || style.includes('visibility:hidden');
    };

    const extractListingId = (rawHref, linkText) => {
      const match =
        rawHref.match(/-(\\d{7,12})\\/detay/i) ||
        rawHref.match(/\\/(\\d{7,12})(?:[/?#]|$)/) ||
        (linkText || '').match(/#(\\d{7,12})\\b/);
      return match ? match[1] : '';
    };

    const isValidListingId = (id) =>
      Boolean(id) &&
      /^\\d{9,12}$/.test(id) &&
      !id.startsWith('846') &&
      Number(id) >= 900000000 &&
      !seenIds.has(id);

    const extractPriceText = (container) => {
      if (!container) return '';
      const priceElText = (
        container.querySelector(
          '.searchResultsPriceValue, td.searchResultsPriceValue, .price, [class*="price"], [class*="Price"]'
        )?.textContent || ''
      )
        .replace(/\\s+/g, ' ')
        .trim();
      if (priceElText && pricePattern.test(priceElText)) return priceElText;
      const fallbackMatch = (container.textContent || '')
        .replace(/\\s+/g, ' ')
        .match(pricePattern);
      return fallbackMatch ? fallbackMatch[0].trim() : '';
    };

    const candidateRows = Array.from(
      root.querySelectorAll('#searchResultsTable tbody.searchResultsRowClass > tr, tr.searchResultsItem[data-id]')
    );

    for (const row of candidateRows) {
      if (items.length > 0 && row.classList.contains('searchResultsSubHeader')) {
        break;
      }
      if (row.classList.contains('searchResultsGate') || !row.matches('tr.searchResultsItem[data-id]')) {
        continue;
      }
      if (
        row.classList.contains('nativeAd') ||
        row.classList.contains('searchResultsPromoToplist') ||
        isElementHidden(row)
      ) {
        continue;
      }

      const id = (row.getAttribute('data-id') || '').trim();
      if (!isValidListingId(id)) continue;

      const titleAnchor = row.querySelector('a.classifiedTitle, a[href*="/ilan/"]');
      const rawHref = titleAnchor?.getAttribute('href') || '';
      if (!rawHref || rawHref.toLowerCase().includes('sb2f')) continue;

      const title = (titleAnchor?.textContent || '').replace(/\\s+/g, ' ').trim();
      if (!title) continue;

      const priceText = extractPriceText(row);
      if (!priceText || !pricePattern.test(priceText)) continue;

      const dateText = (row.querySelector('.searchResultsDateValue')?.textContent || '')
        .replace(/\\s+/g, ' ')
        .trim();
      const location = (row.querySelector('.searchResultsLocationValue')?.textContent || '')
        .replace(/\\s+/g, ' ')
        .trim();

      const img = row.querySelector('img');
      const imageUrl = img?.getAttribute('data-src') || img?.getAttribute('src') || '';
      const attrs = Array.from(row.querySelectorAll('td.searchResultsAttributeValue'))
        .map((el) => (el.textContent || '').replace(/\\s+/g, ' ').trim())
        .filter(Boolean);

      seenIds.add(id);
      items.push({
        id,
        title,
        priceText,
        dateText,
        location,
        url: resolveSahibindenUrl(rawHref),
        imageUrl: imageUrl.startsWith('data:') ? '' : imageUrl,
        attributes: attrs,
      });
    }

    // Restored & hardened a[href*="/ilan/"] pass for when Sahibinden renders rows without tr.searchResultsItem[data-id]
    if (items.length === 0) {
      const subHeader = Array.from(root.querySelectorAll('.searchResultsSubHeader, h2, h3')).find((el) => {
        if (el.closest('aside, nav, #searchCategoryContainer, .search-filter')) return false;
        const txt = (el.textContent || '').replace(/\\s+/g, ' ').trim();
        return txt.length > 0 && txt.length < 80 && /(benzer|yakın|önerilen)/i.test(txt);
      });

      const findListingContainer = (anchor, id) => {
        const explicit = anchor.parentElement?.closest(
          'tr, li, article, [data-id], [data-listing-id], .searchResultsItem, .classified-card'
        );
        if (explicit) return explicit;
        let curr = anchor.parentElement;
        let best = curr;
        for (let d = 0; d < 6 && curr; d++) {
          const tag = curr.tagName;
          if (tag === 'TBODY' || tag === 'TABLE' || tag === 'UL' || tag === 'MAIN' || tag === 'BODY') {
            break;
          }
          const siblingAnchors = Array.from(curr.querySelectorAll('a[href*="/ilan/"]'));
          const allSameId =
            siblingAnchors.length > 0 &&
            siblingAnchors.every((a) => {
              const aid = extractListingId(a.getAttribute('href') || '', a.textContent || '');
              return !aid || aid === id;
            });
          if (!allSameId) break;
          best = curr;
          curr = curr.parentElement;
        }
        return best;
      };

      const anchors = Array.from(root.querySelectorAll('a[href*="/ilan/"]'));
      for (const anchor of anchors) {
        if (
          subHeader &&
          (subHeader.compareDocumentPosition(anchor) & Node.DOCUMENT_POSITION_FOLLOWING)
        ) {
          continue;
        }
        if (isElementHidden(anchor)) continue;

        const rawHref = anchor.getAttribute('href') || '';
        if (
          !rawHref ||
          rawHref.startsWith('#') ||
          rawHref.startsWith('javascript:') ||
          rawHref.toLowerCase().includes('sb2f')
        ) {
          continue;
        }

        const id = extractListingId(rawHref, anchor.textContent || '');
        if (!isValidListingId(id)) continue;

        const container = findListingContainer(anchor, id);
        if (!container || isElementHidden(container)) continue;
        if (
          container.classList.contains('nativeAd') ||
          container.classList.contains('searchResultsPromoToplist')
        ) {
          continue;
        }

        const priceText = extractPriceText(container);
        if (!priceText || !pricePattern.test(priceText)) continue;

        const titleEl = container.querySelector('a.classifiedTitle');
        let rawTitle = (titleEl?.textContent || '').replace(/\\s+/g, ' ').trim();
        if (!rawTitle) {
          const containerAnchors = Array.from(container.querySelectorAll('a[href*="/ilan/"]'));
          for (const ca of containerAnchors) {
            const txt = (ca.textContent || '').replace(/\\s+/g, ' ').trim();
            if (txt.length > rawTitle.length) rawTitle = txt;
          }
        }
        const title = rawTitle.replace(/#\\d{7,12}\\b/g, '').replace(/\\s+/g, ' ').trim();
        if (!title || title.length < 3) continue;

        const dateText = (
          container.querySelector(
            '.searchResultsDateValue, td.searchResultsDateValue, [class*="date"], [class*="Date"]'
          )?.textContent || ''
        )
          .replace(/\\s+/g, ' ')
          .trim();
        const location = (
          container.querySelector(
            '.searchResultsLocationValue, td.searchResultsLocationValue, [class*="location"], [class*="Location"]'
          )?.textContent || ''
        )
          .replace(/\\s+/g, ' ')
          .trim();

        const img = container.querySelector('img[data-src], img[src]');
        const rawImg = img?.getAttribute('data-src') || img?.getAttribute('src') || '';
        const attrs = Array.from(container.querySelectorAll('td.searchResultsAttributeValue'))
          .map((el) => (el.textContent || '').replace(/\\s+/g, ' ').trim())
          .filter(Boolean);

        const titleHref = titleEl?.getAttribute('href') || '';
        const itemHref =
          titleHref && !titleHref.toLowerCase().includes('sb2f') ? titleHref : rawHref;

        seenIds.add(id);
        items.push({
          id,
          title,
          priceText,
          dateText,
          location,
          url: resolveSahibindenUrl(itemHref),
          imageUrl: rawImg && !rawImg.startsWith('data:') ? rawImg : '',
          attributes: attrs,
        });
      }
    }

    return items;
  }

  function isGateHtml(htmlText) {
    const lower = (htmlText || '').toLowerCase();
    return (
      lower.includes('güvenlik doğrulaması') ||
      lower.includes('gerçek kişi olduğunuzu doğrulayın') ||
      lower.includes('olağan dışı erişim') ||
      lower.includes('olağandışı erişim') ||
      lower.includes('otomatik) erişim') ||
      lower.includes('talebinizi gerçekleştiremiyoruz') ||
      lower.includes('just a moment') ||
      lower.includes('verify you are human') ||
      lower.includes('cf-turnstile') ||
      lower.includes('two-factor authentication') ||
      lower.includes('iki aşamalı doğrulama') ||
      lower.includes('iki-asamali-dogrulama')
    );
  }

  const ui = createPanel();
  const href = location.href;
  const searchParams = new URLSearchParams(location.search);
  const isFavoritesPage =
    href.includes('banaozel.sahibinden.com/favori-aramalarim') ||
    href.includes('banaozel.sahibinden.com/favori-aramalar');

  async function waitForFavoritesAndSync(interactiveAuth) {
    ui.msg.textContent = 'Reading active favorite searches...';
    let parsed = { items: [], skippedInactive: 0 };
    for (let attempt = 0; attempt < 20; attempt++) {
      parsed = extractFavoriteSearchesFromDoc(document);
      if (parsed.items.length > 0 || parsed.skippedInactive > 0) break;
      await sleep(400);
    }
    if (parsed.items.length === 0) {
      ui.msg.textContent = parsed.skippedInactive > 0
        ? \`⚠️ Found 0 active searches (skipped \${parsed.skippedInactive} with alerts turned off).\`
        : '⚠️ No favorite searches found on this page (make sure you are signed in).';
      return;
    }
    try {
      const res = await postJson(
        '/api/searches/import',
        { searches: parsed.items, source: 'userscript', pruneMissing: true },
        interactiveAuth
      );
      const skippedPart = parsed.skippedInactive > 0
        ? \` (\${parsed.skippedInactive} alerts-off skipped)\`
        : '';
      const delPart = res.deleted > 0 ? \`, \${res.deleted} removed\` : '';
      ui.msg.textContent = \`✅ Synced \${parsed.items.length} active searches\${skippedPart}: \${res.imported} added, \${res.updated} updated\${delPart}.\`;
    } catch (err) {
      ui.msg.textContent = '❌ Sync failed: ' + err.message;
    }
  }

  // 1. Always-visible: Telegram Test Button
  const testBtn = makeBtn('🧪 Send Telegram Test Alert', '#0284c7');
  testBtn.addEventListener('click', async () => {
    ui.msg.textContent = 'Sending test alert to Telegram via TrueNAS...';
    try {
      const res = await postJson('/api/telegram/test', {});
      if (res.ok) {
        ui.msg.textContent = '✅ Test alert sent to Telegram! Check your phone.';
      } else {
        ui.msg.textContent = '❌ Telegram send failed: ' + (res.error || 'Unknown error');
      }
    } catch (err) {
      ui.msg.textContent = '❌ Connection error: ' + err.message;
    }
  });
  ui.actions.appendChild(testBtn);

  // 2. Always-visible: Sync Active Favorite Searches Button
  const syncBtn = makeBtn('🔄 Sync Active Favorite Searches', '#2563eb');
  syncBtn.addEventListener('click', () => {
    if (isFavoritesPage) {
      void waitForFavoritesAndSync(true);
    } else {
      location.href = 'https://banaozel.sahibinden.com/favori-aramalarim?sla_sync=1';
    }
  });
  ui.actions.appendChild(syncBtn);

  // 3. Always-visible: Send Current Page Listings Button
  const pushBtn = makeBtn('📤 Send Listings on This Page', '#059669');
  pushBtn.addEventListener('click', async () => {
    const listings = extractListingsFromDoc(document);
    if (listings.length === 0) {
      ui.msg.textContent = 'ℹ️ No listings found on this page (open a search results page or start Auto-Scan).';
      return;
    }
    const canonicalUrl = location.origin + location.pathname + location.search;
    const defaultName = (
      document.querySelector('h1')?.textContent ||
      document.title.replace(/[-|].*$/, '')
    )
      .replace(/\\s+/g, ' ')
      .trim();

    ui.msg.textContent = \`Sending \${listings.length} listings to TrueNAS...\`;
    try {
      const res = await postJson('/api/ingest/listings', {
        searchUrl: canonicalUrl,
        searchName: defaultName,
        listings,
      });
      ui.msg.textContent = \`✅ [\${res.searchName}] processed \${res.result.totalScraped} listings (\${res.result.newListingsCount} new, \${res.result.priceDropsCount} price drops).\`;
    } catch (err) {
      ui.msg.textContent = '❌ Send failed: ' + err.message;
    }
  });
  ui.actions.appendChild(pushBtn);

  // 4. Always-visible: Real Tab Navigation Auto-Scanner (zero background fetch requests)
  let activeRunToken = 0;
  let countdownInterval = null;
  let countdownResolve = null;

  function normalizeTargetUrl(rawUrl) {
    if (!rawUrl) return '';
    return rawUrl.startsWith('http://www.sahibinden.com')
      ? rawUrl.replace('http://', 'https://')
      : rawUrl;
  }

  function doesPageUrlMatchSearch(expectedSearchUrl, actualPageUrl) {
    if (!expectedSearchUrl || !actualPageUrl) return true;
    try {
      const expected = new URL(expectedSearchUrl, 'https://www.sahibinden.com');
      const actual = new URL(actualPageUrl, 'https://www.sahibinden.com');
      const norm = (val) =>
        (val || '').replace(/\\+/g, ' ').replace(/\\s+/g, ' ').trim().toLowerCase();

      const expQuery = norm(
        expected.searchParams.get('query_text') || expected.searchParams.get('query_text_mf')
      );
      const actQuery = norm(
        actual.searchParams.get('query_text') || actual.searchParams.get('query_text_mf')
      );
      if (expQuery !== actQuery) {
        return false;
      }

      if (
        Number(expected.searchParams.get('price_max') || 0) !==
        Number(actual.searchParams.get('price_max') || 0)
      ) {
        return false;
      }

      if (
        Number(expected.searchParams.get('price_min') || 0) !==
        Number(actual.searchParams.get('price_min') || 0)
      ) {
        return false;
      }

      const expCity = norm(expected.searchParams.get('address_city'));
      const actCity = norm(actual.searchParams.get('address_city'));
      if (expCity && actCity && expCity !== actCity) {
        return false;
      }

      const expCat = norm(expected.searchParams.get('category'));
      const actCat = norm(actual.searchParams.get('category'));
      if (expCat && actCat && expCat !== actCat) {
        return false;
      }

      return true;
    } catch {
      return true;
    }
  }

  function isAutoAllEnabled() {
    return localStorage.getItem(STORAGE_AUTO_ALL_KEY) === '1';
  }

  function updateAutoAllButton() {
    const active = isAutoAllEnabled();
    autoAllBtn.textContent = active
      ? '⏹️ Stop Auto-Scan'
      : '⚡ Auto-Scan All Favorite Searches';
    autoAllBtn.style.background = active ? '#dc2626' : '#7c3aed';
  }

  function clearAutoTimers() {
    activeRunToken++;
    if (countdownInterval) {
      clearInterval(countdownInterval);
      countdownInterval = null;
    }
    if (countdownResolve) {
      const done = countdownResolve;
      countdownResolve = null;
      done(false);
    }
  }

  function stopAutoScan(message) {
    localStorage.setItem(STORAGE_AUTO_ALL_KEY, '0');
    localStorage.removeItem(STORAGE_AUTO_QUEUE_KEY);
    localStorage.removeItem(STORAGE_AUTO_INDEX_KEY);
    clearAutoTimers();
    updateAutoAllButton();
    if (message) {
      ui.msg.textContent = message;
    }
  }

  function waitWithCountdown(totalSeconds, formatMsg) {
    clearAutoTimers();
    const myToken = activeRunToken;
    return new Promise((resolve) => {
      countdownResolve = resolve;
      let remaining = Math.max(1, totalSeconds);
      ui.msg.textContent = formatMsg(remaining);

      countdownInterval = setInterval(() => {
        if (!isAutoAllEnabled() || activeRunToken !== myToken) {
          clearInterval(countdownInterval);
          countdownInterval = null;
          if (countdownResolve === resolve) countdownResolve = null;
          resolve(false);
          return;
        }
        remaining--;
        if (remaining <= 0) {
          clearInterval(countdownInterval);
          countdownInterval = null;
          if (countdownResolve === resolve) countdownResolve = null;
          resolve(true);
          return;
        }
        ui.msg.textContent = formatMsg(remaining);
      }, 1000);
    });
  }

  async function startAutoScanFromStart() {
    const myToken = ++activeRunToken;
    try {
      ui.msg.textContent = '📡 Fetching active searches from TrueNAS...';
      const data = await getJson('/api/searches', false);
      if (!isAutoAllEnabled() || activeRunToken !== myToken) return;

      const searches = (data.searches || [])
        .filter((s) => s.enabled)
        .map((s) => ({ id: s.id, name: s.name, url: s.url }));

      if (searches.length === 0) {
        stopAutoScan('⚠️ No active searches found. Click "Sync Active Favorite Searches" first.');
        return;
      }

      localStorage.setItem(STORAGE_AUTO_QUEUE_KEY, JSON.stringify(searches));
      localStorage.setItem(STORAGE_AUTO_INDEX_KEY, '0');
      localStorage.setItem(STORAGE_AUTO_ALL_KEY, '1');
      updateAutoAllButton();

      const firstUrl = normalizeTargetUrl(searches[0].url);
      ui.msg.textContent = '📡 Navigating to search (1/' + searches.length + '): ' + searches[0].name + '...';
      location.href = firstUrl;
    } catch (err) {
      if (!isAutoAllEnabled() || activeRunToken !== myToken) return;
      const retryOk = await waitWithCountdown(30, (sec) => '⚠️ Failed to fetch searches (' + err.message + '). Retrying in ' + sec + 's...');
      if (retryOk && isAutoAllEnabled()) {
        void startAutoScanFromStart();
      }
    }
  }

  async function continueTabAutoScanOnLoad() {
    const myToken = ++activeRunToken;
    ui.msg.textContent = '⏳ Waiting for page scripts to settle...';
    await sleep(2500);
    if (!isAutoAllEnabled() || activeRunToken !== myToken) return;

    const bodyText = document.body?.innerText || '';
    const pageTitle = document.title || '';
    if (isGateHtml(bodyText) || isGateHtml(pageTitle)) {
      stopAutoScan(
        '⚠️ Sahibinden rate-limit screen detected ("Olağan dışı erişim"). Auto-Scan stopped automatically. Wait 10–15 minutes before scanning again.'
      );
      return;
    }

    let queue = [];
    try {
      queue = JSON.parse(localStorage.getItem(STORAGE_AUTO_QUEUE_KEY) || '[]');
    } catch {
      queue = [];
    }

    if (!Array.isArray(queue) || queue.length === 0) {
      await startAutoScanFromStart();
      return;
    }

    let idx = Number(localStorage.getItem(STORAGE_AUTO_INDEX_KEY) || '0');
    if (!Number.isFinite(idx) || idx < 0) idx = 0;

    let statusPrefix = '📡 Ready.';
    const isHomePage = location.pathname === '/' && !location.search;

    if (idx < queue.length && isHomePage) {
      const targetSearch = queue[idx];
      ui.msg.textContent =
        '📡 Navigating to search (' + (idx + 1) + '/' + queue.length + '): ' + targetSearch.name + '...';
      location.href = normalizeTargetUrl(targetSearch.url);
      return;
    }

    let nextIdx = idx;
    if (idx < queue.length && !isHomePage) {
      const currentSearch = queue[idx];
      let listings = extractListingsFromDoc(document);
      for (let retry = 0; retry < 5 && listings.length === 0; retry++) {
        const textNow = document.body?.innerText || '';
        const titleNow = document.title || '';
        if (isGateHtml(textNow) || isGateHtml(titleNow)) {
          stopAutoScan(
            '⚠️ Sahibinden rate-limit screen detected ("Olağan dışı erişim"). Auto-Scan stopped automatically. Wait 10–15 minutes before scanning again.'
          );
          return;
        }
        if (/bulunamad[ıi]/i.test(textNow)) break;
        await sleep(700);
        if (!isAutoAllEnabled() || activeRunToken !== myToken) return;
        listings = extractListingsFromDoc(document);
      }

      const targetAlignUrl = normalizeTargetUrl(currentSearch.url);
      if (listings.length > 0 && !doesPageUrlMatchSearch(currentSearch.url, location.href)) {
        const alreadyAligned = sessionStorage.getItem('sla_align_url') === targetAlignUrl;
        if (!alreadyAligned) {
          sessionStorage.setItem('sla_align_url', targetAlignUrl);
          ui.msg.textContent =
            '📡 Aligning tab to search (' +
            (idx + 1) +
            '/' +
            queue.length +
            '): ' +
            currentSearch.name +
            '...';
          location.href = targetAlignUrl;
          return;
        }
      }
      sessionStorage.removeItem('sla_align_url');

      nextIdx = idx + 1;

      try {
        const ingestRes = await postJson(
          '/api/ingest/listings',
          {
            searchId: currentSearch.id,
            searchUrl: currentSearch.url,
            searchName: currentSearch.name,
            pageUrl: location.href,
            listings,
          },
          false
        );
        const newCount = ingestRes?.result?.newListingsCount || 0;
        const dropCount = ingestRes?.result?.priceDropsCount || 0;
        if (listings.length === 0) {
          statusPrefix = '✅ [' + currentSearch.name + ']: 0 listings (no matches).';
        } else {
          statusPrefix =
            '✅ [' +
            currentSearch.name +
            ']: ' +
            listings.length +
            ' listings sent (' +
            newCount +
            ' new, ' +
            dropCount +
            ' drops).';
        }
      } catch (err) {
        statusPrefix = '⚠️ [' + currentSearch.name + '] send error: ' + err.message + '.';
      }

      if (!isAutoAllEnabled() || activeRunToken !== myToken) return;
    }

    if (nextIdx < queue.length) {
      const nextSearch = queue[nextIdx];
      const waitSec = 22 + Math.floor(Math.random() * 14);
      const completed = await waitWithCountdown(
        waitSec,
        (sec) =>
          statusPrefix +
          ' Navigating to next search (' +
          (nextIdx + 1) +
          '/' +
          queue.length +
          ': ' +
          nextSearch.name +
          ') in ' +
          sec +
          's...'
      );
      if (!completed || !isAutoAllEnabled()) return;
      sessionStorage.removeItem('sla_align_url');
      localStorage.setItem(STORAGE_AUTO_INDEX_KEY, String(nextIdx));
      location.href = normalizeTargetUrl(nextSearch.url);
      return;
    }

    localStorage.setItem(STORAGE_AUTO_INDEX_KEY, String(nextIdx));

    const cycleWaitSec = 15 * 60;
    const cycleCompleted = await waitWithCountdown(cycleWaitSec, (sec) => {
      const mins = Math.floor(sec / 60);
      const rem = sec % 60;
      return (
        '✅ Cycle complete (all ' +
        queue.length +
        ' searches scanned). Next cycle in ' +
        mins +
        'm ' +
        String(rem).padStart(2, '0') +
        's...'
      );
    });
    if (!cycleCompleted || !isAutoAllEnabled()) return;
    await startAutoScanFromStart();
  }

  const autoAllBtn = makeBtn('⚡ Auto-Scan All Favorite Searches', '#7c3aed');
  autoAllBtn.addEventListener('click', () => {
    if (isAutoAllEnabled()) {
      stopAutoScan('⏹️ Auto-scan stopped.');
      return;
    }

    if (REQUIRES_PASSWORD && !localStorage.getItem(STORAGE_PASS_KEY)) {
      getHeaders(true);
    }

    if (location.hostname !== 'www.sahibinden.com') {
      location.href = 'https://www.sahibinden.com/?sla_auto=1';
      return;
    }

    localStorage.setItem(STORAGE_AUTO_ALL_KEY, '1');
    updateAutoAllButton();
    void startAutoScanFromStart();
  });
  ui.actions.appendChild(autoAllBtn);
  updateAutoAllButton();

  // Auto-run behaviors on page load
  if (isFavoritesPage) {
    const hasPass = !REQUIRES_PASSWORD || Boolean(localStorage.getItem(STORAGE_PASS_KEY));
    if (searchParams.get('sla_sync') === '1' || hasPass) {
      if (searchParams.get('sla_sync') === '1' && window.history?.replaceState) {
        searchParams.delete('sla_sync');
        const cleanQuery = searchParams.toString();
        history.replaceState(null, '', location.pathname + (cleanQuery ? '?' + cleanQuery : ''));
      }
      setTimeout(() => {
        void waitForFavoritesAndSync(false);
      }, 900);
    }
  } else if (
    location.hostname === 'www.sahibinden.com' &&
    (isAutoAllEnabled() || searchParams.get('sla_auto') === '1')
  ) {
    if (searchParams.get('sla_auto') === '1') {
      localStorage.setItem(STORAGE_AUTO_ALL_KEY, '1');
      updateAutoAllButton();
      if (window.history?.replaceState) {
        searchParams.delete('sla_auto');
        const cleanQuery = searchParams.toString();
        history.replaceState(null, '', location.pathname + (cleanQuery ? '?' + cleanQuery : ''));
      }
      void startAutoScanFromStart();
    } else {
      void continueTabAutoScanOnLoad();
    }
  }
})();
`;
}
