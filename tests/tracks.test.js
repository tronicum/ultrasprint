// Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../sim.js');
const { W, H, N } = S;
const HUD_H = 38;           // scoreboard bar covers the top of the screen
const CAR_R = 9;            // wall inset used by the sim

// deterministic Math.random for reproducible bot behaviour
function seed(a) { Math.random = () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

S.TRACKS.forEach((def, idx) => {
  const tr = S.buildTrack(idx), name = `track ${idx} ${def.name}`;

  test(`${name}: has N evenly spaced samples and closes the loop`, () => {
    assert.equal(tr.c.length, N);
    const d = tr.c.map((p, i) => dist(p, tr.c[(i + 1) % N])), mean = d.reduce((a, b) => a + b) / N;
    for (const x of d) assert.ok(x > mean * .7 && x < mean * 1.3, `uneven spacing ${x.toFixed(2)} vs ${mean.toFixed(2)}`);
  });

  test(`${name}: whole track incl. curbs fits on screen below the HUD`, () => {
    const m = tr.hw + 7; // asphalt + curb
    for (const p of tr.c) {
      assert.ok(p.x - m >= 0 && p.x + m <= W, `x out of screen at (${p.x | 0},${p.y | 0}): needs ${m}px margin`);
      assert.ok(p.y + m <= H, `bottom out of screen at (${p.x | 0},${p.y | 0})`);
      assert.ok(p.y - tr.hw >= HUD_H, `asphalt hidden under HUD at (${p.x | 0},${p.y | 0})`);
    }
  });

  test(`${name}: different sections never come close (no overlap / pinch points)`, () => {
    let min = 1e9, at = null;
    for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) {
      if (Math.min(j - i, N - j + i) < 70) continue;
      const d = dist(tr.c[i], tr.c[j]); if (d < min) { min = d; at = [i, j]; }
    }
    assert.ok(min >= 2 * tr.hw + 30, `sections ${at} only ${min.toFixed(0)}px apart, need ${2 * tr.hw + 30}`);
  });

  test(`${name}: no corner tighter than the track width allows`, () => {
    const k = 4; let worst = 1e9, wi = 0;
    for (let i = 0; i < N; i++) {
      const a = tr.ang[(i - k + N) % N], b = tr.ang[(i + k) % N];
      let d = Math.abs(b - a); if (d > Math.PI) d = 2 * Math.PI - d;
      const arc = dist(tr.c[(i - k + N) % N], tr.c[(i + k) % N]) * 1.02 || 1;
      const r = d < 1e-3 ? 1e9 : arc / d;
      if (r < worst) { worst = r; wi = i; }
    }
    assert.ok(worst >= tr.hw, `corner at sample ${wi} has radius ${worst.toFixed(0)} < ${(tr.hw).toFixed(0)}`);
  });

  test(`${name}: start grid sits on the asphalt, cars don't overlap, all behind the line`, () => {
    const g = S.newRace(idx, 3, []);
    for (const c of g.cars) {
      const cl = S.closest(tr, c.x, c.y, null);
      assert.ok(cl.d <= tr.hw - CAR_R, `car ${c.i} in wall at start (d=${cl.d.toFixed(1)})`);
      assert.ok(c.cum < 0, `car ${c.i} starts past the line`);
    }
    for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++)
      assert.ok(dist(g.cars[i], g.cars[j]) >= 20, `cars ${i}/${j} overlap on grid`);
    const far = Math.min(...g.cars.map(c => c.cum));
    assert.ok(-far < 60, 'grid reaches too far back');
  });

  test(`${name}: grid area is straight enough`, () => {
    for (let k = N - 40; k < N + 10; k++) {
      const a = tr.ang[k % N], b = tr.ang[(k + 8) % N]; let d = Math.abs(b - a); if (d > Math.PI) d = 2 * Math.PI - d;
      assert.ok(d < .35, `bend near the start grid at sample ${k % N}`);
    }
  });

  test(`${name}: oil patches are on the track and not on the start grid`, () => {
    for (const o of tr.oil) {
      const cl = S.closest(tr, o.x, o.y, null);
      assert.ok(cl.d + o.r * .5 <= tr.hw, `oil at (${o.x | 0},${o.y | 0}) off the asphalt (d=${cl.d.toFixed(0)})`);
      const j = ((o.j % N) + N) % N;
      assert.ok(j > 30 && j < N - 60, `oil on the start grid (sample ${j})`);
      let bend = 0;
      for (let k = -12; k <= 12; k++) { let d = Math.abs(tr.ang[(j + k + N) % N] - tr.ang[j]); if (d > Math.PI) d = 2 * Math.PI - d; bend = Math.max(bend, d); }
      assert.ok(bend < .15, `oil at sample ${j} sits in a corner (${bend.toFixed(2)} rad) – cars spin into the wall`);
    }
  });

  test(`${name}: pickups can only spawn on the asphalt`, () => {
    seed(1);
    for (let i = 0; i < 500; i++) {
      const q = S.at(tr, Math.random() * N, (Math.random() - .5) * tr.hw * 1.1);
      assert.ok(S.closest(tr, q.x, q.y, null).d <= tr.hw - 6);
    }
  });

  test(`${name}: driving flat out into walls never leaves the asphalt`, () => {
    const g = S.newRace(idx, 3, [{ name: 'h', human: true }]);
    const c = g.cars[0]; g.ph = 'race';
    c.gas = 1; c.steer = 0;
    for (let i = 0; i < 60 * 8; i++) {
      S.step(g, 1 / 60);
      const cl = S.closest(tr, c.x, c.y, null);
      assert.ok(cl.d <= tr.hw - CAR_R + 1.5, `left the track at t=${(i / 60).toFixed(1)}s (d=${cl.d.toFixed(1)})`);
      assert.ok(c.x > 0 && c.x < W && c.y > 0 && c.y < H);
    }
  });

  test(`${name}: lap counter never jumps and bots finish every lap (5 seeds)`, () => {
    for (let s = 1; s <= 5; s++) {
      seed(s * 101);
      const g = S.newRace(idx, 3, []);
      const prev = g.cars.map(c => c.cum), slow = [0, 0, 0, 0];
      let n = 0;
      while (!g.cars.every(c => c.fin) && n < 60 * 240) {
        S.step(g, 1 / 60); n++; g.endAt = 0;
        g.cars.forEach((c, i) => {
          assert.ok(Math.abs(c.cum - prev[i]) < 12, `seed ${s}: car ${i} progress jumped ${(c.cum - prev[i]).toFixed(1)} samples`);
          prev[i] = c.cum;
          if (g.ph === 'race' && Math.hypot(c.vx, c.vy) < 15) slow[i] += 1 / 60;
        });
      }
      g.cars.forEach((c, i) => {
        assert.ok(c.fin, `seed ${s}: car ${i} never finished (progress ${(c.cum / N).toFixed(2)} laps)`);
        assert.ok(c.ft > 3 * tr.len / 400, `seed ${s}: car ${i} finished impossibly fast (${c.ft.toFixed(1)}s)`);
        assert.ok(c.ft < 150, `seed ${s}: car ${i} needed ${c.ft.toFixed(0)}s for 3 laps`);
        assert.ok(slow[i] < 12, `seed ${s}: car ${i} was stuck/slow for ${slow[i].toFixed(0)}s`);
      });
    }
  });

  test(`${name}: driving backwards doesn't count as progress`, () => {
    const g = S.newRace(idx, 3, [{ name: 'h', human: true }]); g.ph = 'race';
    const c = g.cars[0]; c.a += Math.PI; // face the wrong way, then drive "forward"
    c.gas = 1;
    for (let i = 0; i < 60 * 10; i++) S.step(g, 1 / 60);
    assert.ok(c.cum < 0, `reverse driving gained progress (cum=${c.cum.toFixed(0)})`);
  });
});
