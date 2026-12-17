/* Landlord's Gambit — UI layer. Renders state, animates events, drives AI. */
'use strict';
(function () {
  const D = window.LG_DATA;
  const { Game } = window.LG_ENGINE;
  const AI = window.LG_AI;

  const PLAYER_COLORS = ['#d64545', '#3f7fd6', '#3faf5f', '#c98f1f'];
  const TOKEN_EMOJI = { hat: '🎩', car: '🚗', ship: '🚢', dog: '🐕', boot: '🥾', cat: '🐈', rocket: '🚀', crown: '👑' };

  let game = null;
  let eventQueue = [];
  let animating = false;
  let aiTimer = null;
  const $ = (id) => document.getElementById(id);

  /* ================= SETUP SCREEN ================= */
  const DEFAULT_NAMES = ['Alice', 'Basil', 'Clara', 'Dorian'];
  let setupPlayers = [
    { name: 'Alice', token: 'hat', type: 'human' },
    { name: 'Basil', token: 'car', type: 'ai' },
    { name: 'Clara', token: 'dog', type: 'ai' },
  ];

  function renderSetup() {
    const host = $('player-setup');
    host.innerHTML = '';
    setupPlayers.forEach((p, idx) => {
      const row = document.createElement('div');
      row.className = 'player-row';
      const usedTokens = setupPlayers.filter((_, j) => j !== idx).map(q => q.token);
      row.innerHTML = `
        <div class="swatch" style="background:${PLAYER_COLORS[idx]}"></div>
        <select class="token-pick" data-idx="${idx}" title="Token">
          ${D.TOKENS.map(t => `<option value="${t.id}" ${t.id === p.token ? 'selected' : ''} ${usedTokens.includes(t.id) ? 'disabled' : ''}>${TOKEN_EMOJI[t.id]} ${t.name}</option>`).join('')}
        </select>
        <input type="text" value="${esc(p.name)}" maxlength="14" data-idx="${idx}" placeholder="Name">
        <select class="type-pick" data-idx="${idx}">
          <option value="human" ${p.type === 'human' ? 'selected' : ''}>🧑 Human</option>
          <option value="ai" ${p.type === 'ai' ? 'selected' : ''}>🤖 Computer</option>
        </select>
        ${setupPlayers.length > 2 ? `<button class="remove-btn" data-idx="${idx}" title="Remove">✕</button>` : ''}
      `;
      host.appendChild(row);
    });
    host.querySelectorAll('input[type=text]').forEach(el =>
      el.addEventListener('input', e => { setupPlayers[+e.target.dataset.idx].name = e.target.value; }));
    host.querySelectorAll('.token-pick').forEach(el =>
      el.addEventListener('change', e => { setupPlayers[+e.target.dataset.idx].token = e.target.value; renderSetup(); }));
    host.querySelectorAll('.type-pick').forEach(el =>
      el.addEventListener('change', e => { setupPlayers[+e.target.dataset.idx].type = e.target.value; }));
    host.querySelectorAll('.remove-btn').forEach(el =>
      el.addEventListener('click', e => { setupPlayers.splice(+e.target.dataset.idx, 1); renderSetup(); }));
    $('add-player-btn').style.display = setupPlayers.length >= 4 ? 'none' : '';
  }

  $('add-player-btn').addEventListener('click', () => {
    const used = setupPlayers.map(p => p.token);
    const free = D.TOKENS.find(t => !used.includes(t.id));
    setupPlayers.push({ name: DEFAULT_NAMES[setupPlayers.length] || 'Player', token: free.id, type: 'ai' });
    renderSetup();
  });

  $('start-btn').addEventListener('click', () => {
    const spec = setupPlayers.map(p => ({ name: p.name.trim() || 'Player', token: p.token, isAI: p.type === 'ai' }));
    const rules = {
      auctions: $('opt-auctions').checked,
      freeParkingPot: $('opt-pot').checked,
      snakeEyesBonus: $('opt-snake').checked,
      landOnGoDouble: $('opt-go400').checked,
      startCash: +$('opt-cash').value,
    };
    startGame(spec, rules);
  });

  const SAVE_KEY = 'lg_save_v1';
  function renderResumeSlot() {
    const slot = $('resume-slot');
    let data = null;
    try { data = JSON.parse(localStorage.getItem(SAVE_KEY)); } catch (e) { /* corrupt save */ }
    if (!data || data.winner !== null) { slot.innerHTML = ''; return; }
    const names = data.players.filter(p => !p.bankrupt).map(p => p.name).join(' vs ');
    slot.innerHTML = `
      <div class="resume-card">
        <div class="resume-info">
          <div class="resume-title">▶ Game in progress</div>
          <div class="resume-sub">${esc(names)} · turn ${data.turnCount}</div>
        </div>
        <button class="btn btn-primary" id="resume-btn">Resume</button>
        <button class="btn btn-ghost" id="discard-btn" title="Delete saved game">✕</button>
      </div>`;
    $('resume-btn').addEventListener('click', () => resumeGame(data));
    $('discard-btn').addEventListener('click', () => { localStorage.removeItem(SAVE_KEY); renderResumeSlot(); });
  }

  let lastSaveFlash = 0;
  function autosave() {
    if (!game) return;
    try {
      if (game.phase === 'over') localStorage.removeItem(SAVE_KEY);
      else {
        localStorage.setItem(SAVE_KEY, JSON.stringify(game.save()));
        const now = Date.now();
        if (now - lastSaveFlash > 6000) {
          lastSaveFlash = now;
          const ind = $('save-ind');
          if (ind) { ind.classList.remove('flash'); void ind.offsetWidth; ind.classList.add('flash'); }
        }
      }
    } catch (e) { /* storage unavailable */ }
  }

  function resumeGame(data) {
    game = window.LG_ENGINE.Game.load(data, { onEvent });
    enterGameScreen();
    if (game.dice) { setDie($('die1'), game.dice[0]); setDie($('die2'), game.dice[1]); }
    for (const ev of game.log) appendLog(ev);
    appendLog({ type: 'turn', text: '— game resumed —' });
    renderAll();
    afterAction();
  }

  /* ================= BOARD GEOMETRY ================= */
  const SIZE = 900, CORNER = 135, CELL = 70, BAND = 24;
  const FRAME = 16;                 // wood frame width outside the 0..900 board
  const VB_MIN = -FRAME, VB_SIZE = SIZE + 2 * FRAME;

  function shade(hex, f) {
    // f > 0 lightens, f < 0 darkens
    const n = parseInt(hex.slice(1), 16);
    const ch = (v) => Math.max(0, Math.min(255, Math.round(f > 0 ? v + (255 - v) * f : v * (1 + f))));
    const r = ch(n >> 16), g = ch((n >> 8) & 255, f), b = ch(n & 255);
    return '#' + ((r << 16) | (g << 8) | b).toString(16).padStart(6, '0');
  }

  function spaceRect(i) {
    if (i === 0) return { x: SIZE - CORNER, y: SIZE - CORNER, w: CORNER, h: CORNER, side: 'corner' };
    if (i < 10) return { x: SIZE - CORNER - i * CELL, y: SIZE - CORNER, w: CELL, h: CORNER, side: 'bottom' };
    if (i === 10) return { x: 0, y: SIZE - CORNER, w: CORNER, h: CORNER, side: 'corner' };
    if (i < 20) return { x: 0, y: SIZE - CORNER - (i - 10) * CELL, w: CORNER, h: CELL, side: 'left' };
    if (i === 20) return { x: 0, y: 0, w: CORNER, h: CORNER, side: 'corner' };
    if (i < 30) return { x: CORNER + (i - 21) * CELL, y: 0, w: CELL, h: CORNER, side: 'top' };
    if (i === 30) return { x: SIZE - CORNER, y: 0, w: CORNER, h: CORNER, side: 'corner' };
    return { x: SIZE - CORNER, y: CORNER + (i - 31) * CELL, w: CORNER, h: CELL, side: 'right' };
  }

  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'); }

  function wrapName(name, maxChars) {
    const words = name.split(' ');
    const lines = [];
    let cur = '';
    for (const w of words) {
      if ((cur + ' ' + w).trim().length <= maxChars) cur = (cur + ' ' + w).trim();
      else { if (cur) lines.push(cur); cur = w; }
    }
    if (cur) lines.push(cur);
    return lines.slice(0, 3);
  }

  const SPECIAL_ICON = { chance: '❓', chest: '🗃️', tax: '💰', rail: '🚂', gotojail: '👮', parking: '🅿️' };

  function buildBoard() {
    const svg = $('board');
    svg.setAttribute('viewBox', `${VB_MIN} ${VB_MIN} ${VB_SIZE} ${VB_SIZE}`);
    let out = [];
    out.push(`<defs>
      <radialGradient id="boardBg" cx="50%" cy="42%" r="75%">
        <stop offset="0%" stop-color="#f6efdd"/><stop offset="100%" stop-color="#e9dfc4"/>
      </radialGradient>
      <linearGradient id="wood" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#6e4b28"/><stop offset="30%" stop-color="#4c331a"/>
        <stop offset="55%" stop-color="#7c5730"/><stop offset="80%" stop-color="#54381d"/>
        <stop offset="100%" stop-color="#6e4b28"/>
      </linearGradient>
      <radialGradient id="vig" cx="50%" cy="46%" r="72%">
        <stop offset="70%" stop-color="#000" stop-opacity="0"/>
        <stop offset="100%" stop-color="#000" stop-opacity="0.10"/>
      </radialGradient>
      <linearGradient id="sheen" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#fff" stop-opacity="0.075"/>
        <stop offset="28%" stop-color="#fff" stop-opacity="0.02"/>
        <stop offset="45%" stop-color="#fff" stop-opacity="0"/>
        <stop offset="100%" stop-color="#fff" stop-opacity="0"/>
      </linearGradient>
      <filter id="soft" x="-20%" y="-20%" width="140%" height="140%">
        <feDropShadow dx="0" dy="1.5" stdDeviation="1.5" flood-opacity="0.25"/>
      </filter>
      <filter id="grain">
        <feTurbulence type="fractalNoise" baseFrequency="0.55" numOctaves="2" stitchTiles="stitch"/>
        <feColorMatrix type="saturate" values="0"/>
      </filter>
      ${Object.entries(D.GROUPS).map(([k, g]) => `
      <linearGradient id="band-${k}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${shade(g.color, 0.22)}"/>
        <stop offset="45%" stop-color="${g.color}"/>
        <stop offset="100%" stop-color="${shade(g.color, -0.18)}"/>
      </linearGradient>`).join('')}
    </defs>`);
    // wood frame with gold pinstripe
    out.push(`<rect x="${VB_MIN}" y="${VB_MIN}" width="${VB_SIZE}" height="${VB_SIZE}" rx="22" fill="url(#wood)"/>`);
    out.push(`<rect x="${VB_MIN + 5}" y="${VB_MIN + 5}" width="${VB_SIZE - 10}" height="${VB_SIZE - 10}" rx="17" fill="none" stroke="#c9a227" stroke-width="1.4" opacity="0.65"/>`);
    // board surface
    out.push(`<rect x="0" y="0" width="900" height="900" rx="6" fill="url(#boardBg)" stroke="#2b2417" stroke-width="3"/>`);
    // center area with faint anchor watermark
    out.push(`<rect x="${CORNER}" y="${CORNER}" width="${SIZE - 2 * CORNER}" height="${SIZE - 2 * CORNER}" fill="#ede3c8" stroke="#c9bc9c" stroke-width="1.5"/>`);
    out.push(`<text x="450" y="560" text-anchor="middle" font-size="320" opacity="0.05" transform="rotate(-45 450 450)" style="pointer-events:none">⚓</text>`);
    // center title + crest line
    out.push(`<g transform="translate(450,450) rotate(-45)">
      <rect x="-280" y="-64" width="560" height="128" rx="10" fill="#8a1f1f" stroke="#5d1414" stroke-width="3" filter="url(#soft)"/>
      <rect x="-272" y="-56" width="544" height="112" rx="7" fill="none" stroke="#e8c34a" stroke-width="1" opacity="0.5"/>
      <text x="0" y="-14" text-anchor="middle" font-family="'Playfair Display',Georgia,serif" font-weight="900" font-size="46" fill="#f3ecd9" letter-spacing="2">LANDLORD'S</text>
      <text x="0" y="38" text-anchor="middle" font-family="'Playfair Display',Georgia,serif" font-weight="900" font-size="38" fill="#e8c34a" letter-spacing="8">GAMBIT</text>
      <text x="0" y="-82" text-anchor="middle" font-family="'Playfair Display',Georgia,serif" font-style="italic" font-size="15" fill="#8a6d1a" letter-spacing="4">· ATLANTIC CITY · EST. 1854 ·</text>
      <text x="0" y="104" text-anchor="middle" font-size="20" opacity="0.85">⚓</text>
    </g>`);
    // deck plates
    out.push(deckPlate(295, 218, -12, '#c9581f', 'CHANCE', '❓'));
    out.push(deckPlate(605, 682, -12, '#2e6db4', 'COMMUNITY CHEST', '🗃️'));

    for (const sp of D.BOARD) {
      out.push(drawSpace(sp));
    }
    // paper grain + vignette + lacquer sheen over the whole surface (under hit targets)
    out.push(`<rect x="0" y="0" width="900" height="900" rx="6" filter="url(#grain)" opacity="0.05" style="pointer-events:none"/>`);
    out.push(`<rect x="0" y="0" width="900" height="900" rx="6" fill="url(#vig)" style="pointer-events:none"/>`);
    out.push(`<rect x="0" y="0" width="900" height="900" rx="6" fill="url(#sheen)" style="pointer-events:none"/>`);
    // hit targets on top
    for (const sp of D.BOARD) {
      const r = spaceRect(sp.i);
      out.push(`<rect class="space-hit" data-space="${sp.i}" x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="transparent"/>`);
    }
    svg.innerHTML = out.join('');
    svg.querySelectorAll('.space-hit').forEach(el =>
      el.addEventListener('click', () => showDeed(+el.dataset.space)));
  }

  function deckPlate(cx, cy, rot, color, label, icon) {
    return `<g transform="translate(${cx},${cy}) rotate(${rot})">
      <rect x="-74" y="-46" width="156" height="104" rx="10" fill="#e6ddc4" stroke="#b8ab8c" stroke-width="1.5" transform="rotate(4)"/>
      <rect x="-76" y="-49" width="156" height="104" rx="10" fill="#efe7d0" stroke="#b8ab8c" stroke-width="1.5" transform="rotate(2)"/>
      <rect x="-78" y="-52" width="156" height="104" rx="10" fill="#fffdf2" stroke="${color}" stroke-width="3" filter="url(#soft)"/>
      <rect x="-78" y="-52" width="156" height="26" rx="10" fill="${color}"/>
      <text x="0" y="-34" text-anchor="middle" font-size="12" font-weight="700" font-family="Inter,sans-serif" fill="#fff" letter-spacing="1.5">${label}</text>
      <text x="0" y="26" text-anchor="middle" font-size="40">${icon}</text>
    </g>`;
  }

  function drawSpace(sp) {
    const r = spaceRect(sp.i);
    let out = [`<g data-sp="${sp.i}">`];
    out.push(`<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="#f3ecd9" stroke="#2b2417" stroke-width="1.6"/>`);

    const isProp = sp.type === 'prop';
    // color band on inner edge
    if (isProp) {
      const c = D.GROUPS[sp.group].color;
      let bx = r.x, by = r.y, bw = r.w, bh = r.h;
      if (r.side === 'bottom') { bh = BAND; }
      else if (r.side === 'top') { by = r.y + r.h - BAND; bh = BAND; }
      else if (r.side === 'left') { bx = r.x + r.w - BAND; bw = BAND; }
      else if (r.side === 'right') { bw = BAND; }
      out.push(`<rect data-band="${sp.i}" x="${bx}" y="${by}" width="${bw}" height="${bh}" fill="url(#band-${sp.group})" stroke="#2b2417" stroke-width="1.2"/>`);
      // gloss line along the band's leading edge
      if (r.side === 'left' || r.side === 'right') out.push(`<rect x="${bx + 1}" y="${by + 1}" width="2" height="${bh - 2}" fill="#fff" opacity="0.3"/>`);
      else out.push(`<rect x="${bx + 1}" y="${by + 1}" width="${bw - 2}" height="2" fill="#fff" opacity="0.3"/>`);
    }

    // corner art
    if (r.side === 'corner') {
      const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
      if (sp.type === 'go') {
        out.push(`<g transform="translate(${cx},${cy}) rotate(-45)">
          <text x="0" y="-10" text-anchor="middle" font-family="'Playfair Display',serif" font-weight="900" font-size="34" fill="#8a1f1f">GO</text>
          <text x="0" y="12" text-anchor="middle" font-size="10.5" font-weight="600" fill="#2b2417">COLLECT $200</text>
          ${game && game.rules.landOnGoDouble ? '<text x="0" y="45" text-anchor="middle" font-size="9.5" font-weight="700" fill="#8a1f1f">$400 IF YOU LAND</text>' : ''}
          <path d="M 30 26 L -30 26 M -30 26 l 10 -6 M -30 26 l 10 6" stroke="#8a1f1f" stroke-width="3" fill="none" stroke-linecap="round"/>
        </g>`);
      } else if (sp.type === 'jail') {
        out.push(`<rect x="${r.x + 12}" y="${r.y + 12}" width="70" height="70" fill="#e8862e" stroke="#2b2417" stroke-width="1.5"/>`);
        for (let b = 0; b < 4; b++) out.push(`<line x1="${r.x + 24 + b * 16}" y1="${r.y + 12}" x2="${r.x + 24 + b * 16}" y2="${r.y + 82}" stroke="#2b2417" stroke-width="2.5"/>`);
        out.push(`<text x="${r.x + 47}" y="${r.y + 55}" text-anchor="middle" font-size="26">⛓️</text>`);
        out.push(`<text x="${r.x + 47}" y="${r.y + 103}" text-anchor="middle" font-size="11" font-weight="700" fill="#2b2417">IN JAIL</text>`);
        out.push(`<text x="${cx + 26}" y="${cy + 34}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#2b2417" transform="rotate(-45 ${cx + 26} ${cy + 34})">JUST VISITING</text>`);
      } else if (sp.type === 'parking') {
        out.push(`<g transform="translate(${cx},${cy}) rotate(-45)">
          <text x="0" y="-14" text-anchor="middle" font-size="30">🚙</text>
          <text x="0" y="16" text-anchor="middle" font-family="'Playfair Display',serif" font-weight="700" font-size="15" fill="#2b2417">FREE</text>
          <text x="0" y="34" text-anchor="middle" font-family="'Playfair Display',serif" font-weight="700" font-size="15" fill="#2b2417">PARKING</text>
        </g>`);
      } else if (sp.type === 'gotojail') {
        out.push(`<g transform="translate(${cx},${cy}) rotate(-45)">
          <text x="0" y="-14" text-anchor="middle" font-size="30">👮</text>
          <text x="0" y="16" text-anchor="middle" font-family="'Playfair Display',serif" font-weight="700" font-size="15" fill="#8a1f1f">GO TO</text>
          <text x="0" y="34" text-anchor="middle" font-family="'Playfair Display',serif" font-weight="700" font-size="15" fill="#8a1f1f">JAIL</text>
        </g>`);
      }
      out.push('</g>');
      return out.join('');
    }

    // side-space content: name lines + price/icon, oriented per side
    const horizontal = (r.side === 'left' || r.side === 'right');
    // wrap early so multi-word names stack on separate lines instead of
    // running edge-to-edge (e.g. TENNESSEE / AVENUE)
    const nameLines = wrapName(sp.name.toUpperCase(), horizontal ? 11 : 10);
    const maxLen = Math.max(...nameLines.map(l => l.length));
    const fs = horizontal
      ? (maxLen > 12 ? 9.8 : 11)
      : (maxLen > 10 ? 8.3 : 9.6);
    const cx = r.x + r.w / 2;

    if (horizontal) {
      const tx = r.side === 'left' ? r.x + (r.w - BAND) / 2 : r.x + BAND + (r.w - BAND) / 2;
      const hasIcon = ['rail', 'util', 'chance', 'chest', 'tax'].includes(sp.type);
      let ty = r.y + (nameLines.length === 1 ? (hasIcon ? 20 : isProp ? 30 : 26) : 17);
      for (const ln of nameLines) {
        out.push(`<text x="${tx}" y="${ty}" text-anchor="middle" font-size="${fs}" font-weight="600" fill="#2b2417" font-family="Inter,sans-serif">${esc(ln)}</text>`);
        ty += 12;
      }
      if (hasIcon) {
        const icon = sp.type === 'util' ? (sp.i === 12 ? '💡' : '💧') : SPECIAL_ICON[sp.type];
        out.push(`<text x="${tx}" y="${r.y + 49}" text-anchor="middle" font-size="14">${icon}</text>`);
      }
      if (sp.price) out.push(`<text x="${tx}" y="${r.y + r.h - 6}" text-anchor="middle" font-size="10" font-weight="500" fill="#584f39">$${sp.price}</text>`);
      if (sp.amount) out.push(`<text x="${tx}" y="${r.y + r.h - 6}" text-anchor="middle" font-size="10" font-weight="500" fill="#584f39">PAY $${sp.amount}</text>`);
    } else {
      let ty = r.y + (r.side === 'bottom' ? BAND + 16 : 14);
      for (const ln of nameLines) {
        out.push(`<text x="${cx}" y="${ty}" text-anchor="middle" font-size="${fs}" font-weight="600" fill="#2b2417" font-family="Inter,sans-serif">${esc(ln)}</text>`);
        ty += 11;
      }
      if (sp.type === 'rail' || sp.type === 'util' || sp.type === 'chance' || sp.type === 'chest' || sp.type === 'tax') {
        const icon = sp.type === 'util' ? (sp.i === 12 ? '💡' : '💧') : SPECIAL_ICON[sp.type];
        out.push(`<text x="${cx}" y="${r.y + r.h / 2 + (r.side === 'bottom' ? 18 : 2)}" text-anchor="middle" font-size="17">${icon}</text>`);
      }
      const py = r.side === 'bottom' ? r.y + r.h - 8 : r.y + r.h - BAND - 8;
      if (sp.price) out.push(`<text x="${cx}" y="${py}" text-anchor="middle" font-size="10" font-weight="500" fill="#584f39">$${sp.price}</text>`);
      if (sp.amount) out.push(`<text x="${cx}" y="${py}" text-anchor="middle" font-size="10" font-weight="500" fill="#584f39">PAY $${sp.amount}</text>`);
    }
    out.push(`<g data-decor="${sp.i}"></g>`); // owner dot + houses injected here
    out.push('</g>');
    return out.join('');
  }

  /** Redraw ownership dots and house markers. */
  function refreshBoardDecor() {
    for (const key of Object.keys(game.props)) {
      const i = +key;
      const g = $('board').querySelector(`[data-decor="${i}"]`);
      if (!g) continue;
      const st = game.props[i];
      const r = spaceRect(i);
      let out = '';
      if (st.owner !== null) {
        const c = PLAYER_COLORS[st.owner];
        // owner stripe along the outer edge of the space
        const sw = 5;
        if (r.side === 'bottom') out += `<rect x="${r.x + 1}" y="${r.y + r.h - sw - 1}" width="${r.w - 2}" height="${sw}" fill="${c}" opacity="0.92"/>`;
        else if (r.side === 'top') out += `<rect x="${r.x + 1}" y="${r.y + 1}" width="${r.w - 2}" height="${sw}" fill="${c}" opacity="0.92"/>`;
        else if (r.side === 'left') out += `<rect x="${r.x + 1}" y="${r.y + 1}" width="${sw}" height="${r.h - 2}" fill="${c}" opacity="0.92"/>`;
        else out += `<rect x="${r.x + r.w - sw - 1}" y="${r.y + 1}" width="${sw}" height="${r.h - 2}" fill="${c}" opacity="0.92"/>`;
        if (st.mortgaged) {
          const mx = r.x + r.w / 2, my = r.y + r.h / 2;
          out += `<text x="${mx}" y="${my + 4}" text-anchor="middle" font-size="13" font-weight="800" fill="#8a1f1f" opacity="0.85" transform="rotate(-18 ${mx} ${my})">MORTGAGED</text>`;
        }
      }
      if (st.houses > 0) {
        // little roofed buildings on the color band
        const house = (hx, hy, s, fill, roof, stroke) =>
          `<path d="M ${hx - s} ${hy - s * 0.1} L ${hx} ${hy - s} L ${hx + s} ${hy - s * 0.1} L ${hx + s} ${hy + s * 0.75} L ${hx - s} ${hy + s * 0.75} Z" fill="${fill}" stroke="${stroke}" stroke-width="1.1"/>` +
          `<path d="M ${hx - s} ${hy - s * 0.1} L ${hx} ${hy - s} L ${hx + s} ${hy - s * 0.1} Z" fill="${roof}"/>`;
        let positions = [];
        if (r.side === 'bottom') { const y = r.y + BAND / 2 + 1; positions = [0, 1, 2, 3].map(k => [r.x + 10 + k * 14, y]); }
        else if (r.side === 'top') { const y = r.y + r.h - BAND / 2 + 1; positions = [0, 1, 2, 3].map(k => [r.x + 10 + k * 14, y]); }
        else if (r.side === 'left') { const x = r.x + r.w - BAND / 2; positions = [0, 1, 2, 3].map(k => [x, r.y + 10 + k * 14]); }
        else { const x = r.x + BAND / 2; positions = [0, 1, 2, 3].map(k => [x, r.y + 10 + k * 14]); }
        if (st.houses === 5) {
          const cx2 = (r.side === 'bottom' || r.side === 'top') ? r.x + r.w / 2 : positions[0][0];
          const cy2 = (r.side === 'left' || r.side === 'right') ? r.y + r.h / 2 : positions[0][1];
          out += house(cx2, cy2 + 1, 9, '#c23434', '#7e1d1d', '#5d1414');
        } else {
          for (let k = 0; k < st.houses; k++) {
            const [hx, hy] = positions[k];
            out += house(hx, hy + 1, 6, '#33a044', '#1d6329', '#14431c');
          }
        }
      }
      g.innerHTML = out;
    }
  }

  /* ================= TOKENS ================= */
  function tokenPos(pid) {
    const p = game.players[pid];
    if (p.bankrupt) return null;
    const r = spaceRect(p.pos);
    // stack offsets for multiple tokens on one space
    const here = game.players.filter(q => !q.bankrupt && q.pos === p.pos).map(q => q.id);
    const slot = here.indexOf(pid);
    const n = here.length;
    let ox = 0, oy = 0;
    if (n > 1) {
      const grid = [[-0.55, -0.55], [0.55, -0.55], [-0.55, 0.55], [0.55, 0.55]];
      [ox, oy] = grid[slot % 4].map(v => v * 16);
    }
    // jailed tokens sit in the cell; visitors on the edge
    if (p.pos === 10) {
      if (p.inJail) { return pct(r.x + 47 + ox * 0.6, r.y + 47 + oy * 0.6); }
      return pct(r.x + 24 + ox * 0.5, r.y + r.h - 24 + oy * 0.5);
    }
    return pct(r.x + r.w / 2 + ox, r.y + r.h / 2 + oy);
  }
  function pct(x, y) { return { left: ((x - VB_MIN) / VB_SIZE * 100) + '%', top: ((y - VB_MIN) / VB_SIZE * 100) + '%' }; }

  function renderTokens(animatePid) {
    const layer = $('tokens-layer');
    for (const p of game.players) {
      let el = layer.querySelector(`[data-token="${p.id}"]`);
      if (p.bankrupt) { if (el) el.remove(); continue; }
      if (!el) {
        el = document.createElement('div');
        el.className = 'token-chip';
        el.dataset.token = p.id;
        el.style.borderColor = PLAYER_COLORS[p.id];
        el.style.setProperty('--tc', PLAYER_COLORS[p.id]);
        el.textContent = TOKEN_EMOJI[p.token];
        layer.appendChild(el);
      }
      el.classList.toggle('jailed', p.inJail);
      el.classList.toggle('current', p.id === game.turn && game.phase !== 'over');
      const pos = tokenPos(p.id);
      el.style.left = `calc(${pos.left} - 2.2%)`;
      el.style.top = `calc(${pos.top} - 2.2%)`;
      if (animatePid === p.id) {
        el.classList.remove('hop'); void el.offsetWidth; el.classList.add('hop');
      }
    }
  }

  /** Floating +$ / -$ text above a player's token. */
  function floatMoney(pid, amount, atPanel) {
    const p = game.players[pid];
    if (!p || p.bankrupt) return;
    const el = document.createElement('div');
    el.className = 'float-money ' + (amount >= 0 ? 'gain' : 'loss');
    el.textContent = (amount >= 0 ? '+' : '−') + '$' + Math.abs(amount).toLocaleString();
    const pos = tokenPos(pid);
    if (!pos) return;
    el.style.left = pos.left;
    el.style.top = pos.top;
    $('tokens-layer').appendChild(el);
    setTimeout(() => el.remove(), 1400);
  }

  /** Celebration confetti overlay. */
  function confetti() {
    const c = document.createElement('canvas');
    c.className = 'confetti';
    c.width = innerWidth; c.height = innerHeight;
    document.body.appendChild(c);
    const ctx = c.getContext('2d');
    const colors = ['#e8c34a', '#d64545', '#3f7fd6', '#3faf5f', '#f3ecd9', '#c98f1f'];
    const bits = Array.from({ length: 160 }, () => ({
      x: Math.random() * c.width, y: -20 - Math.random() * c.height * 0.5,
      w: 6 + Math.random() * 7, h: 8 + Math.random() * 9,
      vy: 2.2 + Math.random() * 3.4, vx: -1.4 + Math.random() * 2.8,
      rot: Math.random() * Math.PI, vr: -0.14 + Math.random() * 0.28,
      color: colors[Math.floor(Math.random() * colors.length)],
    }));
    const t0 = performance.now();
    (function frame(t) {
      ctx.clearRect(0, 0, c.width, c.height);
      for (const b of bits) {
        b.x += b.vx; b.y += b.vy; b.rot += b.vr;
        ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.rot);
        ctx.fillStyle = b.color; ctx.fillRect(-b.w / 2, -b.h / 2, b.w, b.h);
        ctx.restore();
      }
      if (t - t0 < 4200) requestAnimationFrame(frame);
      else c.remove();
    })(t0);
  }

  /** Animate one player token stepping from -> to. */
  async function animateSteps(pid, from, to) {
    const p = game.players[pid];
    const realPos = p.pos;
    let cur = from;
    while (cur !== to) {
      cur = (cur + 1) % 40;
      p.pos = cur; // temporarily for tokenPos
      renderTokens(pid);
      SFX.step();
      await sleep(155);
    }
    p.pos = realPos;
    renderTokens();
  }

  /* ================= DICE ================= */
  const PIP_MAP = {
    1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8],
  };
  function setDie(el, val) {
    el.innerHTML = '';
    for (let i = 0; i < 9; i++) {
      const pip = document.createElement('div');
      pip.className = 'pip' + (PIP_MAP[val].includes(i) ? ' on' : '');
      el.appendChild(pip);
    }
  }
  async function animateDice(d1, d2) {
    const tray = $('dice-tray');
    tray.classList.remove('hidden');
    const e1 = $('die1'), e2 = $('die2');
    e1.classList.add('rolling'); e2.classList.add('rolling');
    SFX.dice();
    const t0 = performance.now();
    while (performance.now() - t0 < 550 / SPEED) {
      setDie(e1, 1 + Math.floor(Math.random() * 6));
      setDie(e2, 1 + Math.floor(Math.random() * 6));
      await sleep(70);
    }
    e1.classList.remove('rolling'); e2.classList.remove('rolling');
    setDie(e1, d1); setDie(e2, d2);
    // floating roll total
    const sum = document.createElement('div');
    sum.className = 'dice-sum' + (d1 === d2 ? ' doubles' : '');
    sum.textContent = d1 === d2 ? `${d1 + d2} — doubles!` : d1 + d2;
    $('board-wrap').appendChild(sum);
    setTimeout(() => sum.remove(), 1300 / SPEED);
    await sleep(350);
  }

  /* ================= EVENT PROCESSING ================= */
  let SPEED = 1; // 1 = normal, 2.5 = fast
  function sleep(ms) { return new Promise(r => setTimeout(r, ms / SPEED)); }

  function onEvent(ev) { eventQueue.push(ev); }

  const prevCash = {};
  async function processQueue() {
    if (animating) return;
    animating = true;
    while (eventQueue.length) {
      const ev = eventQueue.shift();
      appendLog(ev);
      switch (ev.type) {
        case 'roll':
          await animateDice(ev.dice[0], ev.dice[1]);
          break;
        case 'move':
          if (ev.teleport || ev.steps === undefined) {
            renderTokens(ev.player);
            await sleep(420);
          } else {
            await animateSteps(ev.player, ev.from, ev.to);
          }
          break;
        case 'card':
          SFX.card();
          await showCenterFlash(ev);
          break;
        case 'buy': case 'build': SFX.buy(); renderAll(); await sleep(200); break;
        case 'rent':
          SFX.pay();
          if (ev.player !== undefined && ev.amount) {
            floatMoney(ev.player, -ev.amount);
            if (ev.owner !== undefined) setTimeout(() => floatMoney(ev.owner, ev.amount, true), 260 / SPEED);
          }
          renderAll(); await sleep(350); break;
        case 'tax': case 'debt':
          SFX.pay();
          if (ev.player !== undefined && ev.amount) floatMoney(ev.player, -ev.amount);
          renderAll(); await sleep(300); break;
        case 'go':
          SFX.cash();
          if (ev.player !== undefined && ev.amount) floatMoney(ev.player, ev.amount);
          renderAll(); await sleep(200); break;
        case 'jail': SFX.jail(); renderTokens(); await sleep(300); break;
        case 'bankrupt': SFX.bankrupt(); renderAll(); await sleep(600); break;
        case 'win': SFX.win(); break;
        case 'turn':
          renderAll();
          if (ev.player !== undefined && game.phase !== 'over') await showTurnToast(ev.player);
          await sleep(120);
          break;
        default: break;
      }
    }
    animating = false;
    renderAll();
    autosave();
    afterAction();
  }

  function showTurnToast(pid) {
    return new Promise(res => {
      const p = game.players[pid];
      if (!p || p.bankrupt) return res();
      const t = $('turn-toast');
      t.innerHTML = `<span class="tt-token" style="border-color:${PLAYER_COLORS[pid]}">${TOKEN_EMOJI[p.token]}</span> ${esc(p.name)}'s turn`;
      t.style.setProperty('--pc', PLAYER_COLORS[pid]);
      t.classList.remove('hidden');
      t.classList.remove('show'); void t.offsetWidth; t.classList.add('show');
      setTimeout(() => { t.classList.add('hidden'); res(); }, 950 / SPEED);
    });
  }

  function cardIcon(action) {
    switch (action.kind) {
      case 'goto': return action.space === 5 ? '🚂' : action.space === 0 ? '🏁' : '📍';
      case 'gotoNearest': return action.target === 'rail' ? '🚂' : '💡';
      case 'money': return action.amount >= 0 ? '💰' : '💸';
      case 'moneyEach': return action.amount >= 0 ? '🎂' : '💼';
      case 'repairs': return '🔨';
      case 'goojf': return '🎟️';
      case 'jail': return '⛓️';
      case 'back3': return '↩️';
      default: return '🃏';
    }
  }

  function showCenterFlash(ev) {
    return new Promise(res => {
      const isChance = ev.deck === 'chance';
      const deckLabel = isChance ? 'CHANCE' : 'COMMUNITY CHEST';
      const cards = isChance ? D.CHANCE_CARDS : D.CHEST_CARDS;
      const card = cards[ev.cardIndex];
      const cardText = card ? card.text : (ev.text.split('“')[1]?.replace('”', '') || ev.text);
      const icon = card ? cardIcon(card.action) : '🃏';
      const overlay = document.createElement('div');
      overlay.className = 'card-overlay';
      overlay.style.setProperty('--rot', ((Math.random() * 5) - 2.5).toFixed(1) + 'deg');
      overlay.style.setProperty('--spd', (1 / SPEED));
      overlay.innerHTML = `
        <div class="card3d ${isChance ? 'chance' : 'chest'}">
          <div class="card-face card-back">
            <div class="cb-frame"><div class="cb-icon">${isChance ? '❓' : '🗃️'}</div><div class="cb-label">${deckLabel}</div></div>
          </div>
          <div class="card-face card-front">
            <div class="cfr-head">${deckLabel}</div>
            <div class="cfr-icon">${icon}</div>
            <div class="cfr-text">${esc(cardText)}</div>
          </div>
        </div>`;
      $('board-wrap').appendChild(overlay);
      const total = 3000 / SPEED;
      setTimeout(() => overlay.classList.add('leaving'), total - 320 / SPEED);
      setTimeout(() => { overlay.remove(); res(); }, total);
    });
  }

  const LOG_ICONS = {
    roll: '🎲', buy: '🏷️', rent: '💸', tax: '🧾', go: '💵', card: '🃏',
    jail: '⛓️', auction: '🔨', trade: '🤝', build: '🏗️', mortgage: '🏦',
    debt: '⚠️', offer: '🏘️', pay: '💰',
  };
  function appendLog(ev) {
    const log = $('log');
    const div = document.createElement('div');
    div.className = 'log-' + ev.type;
    const icon = LOG_ICONS[ev.type];
    div.textContent = icon ? `${icon} ${ev.text}` : ev.text;
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
  }

  /* ================= ACTION WRAPPER ================= */
  function perform(fn) {
    try { fn(); }
    catch (e) { console.error(e); appendLog({ type: 'info', text: '⚠ ' + e.message }); }
    processQueue();
  }

  /* ================= RENDER ================= */
  function money(n) { return '$' + n.toLocaleString(); }

  function renderPlayers() {
    const host = $('players-panel');
    host.innerHTML = '';
    for (const p of game.players) {
      const card = document.createElement('div');
      card.className = 'player-card' + (p.id === game.turn && !p.bankrupt && game.phase !== 'over' ? ' active' : '') + (p.bankrupt ? ' bankrupt' : '');
      card.style.borderLeftColor = PLAYER_COLORS[p.id];
      const groupOrder = ['brown', 'lightblue', 'pink', 'orange', 'red', 'yellow', 'green', 'darkblue'];
      const owned = game.ownedBy(p.id).sort((a, b) => {
        const ga = game.space(a).group, gb = game.space(b).group;
        const ra = ga ? groupOrder.indexOf(ga) : (game.space(a).type === 'rail' ? 8 : 9);
        const rb = gb ? groupOrder.indexOf(gb) : (game.space(b).type === 'rail' ? 8 : 9);
        return ra - rb || a - b;
      });
      const chips = owned.map(i => {
        const sp = game.space(i), st = game.props[i];
        const color = sp.group ? D.GROUPS[sp.group].color : sp.type === 'rail' ? '#444' : '#7a7a94';
        const fullSet = sp.group && game.ownsFullGroup(p.id, sp.group);
        const h = st.houses === 5 ? '<span class="hcount hotel">H</span>' : st.houses > 0 ? `<span class="hcount">${st.houses}</span>` : '';
        return `<div class="prop-chip${st.mortgaged ? ' mortgaged' : ''}${fullSet ? ' fullset' : ''}" style="background:${color}" title="${esc(sp.name)}${st.mortgaged ? ' (mortgaged)' : ''}${fullSet ? ' — full set!' : ''}" data-deed="${i}">${h}</div>`;
      }).join('');
      const extras = [];
      if (!p.bankrupt) extras.push(`net worth ${money(game.netWorth(p.id))}`);
      if (p.inJail) extras.push('⛓️ In jail');
      if (p.jailCards.length) extras.push(`🎟️ ${p.jailCards.length} jail card${p.jailCards.length > 1 ? 's' : ''}`);
      card.innerHTML = `
        <div class="pc-top">
          <span class="pc-token" style="border-color:${PLAYER_COLORS[p.id]}">${TOKEN_EMOJI[p.token]}</span>
          <span class="pc-name">${esc(p.name)}</span>
          <span class="pc-tag">${p.bankrupt ? 'BANKRUPT' : p.isAI ? 'CPU' : 'HUMAN'}</span>
          <span class="pc-cash" data-cash="${p.id}">${money(p.cash)}</span>
        </div>
        <div class="pc-props">${chips}</div>
        ${extras.length ? `<div class="pc-extras">${extras.join(' · ')}</div>` : ''}
      `;
      host.appendChild(card);
      // cash flash
      if (prevCash[p.id] !== undefined && prevCash[p.id] !== p.cash) {
        const el = card.querySelector('.pc-cash');
        el.classList.add(p.cash > prevCash[p.id] ? 'flash-up' : 'flash-down');
      }
      prevCash[p.id] = p.cash;
    }
    host.querySelectorAll('[data-deed]').forEach(el =>
      el.addEventListener('click', () => showDeed(+el.dataset.deed)));
  }

  function renderActions() {
    const bar = $('action-bar');
    bar.innerHTML = '';
    if (!game || game.phase === 'over') return;
    const pd = game.pending;
    const actorId = pd
      ? (pd.type === 'auction' ? pd.turnOf : pd.type === 'trade' ? pd.to : pd.player)
      : game.turn;
    const actor = game.players[actorId];

    if (actor.isAI) {
      bar.innerHTML = `<span class="turn-hint">🤖 ${esc(actor.name)} is thinking…</span>`;
      return;
    }
    if (animating) return;
    const legal = game.legal(actorId);
    const add = (label, cls, fn, disabled) => {
      const b = document.createElement('button');
      b.className = 'btn ' + cls;
      b.innerHTML = label;
      b.disabled = !!disabled;
      // While dice or tokens are animating, these buttons still show the
      // previous state; a second tap (a double-click) would act on the new
      // state instead, e.g. "Roll" after the roll already happened. The dice
      // tray and the keyboard shortcut ignore input while animating too.
      b.addEventListener('click', () => { if (animating) return; SFX.click(); fn(); });
      bar.appendChild(b);
    };
    const hint = (t) => { const s = document.createElement('span'); s.className = 'turn-hint'; s.textContent = t; bar.appendChild(s); };

    if (pd && pd.type === 'buy' && pd.player === actorId) {
      const sp = game.space(pd.space);
      hint(`${actor.name}:`);
      add(`Buy ${esc(sp.name)} — ${money(sp.price)}`, 'btn-primary', () => perform(() => game.buy()), !legal.buy);
      add('Send to auction', 'btn-ghost', () => perform(() => game.declineBuy()));
      return;
    }
    if (pd && pd.type === 'auction') { showAuctionModal(); return; }
    if (pd && pd.type === 'trade' && pd.to === actorId) { showTradeRespondModal(); return; }
    if (pd && pd.type === 'debt' && pd.player === actorId) {
      hint(`${actor.name} owes ${money(pd.amount)}:`);
      add(`Pay ${money(pd.amount)}`, 'btn-primary', () => perform(() => game.payDebt(actorId)), !legal.payDebt);
      add('Manage assets', 'btn-ghost', () => showManageModal(actorId));
      add('Offer trade', 'btn-ghost', () => showTradeBuilderModal(actorId));
      add('Declare bankruptcy', 'btn-danger', () => confirmBankruptcy(actorId));
      return;
    }

    hint(`${actor.name}:`);
    if (legal.roll) {
      if (actor.inJail) {
        add('🎲 Roll for doubles', 'btn-primary', () => perform(() => game.roll()));
        add(`Pay ${money(50)} fine`, 'btn-ghost', () => perform(() => game.payJailFine()), !legal.payJail);
        add('🎟️ Use jail card', 'btn-ghost', () => perform(() => game.useJailCard()), !legal.useJailCard);
      } else {
        add('🎲 Roll Dice', 'btn-primary', () => perform(() => game.roll()));
      }
    }
    if (legal.endTurn) add('End Turn ➤', 'btn-primary', () => perform(() => game.endTurn()));
    if (legal.manage) add('🏠 Manage', 'btn-ghost', () => showManageModal(actorId));
    if (legal.trade) add('🤝 Trade', 'btn-ghost', () => showTradeBuilderModal(actorId));
  }

  function renderAll() {
    renderPlayers();
    refreshBoardDecor();
    renderTokens();
    renderActions();
    const badge = $('pot-badge');
    if (game && game.rules.freeParkingPot) {
      badge.classList.remove('hidden');
      badge.innerHTML = `🅿️ Jackpot <b>${money(game.pot)}</b>`;
    } else badge.classList.add('hidden');
    const tray = $('dice-tray');
    const rollable = canClickRoll();
    tray.classList.toggle('can-roll', rollable);
    tray.title = rollable ? 'Roll the dice' : '';
  }

  /* ================= MODALS ================= */
  function openModal(html) { $('modal').innerHTML = html; $('modal-backdrop').classList.remove('hidden'); }
  function closeModal() { $('modal-backdrop').classList.add('hidden'); }

  function showDeed(space) {
    const sp = game.space(space);
    if (!sp.price) return;
    const st = game.props[space];
    const owner = st.owner !== null ? game.players[st.owner].name : 'Bank (unowned)';
    let body = '';
    const bandColor = sp.group ? D.GROUPS[sp.group].color : sp.type === 'rail' ? '#333' : '#5b7a94';
    if (sp.type === 'prop') {
      const hc = D.GROUPS[sp.group].houseCost;
      body = `
        <div class="deed-row"><span>Rent</span><b>$${sp.rent[0]}</b></div>
        <div class="deed-row"><span>— with full colour set</span><b>$${sp.rent[0] * 2}</b></div>
        <div class="deed-row"><span>With 1 house</span><b>$${sp.rent[1]}</b></div>
        <div class="deed-row"><span>With 2 houses</span><b>$${sp.rent[2]}</b></div>
        <div class="deed-row"><span>With 3 houses</span><b>$${sp.rent[3]}</b></div>
        <div class="deed-row"><span>With 4 houses</span><b>$${sp.rent[4]}</b></div>
        <div class="deed-row"><span>With hotel</span><b>$${sp.rent[5]}</b></div>
        <div class="deed-row total"><span>House cost</span><b>$${hc}</b></div>
        <div class="deed-row"><span>Mortgage value</span><b>$${sp.price / 2}</b></div>`;
    } else if (sp.type === 'rail') {
      body = `
        <div class="deed-row"><span>Rent (1 station)</span><b>$25</b></div>
        <div class="deed-row"><span>2 stations</span><b>$50</b></div>
        <div class="deed-row"><span>3 stations</span><b>$100</b></div>
        <div class="deed-row"><span>4 stations</span><b>$200</b></div>
        <div class="deed-row total"><span>Mortgage value</span><b>$${sp.price / 2}</b></div>`;
    } else {
      body = `
        <div class="deed-row"><span>One utility owned</span><b>4 × dice roll</b></div>
        <div class="deed-row"><span>Both utilities owned</span><b>10 × dice roll</b></div>
        <div class="deed-row total"><span>Mortgage value</span><b>$${sp.price / 2}</b></div>`;
    }
    openModal(`
      <div class="deed">
        <div class="deed-band" style="background:${bandColor}">
          <div class="deed-sub">Title Deed</div>
          <div class="deed-title">${esc(sp.name)}</div>
        </div>
        <div class="deed-body">
          ${body}
          <div class="deed-note">Owner: ${esc(owner)}${st.mortgaged ? ' · MORTGAGED' : ''}${st.houses ? ' · ' + (st.houses === 5 ? 'Hotel' : st.houses + ' house(s)') : ''}</div>
        </div>
      </div>
      <div class="modal-buttons"><button class="btn btn-ghost" style="flex:1" onclick="LG_UI.closeModal()">Close</button></div>
    `);
  }

  /* ---- auction ---- */
  function showAuctionModal() {
    const pd = game.pending;
    if (!pd || pd.type !== 'auction') { closeModal(); return; }
    const sp = game.space(pd.space);
    const turnP = game.players[pd.turnOf];
    const isHuman = !turnP.isAI;
    const bidders = game.alive().map(p => {
      const cls = !pd.active.includes(p.id) ? 'out' : (p.id === pd.turnOf ? 'turn' : '');
      return `<span class="bidder-pill ${cls}">${TOKEN_EMOJI[p.token]} ${esc(p.name)}${pd.highBidder === p.id ? ' 👑' : ''}</span>`;
    }).join('');
    const incs = [1, 10, 25, 100].filter(inc => turnP.cash >= pd.currentBid + inc);
    openModal(`
      <h2>🔨 Auction — ${esc(sp.name)}</h2>
      <div class="sub">List price ${money(sp.price)} · every player may bid · highest bid wins</div>
      <div class="auction-status">
        <div class="auction-bid">${money(pd.currentBid)}</div>
        <div class="auction-holder">${pd.highBidder !== null ? 'held by ' + esc(game.players[pd.highBidder].name) : 'no bids yet'}</div>
      </div>
      <div class="bidder-list">${bidders}</div>
      ${isHuman ? `
        <div class="sub" style="margin-top:10px">${esc(turnP.name)} — you have ${money(turnP.cash)}:</div>
        <div class="bid-buttons">
          ${incs.map(inc => `<button class="btn btn-primary" style="flex:0" data-bid="${pd.currentBid + inc}">+${inc} → ${money(pd.currentBid + inc)}</button>`).join('')}
          <button class="btn btn-danger" data-pass="1">Pass</button>
        </div>
        <div class="bid-custom-row">
          <input type="number" id="bid-custom" min="${pd.currentBid + 1}" max="${turnP.cash}" step="1" placeholder="Custom amount">
          <button class="btn btn-ghost" id="bid-custom-btn">Bid exactly</button>
        </div>` : `<div class="sub">🤖 ${esc(turnP.name)} is deciding…</div>`}
    `);
    if (isHuman) {
      $('modal').querySelectorAll('[data-bid]').forEach(b =>
        b.addEventListener('click', () => { SFX.click(); perform(() => game.bid(pd.turnOf, +b.dataset.bid)); }));
      $('modal').querySelector('[data-pass]').addEventListener('click', () => { SFX.click(); perform(() => game.passBid(pd.turnOf)); });
      const doCustom = () => {
        const v = Math.floor(+$('bid-custom').value);
        if (!v || v <= pd.currentBid || v > turnP.cash) { $('bid-custom').classList.add('shake'); setTimeout(() => $('bid-custom') && $('bid-custom').classList.remove('shake'), 400); return; }
        SFX.click();
        perform(() => game.bid(pd.turnOf, v));
      };
      $('bid-custom-btn').addEventListener('click', doCustom);
      $('bid-custom').addEventListener('keydown', e => { if (e.key === 'Enter') doCustom(); e.stopPropagation(); });
    }
  }

  /* ---- trade ---- */
  function showTradeBuilderModal(pid, opts = {}) {
    const others = game.alive().filter(p => p.id !== pid);
    if (!others.length) return;
    const me = game.players[pid];
    let partnerId = opts.lockPartner !== undefined ? opts.lockPartner : others[0].id;
    const pre = opts.prefill || {};

    function render() {
      const partner = game.players[partnerId];
      const myProps = game.ownedBy(pid).filter(i => game.canTradeProp(pid, i));
      const theirProps = game.ownedBy(partnerId).filter(i => game.canTradeProp(partnerId, i));
      const propRow = (i, name, checked) => {
        const sp = game.space(i), st = game.props[i];
        const color = sp.group ? D.GROUPS[sp.group].color : sp.type === 'rail' ? '#444' : '#7a7a94';
        return `<label class="titem"><input type="checkbox" name="${name}" value="${i}" ${checked ? 'checked' : ''}>
          <span class="mini-chip" style="background:${color}"></span>${esc(sp.name)}${st.mortgaged ? ' <i>(mtg)</i>' : ''}</label>`;
      };
      openModal(`
        <h2>${opts.counter ? '✏️ Counter-Offer' : '🤝 Propose a Trade'}</h2>
        <div class="sub">${esc(me.name)} trades with
          ${opts.lockPartner !== undefined
            ? `<b>${esc(partner.name)}${partner.isAI ? ' 🤖' : ''}</b>`
            : `<select id="trade-partner" style="background:#141a16;color:#ece7da;border:1px solid #39443b;border-radius:6px;padding:4px 8px;font-family:inherit">
                ${others.map(p => `<option value="${p.id}" ${p.id === partnerId ? 'selected' : ''}>${esc(p.name)}${p.isAI ? ' 🤖' : ''}</option>`).join('')}
              </select>`}
        </div>
        <div class="trade-grid">
          <div class="trade-side">
            <h3>You give</h3>
            ${myProps.map(i => propRow(i, 'give', (pre.giveProps || []).includes(i))).join('') || '<div class="sub">no tradeable properties</div>'}
            ${me.jailCards.length ? `<label class="titem"><input type="checkbox" name="givecard" ${pre.giveCards ? 'checked' : ''}>🎟️ Get Out of Jail card</label>` : ''}
            <input type="number" id="give-cash" min="0" max="${me.cash}" value="${pre.giveCash || 0}" step="10" title="Cash you give"> <div class="sub">cash (max ${money(me.cash)})</div>
          </div>
          <div class="trade-side">
            <h3>You receive</h3>
            ${theirProps.map(i => propRow(i, 'get', (pre.getProps || []).includes(i))).join('') || '<div class="sub">no tradeable properties</div>'}
            ${partner.jailCards.length ? `<label class="titem"><input type="checkbox" name="getcard" ${pre.getCards ? 'checked' : ''}>🎟️ Get Out of Jail card</label>` : ''}
            <input type="number" id="get-cash" min="0" max="${partner.cash}" value="${pre.getCash || 0}" step="10" title="Cash you receive"> <div class="sub">cash (max ${money(partner.cash)})</div>
          </div>
        </div>
        <div class="modal-buttons">
          <button class="btn btn-primary" id="trade-send" style="flex:1">${opts.counter ? 'Send Counter-Offer' : 'Send Offer'}</button>
          <button class="btn btn-ghost" id="trade-cancel">Cancel</button>
        </div>
      `);
      const partnerSel = $('trade-partner');
      if (partnerSel) partnerSel.addEventListener('change', e => { partnerId = +e.target.value; render(); });
      $('trade-cancel').addEventListener('click', () => {
        closeModal();
        if (opts.onCancel) opts.onCancel();
      });
      $('trade-send').addEventListener('click', () => {
        const gv = [...$('modal').querySelectorAll('input[name=give]:checked')].map(el => +el.value);
        const gt = [...$('modal').querySelectorAll('input[name=get]:checked')].map(el => +el.value);
        const offer = {
          from: pid, to: partnerId,
          giveCash: Math.max(0, Math.min(me.cash, +$('give-cash').value || 0)),
          getCash: Math.max(0, Math.min(game.players[partnerId].cash, +$('get-cash').value || 0)),
          giveProps: gv, getProps: gt,
          giveCards: $('modal').querySelector('input[name=givecard]:checked') ? 1 : 0,
          getCards: $('modal').querySelector('input[name=getcard]:checked') ? 1 : 0,
        };
        if (!offer.giveCash && !offer.getCash && !gv.length && !gt.length && !offer.giveCards && !offer.getCards) return;
        closeModal();
        SFX.click();
        perform(() => {
          if (opts.beforePropose) opts.beforePropose();
          game.proposeTrade(offer);
        });
      });
    }
    render();
  }

  function describeOffer(pd) {
    const from = game.players[pd.from], to = game.players[pd.to];
    const side = (cash, props, cards) => {
      const parts = [];
      if (cash) parts.push(money(cash));
      for (const s of props) parts.push(esc(game.space(s).name) + (game.props[s].mortgaged ? ' (mortgaged)' : ''));
      if (cards) parts.push(`${cards} jail card${cards > 1 ? 's' : ''}`);
      return parts.length ? parts.join(', ') : 'nothing';
    };
    return `<div class="trade-grid">
      <div class="trade-side"><h3>${esc(from.name)} gives</h3><div>${side(pd.giveCash, pd.giveProps, pd.giveCards)}</div></div>
      <div class="trade-side"><h3>${esc(to.name)} gives</h3><div>${side(pd.getCash, pd.getProps, pd.getCards)}</div></div>
    </div>`;
  }

  function showTradeRespondModal() {
    const pd = game.pending;
    if (!pd || pd.type !== 'trade') { closeModal(); return; }
    const to = game.players[pd.to];
    openModal(`
      <h2>📜 ${pd._counter ? 'Counter-Offer' : 'Trade Offer'} for ${esc(to.name)}</h2>
      <div class="sub">${esc(game.players[pd.from].name)} proposes:</div>
      ${describeOffer(pd)}
      <div class="modal-buttons">
        <button class="btn btn-primary" id="trade-accept" style="flex:1">Accept</button>
        <button class="btn btn-ghost" id="trade-counter" style="flex:1">✏️ Counter</button>
        <button class="btn btn-danger" id="trade-decline" style="flex:1">Decline</button>
      </div>
    `);
    $('trade-accept').addEventListener('click', () => { closeModal(); SFX.click(); perform(() => game.respondTrade(true)); });
    $('trade-decline').addEventListener('click', () => { closeModal(); SFX.click(); AI.noteDeclined(game, pd); perform(() => game.respondTrade(false)); });
    $('trade-counter').addEventListener('click', () => {
      SFX.click();
      // build a reversed, editable version of the incoming offer; the original
      // is declined only when the counter is actually sent
      showTradeBuilderModal(pd.to, {
        counter: true,
        lockPartner: pd.from,
        prefill: {
          giveProps: [...pd.getProps], getProps: [...pd.giveProps],
          giveCash: pd.getCash || 0, getCash: pd.giveCash || 0,
          giveCards: pd.getCards || 0, getCards: pd.giveCards || 0,
        },
        beforePropose: () => { AI.noteDeclined(game, pd); game.respondTrade(false); },
        onCancel: () => showTradeRespondModal(),
      });
    });
  }

  /* ---- manage ---- */
  function showManageModal(pid) {
    const p = game.players[pid];
    const owned = game.ownedBy(pid).sort((a, b) => a - b);
    function render() {
      const rows = owned.map(i => {
        const sp = game.space(i), st = game.props[i];
        const color = sp.group ? D.GROUPS[sp.group].color : sp.type === 'rail' ? '#444' : '#7a7a94';
        const stateBits = [];
        if (st.houses === 5) stateBits.push('<span class="house-icons hotel">🏨 HOTEL</span>');
        else if (st.houses) stateBits.push(`<span class="house-icons">${'▪'.repeat(st.houses)} ${st.houses}h</span>`);
        if (st.mortgaged) stateBits.push('MTG');
        const btns = [];
        if (game.canBuild(pid, i)) btns.push(`<button class="btn btn-primary" data-act="build" data-i="${i}">+ ${st.houses === 4 ? 'Hotel' : 'House'} $${D.GROUPS[sp.group].houseCost}</button>`);
        if (game.canSellBuilding(pid, i)) btns.push(`<button class="btn btn-ghost" data-act="sell" data-i="${i}">Sell $${D.GROUPS[sp.group].houseCost / 2}</button>`);
        if (game.canMortgage(pid, i)) btns.push(`<button class="btn btn-ghost" data-act="mort" data-i="${i}">Mortgage $${sp.price / 2}</button>`);
        if (st.mortgaged && st.owner === pid) btns.push(`<button class="btn btn-ghost" data-act="unmort" data-i="${i}" ${game.canUnmortgage(pid, i) ? '' : 'disabled'}>Unmortgage $${game.unmortgageCost(i)}</button>`);
        return `<div class="manage-row">
          <span class="mini-chip" style="background:${color}"></span>
          <span class="mr-name">${esc(sp.name)}</span>
          <span class="mr-state">${stateBits.join(' ')}</span>
          ${btns.join('')}
        </div>`;
      }).join('') || '<div class="sub">You own no properties yet.</div>';
      openModal(`
        <h2>🏠 ${esc(p.name)} — Properties</h2>
        <div class="sub">Cash ${money(p.cash)} · Bank supply: ${game.housesLeft} houses, ${game.hotelsLeft} hotels</div>
        <div class="manage-list">${rows}</div>
        <div class="modal-buttons"><button class="btn btn-primary" style="flex:1" id="manage-done">Done</button></div>
      `);
      $('modal').querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', () => {
        const i = +b.dataset.i;
        SFX.click();
        try {
          if (b.dataset.act === 'build') game.build(pid, i);
          if (b.dataset.act === 'sell') game.sellBuilding(pid, i);
          if (b.dataset.act === 'mort') game.mortgage(pid, i);
          if (b.dataset.act === 'unmort') game.unmortgage(pid, i);
        } catch (e) { appendLog({ type: 'info', text: '⚠ ' + e.message }); }
        eventQueue.length = 0; // manage events don't need animation
        drainLogOnly();
        renderAll();
        autosave();
        render();
      }));
      $('manage-done').addEventListener('click', () => { closeModal(); renderAll(); afterAction(); });
    }
    render();
  }

  function drainLogOnly() {
    while (eventQueue.length) appendLog(eventQueue.shift());
  }

  function confirmBankruptcy(pid) {
    const p = game.players[pid];
    openModal(`
      <h2>💥 Declare Bankruptcy?</h2>
      <div class="sub">${esc(p.name)}, you cannot cover your debt of ${money(game.pending.amount)}.
      All your assets will go to ${game.pending.creditor != null ? esc(game.players[game.pending.creditor].name) : 'the bank (properties will be auctioned)'} and you are out of the game.</div>
      <div class="modal-buttons">
        <button class="btn btn-danger" id="bk-yes" style="flex:1">Yes, I'm bankrupt</button>
        <button class="btn btn-ghost" id="bk-no" style="flex:1">Not yet</button>
      </div>
    `);
    $('bk-yes').addEventListener('click', () => { closeModal(); perform(() => game.declareBankruptcy(pid)); });
    $('bk-no').addEventListener('click', closeModal);
  }

  function showWinModal() {
    const w = game.players[game.winner];
    confetti();
    openModal(`
      <div class="win-banner">
        <div class="trophy">🏆</div>
        <h2>${esc(w.name)} wins!</h2>
        <div class="sub">After ${game.turnCount} turns, ${esc(w.name)} owns Atlantic City.</div>
      </div>
      <div class="modal-buttons">
        <button class="btn btn-primary" style="flex:1" onclick="location.reload()">Play Again</button>
      </div>
    `);
  }

  /* ================= AI DRIVER ================= */
  function afterAction() {
    if (!game) return;
    if (game.phase === 'over') { renderAll(); showWinModal(); return; }
    const pd = game.pending;
    // keep auction modal in sync
    if (pd && pd.type === 'auction') showAuctionModal();
    else if (!pd && $('modal').querySelector('.auction-status')) closeModal();

    const actorId = pd
      ? (pd.type === 'auction' ? pd.turnOf : pd.type === 'trade' ? pd.to : pd.player)
      : game.turn;
    const actor = game.players[actorId];
    if (actor.isAI && !animating) {
      clearTimeout(aiTimer);
      const delay = (pd && pd.type === 'auction' ? 650 : 780) / SPEED;
      aiTimer = setTimeout(() => {
        if (animating || game.phase === 'over') return;
        perform(() => { AI.decide(game, actorId); });
      }, delay);
    }
  }

  /* ================= KEYBOARD ================= */
  document.addEventListener('keydown', (e) => {
    if (!game || game.phase === 'over' || animating) return;
    if (e.key === ' ' || e.key === 'Enter') {
      if (!$('modal-backdrop').classList.contains('hidden')) return;
      const primary = $('action-bar').querySelector('.btn-primary:not(:disabled)');
      if (primary) { e.preventDefault(); primary.click(); }
    }
    if (e.key === 'Escape' && !$('modal-backdrop').classList.contains('hidden')) {
      // only close closeable modals (deed/manage/trade builder — not auctions or trade responses)
      const pd = game.pending;
      if (!pd || pd.type === 'buy' || pd.type === 'debt') { closeModal(); renderActions(); }
    }
  });

  function canClickRoll() {
    if (!game || animating || game.phase !== 'preroll' || game.pending) return false;
    const p = game.cur();
    return !p.isAI && !p.bankrupt;
  }
  $('dice-tray').addEventListener('click', () => {
    if (!canClickRoll()) return;
    SFX.click();
    perform(() => game.roll());
  });

  $('mute-btn').addEventListener('click', () => {
    SFX.setMuted(!SFX.isMuted());
    $('mute-btn').textContent = SFX.isMuted() ? '🔇' : '🔊';
  });
  $('speed-btn').addEventListener('click', () => {
    SPEED = SPEED === 1 ? 2.5 : 1;
    $('speed-btn').textContent = SPEED === 1 ? '🐢' : '🐇';
    $('speed-btn').title = SPEED === 1 ? 'Normal speed (click for fast)' : 'Fast mode (click for normal)';
  });

  /* ================= START ================= */
  function enterGameScreen() {
    $('setup-screen').classList.add('hidden');
    $('game-screen').classList.remove('hidden');
    buildBoard();
    setDie($('die1'), 6); setDie($('die2'), 1);
    $('dice-tray').classList.remove('hidden');
  }

  function startGame(spec, rules) {
    game = new Game(spec, { onEvent, rules });
    enterGameScreen();
    appendLog({ type: 'turn', text: `— ${game.cur().name}'s turn —` });
    renderAll();
    // tokens pop onto GO one by one
    document.querySelectorAll('.token-chip').forEach((el, i) => {
      el.classList.add('drop');
      el.style.animationDelay = (i * 0.13) + 's';
      setTimeout(() => { el.classList.remove('drop'); el.style.animationDelay = ''; }, 1400 + i * 130);
    });
    autosave();
    afterAction();
  }

  renderSetup();
  renderResumeSlot();
  window.LG_UI = {
    closeModal, get game() { return game; }, setSpeed(s) { SPEED = s; }, startGame,
    debugDraw(deck) { perform(() => game._drawCard(game.turn, deck)); },
  };
})();
