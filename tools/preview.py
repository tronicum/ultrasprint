#!/usr/bin/env python3
"""Render ULTRASPRINT tracks to PNG for visual design review.

usage: python3 tools/preview.py [outdir] [--times]
  outdir   default: current dir; writes prev_<i>.png per track
  --times  also run 3-lap bot races (5 seeds) and print finish times

Centre line is coloured by straightness (green = feature-legal straight,
red = corner); tick labels every 0.05 lap help placing features.
"""
import json, math, os, subprocess, sys
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
W, H, HUD = 1000, 640, 38

JS = r"""
const S = require('./sim.js');
const out = S.TRACKS.map((d, i) => {
  const t = S.buildTrack(i);
  const P = q => ({ x: q.x, y: q.y, a: q.a, j: q.j, w: q.w, len: q.len, r: q.r });
  return { name: t.name, theme: t.theme, hw: t.hw, len: t.len, c: t.c, ang: t.ang,
    oil: t.oil.map(P), cones: t.cones.map(P), ramps: t.ramps.map(P), boost: t.boost.map(P) };
});
console.log(JSON.stringify(out));
"""

TIMES_JS = r"""
const S = require('./sim.js');
function seed(a) { Math.random = () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
S.TRACKS.forEach((d, idx) => {
  const ts = [];
  for (let s = 1; s <= 5; s++) {
    seed(s * 101); const g = S.newRace(idx, 3, []); let n = 0;
    while (!g.cars.every(c => c.fin) && n < 60 * 240) { S.step(g, 1 / 60); n++; g.endAt = 0; }
    ts.push(...g.cars.map(c => c.fin ? c.ft : 999));
  }
  ts.sort((a, b) => a - b);
  console.log(`${idx} ${d.name.padEnd(10)} len ${S.buildTrack(idx).len.toFixed(0).padStart(5)}px  best ${ts[0].toFixed(1)}s  median ${ts[ts.length >> 1].toFixed(1)}s  worst ${ts[ts.length - 1].toFixed(1)}s`);
});
"""

THEMES = {
    'grass': ((46, 120, 50), (70, 70, 76)),
    'desert': ((196, 160, 96), (92, 84, 74)),
    'snow': ((226, 234, 242), (88, 94, 106)),
    'night': ((18, 22, 40), (52, 54, 66)),
}


def node(js):
    r = subprocess.run(['node', '-e', js], cwd=ROOT, capture_output=True, text=True)
    if r.returncode:
        sys.exit('\n'.join(l for l in r.stderr.splitlines() if 'Error' in l) or r.stderr or 'node failed')
    return r.stdout


def bend(ang, j, k=12):
    n, m = len(ang), 0.0
    for d in range(-k, k + 1):
        x = abs(ang[(j + d) % n] - ang[j])
        if x > math.pi:
            x = 2 * math.pi - x
        m = max(m, x)
    return m


def rect(d, p, hl, hw, fill, outline=None):
    ca, sa = math.cos(p['a']), math.sin(p['a'])
    pts = [(p['x'] + ca * u - sa * v, p['y'] + sa * u + ca * v) for u, v in ((-hl, -hw), (hl, -hw), (hl, hw), (-hl, hw))]
    d.polygon(pts, fill=fill, outline=outline)
    return ca, sa


def render(i, t, outdir):
    bg, asphalt = THEMES.get(t['theme'], THEMES['grass'])
    img = Image.new('RGB', (W, H), bg)
    d = ImageDraw.Draw(img)
    c, hw, n = t['c'], t['hw'], len(t['c'])
    loop = [(p['x'], p['y']) for p in c] + [(c[0]['x'], c[0]['y'])]
    # curb (hw+7) then asphalt; round joints via circles
    for r, col in ((hw + 7, (220, 60, 60)), (hw, asphalt)):
        d.line(loop, fill=col, width=int(2 * r))
        for p in c[::2]:
            d.ellipse((p['x'] - r, p['y'] - r, p['x'] + r, p['y'] + r), fill=col)
    # centre line coloured by straightness
    for j in range(n):
        a, b = c[j], c[(j + 1) % n]
        col = (90, 220, 90) if bend(t['ang'], j) < .15 else (230, 80, 80)
        d.line((a['x'], a['y'], b['x'], b['y']), fill=col, width=2)
    # fraction ticks
    for k in range(20):
        p = c[int(k / 20 * n)]
        d.ellipse((p['x'] - 2, p['y'] - 2, p['x'] + 2, p['y'] + 2), fill=(255, 255, 255))
        d.text((p['x'] + 4, p['y'] + 3), f'{k * .05:.2f}', fill=(255, 255, 255))
    # start line + grid zone
    p0, a0 = c[0], t['ang'][0]
    nx, ny = -math.sin(a0), math.cos(a0)
    d.line((p0['x'] - nx * hw, p0['y'] - ny * hw, p0['x'] + nx * hw, p0['y'] + ny * hw), fill=(255, 255, 255), width=5)
    for j in (n - 60, 30):
        p, a = c[j], t['ang'][j]
        nx, ny = -math.sin(a), math.cos(a)
        d.line((p['x'] - nx * hw, p['y'] - ny * hw, p['x'] + nx * hw, p['y'] + ny * hw), fill=(150, 150, 255), width=1)
    # features
    for o in t['oil']:
        r = o['r']
        d.ellipse((o['x'] - r, o['y'] - r, o['x'] + r, o['y'] + r), fill=(10, 10, 10), outline=(90, 90, 90))
    for q in t['cones']:
        d.ellipse((q['x'] - 6, q['y'] - 6, q['x'] + 6, q['y'] + 6), fill=(255, 140, 0), outline=(255, 255, 255))
    for q in t['ramps']:
        ca, sa = rect(d, q, q['len'] / 2, q['w'], (240, 210, 40), (90, 70, 0))
        for s in (-.5, 0, .5):
            x, y = q['x'] - sa * s * q['w'], q['y'] + ca * s * q['w']
            d.line((x - ca * 6, y - sa * 6, x + ca * 6, y + sa * 6), fill=(90, 70, 0), width=2)
    for q in t['boost']:
        ca, sa = rect(d, q, q['len'] / 2, q['w'], (40, 210, 90), (0, 90, 30))
        x, y = q['x'], q['y']
        tip = (x + ca * 8, y + sa * 8)
        d.polygon([tip, (x - ca * 4 - sa * 7, y - sa * 4 + ca * 7), (x - ca * 4 + sa * 7, y - sa * 4 - ca * 7)], fill=(230, 255, 230))
    # HUD zone
    hud = Image.new('RGB', (W, HUD), (60, 60, 60))
    img.paste(Image.blend(img.crop((0, 0, W, HUD)), hud, .7), (0, 0))
    d.text((8, 12), f"#{i} {t['name']}  theme={t['theme']}  hw={hw}  len={t['len']:.0f}px  "
           f"oil={len(t['oil'])} cones={len(t['cones'])} ramps={len(t['ramps'])} boost={len(t['boost'])}", fill=(255, 255, 255))
    path = os.path.join(outdir, f'prev_{i}.png')
    img.save(path)
    return path


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    outdir = args[0] if args else '.'
    os.makedirs(outdir, exist_ok=True)
    for i, t in enumerate(json.loads(node(JS))):
        print(render(i, t, outdir))
    if '--times' in sys.argv:
        print(node(TIMES_JS), end='')


if __name__ == '__main__':
    main()
