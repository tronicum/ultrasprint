// ULTRASPRINT – rendering, input, UI, online (PeerJS, host-authoritative)
(function () {
'use strict';
const { W, H, N, TRACKS } = Sim;
const $ = s => document.querySelector(s);
const cv = $('#c'), ctx = cv.getContext('2d'), ui = $('#ui');
const STEP = 1 / 60;

let cfg = { track: 0, laps: 3, name: '', sound: true, music: true, upg: true, bots: 1 };
try { Object.assign(cfg, JSON.parse(localStorage.getItem('ultrasprint') || '{}')); } catch (e) {}
const PROF = 'ultrasprint-prof';
const profiles = (() => { let p = []; try { p = JSON.parse(localStorage.getItem(PROF) || '[]'); } catch (e) {} 
  return [0, 1, 2].map(i => Object.assign({ wr: 0, u: { g: 0, a: 0, s: 0 } }, p[i])); })();
const saveProf = () => { try { localStorage.setItem(PROF, JSON.stringify(profiles)); } catch (e) {} };
const UP_COST = 3, UPG = [['g', 'GRIP', 'weniger Rutschen, bessere Kurven'], ['a', 'MOTOR', 'schnellere Beschleunigung'], ['s', 'TOPSPEED', 'höhere Höchstgeschwindigkeit']];
const uOf = i => cfg.upg ? profiles[i].u : { g: 0, a: 0, s: 0 };
const urlOnly = {}; // settings forced by a ?track= / ?laps= link: valid for this visit, never saved
const save = () => { try { localStorage.setItem('ultrasprint', JSON.stringify(Object.assign({}, cfg, urlOnly))); } catch (e) {} };

let game = null;       // current Sim state
let mode = 'demo';     // demo | local | host | client
let nLocal = 1;        // local human players (local mode)
let me = 0;            // my car index (host/client)
let net = { peer: null, code: '', lobby: [], conn: null };
let paused = false, resultsShown = false, view = { s: 1, dpr: 1 };

// ---------- keyboard / touch / gamepad ----------
const keys = new Set(), touch = { l: 0, r: 0, g: 0, b: 0 };
addEventListener('keydown', e => {
  if (e.code === 'Escape' || (e.code === 'KeyP' && game && mode !== 'demo' && !e.repeat)) {
    if (game && mode !== 'demo' && !resultsShown) setPause(!paused);          // racing: pause / resume
    else if (ui.querySelector('[data-a=resultsBack]')) screenResults();         // shop opened from results: back
    else if (ui.querySelector('[data-a=menu]')) backToMenu();                   // results, lobby, online, shop, pause…
    else if (game && mode !== 'demo' && resultsShown) backToMenu();             // results not shown yet
    return;
  }
  if (e.code === 'KeyM' && !e.repeat && !/INPUT/.test(document.activeElement?.tagName || '')) { cfg.music = !cfg.music; save(); initAudio(); if (ui.querySelector('[data-a=mus]')) screenMain(); return; }
  keys.add(e.code); if (game && mode !== 'demo' && e.code.startsWith('Arrow')) e.preventDefault(); initAudio(); });
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => keys.clear());
const KEYSETS = [
  { l: ['ArrowLeft'], r: ['ArrowRight'], g: ['ArrowUp'], b: ['ArrowDown'] },
  { l: ['KeyA'], r: ['KeyD'], g: ['KeyW'], b: ['KeyS'] },
  { l: ['KeyJ'], r: ['KeyL'], g: ['KeyI'], b: ['KeyK'] },
];
const SOLO = { l: ['ArrowLeft', 'KeyA'], r: ['ArrowRight', 'KeyD'], g: ['ArrowUp', 'KeyW', 'Space'], b: ['ArrowDown', 'KeyS'] };
const any = a => a.some(k => keys.has(k));
function readKeys(ks, first) {
  let steer = (any(ks.r) ? 1 : 0) - (any(ks.l) ? 1 : 0), gas = any(ks.g) ? 1 : 0, brake = any(ks.b) ? 1 : 0;
  if (first) {
    steer += touch.r - touch.l; gas ||= touch.g; brake ||= touch.b;
    const p = (navigator.getGamepads && navigator.getGamepads()[0]);
    if (p) {
      const ax = p.axes[0] || 0;
      steer += Math.abs(ax) > .15 ? ax : (p.buttons[15]?.pressed ? 1 : 0) - (p.buttons[14]?.pressed ? 1 : 0);
      gas ||= (p.buttons[7]?.value > .1 || p.buttons[0]?.pressed) ? 1 : 0;
      brake ||= (p.buttons[6]?.value > .1 || p.buttons[1]?.pressed) ? 1 : 0;
    }
  }
  return { steer: Math.max(-1, Math.min(1, steer)), gas, brake };
}
for (const [id, k] of [['tl', 'l'], ['tr', 'r'], ['tg', 'g'], ['tb', 'b']]) {
  const el = $('#' + id);
  const set = v => e => { e.preventDefault(); touch[k] = v; el.classList.toggle('on', !!v); initAudio(); };
  el.addEventListener('pointerdown', set(1)); el.addEventListener('pointerup', set(0));
  el.addEventListener('pointercancel', set(0)); el.addEventListener('pointerleave', set(0));
}

// ---------- audio ----------
let ac = null, eng = null, engG = null;
function initAudio() {
  if (ac) { if (ac.state === 'suspended') ac.resume(); return; }
  if (!cfg.sound && !cfg.music) return;
  try {
    ac = new (window.AudioContext || window.webkitAudioContext)();
    eng = ac.createOscillator(); eng.type = 'sawtooth';
    const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 500;
    engG = ac.createGain(); engG.gain.value = 0;
    eng.connect(f).connect(engG).connect(ac.destination); eng.start();
  } catch (e) { ac = null; }
}

// ---------- chiptune music (procedural, no assets) ----------
const CH = (r, t) => ({ r, t });
const MIN = [CH(0, [0, 3, 7]), CH(8, [0, 4, 7]), CH(3, [0, 4, 7]), CH(10, [0, 4, 7])];
const TUNES = {
  menu:   { bpm: 108, root: 53, lead: 'triangle', drums: 0, seed: 3, prog: MIN, lv: .5 },
  grass:  { bpm: 148, root: 57, lead: 'square',   drums: 1, seed: 11, prog: MIN, lv: .8 },
  desert: { bpm: 136, root: 50, lead: 'square',   drums: 1, seed: 29, prog: [CH(0, [0, 3, 7]), CH(1, [0, 4, 7]), CH(0, [0, 3, 7]), CH(10, [0, 4, 7])], lv: .8 },
  snow:   { bpm: 124, root: 52, lead: 'triangle', drums: 1, seed: 47, prog: [CH(0, [0, 3, 7]), CH(5, [0, 3, 7]), CH(8, [0, 4, 7]), CH(7, [0, 4, 7])], lv: 1 },
  night:  { bpm: 158, root: 49, lead: 'sawtooth', drums: 1, seed: 61, prog: [CH(0, [0, 3, 7]), CH(10, [0, 4, 7]), CH(8, [0, 4, 7]), CH(7, [0, 4, 7])], lv: .55 },
};
const mus = { name: null, timer: null, step: 0, next: 0, bus: null, noise: null, pat: null };
const mtof = n => 440 * Math.pow(2, (n - 69) / 12);
function tone(f, t, dur, type, vol) {
  const o = ac.createOscillator(), g = ac.createGain();
  o.type = type; o.frequency.value = f;
  g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + .008); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
  o.connect(g).connect(mus.bus); o.start(t); o.stop(t + dur + .02);
}
function noiseHit(t, dur, type, freq, vol) {
  const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
  s.buffer = mus.noise; f.type = type; f.frequency.value = freq;
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
  s.connect(f).connect(g).connect(mus.bus); s.start(t, Math.random() * .5); s.stop(t + dur);
}
function kick(t) {
  const o = ac.createOscillator(), g = ac.createGain();
  o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(42, t + .12);
  g.gain.setValueAtTime(.9, t); g.gain.exponentialRampToValueAtTime(.0001, t + .16);
  o.connect(g).connect(mus.bus); o.start(t); o.stop(t + .18);
}
function buildPattern(T) { // 8 bars of lead melody from a minor pentatonic, seeded so the tune is always the same
  let s = T.seed; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const pent = [0, 3, 5, 7, 10, 12, 15, 17], bars = [];
  let deg = 3;
  for (let b = 0; b < 8; b++) {
    const bar = [];
    for (let i = 0; i < 16; i++) {
      const on = i % 4 === 0 ? rnd() < .85 : i % 2 === 0 ? rnd() < .5 : rnd() < .18;
      if (on) { deg = Math.max(0, Math.min(pent.length - 1, deg + Math.round((rnd() - .5) * 4))); bar.push(pent[deg]); } else bar.push(null);
    }
    if (b % 4 === 3) { bar[12] = pent[Math.min(3, deg)]; } // little cadence
    bars.push(bar);
  }
  return bars;
}
function playStep(n, t) {
  const T = TUNES[mus.name], bar = Math.floor(n / 16) % 8, i = n % 16, ch = T.prog[Math.floor(n / 16) % 4], r = T.root + ch.r;
  if (i % 2 === 0) tone(mtof(r - 12 + (i % 8 === 6 ? 12 : 0)), t, .17, 'triangle', .5); // bass
  if (T.drums) { // arpeggio
    tone(mtof(r + 12 + ch.t[(i >> 1) % 3] + (i % 4 === 3 ? 12 : 0)), t, .09, 'square', .07);
    if (i % 8 === 0 || i === 10) kick(t);
    if (i === 4 || i === 12) noiseHit(t, .13, 'bandpass', 1800, .35);
    if (i % 2 === 0) noiseHit(t, .035, 'highpass', 7000, .12);
  } else {
    tone(mtof(r + 12 + ch.t[(i >> 1) % 3]), t, .3, 'triangle', .1);
    if (i === 0 || i === 8) noiseHit(t, .05, 'highpass', 6000, .06);
  }
  const nn = mus.pat[bar][i];
  if (nn !== null) tone(mtof(T.root + 24 + nn), t, i % 4 === 0 ? .26 : .13, T.lead, .13 * T.lv);
}
function sched() {
  if (!ac || !mus.name) return;
  const T = TUNES[mus.name];
  while (mus.next < ac.currentTime + .14) { playStep(mus.step, mus.next); mus.next += 60 / T.bpm / 4; mus.step++; }
}
function musicStop() {
  clearInterval(mus.timer); mus.timer = null; mus.name = null;
  if (mus.bus && ac) mus.bus.gain.setTargetAtTime(0, ac.currentTime, .1);
}
function musicStart(name) {
  if (!ac || !cfg.music || mus.name === name) return;
  clearInterval(mus.timer);
  if (!mus.bus) {
    mus.bus = ac.createGain(); mus.bus.gain.value = 0; mus.bus.connect(ac.destination);
    mus.noise = ac.createBuffer(1, ac.sampleRate, ac.sampleRate); const d = mus.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  mus.name = name; mus.pat = buildPattern(TUNES[name]); mus.step = 0; mus.next = ac.currentTime + .08;
  mus.bus.gain.setTargetAtTime(.17, ac.currentTime, .15);
  mus.timer = setInterval(sched, 25);
}
function syncMusic() {
  if (!ac) return;
  if (!cfg.music) { if (mus.name) musicStop(); return; }
  const want = !game || mode === 'demo' || resultsShown ? 'menu' : (TUNES[game.track.theme] ? game.track.theme : 'grass');
  if (want !== mus.name) musicStart(want);
  if (mus.bus) mus.bus.gain.setTargetAtTime(paused ? .06 : .17, ac.currentTime, .1);
}
function beep(freq, dur, type = 'square', vol = .12) {
  if (!ac || !cfg.sound) return;
  const o = ac.createOscillator(), g = ac.createGain();
  o.type = type; o.frequency.value = freq; g.gain.value = vol;
  g.gain.exponentialRampToValueAtTime(.001, ac.currentTime + dur);
  o.connect(g).connect(ac.destination); o.start(); o.stop(ac.currentTime + dur);
}

// ---------- background rendering ----------
const SC = 2, bgCache = {};
const THEMES = {
  grass:  { bg: '#2b6b34', s1: '#327a3c', s2: '#255d2d', road: '#3a3a42', c1: '#eeeeee', c2: '#d8332a', mark: '#ffffff30', deco: 'tree' },
  desert: { bg: '#c9a15a', s1: '#d6b06a', s2: '#b98f48', road: '#4a423a', c1: '#f3e6c8', c2: '#c0572a', mark: '#ffffff35', deco: 'cactus' },
  snow:   { bg: '#dce8f2', s1: '#ffffff', s2: '#c3d4e3', road: '#4b525c', c1: '#ffffff', c2: '#2f7fd1', mark: '#ffffff40', deco: 'pine' },
  night:  { bg: '#12162a', s1: '#1a2040', s2: '#0e1122', road: '#22253a', c1: '#ff3dd0', c2: '#3ddcff', mark: '#ffffff25', deco: 'neon' },
};
function bgFor(idx) {
  if (bgCache[idx]) return bgCache[idx];
  const tr = Sim.buildTrack(idx), th = THEMES[tr.theme] || THEMES.grass, b = document.createElement('canvas');
  b.width = W * SC; b.height = H * SC;
  const g = b.getContext('2d'); g.scale(SC, SC);
  g.fillStyle = th.bg; g.fillRect(0, 0, W, H);
  let seed = 7 + idx * 13; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 900; i++) { g.fillStyle = rnd() < .5 ? th.s1 : th.s2; g.fillRect(rnd() * W, rnd() * H, 3 + rnd() * 5, 2 + rnd() * 3); }
  // distance to the track centre line, for keeping decoration off the road
  const dTrack = (x, y) => { let m = 1e9; for (let i = 0; i < N; i += 2) { const p = tr.c[i], d = (p.x - x) ** 2 + (p.y - y) ** 2; if (d < m) m = d; } return Math.sqrt(m); };
  const inRect = (x, y, r, pad) => Math.abs(x - r.x) < r.w / 2 + pad && Math.abs(y - r.y) < r.h / 2 + pad;
  let board = null; // trackside scoreboard: biggest clear spot on the map
  for (const [w, h] of [[200, 108], [164, 90], [132, 74]]) {
    let best = null, bd = 0;
    for (let x = w / 2 + 12; x <= W - w / 2 - 12; x += 10) for (let y = 44 + h / 2 + 8; y <= H - h / 2 - 14; y += 10) {
      const d = Math.min(dTrack(x, y), dTrack(x - w / 2, y - h / 2), dTrack(x + w / 2, y - h / 2), dTrack(x - w / 2, y + h / 2), dTrack(x + w / 2, y + h / 2), dTrack(x, y - h / 2), dTrack(x, y + h / 2), dTrack(x - w / 2, y), dTrack(x + w / 2, y));
      if (d > bd) { bd = d; best = { x, y, w, h }; }
    }
    if (best && bd > tr.hw + 22) { board = best; break; }
  }
  b.board = board;
  // scenery
  const dec = {
    tree: (x, y) => { g.fillStyle = '#0004'; g.beginPath(); g.arc(x + 3, y + 4, 11, 0, 7); g.fill(); g.fillStyle = '#1c5224'; g.beginPath(); g.arc(x, y, 11, 0, 7); g.fill(); g.fillStyle = '#2f8a3a'; g.beginPath(); g.arc(x - 3, y - 3, 7, 0, 7); g.fill(); },
    cactus: (x, y) => { g.fillStyle = '#0003'; g.fillRect(x - 2, y - 7, 8, 16); g.fillStyle = '#3f7d3a'; g.fillRect(x - 3, y - 9, 5, 18); g.fillRect(x - 8, y - 4, 5, 3); g.fillRect(x - 8, y - 7, 3, 6); g.fillRect(x + 2, y - 1, 6, 3); g.fillRect(x + 5, y - 5, 3, 5); },
    pine: (x, y) => { g.fillStyle = '#0003'; g.beginPath(); g.moveTo(x + 3, y - 12); g.lineTo(x + 13, y + 11); g.lineTo(x - 7, y + 11); g.fill(); g.fillStyle = '#1f5a3a'; g.beginPath(); g.moveTo(x, y - 14); g.lineTo(x + 10, y + 9); g.lineTo(x - 10, y + 9); g.fill(); g.fillStyle = '#fff'; g.beginPath(); g.moveTo(x, y - 14); g.lineTo(x + 4, y - 5); g.lineTo(x - 4, y - 5); g.fill(); },
    neon: (x, y) => { const gr = g.createRadialGradient(x, y, 1, x, y, 22); gr.addColorStop(0, rnd() < .5 ? '#ff3dd0aa' : '#3ddcffaa'); gr.addColorStop(1, '#0000'); g.fillStyle = gr; g.beginPath(); g.arc(x, y, 22, 0, 7); g.fill(); g.fillStyle = '#fff'; g.beginPath(); g.arc(x, y, 2.5, 0, 7); g.fill(); },
  }[th.deco];
  for (let i = 0, tries = 0; i < 70 && tries < 800; tries++) {
    const x = 14 + rnd() * (W - 28), y = 40 + rnd() * (H - 54);
    if (dTrack(x, y) < tr.hw + 26 || (board && inRect(x, y, board, 20))) continue;
    dec(x, y); i++;
  }
  const path = () => { g.beginPath(); tr.c.forEach((p, i) => i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)); g.closePath(); };
  g.lineJoin = 'round'; g.lineCap = 'butt';
  path(); g.lineWidth = tr.hw * 2 + 16; g.strokeStyle = '#0003'; g.stroke();
  path(); g.lineWidth = tr.hw * 2 + 14; g.strokeStyle = th.c1; g.stroke();
  g.setLineDash([16, 16]); g.strokeStyle = th.c2; g.stroke(); g.setLineDash([]);
  path(); g.lineWidth = tr.hw * 2; g.strokeStyle = th.road; g.stroke();
  path(); g.lineWidth = 2; g.setLineDash([14, 18]); g.strokeStyle = th.mark; g.stroke(); g.setLineDash([]);
  // tyre walls on the outside of tight corners
  for (let i = 0; i < N; i += 7) {
    const a0 = tr.ang[(i - 7 + N) % N], a1 = tr.ang[(i + 7) % N];
    let d = a1 - a0; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    if (Math.abs(d) < .22) continue;
    const q = Sim.at(tr, i, -Math.sign(d) * (tr.hw + 12));
    if (q.x < 6 || q.x > W - 6 || q.y < 44 || q.y > H - 6) continue;
    g.fillStyle = '#0005'; g.beginPath(); g.arc(q.x + 2, q.y + 2, 6, 0, 7); g.fill();
    g.fillStyle = (i / 7) % 2 ? '#d8332a' : '#f2f2f2'; g.beginPath(); g.arc(q.x, q.y, 6, 0, 7); g.fill();
    g.fillStyle = '#111'; g.beginPath(); g.arc(q.x, q.y, 3, 0, 7); g.fill();
  }
  // grandstand beside the start line
  for (const side of [-1, 1]) {
    const q = Sim.at(tr, 0, side * (tr.hw + 34));
    if (q.x < 70 || q.x > W - 70 || q.y < 60 || q.y > H - 30 || dTrack(q.x, q.y) < tr.hw + 20 || (board && inRect(q.x, q.y, board, 70))) continue;
    g.save(); g.translate(q.x, q.y); g.rotate(q.a);
    g.fillStyle = '#0005'; g.fillRect(-58, -13, 120, 30);
    g.fillStyle = '#6b6f7a'; g.fillRect(-60, -15, 120, 28);
    for (let x = -56; x < 56; x += 5) for (let y = -12; y < 10; y += 5) { g.fillStyle = ['#ff4a3d', '#ffd23d', '#3d8bff', '#fff', '#3dff7a'][(rnd() * 5) | 0]; g.fillRect(x, y, 3, 3); }
    g.restore(); break;
  }
  // start line
  g.save(); g.translate(tr.c[0].x, tr.c[0].y); g.rotate(tr.ang[0]);
  for (let r = 0, y0 = -Math.round(tr.hw / 8) * 8; y0 < tr.hw; y0 += 8, r++) for (let cx = 0; cx < 2; cx++) { g.fillStyle = (r + cx) % 2 ? '#fff' : '#111'; g.fillRect(cx * 8 - 8, y0, 8, 8); }
  g.restore();
  for (const o of tr.oil) { // oil
    const gr = g.createRadialGradient(o.x, o.y, 2, o.x, o.y, o.r);
    gr.addColorStop(0, '#000e'); gr.addColorStop(1, '#0000');
    g.fillStyle = gr; g.beginPath(); g.arc(o.x, o.y, o.r, 0, 7); g.fill();
    g.fillStyle = '#4a3a8a66'; g.beginPath(); g.ellipse(o.x - 5, o.y - 5, 7, 4, .6, 0, 7); g.fill();
  }
  for (const p of tr.boost) { // boost pads: glowing chevrons
    g.save(); g.translate(p.x, p.y); g.rotate(p.a);
    g.fillStyle = '#0b2a14'; g.fillRect(-p.len / 2, -p.w, p.len, p.w * 2);
    g.strokeStyle = '#3dff7a'; g.lineWidth = 3; g.shadowColor = '#3dff7a'; g.shadowBlur = 8;
    for (let k = -1; k <= 1; k++) for (let s = -p.w + 8; s < p.w - 4; s += 16) { g.beginPath(); g.moveTo(k * 5 - 3, s - 5); g.lineTo(k * 5 + 3, s); g.lineTo(k * 5 - 3, s + 5); g.stroke(); }
    g.restore();
  }
  for (const p of tr.ramps) { // jump ramps: hazard stripes
    g.save(); g.translate(p.x, p.y); g.rotate(p.a);
    g.fillStyle = '#0006'; g.fillRect(-p.len / 2 + 3, -p.w + 3, p.len, p.w * 2);
    const gr = g.createLinearGradient(-p.len / 2, 0, p.len / 2, 0); gr.addColorStop(0, '#caa21f'); gr.addColorStop(1, '#fff1a0');
    g.fillStyle = gr; g.fillRect(-p.len / 2, -p.w, p.len, p.w * 2);
    g.fillStyle = '#1a1a1a'; for (let s = -p.w; s < p.w; s += 12) g.fillRect(-p.len / 2, s, p.len, 6);
    g.fillStyle = '#fff'; g.fillRect(p.len / 2 - 2, -p.w, 2, p.w * 2);
    g.restore();
  }
  return (bgCache[idx] = b);
}
const skid = document.createElement('canvas'); skid.width = W; skid.height = H;
const sg = skid.getContext('2d');

