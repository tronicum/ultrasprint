// ULTRASPRINT – deterministic-ish race simulation (no DOM). Runs in browser and node.
(function (root) {
'use strict';
const W = 1000, H = 640, N = 480;
const COLORS = ['#ff4a3d', '#3d8bff', '#ffd23d', '#3dff7a'];
const BOT_NAMES = ['TURBO', 'NITRO', 'DRIFTER', 'ZAP'];
const LEVELS = ['EASY', 'NORMAL', 'HARD', 'INSANE'];
const SKILL = [.62, .78, .9, .965];         // target speed relative to the car's top speed
const WOBBLE = [.28, .12, .04, .02];          // steering noise
const MISTAKE = [.35, .12, .04, .015];         // brain-fades per second
const CAUTION = [1.4, 1.1, 1, .92];         // how much corners slow them
const CATCHUP = [.7, .35, .12, .12];          // rubber banding strength vs. the leading human

const TRACKS = typeof module !== 'undefined' ? require('./tracks.js') : root.TRACK_DEFS;

// centripetal Catmull-Rom (alpha .5): no cusps or self-loops on unevenly spaced control points
function cr(p0, p1, p2, p3, t) {
  const k = (a, b) => Math.max(1e-3, Math.sqrt(Math.hypot(b.x - a.x, b.y - a.y)));
  const t0 = 0, t1 = t0 + k(p0, p1), t2 = t1 + k(p1, p2), t3 = t2 + k(p2, p3), u = t1 + (t2 - t1) * t;
  const mix = (a, b, ta, tb) => ({ x: a.x + (b.x - a.x) * (u - ta) / (tb - ta), y: a.y + (b.y - a.y) * (u - ta) / (tb - ta) });
  const A1 = mix(p0, p1, t0, t1), A2 = mix(p1, p2, t1, t2), A3 = mix(p2, p3, t2, t3);
  const B1 = mix(A1, A2, t0, t2), B2 = mix(A2, A3, t1, t3);
  return mix(B1, B2, t1, t2);
}

const trackCache = {};
function buildTrack(idx) {
  if (trackCache[idx]) return trackCache[idx];
  const def = TRACKS[idx];
  const P = def.pts.map(p => ({ x: p[0], y: p[1] })), n = P.length, dense = [];
  for (let i = 0; i < n; i++)
    for (let s = 0; s < 40; s++) dense.push(cr(P[(i + n - 1) % n], P[i], P[(i + 1) % n], P[(i + 2) % n], s / 40));
  const M = dense.length, cum = [0];
  for (let k = 1; k <= M; k++) {
    const a = dense[k % M], b = dense[k - 1];
    cum[k] = cum[k - 1] + Math.hypot(a.x - b.x, a.y - b.y);
  }
  const len = cum[M], c = [];
  let k = 0;
  for (let i = 0; i < N; i++) {
    const target = len * i / N;
    while (cum[k + 1] < target) k++;
    const f = (target - cum[k]) / (cum[k + 1] - cum[k]), a = dense[k], b = dense[(k + 1) % M];
    c.push({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f });
  }
  const ang = c.map((p, i) => Math.atan2(c[(i + 1) % N].y - p.y, c[(i + 1) % N].x - p.x));
  const tr = { idx, name: def.name, hw: def.hw, c, ang, N, len };
  tr.oil = def.oil.map(([f, l]) => { const q = at(tr, f * N, l * def.hw * .7); q.r = 20; q.j = Math.floor(f * N); q.lat = l * def.hw * .7; return q; });
  const L = (f, l) => { const j = Math.floor(f * N), q = at(tr, j, l * def.hw); q.j = j; q.lat = l * def.hw; return q; };
  tr.theme = def.theme || 'grass';
  tr.cones = (def.cones || []).flatMap(([f, ls]) => ls.map(l => { const q = L(f, l); q.r = 6; return q; }));
  tr.ramps = (def.ramps || []).map(([f, l]) => { const q = L(f, l); q.w = def.hw * .42; q.len = 16; return q; });
  tr.boost = (def.boost || []).map(([f, l]) => { const q = L(f, l); q.w = def.hw * .36; q.len = 18; return q; });
  return (trackCache[idx] = tr);
}

// point on track at (float) index j, lateral offset lat (positive = right of travel direction)
function at(tr, j, lat) {
  const i = ((Math.floor(j) % N) + N) % N, a = tr.ang[i], q = tr.c[i];
  return { x: q.x - Math.sin(a) * lat, y: q.y + Math.cos(a) * lat, a };
}

function closest(tr, x, y, hint, win) {
  const c = tr.c;
  const lo = hint == null ? 0 : Math.floor(hint) - win, hi = hint == null ? N - 1 : Math.floor(hint) + win;
  let best = 1e18, bj = 0, bt = 0, bx = 0, by = 0;
  for (let k = lo; k <= hi; k++) {
    const j = ((k % N) + N) % N, a = c[j], b = c[(j + 1) % N];
    const dx = b.x - a.x, dy = b.y - a.y;
    let t = ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy);
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const px = a.x + dx * t, py = a.y + dy * t, d = (x - px) * (x - px) + (y - py) * (y - py);
    if (d < best) { best = d; bj = j; bt = t; bx = px; by = py; }
  }
  return { p: bj + bt, d: Math.sqrt(best), px: bx, py: by };
}

function newRace(trackIdx, laps, entries, opts) {
  const L = clamp(opts && opts.bots != null ? opts.bots | 0 : 1, 0, 3);
  const tr = buildTrack(trackIdx), cars = [];
  const hs = entries.filter(e => e.human), lv = u => u ? u.g + u.a + u.s : 0;
  const avg = hs.length ? Math.min(3, Math.floor(hs.reduce((t, e) => t + lv(e.u), 0) / hs.length / 3 * .9)) : 1;
  for (let i = 0; i < 4; i++) {
    const e = entries[i] || { name: BOT_NAMES[i], human: false };
    let u = e.human ? e.u : null;
    if (!u) { const b0 = [0, avg, Math.min(3, avg + 1), Math.min(3, avg + 2)][L]; u = { g: b0, a: b0, s: b0 }; const k = 'gas'[Math.random() * 3 | 0]; if (L && b0 < 3 && Math.random() < .5) u[k]++; }
    u = { g: clamp(u.g | 0, 0, 3), a: clamp(u.a | 0, 0, 3), s: clamp(u.s | 0, 0, 3) };
    const off = 8 + i * 5, j = N - off, q = at(tr, j, (i % 2 ? 1 : -1) * 14);
    cars.push({
      i, name: e.name, color: COLORS[i], ai: !e.human, human: !!e.human,
      x: q.x, y: q.y, a: q.a, vx: 0, vy: 0, last: j, cum: -off,
      fin: false, ft: 0, u, wr: 0, spin: 0, spinDir: 1,
      steer: 0, gas: 0, brake: 0,
      skill: SKILL[L] + .012 * (3 - i) + Math.random() * .02, lane: (Math.random() - .5) * .9,
      n1: Math.random() * 6.28, n2: Math.random() * 6.28, dodge: Math.random() < [0, .5, 1, 1][L], mist: 0, mistDir: 1,
      stuck: 0, rev: 0, lat: 0, air: 0, boost: 0, padCd: 0, rampCd: 0, oilCd: 0,
    });
  }
  return { track: tr, laps, bots: L, cars, ph: 'count', cd: 3.5, t: 0, rt: 0, endAt: 0, pk: [], pkT: 4, cones: tr.cones.map(q => ({ x: q.x, y: q.y, vx: 0, vy: 0 })), hasHuman: cars.some(c => c.human) };
}

const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const norm = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
const maxV = c => 330 * (1 + .06 * c.u.s);

function aiControl(s, c, dt) {
  const tr = s.track, spd = Math.hypot(c.vx, c.vy);
  if (c.rev > 0) { c.rev -= dt; c.gas = 0; c.brake = 1; c.steer = c.revSteer; return; }
  const L = s.bots == null ? 1 : s.bots, la = 9 + spd * .05, j = c.last + la;
  let lat = c.lane * tr.hw * .5;
  if (c.dodge) for (const o of tr.oil) {
    const ahead = ((o.j - c.last) % N + N) % N;
    if (ahead < la + 30 && Math.abs(o.lat - lat) < 34) lat = clamp(o.lat + (o.lat > 0 || lat > o.lat && o.lat > -5 ? -1 : 1) * 38, -tr.hw * .72, tr.hw * .72);
  }
  const tp = at(tr, j, lat);
  const err = norm(Math.atan2(tp.y - c.y, tp.x - c.x) - c.a);
  c.steer = clamp(err * 2.4 + WOBBLE[L] * (Math.sin(s.t * 1.3 + c.n1) + Math.sin(s.t * 2.9 + c.n2)) * .5, -1, 1);
  if (c.mist > 0) { c.mist -= dt; c.steer = clamp(c.steer + c.mistDir * .7, -1, 1); }
  else if (Math.random() < MISTAKE[L] * dt) { c.mist = .45; c.mistDir = Math.random() < .5 ? -1 : 1; }
  const i0 = ((Math.floor(c.last + la) % N) + N) % N, i1 = (i0 + Math.floor(la * 2.2)) % N;
  const curv = Math.abs(norm(tr.ang[i1] - tr.ang[i0]));
  let target = c.skill * maxV(c) * (1 - Math.min(.5, curv * .9 * CAUTION[L])) * (1 - Math.min(.4, Math.abs(err) * .4));
  if (CATCHUP[L]) { // rubber band against the leading human still racing
    let hm = -1e9; for (const o of s.cars) if (o.human && !o.autopilot && !o.fin && o.cum > hm) hm = o.cum;
    if (hm > -1e9) { const d = c.cum - hm; if (d > 50) target *= 1 - CATCHUP[L] * .25 * Math.min(1, (d - 50) / 150); else if (d < -50) target *= 1 + CATCHUP[L] * .12 * Math.min(1, (-d - 50) / 150); }
  }
  c.gas = spd < target ? 1 : 0;
  c.brake = spd > target * 1.3 ? 1 : 0;
  if (spd < 25 && s.rt > 1.5) c.stuck += dt; else c.stuck = Math.max(0, c.stuck - dt);
  if (c.stuck > .7) { c.stuck = 0; c.rev = .9; c.revSteer = c.steer > 0 ? -1 : 1; }
}

function drive(s, c, dt) {
  const tr = s.track, ca = Math.cos(c.a), sa = Math.sin(c.a);
  let v = c.vx * ca + c.vy * sa, lat = -c.vx * sa + c.vy * ca;
  c.padCd -= dt; c.rampCd -= dt; c.oilCd -= dt;
  const mv = maxV(c) * (c.boost > 0 ? 1.4 : 1), acc = 380 * (1 + .09 * c.u.a);
  if (c.boost > 0) { c.boost -= dt; if (v < mv) v += 520 * dt; }
  if (c.air > 0) {
    c.air -= dt; lat *= Math.exp(-.3 * dt);
  } else if (c.spin > 0) {
    c.spin -= dt; c.a += c.spinDir * 9 * dt * (c.spin > .2 ? 1 : 0);
    lat *= Math.exp(-.8 * dt);
  } else {
    if (c.gas && v < mv) v += acc * dt;
    if (c.brake) v -= (v > 0 ? 700 : 300) * dt;
    if (v < -110) v = -110;
    c.a += c.steer * 2.9 * (1 + .04 * c.u.g) * clamp(v / 110, -1, 1) * (1 - .25 * Math.max(0, v) / mv) * dt;
    lat *= Math.exp(-5.5 * (1 + .18 * c.u.g) * dt);
  }
  v -= v * .35 * dt;
  if (v > mv) v -= (v - mv) * Math.min(1, 4 * dt);
  const c2 = Math.cos(c.a), s2 = Math.sin(c.a);
  c.vx = c2 * v - s2 * lat; c.vy = s2 * v + c2 * lat; c.lat = lat;
  c.x += c.vx * dt; c.y += c.vy * dt;

  // walls
  const cl = closest(tr, c.x, c.y, c.last, 14), limit = tr.hw - 9;
  if (cl.d > limit) {
    const ox = (c.x - cl.px) / cl.d, oy = (c.y - cl.py) / cl.d;
    c.x = cl.px + ox * limit; c.y = cl.py + oy * limit;
    const vn = c.vx * ox + c.vy * oy;
    if (vn > 0) { c.vx -= 1.35 * vn * ox; c.vy -= 1.35 * vn * oy; c.vx *= .96; c.vy *= .96; c.hit = vn; }
  }
  // progress
  let d = cl.p - c.last;
  if (d > N / 2) d -= N; else if (d < -N / 2) d += N;
  c.cum += d; c.last = cl.p;
}

function step(s, dt) {
  s.t += dt;
  if (s.ph === 'count') {
    s.cd -= dt;
    if (s.cd <= 0) { s.ph = 'race'; s.rt = 0; }
    return;
  }
  if (s.ph === 'done') { for (const c of s.cars) { c.gas = 0; c.brake = 0; } }
  s.rt += dt;
  const total = s.laps * N;
  for (const c of s.cars) {
    c.hit = 0;
    if (c.ai || c.fin) { if (c.fin && !c.ai) { c.ai = true; c.autopilot = true; } aiControl(s, c, dt); }
    drive(s, c, dt);
    if (!c.fin && c.cum >= total) { c.fin = true; c.ft = s.rt; if (!s.endAt) s.endAt = s.rt + 25; }
  }
  // boost pads + jump ramps
  const onPad = (c, p) => { const dx = c.x - p.x, dy = c.y - p.y, ca = Math.cos(p.a), sa = Math.sin(p.a); return Math.abs(dx * ca + dy * sa) < p.len / 2 && Math.abs(-dx * sa + dy * ca) < p.w; };
  for (const c of s.cars) {
    if (c.air > 0) continue;
    for (const p of s.track.boost) if (c.padCd <= 0 && onPad(c, p)) { c.boost = 1.3; c.padCd = .6; }
    for (const p of s.track.ramps) if (c.rampCd <= 0 && onPad(c, p) && c.vx * Math.cos(p.a) + c.vy * Math.sin(p.a) > 110) { c.air = .5 + Math.min(.5, Math.hypot(c.vx, c.vy) / 700); c.rampCd = 1.4; }
  }
  // cones: light bodies that get shoved around; hitting one scrubs a little speed
  for (const q of s.cones) {
    for (const c of s.cars) {
      if (c.air > 0) continue;
      const dx = q.x - c.x, dy = q.y - c.y, d = Math.hypot(dx, dy);
      if (d < 14 && d > .01) {
        const nx = dx / d, ny = dy / d, sp = Math.hypot(c.vx, c.vy);
        q.vx = c.vx * 1.1 + nx * 60; q.vy = c.vy * 1.1 + ny * 60; q.x = c.x + nx * 14; q.y = c.y + ny * 14;
        if (sp > 60) { c.vx *= .96; c.vy *= .96; c.hit = Math.max(c.hit || 0, 40); }
      }
    }
    q.x += q.vx * dt; q.y += q.vy * dt;
    const f = Math.exp(-2.4 * dt); q.vx *= f; q.vy *= f;
    const cl = closest(s.track, q.x, q.y, null);
    if (cl.d > s.track.hw - 4) { const k = (s.track.hw - 4) / cl.d; q.x = cl.px + (q.x - cl.px) * k; q.y = cl.py + (q.y - cl.py) * k; q.vx = q.vy = 0; }
  }
  // oil + pickups
  for (const c of s.cars) {
    if (c.spin > 0 || c.air > 0) continue;
    if (c.oilCd <= 0) for (const o of s.track.oil) if ((c.x - o.x) ** 2 + (c.y - o.y) ** 2 < o.r * o.r) { c.spin = 1; c.oilCd = 2.5; c.spinDir = Math.random() < .5 ? -1 : 1; break; }
    for (let k = s.pk.length - 1; k >= 0; k--) {
      const p = s.pk[k];
      if ((c.x - p.x) ** 2 + (c.y - p.y) ** 2 < 18 * 18) { c.wr++; s.pk.splice(k, 1); }
    }
  }
  s.pkT -= dt;
  if (s.pkT <= 0) {
    s.pkT = 3 + Math.random() * 3;
    if (s.pk.length < 3) { const q = at(s.track, Math.random() * N, (Math.random() - .5) * s.track.hw * 1.1); s.pk.push({ x: q.x, y: q.y }); }
  }
  // car-car
  for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) {
    const a = s.cars[i], b = s.cars[j];
    if (a.air > 0 || b.air > 0) continue;
    let dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
    if (d < 20 && d > .01) {
      dx /= d; dy /= d;
      const push = (20 - d) / 2;
      a.x -= dx * push; a.y -= dy * push; b.x += dx * push; b.y += dy * push;
      const rv = (b.vx - a.vx) * dx + (b.vy - a.vy) * dy;
      if (rv < 0) { const j2 = -(1 + .5) * rv / 2; a.vx -= dx * j2; a.vy -= dy * j2; b.vx += dx * j2; b.vy += dy * j2; }
    }
  }
  const humans = s.cars.filter(c => c.human);
  const allDone = (humans.length ? humans : s.cars).every(c => c.fin);
  if (s.ph === 'race' && (allDone || (s.endAt && s.rt >= s.endAt))) s.ph = 'done';
}

