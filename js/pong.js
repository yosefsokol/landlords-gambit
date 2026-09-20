/*
 * Dreidel Pong — a Hanukkah-themed pong game.
 *
 * Same shape as the rest of this project: one IIFE, no build step, no
 * dependencies, no network calls. The court is a canvas; the menorah
 * scoreboards and the overlays are plain DOM.
 *
 * The court is always 960x600 *logical* pixels. On resize the backing store
 * is set to the element's real pixel size and the context scaled to match,
 * so nothing below this line ever has to think about device pixel ratio.
 */
'use strict';
(function () {

/* ============================ CONSTANTS ============================ */

const W = 960, H = 600;
const WALL = 14;                   // top/bottom rail thickness
const PADDLE_W = 18, PADDLE_H = 108, PADDLE_X = 48;
const PADDLE_SPEED = 640;          // px/s for human paddles
const BALL_R = 14;
const SERVE_SPEED = 400;
const MAX_SPEED = 1000;
const SPEEDUP = 1.04, SPEEDUP_FLAT = 10;   // per paddle hit
const MAX_BOUNCE = 1.05;           // radians off the paddle face (~60 degrees)
const NIGHTS = 8;                  // points to win — eight nights of Hanukkah
const SERVE_DELAY = 1.1;           // seconds between a point and the next serve
const GROW_FACTOR = 1.5, GROW_TIME = 7;    // gelt bonus
const SHAMASH_TIME = 2.6;          // shield duration, seconds
const GELT_EVERY = [9, 16];        // seconds between gelt drops
const GELT_LIFE = 12, GELT_R = 17;
const STEP = 1 / 120;              // fixed physics step

const DIFF = {
  easy:   { name: 'Latke',   speed: 330, err: 78, react: 0.34, shamashAt: 0.30 },
  normal: { name: 'Maccabee',speed: 470, err: 38, react: 0.17, shamashAt: 0.55 },
  hard:   { name: 'Judah',   speed: 620, err: 14, react: 0.07, shamashAt: 0.85 },
};

// The four faces of a dreidel: nun, gimel, hey, shin.
const FACES_HE = ['נ', 'ג', 'ה', 'ש'];
const FACES_EN = ['N', 'G', 'H', 'Sh'];

const REDUCED = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const STORE_KEY = 'dreidel-pong-v1';

/* ============================== AUDIO ============================== */
/* WebAudio only — no audio files to ship or cache. */

const Sound = (function () {
  let ctx = null, on = true;
  function ac() {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }
  function tone(freq, dur, type, gain, when, glide) {
    if (!on) return;
    try {
      const a = ac(), t0 = a.currentTime + (when || 0);
      const o = a.createOscillator(), g = a.createGain();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(freq, t0);
      if (glide) o.frequency.exponentialRampToValueAtTime(glide, t0 + dur);
      g.gain.setValueAtTime(gain == null ? 0.07 : gain, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g); g.connect(a.destination);
      o.start(t0); o.stop(t0 + dur + 0.02);
    } catch (e) { /* audio unavailable */ }
  }
  function noise(dur, gain, when) {
    if (!on) return;
    try {
      const a = ac(), t0 = a.currentTime + (when || 0);
      const buf = a.createBuffer(1, Math.ceil(a.sampleRate * dur), a.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
      const s = a.createBufferSource(), g = a.createGain();
      s.buffer = buf; g.gain.value = gain == null ? 0.05 : gain;
      s.connect(g); g.connect(a.destination);
      s.start(t0);
    } catch (e) { /* audio unavailable */ }
  }
  return {
    setOn(v) { on = v; },
    isOn() { return on; },
    unlock() { if (on) try { ac(); } catch (e) { /* ignore */ } },
    paddle(speed) {
      const f = 380 + Math.min(320, speed * 0.32);
      tone(f, 0.06, 'triangle', 0.07);
      tone(f * 1.5, 0.05, 'triangle', 0.04, 0.03);
    },
    wall() { tone(230, 0.05, 'sine', 0.05); },
    serve() { tone(520, 0.12, 'triangle', 0.05, 0, 780); noise(0.14, 0.02); },
    gelt() { [1046, 1318, 1568].forEach((f, i) => tone(f, 0.09, 'triangle', 0.055, i * 0.055)); },
    shield() { tone(392, 0.5, 'sine', 0.05, 0, 784); tone(784, 0.4, 'sine', 0.03, 0.04); },
    save() { tone(880, 0.1, 'square', 0.05); tone(1320, 0.14, 'square', 0.04, 0.06); },
    point() { tone(523, 0.12, 'sine', 0.06); tone(784, 0.18, 'sine', 0.05, 0.1); },
    miss() { tone(200, 0.24, 'sawtooth', 0.05, 0, 120); },
    win() { [587, 698, 880, 1047, 1397].forEach((f, i) => tone(f, 0.34, 'triangle', 0.07, i * 0.15)); },
    click() { tone(700, 0.03, 'triangle', 0.03); },
  };
})();

/* ============================= HELPERS ============================= */

const $ = id => document.getElementById(id);
const clamp = (v, lo, hi) => v < lo ? lo : (v > hi ? hi : v);
const rand = (lo, hi) => lo + Math.random() * (hi - lo);

function loadPrefs() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; }
  catch (e) { return {}; }          // corrupt or blocked storage — use defaults
}
function savePrefs(p) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(p)); } catch (e) { /* ignore */ }
}

