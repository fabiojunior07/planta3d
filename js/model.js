// Monta o modelo 3D (JSON) a partir dos pavimentos conferidos.
// Pavimento: { name, shapes, openings, texts, offset:[dx,dy], level, height, slab, roof:{type,slope,eave,parapet} }
import { bboxOf, pip, roomTexts } from './detect.js';

const RES = 0.1; // grade de 10 cm para contornos e coberturas

function makeGrid(bb) {
  const x0 = Math.floor(bb[0] / RES) * RES - 2, y0 = Math.floor(bb[1] / RES) * RES - 2;
  const W = Math.ceil((bb[2] - x0 + 2) / RES), H = Math.ceil((bb[3] - y0 + 2) / RES);
  return { x0, y0, W, H, cell: (i, j) => [x0 + (i + 0.5) * RES, y0 + (j + 0.5) * RES] };
}
function rasterPoly(G, m, outer, holes = []) {
  const bb = bboxOf(outer);
  const i0 = Math.max(0, Math.floor((bb[0] - G.x0) / RES)), i1 = Math.min(G.W - 1, Math.ceil((bb[2] - G.x0) / RES));
  const j0 = Math.max(0, Math.floor((bb[1] - G.y0) / RES)), j1 = Math.min(G.H - 1, Math.ceil((bb[3] - G.y0) / RES));
  let hit = 0;
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const c = G.cell(i, j);
    if (pip(c, outer) && !holes.some(h => pip(c, h))) { m[j * G.W + i] = 1; hit++; }
  }
  if (!hit) { // parede mais fina que a grade: marca a célula do centro dos vértices
    for (const p of outer) { const i = Math.floor((p[0] - G.x0) / RES), j = Math.floor((p[1] - G.y0) / RES); if (i >= 0 && j >= 0 && i < G.W && j < G.H) m[j * G.W + i] = 1; }
  }
}
function dilate(G, m, r) {
  const { W, H } = G, t = new Uint8Array(W * H), o = new Uint8Array(W * H);
  for (let j = 0; j < H; j++) { let last = -1e9; for (let i = 0; i < W; i++) { if (m[j * W + i]) last = i; if (i - last <= r) t[j * W + i] = 1; } last = 1e9; for (let i = W - 1; i >= 0; i--) { if (m[j * W + i]) last = i; if (last - i <= r) t[j * W + i] = 1; } }
  for (let i = 0; i < W; i++) { let last = -1e9; for (let j = 0; j < H; j++) { if (t[j * W + i]) last = j; if (j - last <= r) o[j * W + i] = 1; } last = 1e9; for (let j = H - 1; j >= 0; j--) { if (t[j * W + i]) last = j; if (last - j <= r) o[j * W + i] = 1; } }
  return o;
}
const invert = m => m.map(v => v ? 0 : 1);
const erode = (G, m, r) => invert(dilate(G, invert(m), r));
function flood(G, free) { // marca o que é alcançável a partir da borda
  const { W, H } = G, out = new Uint8Array(W * H), st = [];
  const push = (i, j) => { if (i < 0 || j < 0 || i >= W || j >= H) return; const k = j * W + i; if (out[k] || !free[k]) return; out[k] = 1; st.push(k); };
  for (let i = 0; i < W; i++) { push(i, 0); push(i, H - 1); } for (let j = 0; j < H; j++) { push(0, j); push(W - 1, j); }
  while (st.length) { const k = st.pop(), i = k % W, j = (k - i) / W; push(i + 1, j); push(i - 1, j); push(i, j + 1); push(i, j - 1); }
  return out;
}
function openingQuad(o, extra = 0) {
  const u = [(o.b[0] - o.a[0]) / o.w, (o.b[1] - o.a[1]) / o.w], n = [-u[1], u[0]], t = o.th / 2 + extra;
  return [[o.a[0] + n[0] * t, o.a[1] + n[1] * t], [o.b[0] + n[0] * t, o.b[1] + n[1] * t], [o.b[0] - n[0] * t, o.b[1] - n[1] * t], [o.a[0] - n[0] * t, o.a[1] - n[1] * t]];
}
function footprint(G, F) {
  const solid = new Uint8Array(G.W * G.H);
  for (const s of F.shapes) rasterPoly(G, solid, s.outer, s.holes);
  for (const o of F.openings) rasterPoly(G, solid, openingQuad(o, 0.02));
  const r = 6; // fecha aberturas de até ~1,2 m que não viraram vão
  const D = dilate(G, solid, r);
  const out = flood(G, invert(D));
  let fp = erode(G, invert(out), r);
  for (let k = 0; k < fp.length; k++) if (solid[k]) fp[k] = 1;
  // descarta ilhas pequenas
  return keepLarge(G, fp, 40);
}
function keepLarge(G, m, minCells) {
  const { W, H } = G, lab = new Int32Array(W * H), res = new Uint8Array(W * H);
  let id = 0;
  for (let k = 0; k < W * H; k++) {
    if (!m[k] || lab[k]) continue; id++; const st = [k], comp = []; lab[k] = id;
    while (st.length) { const c = st.pop(); comp.push(c); const i = c % W, j = (c - i) / W; for (const [a, b] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) { if (a < 0 || b < 0 || a >= W || b >= H) continue; const q = b * W + a; if (m[q] && !lab[q]) { lab[q] = id; st.push(q); } } }
    if (comp.length >= minCells) for (const c of comp) res[c] = 1;
  }
  return res;
}
// contornos da máscara (laços com área interna à esquerda)
export function contours(G, m) {
  const { W, H, x0, y0 } = G, at = (i, j) => i >= 0 && j >= 0 && i < W && j < H && m[j * W + i];
  const next = new Map(); const K = (i, j) => i + ',' + j;
  const add = (a, b) => { const k = K(...a), l = next.get(k); if (l) l.push(b); else next.set(k, [b]); };
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    if (!at(i, j)) continue;
    if (!at(i, j - 1)) add([i, j], [i + 1, j]);
    if (!at(i + 1, j)) add([i + 1, j], [i + 1, j + 1]);
    if (!at(i, j + 1)) add([i + 1, j + 1], [i, j + 1]);
    if (!at(i - 1, j)) add([i, j + 1], [i, j]);
  }
  const loops = [];
  while (next.size) {
    const [k0] = next.keys(); let k = k0; const loop = [];
    for (let g = 0; g < 1e6; g++) { const l = next.get(k); if (!l) break; const p = l.pop(); if (!l.length) next.delete(k); loop.push(k.split(',').map(Number)); k = K(...p); if (k === k0) break; }
    const pts = [];
    for (let i = 0; i < loop.length; i++) { const a = loop[(i - 1 + loop.length) % loop.length], b = loop[i], c = loop[(i + 1) % loop.length]; if ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) !== 0) pts.push([+(x0 + b[0] * RES).toFixed(3), +(y0 + b[1] * RES).toFixed(3)]); }
    if (pts.length > 2) loops.push(pts);
  }
  return loops;
}
function loopArea(l) { let a = 0; for (let i = 0, j = l.length - 1; i < l.length; j = i++) a += l[j][0] * l[i][1] - l[i][0] * l[j][1]; return a / 2; } // > 0 = anti-horário
export function toShapes(loops) {
  const outers = loops.filter(l => loopArea(l) > 0), holes = loops.filter(l => loopArea(l) < 0);
  const shapes = outers.map(o => ({ outer: o, holes: [] }));
  for (const h of holes) { const s = shapes.filter(s => pip(h[0], s.outer)).sort((a, b) => loopArea(a.outer) - loopArea(b.outer))[0]; if (s) s.holes.push(h); }
  return shapes.map(s => [s.outer, ...s.holes]);
}
// retângulos que cobrem a máscara (para telhados)
function rects(G, m, minArea = 2.5) {
  const { W, H } = G, left = m.slice(), out = [];
  const total = m.reduce((a, v) => a + v, 0); if (!total) return out;
  let covered = 0;
  for (let it = 0; it < 12; it++) {
    const h = new Int32Array(W); let best = { a: 0 };
    for (let j = 0; j < H; j++) {
      for (let i = 0; i < W; i++) h[i] = left[j * W + i] ? h[i] + 1 : 0;
      const st = [];
      for (let i = 0; i <= W; i++) {
        const hi = i < W ? h[i] : 0; let start = i;
        while (st.length && st[st.length - 1][1] >= hi) { const [s, sh] = st.pop(); const a = sh * (i - s); if (a > best.a) best = { a, i0: s, i1: i - 1, j1: j, j0: j - sh + 1 }; start = s; }
        st.push([start, hi]);
      }
    }
    if (best.a * RES * RES < minArea) break;
    let { i0, i1, j0, j1 } = best;
    const full = (a0, a1, b0, b1) => { for (let j = b0; j <= b1; j++) for (let i = a0; i <= a1; i++) if (i < 0 || j < 0 || i >= W || j >= H || !m[j * W + i]) return false; return true; };
    let grow = true; while (grow) { grow = false; if (full(i0 - 1, i0 - 1, j0, j1)) { i0--; grow = true; } if (full(i1 + 1, i1 + 1, j0, j1)) { i1++; grow = true; } if (full(i0, i1, j0 - 1, j0 - 1)) { j0--; grow = true; } if (full(i0, i1, j1 + 1, j1 + 1)) { j1++; grow = true; } }
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { if (left[j * W + i]) covered++; left[j * W + i] = 0; }
    out.push([G.x0 + i0 * RES, G.y0 + j0 * RES, G.x0 + (i1 + 1) * RES, G.y0 + (j1 + 1) * RES].map(v => +v.toFixed(3)));
    if (covered / total > 0.97) break;
  }
  return out;
}
const shift = (p, d) => [p[0] + d[0], p[1] + d[1]];