// ---------- game control ----------
const entriesLocal = n => Array.from({ length: n }, (_, i) => ({ name: n === 1 ? (cfg.name || 'DU') : 'P' + (i + 1), human: true, u: uOf(i) }));
function beginGame(m, trackIdx, laps, entries, bots) {
  mode = m; game = Sim.newRace(trackIdx, laps, entries, { bots: bots == null ? 1 : bots });
  resultsShown = false; paused = false; banner = null; parts.length = 0; sg.clearRect(0, 0, W, H); prevCd = 99;
  ui.innerHTML = ''; controlsHint(); $('#menuBtn').hidden = m === 'demo'; $('#touch').hidden = !(m !== 'demo' && matchMedia('(pointer:coarse)').matches);
}
function startDemo() {
  beginGame('demo', Math.floor(Math.random() * TRACKS.length), 3, []);
  game.cd = .5;
}
function startLocal(n) {
  nLocal = n; initAudio();
  beginGame('local', cfg.track, cfg.laps, entriesLocal(n), cfg.bots);
}
const canFreeze = () => mode === 'local' || (mode === 'host' && net.lobby.length <= 1);
function setPause(v) {
  if (!game || mode === 'demo' || resultsShown) return;
  paused = v; touch.l = touch.r = touch.g = touch.b = 0;
  if (v) screenPause(); else ui.innerHTML = '';
}
function screenPause() {
  const solo = canFreeze();
  panel(`<h2>PAUSE</h2>${solo ? '' : '<p class="sub">Online-Rennen: die anderen fahren weiter</p>'}
    <button class="b" data-a="resume">WEITER</button>
    ${mode === 'client' || !solo ? '' : '<button class="b alt" data-a="restart">NEUSTART</button>'}
    <button class="b alt" data-a="menu">${mode === 'local' ? 'ZUM MENÜ' : 'RENNEN VERLASSEN'}</button>
    <div class="hint">ESC oder P = Pause</div>`);
}
function backToMenu() {
  closeNet(); startDemo(); screenMain();
}