const prefs = loadPrefs();
const opts = {
  mode: prefs.mode === 'two' ? 'two' : 'cpu',
  difficulty: DIFF[prefs.difficulty] ? prefs.difficulty : 'normal',
  gelt: prefs.gelt !== false,
  shamash: prefs.shamash !== false,
  sound: prefs.sound !== false,
};
let bestRally = prefs.bestRally || 0;

/* ============================== STATE ============================== */

const canvas = $('court');
const ctx = canvas.getContext('2d');
let scale = 1;                      // logical px -> css px

let game = null;
let paused = false;
let lastFrame = 0, acc = 0;

const keys = Object.create(null);
const pointers = new Map();         // pointerId -> 'left' | 'right'

// Fixed starfield — positions never change, only the twinkle phase.
const stars = [];
for (let i = 0; i < 90; i++) {
  stars.push({ x: Math.random() * W, y: Math.random() * H, r: rand(0.5, 1.7), ph: Math.random() * 6.28 });
}

// Canvas has no font fallback list of its own for missing glyphs on some
// systems, so check once whether Hebrew renders and transliterate if not.
const FACES = (function () {
  try {
    ctx.font = '20px sans-serif';
    const he = ctx.measureText(FACES_HE[0]).width;
    const tofu = ctx.measureText('￿').width;
    return (he > 0 && Math.abs(he - tofu) > 0.5) ? FACES_HE : FACES_EN;
  } catch (e) { return FACES_EN; }
})();

function newPaddle(side, name, cpu) {
  return {
    side, name, cpu,
    x: side === 'left' ? PADDLE_X : W - PADDLE_X,
    y: H / 2, vy: 0, h: PADDLE_H,
    grow: 0, shamash: true, shield: 0,
    score: 0, gelt: 0,
    pointer: null,                  // y target from mouse/touch, or null
    react: 0, err: 0,               // computer opponent only
    flick: Math.random() * 6.28,    // flame flicker phase
  };
}

function newGame() {
  const cpu = opts.mode === 'cpu';
  const g = {
    left: newPaddle('left', cpu ? 'You' : 'Player 1', false),
    right: newPaddle('right', cpu ? DIFF[opts.difficulty].name : 'Player 2', cpu),
    ball: { x: W / 2, y: H / 2, vx: 0, vy: 0, curve: 0, spin: 9, spinAngle: 0, face: 0, trail: [] },
    particles: [],
    gelt: null,
    geltTimer: rand(GELT_EVERY[0], GELT_EVERY[1]),
    phase: 'ready',                 // ready | serve | play | over
    serveTimer: 0,
    serveDir: Math.random() < 0.5 ? -1 : 1,
    rally: 0, longest: 0,
    flash: 0, flashSide: null,
    shake: 0,
    winner: null,
    lastHit: null,
    time: 0,
  };
  return g;
}

/* ============================== INPUT ============================== */

function keyName(e) {
  if (e.key === 'ArrowUp') return 'up';
  if (e.key === 'ArrowDown') return 'down';
  if (e.key === ' ' || e.code === 'Space') return 'space';
  return e.key.length === 1 ? e.key.toLowerCase() : e.key;
}

window.addEventListener('keydown', e => {
  const k = keyName(e);
  if (k === 'up' || k === 'down' || k === 'space') e.preventDefault();
  if (keys[k]) return;              // ignore auto-repeat
  keys[k] = true;
  if (!game || $('game-screen').classList.contains('hidden')) return;
  Sound.unlock();

  if (k === 'space') {
    if (game.phase === 'ready') startServe(game.serveDir);
    else if (game.phase === 'over') startGame();
    else togglePause(false);        // space un-pauses but never pauses
  } else if (k === 'p' || k === 'Escape') {
    if (game.phase === 'play' || game.phase === 'serve') togglePause();
  } else if (k === 'f') {
    useShamash(game.left);
  } else if (k === '/' || k === 'Shift') {
    useShamash(opts.mode === 'cpu' ? game.left : game.right);
  }
});
window.addEventListener('keyup', e => { keys[keyName(e)] = false; });
window.addEventListener('blur', () => {
  for (const k in keys) keys[k] = false;
  pointers.clear();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game && (game.phase === 'play' || game.phase === 'serve')) togglePause(true);
});

function pointerSide(clientX, rect) {
  if (opts.mode === 'cpu') return 'left';
  return (clientX - rect.left) < rect.width / 2 ? 'left' : 'right';
}
function pointerY(clientY, rect) {
  return clamp((clientY - rect.top) / rect.height * H, 0, H);
}
canvas.addEventListener('pointerdown', e => {
  if (!game) return;
  Sound.unlock();
  const rect = canvas.getBoundingClientRect();
  const side = pointerSide(e.clientX, rect);
  pointers.set(e.pointerId, side);
  game[side].pointer = pointerY(e.clientY, rect);
  if (game.phase === 'ready') startServe(game.serveDir);
  else if (game.phase === 'over') startGame();
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', e => {
  if (!game) return;
  const rect = canvas.getBoundingClientRect();
  const side = pointers.get(e.pointerId) ||
    (e.pointerType === 'mouse' ? pointerSide(e.clientX, rect) : null);
  if (!side) return;
  if (e.pointerType === 'mouse' && !pointers.has(e.pointerId) && game[side].cpu) return;
  game[side].pointer = pointerY(e.clientY, rect);
});
['pointerup', 'pointercancel'].forEach(t => canvas.addEventListener(t, e => pointers.delete(e.pointerId)));
canvas.addEventListener('pointerleave', () => {
  // Let the keyboard take over cleanly once the mouse leaves the court.
  if (game && pointers.size === 0) { game.left.pointer = null; game.right.pointer = null; }
});

