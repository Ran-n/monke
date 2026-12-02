// -*- coding: utf-8 -*-
// ------------------------------------------------------------------------
//+ Authors: 	Ran#
//+ Created:	2026/12/02 12:51:01.242561
//+ Revised:	2026/12/02 12:51:01.242561
// ------------------------------------------------------------------------

// ==UserScript==
// @name         Vinted TCG Fake Filter
// @namespace    Violentmonkey Scripts
// @version      1.0.0
// @description  Reads each Vinted listing's description and flags or hides replicas/proxies
// @author       Ran# <ran.hash@proton.me>
// @match        https://www.vinted.es/*
// @match        https://www.vinted.fr/*
// @match        https://www.vinted.it/*
// @match        https://www.vinted.de/*
// @match        https://www.vinted.pt/*
// @match        https://www.vinted.com/*
// @icon         https://www.google.com/s2/favicons?sz=64&domain=vinted.es
// @grant        none
// @run-at       document-idle
// @license      GPLv3
// @homepageURL  https://github.com/Ran-n/monke/blob/main/src/vinted_fake_filter.js
// @downloadURL  https://raw.githubusercontent.com/Ran-n/monke/main/src/vinted_fake_filter.js
// @updateURL    https://raw.githubusercontent.com/Ran-n/monke/main/src/vinted_fake_filter.js
// ==/UserScript==