// ---------- UI screens ----------
const panel = html => { ui.innerHTML = `<div class="panel">${html}</div>`; };
const trackRow = () => `
  <div class="row"><button data-a="tprev">◀</button><span>STRECKE<br><b>${TRACKS[cfg.track].name}</b></span><button data-a="tnext">▶</button></div>
  <div class="row"><button data-a="bprev">◀</button><span>BOTS<br><b style="color:${['#3dff7a', '#ffd23d', '#ff8a3d', '#ff4a3d'][cfg.bots]}">${Sim.LEVELS[cfg.bots]}</b></span><button data-a="bnext">▶</button></div>
  <div class="row"><button data-a="lprev">◀</button><span>RUNDEN<br><b>${cfg.laps}</b></span><button data-a="lnext">▶</button></div>`;
function screenMain() {
  panel(`<h1>ULTRASPRINT</h1><p class="sub">Top-Down-Arcade-Rennen · 4 Autos · bis zu 4 Spieler</p>
    ${trackRow()}
    <button class="b" data-a="solo">SOLO vs BOTS</button>
    <button class="b alt" data-a="help0">HOW TO PLAY / ANLEITUNG</button>
    <div class="grid2">
    <button class="b alt" data-a="local2">2 SPIELER</button>
    <button class="b alt" data-a="local3">3 SPIELER</button>
    <button class="b alt" data-a="online">ONLINE</button>
    <button class="b alt" data-a="shop0">WERKSTATT 🔧${profiles[0].wr}</button>
    <button class="b alt" data-a="upg">UPGRADES ${cfg.upg ? 'AN' : 'AUS'}</button>
    <button class="b alt" data-a="snd">SOUND ${cfg.sound ? 'AN' : 'AUS'}</button>
    <button class="b alt" data-a="mus">MUSIK ${cfg.music ? 'AN' : 'AUS'}</button>
    </div>
    <div class="hint">P1: Pfeile (oder WASD solo) · P2: WASD · P3: IJKL<br>Handy: Touch-Buttons · Gamepad wird unterstützt · ESC = Pause · M = Musik<br>Schraubenschlüssel = Upgrade · Öl = Dreher · Rampe = Sprung · Grün = Boost</div>`);
}
// ---------- help / how to play ----------
const kb = (l, r, u, d) => `<div class="kb"><span></span><b class="key g">${u}</b><span></span><b class="key s">${l}</b><b class="key b">${d}</b><b class="key s">${r}</b></div>`;
const legend = `<div class="leg"><i class="s">◀ ▶</i> STEER / LENKEN <i class="g">▲</i> GAS <i class="b">▼</i> BRAKE / BREMSE</div>`;
const ico = {
  oil: '<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="15" fill="#000"/><ellipse cx="15" cy="15" rx="6" ry="3.5" fill="#4a3a8a" transform="rotate(35 15 15)"/></svg>',
  wrench: '<svg viewBox="0 0 40 40"><g transform="rotate(-35 20 20)"><rect x="9" y="17" width="22" height="6" fill="#ffd23d"/><circle cx="9" cy="20" r="6" fill="#ffd23d"/><circle cx="31" cy="20" r="6" fill="#ffd23d"/><rect x="5" y="18" width="4" height="4" fill="#222"/><rect x="31" y="18" width="4" height="4" fill="#222"/></g></svg>',
  cone: '<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="12" fill="#ff7a1a"/><circle cx="20" cy="20" r="7.5" fill="#fff"/><circle cx="20" cy="20" r="3.5" fill="#ff7a1a"/></svg>',
  ramp: '<svg viewBox="0 0 40 40"><rect x="8" y="5" width="24" height="30" fill="#e8c33a"/><g fill="#1a1a1a"><rect x="8" y="9" width="24" height="5"/><rect x="8" y="19" width="24" height="5"/><rect x="8" y="29" width="24" height="5"/></g></svg>',
  boost: '<svg viewBox="0 0 40 40"><rect x="5" y="5" width="30" height="30" fill="#0b2a14"/><g fill="none" stroke="#3dff7a" stroke-width="3"><path d="M12 10l8 6-8 6"/><path d="M12 22l8 6-8 6"/><path d="M22 10l8 6-8 6"/><path d="M22 22l8 6-8 6"/></g></svg>',
  crown: '<svg viewBox="0 0 40 40"><path d="M7 30V14l7 7 6-11 6 11 7-7v16z" fill="#ffd23d" stroke="#000" stroke-width="1.5"/></svg>',
};
let helpTab = 0;
function screenHelp(tab = helpTab) {
  helpTab = tab;
  const tabs = ['KEYBOARD', 'TOUCH / PAD', 'TRACK'].map((n, i) => `<button class="tab${i === tab ? ' on' : ''}" data-a="help${i}">${n}</button>`).join('');
  let body = '';
  if (tab === 0) body = `<div class="sets">
      <div><div class="who" style="color:${Sim.COLORS[0]}">P1</div>${kb('←', '→', '↑', '↓')}</div>
      <div><div class="who" style="color:${Sim.COLORS[1]}">P2</div>${kb('A', 'D', 'W', 'S')}</div>
      <div><div class="who" style="color:${Sim.COLORS[2]}">P3</div>${kb('J', 'L', 'I', 'K')}</div></div>
    ${legend}
    <p class="note">Solo &amp; online: arrows <b>or</b> WASD both work (Space = gas).<br>Local 2–3 players share one keyboard.</p>
    <div class="sets"><div><b class="key wide">ESC</b><div class="cap">PAUSE / BACK</div></div><div><b class="key">P</b><div class="cap">PAUSE</div></div><div><b class="key">M</b><div class="cap">MUSIC</div></div></div>`;
  else if (tab === 1) body = `<svg class="phone" viewBox="0 0 360 170"><rect x="2" y="2" width="356" height="166" rx="22" fill="#10141c" stroke="#8a93a6" stroke-width="3"/>
      <circle cx="58" cy="118" r="26" fill="#2a3142" stroke="#ffd23d" stroke-width="3"/><text x="58" y="125" text-anchor="middle" fill="#fff" font-size="22">◀</text>
      <circle cx="116" cy="118" r="26" fill="#2a3142" stroke="#ffd23d" stroke-width="3"/><text x="116" y="125" text-anchor="middle" fill="#fff" font-size="22">▶</text>
      <circle cx="244" cy="118" r="26" fill="#2a1a1a" stroke="#ff4a3d" stroke-width="3"/><text x="244" y="122" text-anchor="middle" fill="#fff" font-size="10" font-weight="bold">BRAKE</text>
      <circle cx="302" cy="118" r="26" fill="#12301c" stroke="#3dff7a" stroke-width="3"/><text x="302" y="123" text-anchor="middle" fill="#fff" font-size="13" font-weight="bold">GAS</text>
      <text x="180" y="62" text-anchor="middle" fill="#8a93a6" font-size="13">hold phone sideways</text>
      <text x="87" y="168" text-anchor="middle" fill="#ffd23d" font-size="11" dy="-6">STEER</text></svg>
    <p class="note">Left thumb steers, right thumb: <b style="color:#3dff7a">GAS</b> / <b style="color:#ff4a3d">BRAKE</b>.<br>Press and hold. Both thumbs at once.</p>
    <table class="lg"><tr><td><b>Gamepad</b></td><td></td></tr><tr><td>Left stick / D-pad</td><td>STEER</td></tr><tr><td>RT or A</td><td>GAS</td></tr><tr><td>LT or B</td><td>BRAKE</td></tr></table>`;
  else body = `<table class="lg">
      <tr><td class="ic">${ico.wrench}</td><td><b>Wrench</b> – collect 3 → buy an upgrade in the Workshop. Podium = bonus wrenches.</td></tr>
      <tr><td class="ic">${ico.boost}</td><td><b>Boost pad</b> – drive over it for a burst of speed.</td></tr>
      <tr><td class="ic">${ico.ramp}</td><td><b>Ramp</b> – you fly ~1 s: no steering, no crashes. Aim straight!</td></tr>
      <tr><td class="ic">${ico.oil}</td><td><b>Oil</b> – you spin out and lose control.</td></tr>
      <tr><td class="ic">${ico.cone}</td><td><b>Pylon</b> – gets knocked away, slows you a little.</td></tr>
      <tr><td class="ic">${ico.crown}</td><td><b>Crown</b> – marks the race leader.</td></tr></table>
    <p class="note">Win by finishing all laps first. Walls scrape your speed – use brake before corners. Wrong way doesn't count!</p>`;
  panel(`<h2>HOW TO PLAY</h2><div class="tabs">${tabs}</div><div class="help">${body}</div><button class="b alt" data-a="menu">BACK / ZURÜCK</button>`);
}
function controlsHint() {
  const el = $('#hint'); if (!el) return;
  el.className = game && game.track.c[0].y > H * .5 ? 'top' : ''; // keep it off the start grid
  if (mode === 'demo' || matchMedia('(pointer:coarse)').matches) { el.innerHTML = ''; return; }
  const sets = mode === 'local' && nLocal > 1
    ? Array.from({ length: nLocal }, (_, i) => `<div><div class="who" style="color:${Sim.COLORS[i]}">P${i + 1}</div>${[kb('←', '→', '↑', '↓'), kb('A', 'D', 'W', 'S'), kb('J', 'L', 'I', 'K')][i]}</div>`).join('')
    : `<div>${kb('←', '→', '↑', '↓')}</div><div class="or">or</div><div>${kb('A', 'D', 'W', 'S')}</div>`;
  el.innerHTML = `<div class="hintbox">${sets}<div class="leg2"><i class="s">◀ ▶</i> STEER<br><i class="g">▲</i> GAS<br><i class="b">▼</i> BRAKE<br><span>ESC = pause</span></div></div>`;
}