/* ============================ GAME FLOW ============================ */

function startGame() {
  game = newGame();
  paused = false;
  buildMenorahs();
  updateHUD();
  showOverlay({
    menorah: true,
    title: 'Ready to spin',
    text: opts.mode === 'cpu'
      ? 'W and S move your candle. Press Space — or tap the court — to send the dreidel out.'
      : 'Left: W and S. Right: ↑ and ↓. Press Space to send the dreidel out.',
  });
}

function startServe(dir) {
  const b = game.ball;
  b.x = W / 2; b.y = H / 2;
  b.vx = 0; b.vy = 0; b.curve = 0; b.trail.length = 0;
  game.serveDir = dir;
  game.phase = 'serve';
  game.serveTimer = SERVE_DELAY;
  game.rally = 0;
  hideOverlay();
  updateHUD();
}

function launchBall() {
  const b = game.ball;
  const angle = rand(-0.34, 0.34);
  b.vx = game.serveDir * SERVE_SPEED * Math.cos(angle);
  b.vy = SERVE_SPEED * Math.sin(angle);
  b.spin = rand(8, 14) * (Math.random() < 0.5 ? -1 : 1);
  game.phase = 'play';
  game.lastHit = null;
  primeCpu();
  Sound.serve();
}

function score(winner, loser) {
  winner.score++;
  if (game.rally > game.longest) game.longest = game.rally;
  if (game.rally > bestRally) {
    bestRally = game.rally;
    prefs.bestRally = bestRally;
    savePrefs(prefs);
  }
  game.flash = 1;
  game.flashSide = loser.side;
  game.shake = REDUCED ? 0 : 9;
  burst(loser.side === 'left' ? 6 : W - 6, game.ball.y, 26, '#ffd77a');
  Sound.point();
  Sound.miss();
  updateHUD();

  if (winner.score >= NIGHTS) { endGame(winner); return; }
  // The player who conceded receives the next serve.
  startServe(loser.side === 'left' ? -1 : 1);
}

function endGame(winner) {
  game.phase = 'over';
  game.winner = winner;
  game.ball.vx = game.ball.vy = 0;
  Sound.win();
  updateHUD();
  const beat = winner === game.left && opts.mode === 'cpu';
  showOverlay({
    title: 'Happy Hanukkah, <em>' + escapeHtml(winner.name) + '</em>!',
    text: 'All eight nights are lit — ' + winner.score + '–' + (winner === game.left ? game.right : game.left).score +
      (beat ? '. ' + escapeHtml(game.right.name) + ' never stood a chance.' : '.') +
      ' Longest rally this game: ' + game.longest + '.',
    buttons: [
      { label: 'Play again', primary: true, act: startGame },
      { label: '☰ Menu', act: toMenu },
    ],
  });
}

function togglePause(force) {
  const want = force == null ? !paused : force;
  if (want === paused) return;
  paused = want;
  if (paused) {
    showOverlay({
      title: 'Paused',
      text: 'The oil keeps. Press P or Space when you are ready.',
      buttons: [
        { label: 'Resume', primary: true, act: () => togglePause(false) },
        { label: '☰ Menu', act: toMenu },
      ],
    });
  } else {
    hideOverlay();
  }
  $('pause-btn').textContent = paused ? '▶' : '⏸';
}

function toMenu() {
  paused = false;
  game = null;
  hideOverlay();
  $('game-screen').classList.add('hidden');
  $('menu-screen').classList.remove('hidden');
}

/* ============================== UPDATE ============================== */

function update(dt) {
  game.time += dt;

  if (game.phase === 'serve') {
    game.serveTimer -= dt;
    if (game.serveTimer <= 0) launchBall();
  }

  updatePaddles(dt);
  if (game.phase === 'play') {
    stepBall(dt);
    updateGelt(dt);
  }
  updateParticles(dt);

  if (game.flash > 0) game.flash = Math.max(0, game.flash - dt * 2.2);
  if (game.shake > 0) game.shake = Math.max(0, game.shake - dt * 45);
}

function paddleHeight(p) { return p.h * (p.grow > 0 ? GROW_FACTOR : 1); }

function updatePaddles(dt) {
  [game.left, game.right].forEach(p => {
    if (p.grow > 0) p.grow -= dt;
    if (p.shield > 0) p.shield -= dt;
    p.flick += dt * (6 + Math.abs(p.vy) * 0.01);

    if (p.cpu) moveCpu(p, dt); else moveHuman(p, dt);

    const half = paddleHeight(p) / 2;
    const lo = WALL + half, hi = H - WALL - half;
    if (p.y < lo) { p.y = lo; p.vy = 0; }
    if (p.y > hi) { p.y = hi; p.vy = 0; }
  });
}

function moveHuman(p, dt) {
  let dir = 0;
  const arrowsToo = opts.mode === 'cpu';     // solo player may use either hand
  if (keys[p.side === 'left' ? 'w' : 'up'] || (arrowsToo && p.side === 'left' && keys['up'])) dir -= 1;
  if (keys[p.side === 'left' ? 's' : 'down'] || (arrowsToo && p.side === 'left' && keys['down'])) dir += 1;

  if (dir !== 0) {
    p.pointer = null;                        // keyboard wins while a key is held
    p.vy = dir * PADDLE_SPEED;
    p.y += p.vy * dt;
  } else if (p.pointer != null) {
    const step = clamp(p.pointer - p.y, -PADDLE_SPEED * 1.7 * dt, PADDLE_SPEED * 1.7 * dt);
    p.y += step;
    p.vy = step / dt;
  } else {
    p.vy = 0;
  }
}

