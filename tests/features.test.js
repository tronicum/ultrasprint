// Track feature placement rules (oil, cones, ramps, boost pads). Run: node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../sim.js');
const { N } = S;
const CAR_GAP = 36;   // a car needs this much free asphalt to get past
const CONE_R = 6;

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const angDiff = (a, b) => { let d = Math.abs(a - b) % (2 * Math.PI); return d > Math.PI ? 2 * Math.PI - d : d; };
const bendAt = (tr, j) => { let m = 0; for (let k = -12; k <= 12; k++) m = Math.max(m, angDiff(tr.ang[(j + k + N) % N], tr.ang[j])); return m; };

function features(idx) {
  const tr = S.buildTrack(idx), def = S.TRACKS[idx], out = [];
  tr.oil.forEach((q, i) => out.push({ kind: 'oil', id: `oil#${i}`, q }));
  let k = 0;
  (def.cones || []).forEach(([, ls], g) => ls.forEach(() => out.push({ kind: 'cone', id: `cones#${g}`, group: g, q: tr.cones[k++] })));
  tr.ramps.forEach((q, i) => out.push({ kind: 'ramp', id: `ramp#${i}`, q }));
  tr.boost.forEach((q, i) => out.push({ kind: 'boost', id: `boost#${i}`, q }));
  return out;
}

test('all four themes are used and track names are unique', () => {
  const themes = new Set(S.TRACKS.map(d => d.theme));
  for (const t of ['grass', 'desert', 'snow', 'night']) assert.ok(themes.has(t), `no track uses theme ${t}`);
  assert.equal(new Set(S.TRACKS.map(d => d.name)).size, S.TRACKS.length);
});

S.TRACKS.forEach((def, idx) => {
  const tr = S.buildTrack(idx), name = `track ${idx} ${def.name}`, F = features(idx);

  test(`${name}: has at least one ramp or boost pad and at most 6 cone groups`, () => {
    assert.ok(tr.ramps.length + tr.boost.length >= 1, 'no ramp / boost pad');
    assert.ok((def.cones || []).length <= 6, `${def.cones.length} cone groups`);
  });

  test(`${name}: features sit on straights, off the start grid`, () => {
    for (const f of F) {
      const j = ((f.q.j % N) + N) % N;
      assert.ok(j > 30 && j < N - 60, `${f.id} on the start grid (sample ${j})`);
      const b = bendAt(tr, j);
      assert.ok(b < .15, `${f.id} at sample ${j} sits in a corner (${b.toFixed(2)} rad)`);
    }
  });

  test(`${name}: features lie completely on the asphalt`, () => {
    for (const f of F) {
      const d = S.closest(tr, f.q.x, f.q.y, null).d;
      if (f.kind === 'oil') assert.ok(d + f.q.r * .5 <= tr.hw, `${f.id} off the asphalt`);
      if (f.kind === 'cone') assert.ok(d + CONE_R <= tr.hw, `${f.id} off the asphalt (d=${d.toFixed(0)})`);
      if (f.kind === 'ramp' || f.kind === 'boost') assert.ok(Math.abs(f.q.lat) + f.q.w <= tr.hw, `${f.id} sticks into the wall`);
    }
  });

  test(`${name}: features keep their distance (cones within a group >= 22px, everything else > 45px)`, () => {
    for (let a = 0; a < F.length; a++) for (let b = a + 1; b < F.length; b++) {
      const A = F[a], B = F[b], d = dist(A.q, B.q);
      if (A.kind === 'cone' && B.kind === 'cone' && A.group === B.group) assert.ok(d >= 22, `cones in ${A.id} only ${d.toFixed(0)}px apart`);
      else assert.ok(d > 45, `${A.id} and ${B.id} only ${d.toFixed(0)}px apart`);
    }
  });

  test(`${name}: every cone group leaves a gap a car fits through`, () => {
    (def.cones || []).forEach(([, ls], g) => {
      const xs = ls.map(l => l * tr.hw).sort((a, b) => a - b);
      let best = Math.max(xs[0] + tr.hw - CONE_R, tr.hw - xs[xs.length - 1] - CONE_R);
      for (let i = 1; i < xs.length; i++) best = Math.max(best, xs[i] - xs[i - 1] - 2 * CONE_R);
      assert.ok(best >= CAR_GAP, `cones#${g}: widest gap only ${best.toFixed(0)}px`);
    });
  });

  test(`${name}: ramps and boost pads never block the whole width`, () => {
    for (const f of F) {
      if (f.kind !== 'ramp' && f.kind !== 'boost') continue;
      const free = Math.max(tr.hw - (f.q.lat + f.q.w), (f.q.lat - f.q.w) + tr.hw);
      assert.ok(free >= CAR_GAP, `${f.id} leaves only ${free.toFixed(0)}px to drive around it`);
      if (f.kind === 'ramp') assert.ok(Math.abs(f.q.w - .42 * tr.hw) < 1e-9, `${f.id} has the wrong width`);
    }
  });
});