function screenOnline() {
  panel(`<h2>ONLINE</h2><p class="sub">Host erstellt ein Rennen, Freunde treten mit Code bei.</p>
    <input id="nm" maxlength="8" placeholder="DEIN NAME" value="${cfg.name}">
    <button class="b" data-a="host">RENNEN ERSTELLEN</button>
    <input id="code" maxlength="4" placeholder="CODE" style="margin-top:14px">
    <button class="b alt" data-a="join">BEITRETEN</button>
    <button class="b alt" data-a="menu">ZURÜCK</button>`);
}
function screenLobby() {
  const isHost = net.peer && !net.conn;
  panel(`<h2>LOBBY</h2>${isHost ? `<p class="sub">Code an Freunde schicken:</p><div class="code">${net.code}</div>` : '<p class="sub">Verbunden – warte auf Start durch Host…</p>'}
    <table>${net.lobby.map((n, i) => `<tr><td><span class="dot" style="background:${Sim.COLORS[i]}"></span>${esc(n)}</td><td>${i === 0 ? 'HOST' : ''}</td></tr>`).join('')}</table>
    <div class="sub">Freie Plätze werden mit Bots gefüllt.</div>
    ${isHost ? trackRow() + `<button class="b alt" data-a="upg">UPGRADES: ${cfg.upg ? 'AN' : 'AUS'}</button><button class="b" data-a="start">START</button>` : ''}
    <button class="b alt" data-a="menu">VERLASSEN</button>`);
}
function screenResults() {
  const r = Sim.rank(game), canAgain = mode !== 'client';
  panel(`<h2>ERGEBNIS</h2><div class="sub" style="margin:-6px 0 6px">BOTS: ${Sim.LEVELS[game.bots]}</div><table>${r.map((i, k) => {
    const c = game.cars[i];
    return `<tr><td>${['🥇', '🥈', '🥉'][k] || (k + 1) + '.'}&nbsp;<span class="dot" style="background:${c.color}"></span>${esc(c.name)}${i === me && mode !== 'local' ? ' ◀' : ''}${c.best ? `<br><small style="color:#8a93a6">beste Runde ${c.best.toFixed(2)}s</small>` : ''}</td><td>${c.fin ? c.ft.toFixed(2) + 's' : 'DNF'}</td></tr>`;
  }).join('')}</table>
    ${game.rec && game.rec.out.length ? '<div class="sub" style="color:#3dff7a">★ ' + game.rec.out.map(esc).join('<br>★ ') + '</div>' : ''}
    ${game.rec && game.rec.r.lap ? '<div class="sub">Streckenrekord Runde: ' + game.rec.r.lap.toFixed(2) + 's</div>' : ''}
    <button class="b alt" data-a="shop${mode === 'local' ? 0 : 0}r">WERKSTATT${game.rec && game.rec.wr ? ' (+' + game.rec.wr.join(' / +') + ' 🔧)' : ''}</button>
    ${canAgain ? '<button class="b" data-a="again">NOCHMAL</button>' : '<div class="sub">Warte auf Host…</div>'}
    <button class="b alt" data-a="menu">MENÜ</button>`);
}
function screenShop(p, back) {
  const pr = profiles[p], multi = p > 0 || (back === 'results' && mode === 'local' && nLocal > 1);
  const tabs = back === 'results' && mode === 'local' && nLocal > 1 ? `<div class="row">${Array.from({ length: nLocal }, (_, i) => `<button style="width:auto;flex:1;${i === p ? 'background:#ffd23d;color:#000' : ''}" data-a="shop${i}">P${i + 1}</button>`).join('')}</div>` : '';
  panel(`<h2>WERKSTATT</h2>${tabs}<p class="sub">Du hast <b style="color:#ffd23d">🔧 ${pr.wr}</b> · jede Stufe kostet ${UP_COST} 🔧</p>
    <table>${UPG.map(([k, n, d]) => { const l = pr.u[k]; return `<tr><td><b>${n}</b><br><small style="color:#8a93a6">${d}</small></td><td style="white-space:nowrap">${'●'.repeat(l)}${'○'.repeat(3 - l)}<br>${l >= 3 ? 'MAX' : `<button class="b" style="padding:6px 10px;margin:4px 0;font-size:14px;${pr.wr < UP_COST ? 'opacity:.35' : ''}" data-a="buy${k}${p}">KAUFEN</button>`}</td></tr>`; }).join('')}</table>
    <div class="hint">Schraubenschlüssel sammelst du im Rennen. Es gibt Bonus für Platz 1–3.${cfg.upg ? '' : '<br>Upgrades sind gerade AUS geschaltet.'}</div>
    <button class="b alt" data-a="${back === 'results' ? 'resultsBack' : 'menu'}">ZURÜCK</button>`);
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function toast(t) { const e = $('#toast'); e.textContent = t; e.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => e.hidden = true, 3500); }