(() => {
  'use strict';

  // ---------- SETTINGS ----------
  const HIDE_FAKES = true;      // true = hide flagged listings, false = just mark them red
  const MIN_PHOTOS = 2;         // fewer real photos than this = "suspicious"
  const MIN_PRICE  = 0;         // set e.g. 100 to mark cheaper listings suspicious (0 = off)
  const DELAY_MS   = 1800;      // pause between checks so Vinted doesn't block you
  // Words that mean "not a real card" (ES / EN / FR / IT / PT / DE)
  const FAKE_WORDS = [
    'proxy', 'proxies', 'replica', 'réplica', 'replique', 'réplique', 'copia', 'copie', 'copy',
    'fake', 'falsa', 'falso', 'faux', 'fausse', 'custom', 'personalizada', 'personnalisée',
    'fan art', 'fanart', 'fan made', 'fanmade', 'hecha a mano', 'handmade', 'fait main',
    'no oficial', 'not official', 'unofficial', 'non officiel', 'non officielle', 'non ufficiale',
    'orica', 'reproducción', 'reproduction', 'reprint', 'impresa', 'impresión', 'imprimée',
    'impression', 'printed', '3d print', 'metal card', 'carta metálica', 'carte métal',
    'gold card', 'carta dorada', 'carte dorée', 'aliexpress', 'temu', 'shein',
    'decorativa', 'décorative', 'decorative', 'display only', 'solo decoración',
    'no apta para torneo', 'not tournament legal', 'not for play', 'sin valor'
  ];
  // ------------------------------

  const fakeRe = new RegExp('(' + FAKE_WORDS.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'i');
  const CACHE_KEY = 'vff-cache-v1';
  let cache = {};
  try { cache = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}'); } catch (e) { cache = {}; }
  const saveCache = () => { try { localStorage.setItem(CACHE_KEY, JSON.stringify(cache)); } catch (e) {} };

  const queue = [];
  const queued = new Set();
  let running = false;

  const css = document.createElement('style');
  css.textContent = `
    .vff-badge{position:absolute;top:6px;left:6px;z-index:5;padding:3px 7px;border-radius:6px;
      font:600 11px/1.3 system-ui,sans-serif;color:#fff;max-width:90%;pointer-events:auto}
    .vff-ok{background:#1a8f3c}.vff-warn{background:#c98a00}.vff-fake{background:#c62828}.vff-wait{background:#666}
    .vff-fake-card{opacity:.25;outline:3px solid #c62828}
    .vff-hidden{display:none!important}
    #vff-panel{position:fixed;bottom:14px;right:14px;z-index:99999;background:#111;color:#fff;
      font:12px system-ui,sans-serif;padding:8px 10px;border-radius:8px;box-shadow:0 2px 10px #0006}
    #vff-panel button{margin-left:6px;font:inherit;cursor:pointer}`;
  document.head.appendChild(css);

  const panel = document.createElement('div');
  panel.id = 'vff-panel';
  document.body.appendChild(panel);
  let hideOn = HIDE_FAKES;
  const stats = { ok: 0, warn: 0, fake: 0 };
  function renderPanel() {
    panel.innerHTML = `Fake filter: ✅${stats.ok} ⚠️${stats.warn} ❌${stats.fake} · queue ${queue.length}
      <button id="vff-toggle">${hideOn ? 'Show fakes' : 'Hide fakes'}</button>`;
    panel.querySelector('#vff-toggle').onclick = () => {
      hideOn = !hideOn;
      document.querySelectorAll('[data-vff="fake"]').forEach(c => c.classList.toggle('vff-hidden', hideOn));
      renderPanel();
    };
  }
  renderPanel();

  function itemIdFromCard(card) {
    const a = card.querySelector('a[href*="/items/"]');
    const m = a && a.getAttribute('href').match(/items\/(\d+)/);
    return m ? { id: m[1], href: a.href.split('?')[0] } : null;
  }

  function badge(card, cls, text, tip) {
    let b = card.querySelector('.vff-badge');
    if (!b) {
      b = document.createElement('div');
      b.className = 'vff-badge';
      const host = card.querySelector('[data-testid$="--image"]') || card;
      if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
      host.appendChild(b);
    }
    b.className = 'vff-badge ' + cls;
    b.textContent = text;
    b.title = tip || '';
  }

  function apply(card, r) {
    if (r.verdict === 'fake') {
      stats.fake++;
      card.dataset.vff = 'fake';
      card.classList.add('vff-fake-card');
      card.classList.toggle('vff-hidden', hideOn);
      badge(card, 'vff-fake', '❌ ' + r.reason, r.desc);
    } else if (r.verdict === 'warn') {
      stats.warn++;
      card.dataset.vff = 'warn';
      badge(card, 'vff-warn', '⚠️ ' + r.reason, r.desc);
    } else {
      stats.ok++;
      card.dataset.vff = 'ok';
      badge(card, 'vff-ok', '✅ ' + r.reason, r.desc);
    }
    renderPanel();
  }

  function analyse(html, title, price) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const m = html.match(/"description":"((?:[^"\\]|\\.)*)"/);
    let desc = '';
    try { desc = m ? JSON.parse('"' + m[1] + '"') : ''; } catch (e) { desc = m ? m[1] : ''; }
    const photos = doc.querySelectorAll('[data-testid^="item-photo-"][data-testid$="--img"]').length;
    const sellerTxt = (doc.querySelector('[data-testid="user-info-details"]')?.textContent || '').replace(/\s+/g, ' ');
    const reviews = parseInt((sellerTxt.match(/(\d+)/) || [])[1] || '0', 10);

    const hit = (title + ' ' + desc).match(fakeRe);
    if (hit) return { verdict: 'fake', reason: `"${hit[1]}"`, desc };

    const warns = [];
    if (photos && photos < MIN_PHOTOS) warns.push(`${photos} photo`);
    if (MIN_PRICE && price && price < MIN_PRICE) warns.push(`cheap ${price}€`);
    if (reviews === 0) warns.push('seller 0 reviews');
    if (warns.length) return { verdict: 'warn', reason: warns.join(', '), desc };
    return { verdict: 'ok', reason: `${photos}ph · ${reviews} rev`, desc };
  }

  async function worker() {
    if (running) return;
    running = true;
    while (queue.length) {
      const { card, id, href, title, price } = queue.shift();
      if (cache[id]) { apply(card, cache[id]); continue; }
      badge(card, 'vff-wait', '… checking');
      try {
        const res = await fetch(href, { credentials: 'include' });
        if (res.status === 429) {           // rate limited: wait and retry
          queue.unshift({ card, id, href, title, price });
          badge(card, 'vff-wait', '… waiting (Vinted limit)');
          await new Promise(r => setTimeout(r, 20000));
          continue;
        }
        const r = analyse(await res.text(), title, price);
        r.desc = (r.desc || '').slice(0, 300);
        cache[id] = r; saveCache();
        apply(card, r);
      } catch (e) {
        badge(card, 'vff-wait', '? error');
      }
      renderPanel();
      await new Promise(r => setTimeout(r, DELAY_MS));
    }
    running = false;
  }

  function scan() {
    document.querySelectorAll('[data-testid^="product-item-id-"]').forEach(card => {
      const info = itemIdFromCard(card);
      if (!info || queued.has(info.id)) return;
      queued.add(info.id);
      const alt = card.querySelector('img')?.alt || '';
      const title = alt.split(', ')[0];
      const price = parseFloat((alt.match(/([\d.]+) €/) || [])[1] || '0');
      queue.push({ card, ...info, title, price });
    });
    renderPanel();
    worker();
  }

  scan();
  new MutationObserver(() => scan()).observe(document.body, { childList: true, subtree: true });
})();
