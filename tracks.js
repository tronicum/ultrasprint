// ULTRASPRINT track definitions.
// name, theme (grass|desert|snow|night), hw (half width px), pts (closed loop of control points on a 1000x640 screen),
// oil:   [[fraction of lap, lateral]]        lateral*0.7*hw   (legacy scale)
// cones: [[fraction of lap, [lat, lat, ...]]] lateral in units of hw (-1 left … +1 right of travel direction)
// ramps: [[fraction, lat]]  jump ramp, half width .42*hw     boost: [[fraction, lat]]  speed pad, half width .36*hw
// Rules (enforced by tests/tracks.test.js + tests/features.test.js): features only on straights, on the asphalt,
// never on the start grid, never overlapping; every cone group / ramp / pad leaves a >= 36px gap for a car.
//
// Authoring helper: tracks are written as a rounded polygon `poly: [[x, y, r], ...]` (travel order, each vertex
// is filleted with an arc of radius r) and `start` (0..1 position of the start line on the straight part of edge
// 0 = vertex 0 -> vertex 1). Feature positions may be given as [edge, t] (t = 0..1 along the straight part of
// edge i = vertex i -> vertex i+1) instead of a lap fraction; both are compiled to plain `pts` + fractions here,
// so the sim only ever sees the schema above.
(function (root) {
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]], len = v => Math.hypot(v[0], v[1]);

function compile(def) {
  if (!def.poly) return def;
  const V = def.poly, n = V.length, corners = [];
  for (let i = 0; i < n; i++) {
    const A = V[(i + n - 1) % n], P = V[i], B = V[(i + 1) % n], r = P[2];
    const d1 = sub(P, A), d2 = sub(B, P), l1 = len(d1), l2 = len(d2);
    const u1 = [d1[0] / l1, d1[1] / l1], u2 = [d2[0] / l2, d2[1] / l2];
    const th = Math.atan2(u1[0] * u2[1] - u1[1] * u2[0], u1[0] * u2[0] + u1[1] * u2[1]); // signed turn
    const t = r * Math.tan(Math.abs(th) / 2), s = Math.sign(th) || 1;
    const T1 = [P[0] - u1[0] * t, P[1] - u1[1] * t], T2 = [P[0] + u2[0] * t, P[1] + u2[1] * t];
    const C = [T1[0] - u1[1] * s * r, T1[1] + u1[0] * s * r]; // centre: normal toward the turn
    corners.push({ T1, T2, C, th, r, t });
  }
  // straight part of edge i: corners[i].T2 -> corners[i+1].T1
  const out = [], segStart = [], segLen = [];
  let cum = 0;
  const push = (p, step) => { if (out.length) cum += len(sub(p, out[out.length - 1])); out.push(p); };
  const straight = (a, b, from) => {
    const L = len(sub(b, a)), k = Math.max(1, Math.ceil(L / 28));
    for (let s = from; s < k; s++) push([a[0] + (b[0] - a[0]) * s / k, a[1] + (b[1] - a[1]) * s / k]);
  };
  const arc = c => {
    const a0 = Math.atan2(c.T1[1] - c.C[1], c.T1[0] - c.C[0]), k = Math.max(2, Math.ceil(Math.abs(c.th) * c.r / 14));
    for (let s = 0; s < k; s++) { const a = a0 + c.th * s / k; push([c.C[0] + Math.cos(a) * c.r, c.C[1] + Math.sin(a) * c.r]); }
  };
  for (let i = 0; i < n; i++) {
    const L = len(sub(corners[(i + 1) % n].T1, corners[i].T2));
    if (L < -1e-6 || corners[i].t + corners[(i + 1) % n].t > len(sub(V[(i + 1) % n], V[i])) + .5)
      throw new Error(`${def.name}: edge ${i} too short for its fillets (${(corners[i].t + corners[(i + 1) % n].t).toFixed(0)} > ${len(sub(V[(i + 1) % n], V[i])).toFixed(0)})`);
    segLen[i] = L;
  }
  const c0 = corners[0], c1 = corners[1 % n], S = [c0.T2[0] + (c1.T1[0] - c0.T2[0]) * def.start, c0.T2[1] + (c1.T1[1] - c0.T2[1]) * def.start];
  segStart[0] = -segLen[0] * def.start;
  straight(S, c1.T1, 0);
  for (let k = 1; k <= n; k++) {
    const i = k % n;
    arc(corners[i]);
    if (i) { segStart[i] = cum + len(sub(corners[i].T2, out[out.length - 1])); straight(corners[i].T2, corners[(i + 1) % n].T1, 0); }
    else straight(corners[0].T2, S, 0);
  }
  const total = cum + len(sub(S, out[out.length - 1]));
  const F = f => Array.isArray(f) ? (((segStart[f[0]] + segLen[f[0]] * f[1]) / total) % 1 + 1) % 1 : f;
  const feats = k => (def[k] || []).map(([f, l]) => [Math.round(F(f) * 10000) / 10000, l]);
  return { name: def.name, theme: def.theme, hw: def.hw, pts: out.map(p => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]),
    oil: feats('oil'), cones: feats('cones'), ramps: feats('ramps'), boost: feats('boost') };
}

