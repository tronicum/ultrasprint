// Bot difficulty levels: every level finishes every track, and higher levels are measurably faster.
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../sim.js');

function seed(a) { Math.random = () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const median = a => { a = a.slice().sort((x, y) => x - y); return a[a.length >> 1]; };

function race(track, level, s) {
  seed(s * 977 + track * 13 + level);
  const g = S.newRace(track, 3, [], { bots: level });
  let n = 0; const slow = [0, 0, 0, 0];
  while (!g.cars.every(c => c.fin) && n < 60 * 400) {
    S.step(g, 1 / 60); n++; g.endAt = 0;
    if (g.ph === 'race') g.cars.forEach((c, i) => { if (Math.hypot(c.vx, c.vy) < 15) slow[i] += 1 / 60; });
  }
  return { g, slow };
}

test('four named levels exist', () => assert.deepEqual(S.LEVELS, ['EASY', 'NORMAL', 'HARD', 'INSANE']));

S.TRACKS.forEach((def, ti) => {
  test(`track ${ti} ${def.name}: all levels finish, never get stuck, and get faster with the level`, () => {
    const med = [];
    for (let L = 0; L < 4; L++) {
      const times = [];
      for (let s = 1; s <= 3; s++) {
        const { g, slow } = race(ti, L, s);
        g.cars.forEach((c, i) => {
          assert.ok(c.fin, `${S.LEVELS[L]} seed ${s}: car ${i} never finished`);
          assert.ok(slow[i] < 8, `${S.LEVELS[L]} seed ${s}: car ${i} stuck/slow for ${slow[i].toFixed(1)}s`);
          times.push(c.ft);
        });
      }
      med.push(median(times));
    }
    // EASY→NORMAL→HARD are clearly separated; INSANE is faster than HARD but deliberately only a bit (beatable by a good human)
    for (let L = 1; L < 4; L++)
      assert.ok(med[L] < med[L - 1] * (L === 3 ? .96 : .92), `${S.LEVELS[L]} (${med[L].toFixed(0)}s) not clearly faster than ${S.LEVELS[L - 1]} (${med[L - 1].toFixed(0)}s)`);
  });
});

test('bot upgrades scale with the level', () => {
  const lv = L => { const g = S.newRace(0, 3, [{ name: 'h', human: true, u: { g: 1, a: 1, s: 1 } }], { bots: L }); return g.cars.filter(c => !c.human).map(c => c.u.g + c.u.a + c.u.s); };
  seed(5);
  const sum = a => a.reduce((x, y) => x + y, 0) / a.length;
  const m = [0, 1, 2, 3].map(L => sum(lv(L)));
  assert.ok(m[0] < 1 && m[3] >= 6 && m[3] <= 8, `EASY bots ~no upgrades, INSANE strong but not maxed (got ${m.map(x => x.toFixed(1))})`);
  assert.ok(m[0] <= m[1] && m[1] <= m[2] && m[2] <= m[3]);
});

test('INSANE only has a mild catch-up (idle human does not make bots crawl)', () => {
  seed(9);
  const g = S.newRace(0, 3, [{ name: 'h', human: true }], { bots: 3 });
  g.ph = 'race'; // human stands still: INSANE bots must not slow down for him
  for (let i = 0; i < 60 * 20; i++) S.step(g, 1 / 60);
  const bots = g.cars.filter(c => !c.human);
  assert.ok(Math.min(...bots.map(c => c.cum)) > 600, 'INSANE bots slowed down too much while the human idled');
});