/* Where the ball will cross x, accounting for rail bounces. */
function predictY(b, x) {
  if (b.vx === 0) return b.y;
  const t = (x - b.x) / b.vx;
  if (t <= 0) return b.y;
  const top = WALL + BALL_R, bot = H - WALL - BALL_R, span = bot - top;
  let m = (b.y + b.vy * t - top) % (2 * span);
  if (m < 0) m += 2 * span;
  return top + (m > span ? 2 * span - m : m);
}

/* Give the computer a fresh reaction delay and aim error for this exchange. */
function primeCpu() {
  [game.left, game.right].forEach(p => {
    if (!p.cpu) return;
    const d = DIFF[opts.difficulty];
    p.react = d.react * rand(0.7, 1.3);
    p.err = rand(-d.err, d.err);
  });
}

function moveCpu(p, dt) {
  const d = DIFF[opts.difficulty];
  const b = game.ball;
  const incoming = game.phase === 'play' && (p.side === 'left' ? b.vx < 0 : b.vx > 0);
  let target;

  if (!incoming) {
    target = H / 2 + (b.y - H / 2) * 0.25;   // drift home, keep half an eye on the ball
  } else if (p.react > 0) {
    p.react -= dt;
    target = p.y;                            // still reacting
  } else {
    target = predictY(b, p.x) + p.err;
    // Last-ditch shield when the dreidel is clearly out of reach.
    const reach = Math.abs(target - p.y);
    const time = Math.abs((p.x - b.x) / b.vx);
    if (opts.shamash && p.shamash && time < 0.55 &&
        reach > d.speed * time + paddleHeight(p) * 0.5 &&
        Math.random() < d.shamashAt) {
      useShamash(p);
    }
  }

  const delta = clamp(target - p.y, -d.speed * dt, d.speed * dt);
  p.y += delta;
  p.vy = delta / dt;
}

function useShamash(p) {
  if (!opts.shamash || !p || !p.shamash || game.phase === 'over') return;
  p.shamash = false;
  p.shield = SHAMASH_TIME;
  Sound.shield();
  const gx = p.side === 'left' ? 10 : W - 10;
  for (let i = 0; i < (REDUCED ? 8 : 22); i++) {
    game.particles.push({
      x: gx, y: rand(WALL, H - WALL),
      vx: rand(-20, 20), vy: rand(-60, 60),
      life: rand(0.4, 0.9), max: 0.9, r: rand(1.5, 3.5), c: '#ffd77a',
    });
  }
  updateHUD();
}

function stepBall(dt) {
  const b = game.ball;
  b.x += b.vx * dt;
  b.y += b.vy * dt;
  b.spinAngle += b.spin * dt;

  // A spun dreidel curves through the air, then settles.
  b.vy += b.curve * dt;
  b.curve *= 0.985;

  // Face shown changes each half turn, as the dreidel presents a new side.
  const c = Math.cos(b.spinAngle);
  if ((c < 0) !== (b.lastC < 0)) b.face = (b.face + 1) & 3;
  b.lastC = c;

  b.trail.push(b.x, b.y);
  if (b.trail.length > 28) b.trail.splice(0, b.trail.length - 28);

  // Rails
  if (b.y - BALL_R < WALL && b.vy < 0) {
    b.y = WALL + BALL_R; b.vy = -b.vy; b.curve *= -0.4;
    Sound.wall(); spark(b.x, WALL + 4, 5, '#9fb0cf');
  } else if (b.y + BALL_R > H - WALL && b.vy > 0) {
    b.y = H - WALL - BALL_R; b.vy = -b.vy; b.curve *= -0.4;
    Sound.wall(); spark(b.x, H - WALL - 4, 5, '#9fb0cf');
  }

  hitPaddle(game.left);
  hitPaddle(game.right);
  hitShield(game.left);
  hitShield(game.right);

  if (b.x < -BALL_R * 2) score(game.right, game.left);
  else if (b.x > W + BALL_R * 2) score(game.left, game.right);
}

function hitPaddle(p) {
  const b = game.ball;
  const toward = p.side === 'left' ? b.vx < 0 : b.vx > 0;
  if (!toward) return;
  const face = p.side === 'left' ? p.x + PADDLE_W / 2 : p.x - PADDLE_W / 2;
  const back = p.side === 'left' ? p.x - PADDLE_W / 2 : p.x + PADDLE_W / 2;
  const lo = Math.min(face, back) - BALL_R, hi = Math.max(face, back) + BALL_R;
  if (b.x < lo || b.x > hi) return;
  const half = paddleHeight(p) / 2;
  if (b.y < p.y - half - BALL_R * 0.6 || b.y > p.y + half + BALL_R * 0.6) return;

  const rel = clamp((b.y - p.y) / half, -1, 1);
  const angle = rel * MAX_BOUNCE;
  const dir = p.side === 'left' ? 1 : -1;
  const speed = Math.min(Math.hypot(b.vx, b.vy) * SPEEDUP + SPEEDUP_FLAT, MAX_SPEED);

  b.vx = dir * speed * Math.cos(angle);
  b.vy = speed * Math.sin(angle);
  b.x = face + dir * BALL_R;
  // A moving candle imparts spin, which curves the dreidel on its way over.
  b.curve = clamp(p.vy * 0.55, -300, 300);
  b.spin = clamp(b.spin + p.vy * 0.012, -26, 26) || 9;

  game.lastHit = p;
  game.rally++;
  game.shake = REDUCED ? 0 : Math.min(5, speed / 220);
  spark(b.x, b.y, 9, p.side === 'left' ? '#7fb4f5' : '#e4ecf9');
  Sound.paddle(speed);
  primeCpu();
  updateHUD();
}