export function buildModel(floorsIn) {
  const floors = floorsIn.map(F => {
    const d = F.offset || [0, 0];
    return {
      ...F,
      shapes: F.shapes.map(s => ({ outer: s.outer.map(p => shift(p, d)), holes: s.holes.map(h => h.map(p => shift(p, d))) })),
      openings: F.openings.filter(o => o.kind !== 'remover').map(o => ({ ...o, a: shift(o.a, d), b: shift(o.b, d) })),
      texts: (F.texts || []).map(t => ({ ...t, x: t.x + d[0], y: t.y + d[1] })),
    };
  });
  const allPts = floors.flatMap(F => F.shapes.flatMap(s => s.outer));
  if (!allPts.length) throw new Error('Nenhuma parede nos pavimentos.');
  const bb = bboxOf(allPts), G = makeGrid(bb);
  const fps = floors.map(F => footprint(G, F));
  const inMask = (m, p) => { const i = Math.floor((p[0] - G.x0) / RES), j = Math.floor((p[1] - G.y0) / RES); return i >= 0 && j >= 0 && i < G.W && j < G.H && !!m[j * G.W + i]; };
  const model = { version: 1, origin: [(bb[0] + bb[2]) / 2, (bb[1] + bb[3]) / 2], bounds: bb, floors: [], roofs: [], flats: [] };

  floors.forEach((F, k) => {
    const up = floors[k + 1], fpUp = fps[k + 1];
    const topAt = p => up && inMask(fpUp, p) ? up.level - 0.005 : F.level + F.height;
    const walls = F.shapes.map(s => {
      const c = s.outer.reduce((a, p) => [a[0] + p[0] / s.outer.length, a[1] + p[1] / s.outer.length], [0, 0]);
      return { loops: [s.outer, ...s.holes], z0: F.level - 0.02, z1: topAt(c) };
    });
    const openings = F.openings.map(o => ({ a: o.a, b: o.b, th: o.th, w: o.w, kind: o.kind, sill: o.sill || 0, h: o.h, base: F.level, top: topAt([(o.a[0] + o.b[0]) / 2, (o.a[1] + o.b[1]) / 2]) }));
    const slab = toShapes(contours(G, fps[k]));
    const rooms = [];
    for (const t of roomTexts(F.texts)) {
      if (!inMask(fps[k], [t.x, t.y])) continue;
      if (rooms.some(r => r.t === t.s && Math.hypot(r.pt[0] - t.x, r.pt[1] - t.y) < 2)) continue;
      rooms.push({ t: t.s, pt: [t.x, t.y] });
    }
    model.floors.push({ name: F.name, level: F.level, height: F.height, slabT: k === 0 ? 0.15 : (F.slab || 0.12), walls, openings, slab, rooms });

    // cobertura da parte não coberta pelo pavimento de cima
    const R = F.roof || { type: 'hip' };
    let free = fps[k].slice();
    if (fpUp) { const upD = dilate(G, fpUp, 1); for (let q = 0; q < free.length; q++) if (upD[q]) free[q] = 0; free = keepLarge(G, free, 150); }
    const z = F.level + F.height;
    if (R.type === 'hip' || R.type === 'gable') {
      for (const r of rects(G, free)) model.roofs.push({ type: R.type, r, z, slope: R.slope ?? 0.3, eave: R.eave ?? 0.6, floor: k });
    } else if (R.type === 'flat' || R.type === 'parapet') {
      const shapes = toShapes(contours(G, free));
      for (const loops of shapes) model.flats.push({ loops, z0: z, z1: z + 0.12, floor: k });
      if (R.type === 'parapet') {
        const inner = erode(G, free, 2), ring = free.map((v, q) => v && !inner[q] ? 1 : 0);
        for (const loops of toShapes(contours(G, ring))) model.flats.push({ loops, z0: z + 0.12, z1: z + 0.12 + (R.parapet ?? 0.8), floor: k, wall: true });
      }
    }
  });
  return model;
}