ui.addEventListener('click', e => {
  const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
  initAudio();
  const nm = $('#nm'); if (nm) { cfg.name = nm.value.trim().toUpperCase().slice(0, 8); save(); }
  const T = TRACKS.length;
  if (a === 'tprev' || a === 'tnext') { delete urlOnly.track; }
  if (a === 'lprev' || a === 'lnext') { delete urlOnly.laps; }
  if (a === 'tprev' || a === 'tnext') { cfg.track = (cfg.track + (a === 'tnext' ? 1 : T - 1)) % T; save(); if (net.peer) screenLobby(); else screenMain(); }
  else if (a === 'lprev' || a === 'lnext') { cfg.laps = Math.max(1, Math.min(9, cfg.laps + (a === 'lnext' ? 1 : -1))); save(); if (net.peer) screenLobby(); else screenMain(); }
  else if (a === 'bprev' || a === 'bnext') { cfg.bots = (cfg.bots + (a === 'bnext' ? 1 : 3)) % 4; save(); if (net.peer) screenLobby(); else screenMain(); }
  else if (a === 'solo') startLocal(1);
  else if (a === 'local2') startLocal(2);
  else if (a === 'local3') startLocal(3);
  else if (a === 'snd') { cfg.sound = !cfg.sound; save(); if (!cfg.sound && engG) engG.gain.value = 0; screenMain(); }
  else if (/^help\d$/.test(a)) screenHelp(+a[4]);
  else if (a === 'mus') { cfg.music = !cfg.music; save(); initAudio(); screenMain(); }
  else if (a === 'online') screenOnline();
  else if (a === 'host') hostOnline();
  else if (a === 'join') joinOnline(($('#code').value || '').trim().toUpperCase());
  else if (a === 'start') hostStart();
  else if (a === 'again') { if (mode === 'host') hostStart(); else startLocal(nLocal); }
  else if (a === 'upg') { cfg.upg = !cfg.upg; save(); if (net.peer) screenLobby(); else screenMain(); }
  else if (/^shop\d$/.test(a)) screenShop(+a[4], mode !== 'demo' ? 'results' : 'menu');
  else if (/^shop\dr$/.test(a)) screenShop(mode === 'local' ? 0 : 0, 'results');
  else if (a === 'resultsBack') screenResults();
  else if (/^buy[gas]\d$/.test(a)) {
    const k = a[3], p = +a[4], pr = profiles[p];
    if (pr.wr >= UP_COST && pr.u[k] < 3) { pr.wr -= UP_COST; pr.u[k]++; saveProf(); beep(660, .12); }
    screenShop(p, mode !== 'demo' ? 'results' : 'menu');
  }
  else if (a === 'resume') setPause(false);
  else if (a === 'restart') { if (mode === 'host') hostStart(); else startLocal(nLocal); }
  else if (a === 'menu') backToMenu();
});