function hitShield(p) {
  if (p.shield <= 0) return;
  const b = game.ball;
  const plane = p.side === 'left' ? 16 : W - 16;
  const toward = p.side === 'left' ? b.vx < 0 : b.vx > 0;
  if (!toward) return;
  if (p.side === 'left' ? b.x - BALL_R > plane : b.x + BALL_R < plane) return;

  const speed = Math.min(Math.hypot(b.vx, b.vy) * 1.02 + 20, MAX_SPEED);
  const dir = p.side === 'left' ? 1 : -1;
  const angle = clamp((b.y - H / 2) / (H / 2), -1, 1) * 0.5;
  b.vx = dir * speed * Math.cos(angle);
  b.vy = speed * Math.sin(angle);
  b.x = plane + dir * BALL_R;
  b.curve = 0;
  game.lastHit = p;
  game.shake = REDUCED ? 0 : 7;
  burst(b.x, b.y, 18, '#ffd77a');
  Sound.save();
}

/* ------------------------------ gelt ------------------------------ */

function spawnGelt() {
  game.gelt = {
    x: rand(W * 0.3, W * 0.7),
    y: rand(WALL + 60, H - WALL - 60),
    t: 0, spin: 0,
  };
}

function updateGelt(dt) {
  if (!opts.gelt) return;
  if (!game.gelt) {
    game.geltTimer -= dt;
    if (game.geltTimer <= 0) spawnGelt();
    return;
  }
  const c = game.gelt;
  c.t += dt;
  c.spin += dt * 3.4;
  if (c.t > GELT_LIFE) { game.gelt = null; game.geltTimer = rand(GELT_EVERY[0], GELT_EVERY[1]); return; }

  const b = game.ball;
  if (Math.hypot(b.x - c.x, b.y - c.y) < BALL_R + GELT_R) {
    const p = game.lastHit;
    if (p) { p.grow = GROW_TIME; p.gelt++; }
    burst(c.x, c.y, 22, '#ffd77a');
    Sound.gelt();
    game.gelt = null;
    game.geltTimer = rand(GELT_EVERY[0], GELT_EVERY[1]);
    updateHUD();
  }
}

/* ---------------------------- particles ---------------------------- */

function spark(x, y, n, colour) {
  if (REDUCED) n = Math.ceil(n / 3);
  for (let i = 0; i < n; i++) {
    const a = Math.random() * 6.28, s = rand(40, 190);
    game.particles.push({
      x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s,
      life: rand(0.2, 0.5), max: 0.5, r: rand(1, 2.6), c: colour,
    });
  }
}
function burst(x, y, n, colour) {
  if (REDUCED) n = Math.ceil(n / 3);
  for (let i = 0; i < n; i++) {
    const a = Math.random() * 6.28, s = rand(60, 300);
    game.particles.push({
      x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 40,
      life: rand(0.4, 1.0), max: 1.0, r: rand(1.4, 3.8), c: colour,
    });
  }
}
function updateParticles(dt) {
  const ps = game.particles;
  for (let i = ps.length - 1; i >= 0; i--) {
    const p = ps[i];
    p.life -= dt;
    if (p.life <= 0) { ps.splice(i, 1); continue; }
    p.x += p.vx * dt; p.y += p.vy * dt;
    p.vy += 260 * dt;                      // sparks fall like candle embers
    p.vx *= 0.99;
  }
}

/* ============================== RENDER ============================== */

function resize() {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  scale = rect.width / W;
  ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
}
window.addEventListener('resize', resize);

function render(t) {
  ctx.save();
  if (game && game.shake > 0) {
    ctx.translate(rand(-game.shake, game.shake), rand(-game.shake, game.shake));
  }
  drawBackground(t);
  if (game) {
    drawGelt();
    drawShield(game.left);
    drawShield(game.right);
    drawCandle(game.left);
    drawCandle(game.right);
    if (game.phase === 'play' || game.phase === 'over') drawDreidel();
    else drawServeSpot();
    drawParticles();
    drawFlash();
  }
  ctx.restore();
}