const T = [
  { name: 'WARM-UP', theme: 'grass', hw: 48, start: .45,
    poly: [[140, 90, 90], [940, 90, 100], [940, 320, 80], [690, 320, 70], [690, 580, 80], [60, 580, 100], [60, 440, 70], [140, 360, 70]],
    oil: [[[4, .7], -.35], [[7, .5], .3]], cones: [[[4, .45], [-.6, -.1]]], ramps: [[[4, .2], .3]], boost: [[[0, .85], -.25]] },
  { name: 'HAIRPIN', theme: 'desert', hw: 44, start: .45,
    poly: [[140, 88, 90], [945, 88, 81], [945, 251, 81], [230, 251, 81], [230, 414, 81], [945, 414, 81], [945, 577, 81], [51, 577, 100]],
    oil: [[[2, .3], .35], [[6, .75], .3]], cones: [[[2, .7], [.05, .6]], [[4, .6], [-.55, 0]]], ramps: [[[6, .15], -.45]], boost: [[[4, .15], .3]] },
  { name: 'ZIGZAG', theme: 'snow', hw: 42, start: .45,
    poly: [[180, 82, 90], [950, 82, 66], [950, 222, 66], [480, 262, 70], [480, 402, 70], [950, 372, 70], [948, 587, 70], [52, 587, 90], [52, 430, 90], [200, 330, 80], [52, 215, 65]],
    oil: [[[2, .5], .3], [[4, .5], -.3]], cones: [[[6, .62], [.45]], [[6, .74], [-.45]]], ramps: [[[6, .15], .28]], boost: [[[0, .85], -.35]] },
  { name: 'SPEEDWAY', theme: 'desert', hw: 50, start: .5,
    poly: [[62, 90, 67], [940, 90, 110], [940, 581, 110], [62, 581, 90], [62, 360, 80], [640, 360, 67.5], [640, 225, 67.5], [62, 225, 67.5]],
    oil: [[[1, .5], .3]], cones: [[[2, .7], [-.6, .6]]], ramps: [[[4, .2], .4]], boost: [[[0, .85], .35], [[2, .2], -.35], [[6, .2], .35]] },
  { name: 'NARROWS', theme: 'grass', hw: 37, start: .5,
    poly: [[50, 78, 60], [950, 78, 60], [950, 592, 60], [690, 592, 55], [690, 200, 54], [580, 200, 54], [580, 592, 54], [470, 592, 54], [470, 330, 55], [200, 330, 55], [200, 592, 55], [50, 592, 60]],
    oil: [[[3, .5], .3]], cones: [[[1, .3], [-.45]], [[1, .5], [.45]], [[1, .7], [-.45]], [[11, .3], [.45]], [[11, .5], [-.45]], [[11, .7], [.45]]], boost: [[[0, .85], .4]] },
  { name: 'NIGHT RUN', theme: 'night', hw: 42, start: .32,
    poly: [[945, 586, 80], [55, 586, 100], [55, 415, 120], [215, 290, 100], [110, 86, 80], [945, 86, 90], [945, 230, 110], [800, 360, 110]],
    oil: [[[0, .85], .3]], cones: [[[4, .45], [-.6, .6]]], ramps: [[[0, .6], -.45], [[4, .12], .45]], boost: [[[4, .75], -.25]] },
];
root.TRACK_DEFS = T.map(compile);
if (typeof module !== 'undefined') module.exports = root.TRACK_DEFS;
})(typeof window !== 'undefined' ? window : globalThis);