// ---------- online ----------
function closeNet() {
  try { net.peer && net.peer.destroy(); } catch (e) {}
  net = { peer: null, code: '', lobby: [], conn: null };
}
const PFX = 'ultrasprint-';
function hostOnline() {
  if (typeof Peer === 'undefined') return toast('Online nicht verfügbar (PeerJS konnte nicht geladen werden)');
  closeNet();
  const code = Array.from({ length: 4 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ'[Math.random() * 24 | 0]).join('');
  const peer = new Peer(PFX + code);
  net.peer = peer; net.code = code; net.lobby = [{ name: cfg.name || 'HOST', conn: null }];
  peer.on('open', () => screenLobby());
  peer.on('error', e => { if (e.type === 'unavailable-id') hostOnline(); else { toast('Netzwerkfehler: ' + e.type); } });
  peer.on('connection', conn => {
    const p = { name: 'GAST', conn };
    conn.on('open', () => {
      if (net.lobby.length >= 4 || game && mode === 'host' && game.ph !== 'done') { conn.send({ t: 'full' }); setTimeout(() => conn.close(), 300); return; }
      net.lobby.push(p); lobbyBroadcast();
    });
    conn.on('data', m => {
      if (m.t === 'hello') { p.name = String(m.name || 'GAST').slice(0, 8).toUpperCase(); p.u = m.u; lobbyBroadcast(); }
      else if (m.t === 'in' && game) {
        const c = game.cars[net.lobby.indexOf(p)];
        if (c && !c.autopilot) { c.steer = +m.s || 0; c.gas = m.g ? 1 : 0; c.brake = m.b ? 1 : 0; }
      }
    });
    conn.on('close', () => {
      const i = net.lobby.indexOf(p); if (i < 0) return;
      if (game && mode === 'host' && game.cars[i]) { game.cars[i].ai = true; game.cars[i].human = false; }
      net.lobby.splice(i, 1); if (!game || mode !== 'host') lobbyBroadcast();
    });
  });
}
function lobbyBroadcast() {
  const names = net.lobby.map(p => p.name);
  net.lobby.forEach(p => p.conn && p.conn.send({ t: 'lobby', names }));
  if (!game || mode === 'demo') screenLobby();
}
function hostStart() {
  const entries = net.lobby.map((p, i) => ({ name: p.name, human: true, u: !cfg.upg ? null : i === 0 ? profiles[0].u : p.u }));
  entries.forEach(e => { if (!e.u) e.u = { g: 0, a: 0, s: 0 }; });
  me = 0;
  beginGame('host', cfg.track, cfg.laps, entries, cfg.bots);
  net.lobby.forEach((p, i) => p.conn && p.conn.send({ t: 'start', track: cfg.track, laps: cfg.laps, bots: cfg.bots, entries, you: i }));
  snapT = 0;
}
function joinOnline(code) {
  if (typeof Peer === 'undefined') return toast('Online nicht verfügbar (PeerJS konnte nicht geladen werden)');
  if (code.length !== 4) return toast('Bitte 4-stelligen Code eingeben');
  closeNet();
  const peer = new Peer(); net.peer = peer;
  peer.on('error', e => toast(e.type === 'peer-unavailable' ? 'Kein Rennen mit diesem Code' : 'Netzwerkfehler: ' + e.type));
  peer.on('open', () => {
    const conn = peer.connect(PFX + code, { reliable: false });
    net.conn = conn;
    conn.on('open', () => { conn.send({ t: 'hello', name: cfg.name || 'GAST', u: profiles[0].u }); net.lobby = ['…']; screenLobby(); });
    conn.on('data', m => {
      if (m.t === 'lobby') { net.lobby = m.names; if (!game || mode === 'demo') screenLobby(); }
      else if (m.t === 'start') { me = m.you; beginGame('client', m.track, m.laps, m.entries, m.bots); inT = 0; }
      else if (m.t === 's' && game && mode === 'client') Sim.applySnap(game, m);
      else if (m.t === 'full') { toast('Rennen ist voll oder läuft bereits'); backToMenu(); }
    });
    conn.on('close', () => { if (net.conn === conn) { toast('Verbindung zum Host verloren'); backToMenu(); } });
  });
}
let snapT = 0, inT = 0, lastIn = '';
function netTick(dt) {
  snapT += dt;
  if (snapT >= 1 / 30) { snapT = 0; const m = Sim.snap(game); net.lobby.forEach(p => p.conn && p.conn.open && p.conn.send(m)); }
}
function sendInput(dt) {
  inT += dt;
  const i = readKeys(SOLO, true), s = JSON.stringify([i.steer, i.gas, i.brake]);
  if ((s !== lastIn || inT > .1) && inT > 1 / 30 && net.conn && net.conn.open) {
    net.conn.send({ t: 'in', s: i.steer, g: i.gas, b: i.brake }); lastIn = s; inT = 0;
  }
}

// ---------- main loop ----------
let last = performance.now(), acc = 0, prevCd = 99;
function frame(now) {
  const dt = Math.min(.1, (now - last) / 1000); last = now;
  if (game) {
    if (mode === 'client') {
      sendInput(dt);
      if (game.ph === 'count') game.cd -= dt; else game.rt += dt;
      for (const c of game.cars) {
        c.x += c.vx * dt; c.y += c.vy * dt;
        c.lat = -c.vx * Math.sin(c.a) + c.vy * Math.cos(c.a);
      }
    } else {
      if (mode === 'local') for (let i = 0; i < nLocal; i++) Object.assign(game.cars[i], (() => { const r = readKeys(nLocal === 1 ? SOLO : KEYSETS[i], i === 0); return { steer: r.steer, gas: r.gas, brake: r.brake }; })());
      if (mode === 'host') { const r = readKeys(SOLO, true), c = game.cars[0]; if (!c.autopilot) { c.steer = r.steer; c.gas = r.gas; c.brake = r.brake; } }
      if (!(paused && canFreeze())) { acc += dt; while (acc >= STEP) { Sim.step(game, STEP); acc -= STEP; } }
      if (mode === 'host') netTick(dt);
    }
    if (!(paused && canFreeze())) { skids(); lapTimes(); fx(dt); }
    if (game.ph === 'count') { const n = Math.ceil(game.cd - .5); if (n < prevCd && n >= 0 && mode !== 'demo') beep(n === 0 ? 880 : 440, n === 0 ? .5 : .15); prevCd = n; }
    if (game.ph === 'done' && !resultsShown) {
      if (mode === 'demo') startDemo();
      else { resultsShown = true; $('#touch').hidden = true; $('#menuBtn').hidden = true; game.rec = records(); setTimeout(screenResults, 700); }
    }
    engine();
  }
  { const h = $('#hint'); if (h) h.style.opacity = game && mode !== 'demo' && !paused && (game.ph === 'count' || (game.ph === 'race' && game.rt < 3)) ? 1 : 0; }
  syncMusic();
  render();
  requestAnimationFrame(frame);
}
function lapTimes() {
  if (game.ph === 'count') return;
  for (const c of game.cars) {
    const l = Math.floor(c.cum / N);
    if (c.ls === undefined) { c.ls = l; c.lt = 0; c.best = 0; c.lastLap = 0; }
    if (l > c.ls && l <= game.laps) {
      if (l >= 1) {
        c.lastLap = game.rt - c.lt; const nb = !c.best || c.lastLap < c.best; if (nb) c.best = c.lastLap;
        if (l === game.laps - 1 && game.laps > 1 && (mode === 'local' ? c.human : c === game.cars[me])) showBanner('FINAL LAP!', '', '#ff4a3d');
        c.flash = { t: performance.now(), txt: c.lastLap.toFixed(2) + 's' + (nb && l > 1 ? ' BESTZEIT!' : ''), best: nb };
      }
      c.lt = game.rt;
    }
    if (l > c.ls) c.ls = l;
  }
}
function records() {
  const mine = game.cars.filter((c, i) => mode === 'local' ? c.human : i === me);
  const key = String(game.track.idx), out = [];
  let rec = {}; try { rec = JSON.parse(localStorage.getItem('ultrasprint-rec') || '{}'); } catch (e) {}
  const r = rec[key] || (rec[key] = { lap: 0, race: {} });
  for (const c of mine) {
    if (c.best && (!r.lap || c.best < r.lap)) { r.lap = c.best; out.push(c.name + ': Rekord-Runde ' + c.best.toFixed(2) + 's'); }
    if (c.fin && (!r.race[game.laps] || c.ft < r.race[game.laps])) { r.race[game.laps] = c.ft; out.push(c.name + ': Rekord-Rennen ' + c.ft.toFixed(2) + 's'); }
  }
  try { localStorage.setItem('ultrasprint-rec', JSON.stringify(rec)); } catch (e) {}
  const rk = Sim.rank(game), wr = [];
  game.cars.forEach((c, i) => {
    const p = mode === 'local' ? (i < nLocal ? i : -1) : (i === me ? 0 : -1);
    if (p < 0) return;
    const pos = rk.indexOf(i), bonus = c.fin ? Math.max(0, [3, 2, 1, 0][pos] + (pos === 0 ? [-1, 0, 1, 2][game.bots] : 0)) : 0, got = c.wr + bonus;
    profiles[p].wr += got; wr.push(got);
  });
  saveProf();
  return { out, r, wr };
}
function skids() {
  for (const c of game.cars) {
    if (Math.abs(c.lat) > 55 || c.spin > 0) {
      sg.fillStyle = 'rgba(0,0,0,.18)';
      const ca = Math.cos(c.a), sa = Math.sin(c.a);
      for (const s of [-5, 5]) sg.fillRect(c.x - ca * 7 - sa * s - 1, c.y - sa * 7 + ca * s - 1, 2, 2);
    }
  }
}
function engine() {
  if (!ac || !cfg.sound || mode === 'demo' || (paused && canFreeze())) { if (engG) engG.gain.value = 0; return; }
  const c = game.cars[mode === 'local' ? 0 : me], v = Math.hypot(c.vx, c.vy);
  eng.frequency.value = 50 + v * .55 + (c.u.s * 6);
  engG.gain.value = game.ph === 'done' ? 0 : .04 + Math.min(.05, v / 6000);
}

// ---------- render ----------
function resize() {
  view.dpr = Math.min(2, devicePixelRatio || 1);
  view.s = Math.min(innerWidth / W, innerHeight / H);
  cv.style.width = W * view.s + 'px'; cv.style.height = H * view.s + 'px';
  cv.width = Math.round(W * view.s * view.dpr); cv.height = Math.round(H * view.s * view.dpr);
}
addEventListener('resize', resize);

function drawCar(c) {
  const now = performance.now();
  let lift = 0;
  if (c.air > 0) { if (!c._air) { c._air = true; c._as = now; } lift = Math.sin(Math.min(1, (now - c._as) / 900) * Math.PI); }
  else if (c._air) { c._air = false; burst(c.x, c.y, 10, '#c9b79a', 60, .5, 3); if (c === ownCar()) beep(120, .15, 'triangle', .2); }
  ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(c.a);
  ctx.fillStyle = lift ? '#0008' : '#0006'; ctx.fillRect(-9, -5, 22, 14); // shadow stays on the ground
  ctx.translate(0, -lift * 16); const sc = 1 + lift * .45; ctx.scale(sc, sc);
  if (c.boost > 0) { // flames
    const f = 6 + Math.random() * 8; ctx.fillStyle = '#ff7a1a'; ctx.beginPath(); ctx.moveTo(-11, -4); ctx.lineTo(-11 - f, 0); ctx.lineTo(-11, 4); ctx.fill();
    ctx.fillStyle = '#ffe36b'; ctx.beginPath(); ctx.moveTo(-11, -2); ctx.lineTo(-11 - f * .6, 0); ctx.lineTo(-11, 2); ctx.fill();
  }
  ctx.fillStyle = '#111'; for (const [x, y] of [[-8, -8], [5, -8], [-8, 5], [5, 5]]) ctx.fillRect(x, y, 6, 3);
  ctx.fillStyle = c.color; ctx.fillRect(-11, -6, 22, 12);
  ctx.fillStyle = '#fff8'; ctx.fillRect(-11, -1, 22, 2);
  ctx.fillStyle = '#10141c'; ctx.fillRect(1, -4, 5, 8);
  ctx.fillStyle = '#ffe9a0'; ctx.fillRect(10, -5, 2, 3); ctx.fillRect(10, 2, 2, 3);
  for (let k = 0; k < Math.min(3, Math.ceil((c.u.g + c.u.a + c.u.s) / 3)); k++) { ctx.fillStyle = '#ffd23d'; ctx.fillRect(-12, -5 + k * 4, 3, 3); }
  ctx.restore();
}
const ownCar = () => game && game.cars[mode === 'local' ? 0 : me];

// ---- particles (cosmetic only, never synced)
const parts = [];
function burst(x, y, n, col, speed, life, size) {
  for (let i = 0; i < n && parts.length < 400; i++) {
    const a = Math.random() * 6.283, v = Math.random() * speed;
    parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life, max: life, col, size });
  }
}
function fx(dt) {
  for (const c of game.cars) {
    const sp = Math.hypot(c.vx, c.vy);
    if (c._ps !== undefined) {
      if (c._ps - sp > 45 && !c.air) { burst(c.x, c.y, 10, '#ffb84a', 160, .35, 2); if (c === ownCar()) beep(90, .12, 'sawtooth', .18); }
      if (c.wr > (c._wr || 0)) { burst(c.x, c.y, 16, '#ffd23d', 120, .6, 2.5); if (c === ownCar()) beep(1200, .1, 'square', .1); }
      if (c.boost > 0 && !c._bo && c === ownCar()) beep(260, .35, 'sawtooth', .12);
    }
    if (c.fin && !c._fin) {
      c._fin = true; confetti(c.x, c.y);
      if (mode === 'local' ? c.human : c === game.cars[me]) { const pos = Sim.rank(game).indexOf(c.i) + 1; showBanner(pos === 1 ? 'YOU WIN!' : 'FINISH!', `P${pos}  ·  ${c.ft.toFixed(2)}s`, pos === 1 ? '#3dff7a' : '#ffd23d'); beep(pos === 1 ? 988 : 660, .4, 'square', .12); }
    }
    c._ps = sp; c._wr = c.wr; c._bo = c.boost > 0;
    if ((Math.abs(c.lat) > 70 || c.spin > 0) && sp > 60 && !c.air && parts.length < 400) parts.push({ x: c.x - Math.cos(c.a) * 8, y: c.y - Math.sin(c.a) * 8, vx: -c.vx * .1, vy: -c.vy * .1, life: .55, max: .55, col: '#cfcfd6', size: 4, smoke: 1 });
  }
  for (let i = parts.length - 1; i >= 0; i--) { const p = parts[i]; p.life -= dt; if (p.life <= 0) { parts.splice(i, 1); continue; } p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= .94; p.vy *= .94; }
}
function drawParts() {
  for (const p of parts) {
    const f = p.life / p.max; ctx.globalAlpha = p.smoke ? f * .5 : f; ctx.fillStyle = p.col;
    const s = p.smoke ? p.size * (2 - f) : p.size; ctx.fillRect(p.x - s / 2, p.y - s / 2, s, s);
  }
  ctx.globalAlpha = 1;
}
// ---------- trackside extras: LED scoreboard, gantry, flags, start lights, banners ----------
const fmtT = t => { const mn = Math.floor(t / 60), s = t - mn * 60; return `${mn}:${s < 10 ? '0' : ''}${s.toFixed(1)}`; };
function drawBoard() {
  const bd = bgFor(game.track.idx).board; if (!bd) return;
  const x0 = bd.x - bd.w / 2, y0 = bd.y - bd.h / 2, fs = Math.floor(bd.h / 7.6), r = Sim.rank(game), ld = game.cars[r[0]], tr = game.track;
  ctx.fillStyle = '#0006'; ctx.fillRect(x0 + 5, y0 + 6, bd.w, bd.h);                       // shadow
  ctx.fillStyle = '#3a4152'; ctx.fillRect(x0 - 4, y0 - 4, bd.w + 8, bd.h + 8);             // frame
  ctx.fillStyle = '#05070c'; ctx.fillRect(x0, y0, bd.w, bd.h);
  ctx.save(); ctx.beginPath(); ctx.rect(x0, y0, bd.w, bd.h); ctx.clip();
  ctx.font = `bold ${fs}px "Courier New",monospace`; ctx.textBaseline = 'middle';
  const rowH = bd.h / 5.2, led = '#ffcf4a';
  const lap = Math.min(game.laps, Math.max(0, Math.floor(ld.cum / N)) + 1);
  ctx.fillStyle = '#11151f'; ctx.fillRect(x0, y0, bd.w, rowH);
  ctx.fillStyle = led; ctx.textAlign = 'left'; ctx.fillText(`LAP ${lap}/${game.laps}`, x0 + 8, y0 + rowH / 2 + 1);
  ctx.textAlign = 'right'; ctx.fillText(fmtT(game.ph === 'count' ? 0 : game.rt), x0 + bd.w - 8, y0 + rowH / 2 + 1);
  r.forEach((i, k) => {
    const c = game.cars[i], y = y0 + rowH * (k + 1) + rowH / 2, mine = mode === 'local' ? c.human : i === me;
    if (k === 0) { ctx.fillStyle = '#2a2208'; ctx.fillRect(x0, y - rowH / 2, bd.w, rowH); }
    ctx.textAlign = 'left'; ctx.fillStyle = k === 0 ? '#ffd23d' : led; ctx.fillText(String(k + 1), x0 + 8, y + 1);
    ctx.fillStyle = c.color; ctx.fillRect(x0 + 8 + fs, y - fs / 2 + 1, fs * .6, fs * .8);
    ctx.fillStyle = '#e8ecf5'; ctx.fillText((mine && mode !== 'local' ? '>' : '') + c.name.slice(0, bd.w > 150 ? 7 : 5), x0 + 12 + fs * 1.9, y + 1);
    ctx.textAlign = 'right'; ctx.fillStyle = c.fin ? '#3dff7a' : led;
    ctx.fillText(c.fin ? fmtT(c.ft) : k === 0 ? 'LEAD' : '+' + Math.max(0, (ld.cum - c.cum) * tr.len / N / 280).toFixed(1), x0 + bd.w - 8, y + 1);
  });
  ctx.fillStyle = 'rgba(0,0,0,.28)'; for (let y = y0; y < y0 + bd.h; y += 3) ctx.fillRect(x0, y, bd.w, 1); // scanlines
  ctx.restore();
  ctx.fillStyle = '#2b3140'; ctx.fillRect(x0 + 18, y0 + bd.h + 4, 7, 9); ctx.fillRect(x0 + bd.w - 25, y0 + bd.h + 4, 7, 9); // legs
}
function drawGantry() {
  const tr = game.track, p = tr.c[0], hw = tr.hw + 10, t = performance.now() / 1000;
  ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(tr.ang[0]);
  ctx.fillStyle = '#0005'; ctx.fillRect(2, -hw + 7, 10, hw * 2);
  for (const s of [-1, 1]) { // posts with blinking lamps
    ctx.fillStyle = '#2b3140'; ctx.fillRect(-8, s * hw - 7, 16, 14);
    ctx.fillStyle = Math.floor(t * 3) % 2 ? '#ff4a3d' : '#7a1d17'; ctx.beginPath(); ctx.arc(0, s * hw, 3, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = .93; // checkered beam, drawn above the cars like an overhead gantry
  const n = Math.round(hw * 2 / 8);
  for (let i = 0; i < n; i++) for (let r = 0; r < 2; r++) { ctx.fillStyle = (i + r) % 2 ? '#f5f5f5' : '#111'; ctx.fillRect(-5 + r * 5, -hw + i * (hw * 2 / n), 5, hw * 2 / n); }
  ctx.globalAlpha = 1; ctx.restore();
  for (const side of [-1, 1]) { // marshals' waving flags
    const q = Sim.at(tr, 4, side * (tr.hw + 24)); if (q.x < 12 || q.x > W - 36 || q.y < 60 || q.y > H - 12) continue;
    ctx.fillStyle = '#0004'; ctx.fillRect(q.x + 2, q.y + 2, 3, 3);
    ctx.fillStyle = '#ccd'; ctx.fillRect(q.x - 1, q.y - 30, 2.5, 32);
    for (let c = 0; c < 6; c++) for (let r = 0; r < 3; r++) {
      ctx.fillStyle = (c + r) % 2 ? '#f5f5f5' : '#111';
      ctx.fillRect(q.x + 2 + c * 4, q.y - 30 + r * 5 + Math.sin(t * 8 + c * .9 + side) * (1 + c * .35), 4.2, 5.2);
    }
  }
}
let banner = null;
function showBanner(txt, sub, col) { banner = { t: performance.now(), txt, sub: sub || '', col: col || '#ffd23d' }; }
function drawStartLights() {
  if (game.ph !== 'count' && !(game.ph === 'race' && game.rt < 1.4)) return;
  const n = Math.ceil(game.cd - .5), lit = game.ph === 'count' ? Math.max(0, Math.min(3, 4 - n)) : 3, go = game.ph !== 'count' || n <= 0, cx = W / 2, cy = H / 2 - 64;
  ctx.fillStyle = '#0009'; ctx.fillRect(cx - 62, cy - 20, 124, 40); ctx.strokeStyle = '#555'; ctx.lineWidth = 2; ctx.strokeRect(cx - 62, cy - 20, 124, 40);
  for (let i = 0; i < 3; i++) {
    const on = i < lit || go; ctx.fillStyle = on ? (go ? '#3dff7a' : '#ff2a1d') : '#2a0d0b';
    ctx.beginPath(); ctx.arc(cx + (i - 1) * 38, cy, 13, 0, 7); ctx.fill();
    if (on) { ctx.fillStyle = go ? '#b8ffd0' : '#ff9a90'; ctx.beginPath(); ctx.arc(cx + (i - 1) * 38 - 4, cy - 4, 4, 0, 7); ctx.fill(); }
  }
}
function drawBanner() {
  if (!banner) return;
  const age = (performance.now() - banner.t) / 1000; if (age > 2.8) { banner = null; return; }
  const k = Math.min(1, age * 5), out = age > 2.3 ? (2.8 - age) / .5 : 1, y = H / 2 - 120, h = 64;
  ctx.save(); ctx.globalAlpha = out; ctx.translate(W / 2, y);
  ctx.scale(.6 + .4 * k, .6 + .4 * k);
  ctx.fillStyle = '#000c'; ctx.fillRect(-250, -h / 2, 500, h);
  const off = (performance.now() / 60) % 16;
  for (const sy of [-h / 2, h / 2 - 8]) for (let x = -250 - 16 + off; x < 250; x += 8) { const cx = Math.max(-250, x); const w = Math.min(x + 8, 250) - cx; if (w <= 0) continue; ctx.fillStyle = ((x + 400) / 8 | 0) % 2 ? '#fff' : '#111'; ctx.fillRect(cx, sy, w, 8); }
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = 'bold 34px "Courier New",monospace';
  ctx.lineWidth = 6; ctx.strokeStyle = '#000'; ctx.fillStyle = banner.col;
  ctx.strokeText(banner.txt, 0, banner.sub ? -6 : 0); ctx.fillText(banner.txt, 0, banner.sub ? -6 : 0);
  if (banner.sub) { ctx.font = 'bold 15px "Courier New",monospace'; ctx.fillStyle = '#fff'; ctx.fillText(banner.sub, 0, 20); }
  ctx.restore();
}
function confetti(x, y) {
  const cols = ['#ff4a3d', '#3d8bff', '#ffd23d', '#3dff7a', '#ff3dd0', '#fff'];
  for (let i = 0; i < 46 && parts.length < 420; i++) {
    const a = Math.random() * 6.283, v = 60 + Math.random() * 220;
    parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1.3 + Math.random() * .6, max: 1.9, col: cols[i % 6], size: 3 + Math.random() * 2 });
  }
}
function render() {
  const k = view.s * view.dpr;
  ctx.setTransform(k, 0, 0, k, 0, 0);
  ctx.fillStyle = '#0b0d12'; ctx.fillRect(0, 0, W, H);
  if (!game) return;
  ctx.drawImage(bgFor(game.track.idx), 0, 0, W, H);
  ctx.drawImage(skid, 0, 0);
  drawBoard();
  const t = performance.now() / 1000;
  for (const p of game.pk) { // wrenches
    ctx.save(); ctx.translate(p.x, p.y + Math.sin(t * 4) * 2); ctx.rotate(Math.sin(t * 2) * .3);
    ctx.fillStyle = '#ffd23d'; ctx.fillRect(-9, -3, 18, 6); ctx.beginPath(); ctx.arc(-9, 0, 6, 0, 7); ctx.arc(9, 0, 6, 0, 7); ctx.fill();
    ctx.fillStyle = '#3a3a42'; ctx.fillRect(-12, -2, 4, 4); ctx.fillRect(8, -2, 4, 4); ctx.restore();
  }
  for (const q of game.cones) { // pylons
    ctx.fillStyle = '#0005'; ctx.beginPath(); ctx.arc(q.x + 1.5, q.y + 2, 6, 0, 7); ctx.fill();
    ctx.fillStyle = '#ff7a1a'; ctx.beginPath(); ctx.arc(q.x, q.y, 6, 0, 7); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(q.x, q.y, 3.6, 0, 7); ctx.fill();
    ctx.fillStyle = '#ff7a1a'; ctx.beginPath(); ctx.arc(q.x, q.y, 1.8, 0, 7); ctx.fill();
  }
  game.cars.slice().sort((a, b) => (a.air > 0) - (b.air > 0)).forEach(drawCar);
  drawParts();
  drawGantry();
  if (game.ph === 'count' && mode !== 'demo') { // who is who during the countdown
    ctx.font = 'bold 13px "Courier New",monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    game.cars.forEach((c, i) => {
      const mineLocal = mode === 'local' ? c.human : i === me; if (!mineLocal && mode === 'local') return;
      const label = mode === 'local' ? (nLocal > 1 ? 'P' + (i + 1) : 'YOU') : (i === me ? 'YOU' : c.name.slice(0, 7));
      const w = ctx.measureText(label).width + 12, x = c.x, y = c.y - 24;
      ctx.fillStyle = c.color; ctx.fillRect(x - w / 2, y - 9, w, 18);
      ctx.beginPath(); ctx.moveTo(x - 5, y + 9); ctx.lineTo(x + 5, y + 9); ctx.lineTo(x, y + 15); ctx.fill();
      ctx.fillStyle = '#000'; ctx.fillText(label, x, y);
    });
  }
  for (const c of game.cars) { // lap-time popups for human-driven cars
    if (!c.flash || (mode === 'local' ? !c.human : c !== game.cars[me])) continue;
    const age = (performance.now() - c.flash.t) / 1000; if (age > 2.2) continue;
    ctx.globalAlpha = Math.min(1, 2.2 - age); ctx.font = 'bold 18px "Courier New",monospace'; ctx.textAlign = 'center';
    ctx.lineWidth = 4; ctx.strokeStyle = '#000'; ctx.fillStyle = c.flash.best ? '#3dff7a' : '#fff';
    const y = c.y - 34 - age * 12; ctx.strokeText(c.flash.txt, c.x, y); ctx.fillText(c.flash.txt, c.x, y); ctx.globalAlpha = 1;
  }
  hud();
  if (mode !== 'demo') { drawStartLights(); drawBanner(); }
}
function hud() {
  const r = Sim.rank(game), ld = game.cars[r[0]], tr = game.track;
  ctx.fillStyle = '#000b'; ctx.fillRect(0, 0, W, 38);
  ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  { // clock + speedometer cell
    const t = game.ph === 'count' ? 0 : game.rt, mn = Math.floor(t / 60), sc = t - mn * 60;
    ctx.fillStyle = '#fff'; ctx.font = 'bold 20px "Courier New",monospace'; ctx.fillText(`${mn}:${sc < 10 ? '0' : ''}${sc.toFixed(2)}`, 12, 12);
    const mc = game.cars[mode === 'local' ? 0 : me];
    if (mode !== 'demo' && mc) {
      const v = Math.hypot(mc.vx, mc.vy), top = 330 * 1.18 + 20, f = Math.min(1, v / top);
      ctx.fillStyle = '#2a3142'; ctx.fillRect(12, 25, 120, 8);
      ctx.fillStyle = f > .85 ? '#ff4a3d' : f > .6 ? '#ffd23d' : '#3dff7a'; ctx.fillRect(12, 25, 120 * f, 8);
      ctx.fillStyle = '#aab'; ctx.font = '12px "Courier New",monospace'; ctx.fillText(Math.round(v * .65) + ' km/h', 140, 29);
    }
  }
  r.forEach((i, k) => {
    const c = game.cars[i], lap = Math.min(game.laps, Math.max(0, Math.floor(c.cum / N)) + 1), x = 218 + k * 195;
    if (k === 0) { ctx.strokeStyle = '#ffd23d'; ctx.lineWidth = 2; ctx.strokeRect(x - 4, 2, 190, 34); }
    ctx.fillStyle = c.color; ctx.fillRect(x, 6, 12, 12);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 15px "Courier New",monospace';
    ctx.fillText(`${k + 1}. ${c.name.slice(0, 7)}${i === me && mode !== 'local' ? '*' : ''}`, x + 18, 12);
    ctx.textAlign = 'right'; ctx.fillText(c.fin ? 'ZIEL' : `L${lap}/${game.laps}`, x + 180, 12); ctx.textAlign = 'left';
    ctx.font = '12px "Courier New",monospace'; ctx.fillStyle = '#aab';
    let gap = k === 0 ? 'FÜHRT' : '+' + Math.max(0, (ld.cum - c.cum) * tr.len / N / 280).toFixed(1) + 's';
    if (c.fin) gap = c.ft.toFixed(2) + 's';
    ctx.fillText(gap + (c.wr ? '  🔧' + c.wr : ''), x + 18, 28);
    ctx.textAlign = 'right'; ctx.fillText(c.best ? 'BEST ' + c.best.toFixed(1) : '', x + 180, 28); ctx.textAlign = 'left';
  });
  ctx.textAlign = 'center';
  if (game.ph === 'race' && game.rt > 2) { // crown over the leader, arrow over me
    ctx.save(); ctx.translate(ld.x, ld.y - 22); ctx.fillStyle = '#ffd23d'; ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(-8, 5); ctx.lineTo(-8, -3); ctx.lineTo(-4, 1); ctx.lineTo(0, -6); ctx.lineTo(4, 1); ctx.lineTo(8, -3); ctx.lineTo(8, 5); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
  }
  if (mode === 'host' || mode === 'client') {
    const m = game.cars[me]; ctx.save(); ctx.translate(m.x, m.y - 14); ctx.fillStyle = '#fff'; ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(-5, -5); ctx.lineTo(5, -5); ctx.lineTo(0, 2); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
  }
  if (mode === 'demo') {
    ctx.textAlign = 'center'; return;
  }
  ctx.textAlign = 'center'; ctx.font = 'bold 56px "Courier New",monospace';
  if (game.ph === 'count') {
    const n = Math.ceil(game.cd - .5);
    ctx.lineWidth = 8; ctx.strokeStyle = '#000'; ctx.fillStyle = n > 0 ? '#ffd23d' : '#3dff7a';
    const txt = n > 0 ? String(Math.min(3, n)) : 'GO!';
    ctx.strokeText(txt, W / 2, H / 2 - 122); ctx.fillText(txt, W / 2, H / 2 - 122);
  } else if (game.ph === 'race' && game.rt < 1) {
    ctx.lineWidth = 8; ctx.strokeStyle = '#000'; ctx.fillStyle = '#3dff7a'; ctx.strokeText('GO!', W / 2, H / 2 - 122); ctx.fillText('GO!', W / 2, H / 2 - 122);
  }
  if (game.ph === 'race' && game.endAt && mode !== 'client') {
    ctx.font = 'bold 18px "Courier New",monospace'; ctx.fillStyle = '#ffd23d';
    ctx.fillText('ZIEL! Noch ' + Math.max(0, Math.ceil(game.endAt - game.rt)) + 's', W / 2, 60);
  }
}

$('#menuBtn').addEventListener('click', () => { initAudio(); setPause(!paused); });
window.__us = { mus, get ac() { return ac; } }; // debug handle for tests
// ---------- boot ----------
resize(); startDemo(); screenMain();
{ // deep link for testing: ?go=solo&track=2&laps=1
  const q = new URLSearchParams(location.search);
  if (q.has('track')) { urlOnly.track = cfg.track; cfg.track = Math.max(0, Math.min(TRACKS.length - 1, +q.get('track') || 0)); }
  if (q.has('laps')) { urlOnly.laps = cfg.laps; cfg.laps = Math.max(1, Math.min(9, +q.get('laps') || 3)); }
  screenMain(); // redraw with the link's values
  if (q.get('go') === 'solo') startLocal(1);
  if (q.has('help')) screenHelp(+q.get('help') || 0);
  if (q.get('go') === 'local') startLocal(Math.max(2, Math.min(3, +q.get('n') || 2)));
}
requestAnimationFrame(frame);
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