function drawBackground(t) {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#0a1330');
  g.addColorStop(0.55, '#070e24');
  g.addColorStop(1, '#040814');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // Stars
  for (let i = 0; i < stars.length; i++) {
    const s = stars[i];
    const tw = REDUCED ? 0.6 : 0.45 + 0.35 * Math.sin(t * 0.0016 + s.ph);
    ctx.globalAlpha = tw;
    ctx.fillStyle = i % 9 === 0 ? '#ffd77a' : '#cfe0ff';
    ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 6.2832); ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Star of David at centre court
  const cx = W / 2, cy = H / 2, r = 116;
  ctx.save();
  ctx.strokeStyle = 'rgba(127,180,245,.16)';
  ctx.lineWidth = 2.5;
  for (let f = 0; f < 2; f++) {
    ctx.beginPath();
    for (let i = 0; i < 3; i++) {
      const a = -Math.PI / 2 + (f ? Math.PI / 3 : 0) + i * 2 * Math.PI / 3;
      const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath(); ctx.stroke();
  }
  ctx.restore();

  // Halfway line
  ctx.strokeStyle = 'rgba(228,236,249,.14)';
  ctx.lineWidth = 3;
  ctx.setLineDash([12, 16]);
  ctx.beginPath(); ctx.moveTo(cx, WALL); ctx.lineTo(cx, H - WALL); ctx.stroke();
  ctx.setLineDash([]);

  // Rails
  const rail = ctx.createLinearGradient(0, 0, 0, WALL);
  rail.addColorStop(0, 'rgba(233,185,73,.55)');
  rail.addColorStop(1, 'rgba(233,185,73,.12)');
  ctx.fillStyle = rail;
  ctx.fillRect(0, 0, W, WALL);
  ctx.save();
  ctx.translate(0, H); ctx.scale(1, -1);
  ctx.fillRect(0, 0, W, WALL);
  ctx.restore();

  // Goal mouths
  ['left', 'right'].forEach(side => {
    const gg = ctx.createLinearGradient(side === 'left' ? 0 : W, 0, side === 'left' ? 60 : W - 60, 0);
    gg.addColorStop(0, side === 'left' ? 'rgba(47,111,208,.28)' : 'rgba(228,236,249,.18)');
    gg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gg;
    ctx.fillRect(side === 'left' ? 0 : W - 60, WALL, 60, H - WALL * 2);
  });
}

function drawServeSpot() {
  if (!game || game.phase === 'over') return;
  const pulse = 0.5 + 0.5 * Math.sin(game.time * 5);
  ctx.save();
  ctx.globalAlpha = 0.35 + pulse * 0.4;
  ctx.strokeStyle = '#ffd77a';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(W / 2, H / 2, 16 + pulse * 10, 0, 6.2832); ctx.stroke();
  ctx.restore();
  const spin = game.time * 7;
  drawDreidelAt(W / 2, H / 2, Math.max(0.28, Math.abs(Math.cos(spin))),
                Math.sin(game.time * 2.2) * 0.12, (Math.floor(spin / Math.PI) & 3));
}

function drawCandle(p) {
  const h = paddleHeight(p);
  const top = p.y - h / 2, x = p.x;
  const blue = p.side === 'left';
  const wax1 = blue ? '#4f86e0' : '#f2f6fd';
  const wax2 = blue ? '#1c3f7d' : '#9fadc6';
  const glow = blue ? 'rgba(127,180,245,' : 'rgba(255,240,210,';

  ctx.save();

  // Halo — brighter while the gelt bonus is running.
  const boost = p.grow > 0 ? 1.7 : 1;
  const hg = ctx.createRadialGradient(x, p.y, 4, x, p.y, 78 * boost);
  hg.addColorStop(0, glow + (0.22 * boost) + ')');
  hg.addColorStop(1, glow + '0)');
  ctx.fillStyle = hg;
  ctx.fillRect(x - 90, top - 90, 180, h + 180);

  // Wax body
  const bg = ctx.createLinearGradient(x - PADDLE_W / 2, 0, x + PADDLE_W / 2, 0);
  bg.addColorStop(0, wax2);
  bg.addColorStop(0.42, wax1);
  bg.addColorStop(1, wax2);
  ctx.fillStyle = bg;
  roundRect(x - PADDLE_W / 2, top, PADDLE_W, h, 7);
  ctx.fill();

  // Twist stripes down the wax
  ctx.save();
  ctx.beginPath(); roundRect(x - PADDLE_W / 2, top, PADDLE_W, h, 7); ctx.clip();
  ctx.strokeStyle = blue ? 'rgba(255,255,255,.22)' : 'rgba(233,185,73,.45)';
  ctx.lineWidth = 3;
  for (let y = top - PADDLE_W; y < top + h + PADDLE_W; y += 16) {
    ctx.beginPath();
    ctx.moveTo(x - PADDLE_W, y);
    ctx.lineTo(x + PADDLE_W, y + PADDLE_W);
    ctx.stroke();
  }
  ctx.restore();

  if (p.grow > 0 && p.grow < 1.6) {          // bonus about to lapse
    ctx.globalAlpha = 0.5 + 0.5 * Math.sin(p.grow * 22);
    ctx.strokeStyle = '#ffd77a'; ctx.lineWidth = 2;
    roundRect(x - PADDLE_W / 2 - 2, top - 2, PADDLE_W + 4, h + 4, 8); ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // Wick and flame
  const flick = Math.sin(p.flick) * 0.18 + Math.sin(p.flick * 2.3) * 0.08;
  const fh = 22 * (1 + flick), fw = 9 * (1 - flick * 0.5);
  const fy = top - 3;
  ctx.strokeStyle = '#2b2417'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(x, top + 2); ctx.lineTo(x, fy - 1); ctx.stroke();

  const fg = ctx.createRadialGradient(x, fy - fh * 0.35, 1, x, fy - fh * 0.35, fh);
  fg.addColorStop(0, 'rgba(255,255,240,.95)');
  fg.addColorStop(0.35, 'rgba(255,196,77,.9)');
  fg.addColorStop(1, 'rgba(233,110,20,0)');
  ctx.fillStyle = fg;
  ctx.beginPath();
  ctx.moveTo(x, fy - fh);
  ctx.quadraticCurveTo(x + fw, fy - fh * 0.42, x, fy);
  ctx.quadraticCurveTo(x - fw, fy - fh * 0.42, x, fy - fh);
  ctx.fill();

  ctx.restore();
}

function drawShield(p) {
  if (p.shield <= 0) return;
  const x = p.side === 'left' ? 16 : W - 16;
  const fade = clamp(p.shield / SHAMASH_TIME, 0, 1);
  ctx.save();
  ctx.globalAlpha = 0.35 + 0.35 * fade + 0.15 * Math.sin(game.time * 14);
  const g = ctx.createLinearGradient(x - 14, 0, x + 14, 0);
  g.addColorStop(0, 'rgba(255,215,122,0)');
  g.addColorStop(0.5, 'rgba(255,215,122,.85)');
  g.addColorStop(1, 'rgba(255,215,122,0)');
  ctx.fillStyle = g;
  ctx.fillRect(x - 14, WALL, 28, H - WALL * 2);
  ctx.globalAlpha = 0.8 * fade;
  ctx.fillStyle = '#fff6d0';
  ctx.fillRect(x - 1.5, WALL, 3, H - WALL * 2);
  ctx.restore();
}

function drawGelt() {
  const c = game.gelt;
  if (!c) return;
  // Fade out over the last two seconds of its life.
  const alpha = c.t > GELT_LIFE - 2 ? clamp(GELT_LIFE - c.t, 0, 1) / 1 : 1;
  const squash = Math.max(0.18, Math.abs(Math.cos(c.spin)));
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(c.x, c.y + Math.sin(c.t * 2) * 4);
  ctx.scale(squash, 1);
  const g = ctx.createRadialGradient(-4, -5, 2, 0, 0, GELT_R);
  g.addColorStop(0, '#fff0bd');
  g.addColorStop(0.55, '#e9b949');
  g.addColorStop(1, '#8a6410');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(0, 0, GELT_R, 0, 6.2832); ctx.fill();
  ctx.strokeStyle = 'rgba(255,240,189,.8)'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(0, 0, GELT_R - 3.5, 0, 6.2832); ctx.stroke();
  if (squash > 0.5) {
    ctx.fillStyle = '#6d4c07';
    ctx.font = '700 15px "Inter", sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('נ', 0, 1);            // nun, stamped on the coin
  }
  ctx.restore();
}

function drawDreidel() {
  const b = game.ball;

  // Trail
  ctx.save();
  for (let i = 0; i < b.trail.length; i += 2) {
    const f = (i / 2) / (b.trail.length / 2);
    ctx.globalAlpha = f * 0.3;
    ctx.fillStyle = '#7fb4f5';
    ctx.beginPath(); ctx.arc(b.trail[i], b.trail[i + 1], BALL_R * 0.75 * f, 0, 6.2832); ctx.fill();
  }
  ctx.restore();

  drawDreidelAt(b.x, b.y, Math.max(0.28, Math.abs(Math.cos(b.spinAngle))),
                clamp(b.vy / 900, -0.35, 0.35), b.face);
}

function drawDreidelAt(x, y, squash, tilt, face) {
  const r = BALL_R;
  ctx.save();
  ctx.translate(x, y);

  const gl = ctx.createRadialGradient(0, 0, 2, 0, 0, r * 3.4);
  gl.addColorStop(0, 'rgba(127,180,245,.35)');
  gl.addColorStop(1, 'rgba(127,180,245,0)');
  ctx.fillStyle = gl;
  ctx.beginPath(); ctx.arc(0, 0, r * 3.4, 0, 6.2832); ctx.fill();

  ctx.rotate(tilt);
  ctx.scale(squash, 1);

  // Handle
  ctx.fillStyle = '#c8d6ee';
  roundRect(-r * 0.22, -r * 1.75, r * 0.44, r * 0.66, 2); ctx.fill();

  // Body
  const bg = ctx.createLinearGradient(-r, -r, r, r);
  bg.addColorStop(0, '#f4f8ff');
  bg.addColorStop(0.5, '#bcd0ef');
  bg.addColorStop(1, '#6f8cbd');
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.moveTo(-r, -r * 1.1);
  ctx.lineTo(r, -r * 1.1);
  ctx.lineTo(r, r * 0.45);
  ctx.lineTo(0, r * 1.5);                    // the point it spins on
  ctx.lineTo(-r, r * 0.45);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(30,48,86,.55)'; ctx.lineWidth = 1.5; ctx.stroke();

  if (squash > 0.42 && face != null) {
    ctx.fillStyle = '#22406f';
    ctx.font = '700 ' + Math.round(r * 1.25) + 'px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(FACES[face], 0, -r * 0.18);
  }
  ctx.restore();
}

function drawParticles() {
  ctx.save();
  for (const p of game.particles) {
    ctx.globalAlpha = clamp(p.life / p.max, 0, 1);
    ctx.fillStyle = p.c;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.2832); ctx.fill();
  }
  ctx.restore();
}

function drawFlash() {
  if (game.flash <= 0) return;
  const x = game.flashSide === 'left' ? 0 : W - 140;
  const g = ctx.createLinearGradient(game.flashSide === 'left' ? 0 : W, 0,
                                     game.flashSide === 'left' ? 140 : W - 140, 0);
  g.addColorStop(0, 'rgba(255,215,122,' + (0.5 * game.flash) + ')');
  g.addColorStop(1, 'rgba(255,215,122,0)');
  ctx.fillStyle = g;
  ctx.fillRect(x, 0, 140, H);
}

function roundRect(x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/* ================================ HUD ================================ */

function buildMenorahs() {
  [['left', game.left], ['right', game.right]].forEach(([side, p]) => {
    const el = $('menorah-' + side);
    el.className = 'menorah side-' + side;
    let candles = '';
    for (let i = 0; i < NIGHTS + 1; i++) {
      const shamash = i === 4;
      candles += '<div class="candle' + (shamash ? ' shamash' : '') + '" data-i="' + i + '">' +
                 '<div class="flame"></div><div class="wax"></div></div>';
    }
    el.innerHTML =
      '<div class="mn-name">' + escapeHtml(p.name) + '</div>' +
      '<div class="mn-branches">' + candles + '</div>' +
      '<div class="mn-base"></div>' +
      '<div class="mn-tally"></div>';
  });
}

// Branch order: the eight night candles run outside-in, shamash in the middle.
const NIGHT_SLOTS = [0, 1, 2, 3, 5, 6, 7, 8];

function updateHUD() {
  if (!game) return;
  [['left', game.left], ['right', game.right]].forEach(([side, p]) => {
    const el = $('menorah-' + side);
    if (!el.firstChild) return;
    const cands = el.querySelectorAll('.candle');
    NIGHT_SLOTS.forEach((slot, n) => cands[slot].classList.toggle('lit', n < p.score));
    const sham = cands[4];
    const avail = opts.shamash && p.shamash;
    sham.classList.toggle('lit', avail);
    sham.classList.toggle('spent', opts.shamash && !p.shamash);
    const bits = [p.score + ' of ' + NIGHTS];
    if (opts.gelt && p.gelt) bits.push('🪙 ' + p.gelt);
    if (opts.shamash) bits.push(p.shamash ? 'shamash ready' : 'shamash spent');
    el.querySelector('.mn-tally').textContent = bits.join(' · ');
  });
  $('rally-count').textContent = game.rally;
  $('rally-best').textContent = 'best ' + bestRally;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function showOverlay(o) {
  const el = $('overlay');
  let html = '';
  if (o.menorah) html += '<div class="ov-dreidel">🕎</div>';
  html += '<h2>' + o.title + '</h2>';
  if (o.text) html += '<p>' + o.text + '</p>';
  el.innerHTML = html;
  if (o.buttons) {
    const row = document.createElement('div');
    row.className = 'ov-buttons';
    o.buttons.forEach(b => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn ' + (b.primary ? 'btn-primary' : 'btn-ghost');
      btn.textContent = b.label;
      btn.addEventListener('click', () => { Sound.click(); b.act(); });
      row.appendChild(btn);
    });
    el.appendChild(row);
  }
  el.classList.remove('hidden');
}
function hideOverlay() { $('overlay').classList.add('hidden'); }

/* ================================ MENU ================================ */

function initMenu() {
  setSeg('seg-mode', opts.mode);
  setSeg('seg-diff', opts.difficulty);
  $('opt-gelt').checked = opts.gelt;
  $('opt-shamash').checked = opts.shamash;
  $('opt-sound').checked = opts.sound;
  Sound.setOn(opts.sound);
  syncDiffVisibility();

  bindSeg('seg-mode', v => { opts.mode = v; syncDiffVisibility(); });
  bindSeg('seg-diff', v => { opts.difficulty = v; });
  bindToggle('opt-gelt', v => { opts.gelt = v; });
  bindToggle('opt-shamash', v => { opts.shamash = v; });
  bindToggle('opt-sound', v => { opts.sound = v; Sound.setOn(v); syncSoundBtn(); });

  $('play-btn').addEventListener('click', () => {
    Sound.unlock(); Sound.click();
    $('menu-screen').classList.add('hidden');
    $('game-screen').classList.remove('hidden');
    resize();
    startGame();
  });
  $('menu-btn').addEventListener('click', () => { Sound.click(); toMenu(); });
  $('pause-btn').addEventListener('click', () => {
    if (game && (game.phase === 'play' || game.phase === 'serve' || paused)) togglePause();
  });
  $('sound-btn').addEventListener('click', () => {
    opts.sound = !opts.sound;
    Sound.setOn(opts.sound);
    $('opt-sound').checked = opts.sound;
    syncSoundBtn();
    persist();
    Sound.click();
  });
  syncSoundBtn();
}

function syncSoundBtn() { $('sound-btn').textContent = opts.sound ? '🔊' : '🔇'; }
function syncDiffVisibility() { $('group-diff').classList.toggle('hidden', opts.mode !== 'cpu'); }

function setSeg(id, val) {
  $(id).querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.val === val));
}
function bindSeg(id, fn) {
  $(id).addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    Sound.click();
    setSeg(id, b.dataset.val);
    fn(b.dataset.val);
    persist();
  });
}
function bindToggle(id, fn) {
  $(id).addEventListener('change', e => { fn(e.target.checked); persist(); });
}
function persist() {
  Object.assign(prefs, {
    mode: opts.mode, difficulty: opts.difficulty,
    gelt: opts.gelt, shamash: opts.shamash, sound: opts.sound,
    bestRally,
  });
  savePrefs(prefs);
}

/* ================================ LOOP ================================ */

function frame(t) {
  requestAnimationFrame(frame);
  if (!lastFrame) lastFrame = t;
  let dt = (t - lastFrame) / 1000;
  lastFrame = t;
  if (dt > 0.25) dt = 0.25;            // a backgrounded tab must not fast-forward

  if (game && !paused) {
    acc += dt;
    let guard = 0;
    while (acc >= STEP && guard++ < 240) { update(STEP); acc -= STEP; }
  } else {
    acc = 0;
  }
  render(t);
}

initMenu();
resize();
requestAnimationFrame(frame);

})();