function rank(s) {
  return s.cars.map(c => c.i).sort((a, b) => {
    const A = s.cars[a], B = s.cars[b];
    if (A.fin && B.fin) return A.ft - B.ft;
    if (A.fin) return -1; if (B.fin) return 1;
    return B.cum - A.cum;
  });
}

const r1 = v => Math.round(v * 10) / 10;
function snap(s) {
  return { t: 's', ph: s.ph, cd: r1(s.cd * 10) / 10, rt: r1(s.rt),
    pk: s.pk.map(p => [r1(p.x), r1(p.y)]), cn: s.cones.map(q => [r1(q.x), r1(q.y)]),
    cars: s.cars.map(c => [r1(c.x), r1(c.y), Math.round(c.a * 100) / 100, r1(c.vx), r1(c.vy), r1(c.cum), c.fin ? Math.round(c.ft * 100) / 100 : 0, c.wr, c.spin > 0 ? 1 : 0, c.ai ? 1 : 0, c.air > 0 ? 1 : 0, c.boost > 0 ? 1 : 0]) };
}
function applySnap(s, m) {
  s.ph = m.ph; s.cd = m.cd; s.rt = m.rt;
  s.pk = m.pk.map(p => ({ x: p[0], y: p[1] }));
  if (m.cn) m.cn.forEach((p, i) => { if (s.cones[i]) { s.cones[i].x = p[0]; s.cones[i].y = p[1]; } });
  m.cars.forEach((a, i) => {
    const c = s.cars[i];
    const far = Math.hypot(a[0] - c.x, a[1] - c.y) > 80;
    c.x = far ? a[0] : c.x + (a[0] - c.x) * .6; c.y = far ? a[1] : c.y + (a[1] - c.y) * .6;
    c.a = far ? a[2] : c.a + norm(a[2] - c.a) * .6;
    c.vx = a[3]; c.vy = a[4]; c.cum = a[5]; c.fin = !!a[6]; c.ft = a[6]; c.wr = a[7]; c.spin = a[8]; c.ai = !!a[9]; c.air = a[10] ? 1 : 0; c.boost = a[11] ? 1 : 0;
  });
}

root.Sim = { W, H, N, TRACKS, COLORS, LEVELS, buildTrack, at, closest, newRace, step, rank, snap, applySnap };
if (typeof module !== 'undefined') module.exports = root.Sim;
})(typeof window !== 'undefined' ? window : globalThis);
