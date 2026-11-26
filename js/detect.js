// Detecção genérica: paredes (áreas preenchidas finas), escala, plantas (agrupamentos) e vãos.
// Unidades de saída: metros, eixo Y para cima (norte do desenho).

export const PT = 0.0254 / 72; // 1 ponto PDF em metros (no papel)

export function scaleOptions(dr) {
  if (dr.kind === 'pdf') return [20, 25, 50, 75, 100, 125, 200, 250].map(s => ({ label: '1:' + s, f: PT * s }));
  return [{ label: 'metros', f: 1 }, { label: 'centímetros', f: 0.01 }, { label: 'milímetros', f: 0.001 }, { label: 'polegadas', f: 0.0254 }];
}

// ---------- geometria ----------
export function area(l) { let a = 0; for (let i = 0, j = l.length - 1; i < l.length; j = i++) a += (l[j][0] + l[i][0]) * (l[j][1] - l[i][1]); return a / 2; }
export function perim(l) { let p = 0; for (let i = 0, j = l.length - 1; i < l.length; j = i++) p += Math.hypot(l[i][0] - l[j][0], l[i][1] - l[j][1]); return p; }
export function bboxOf(pts) { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const p of pts) { if (p[0] < x0) x0 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[0] > x1) x1 = p[0]; if (p[1] > y1) y1 = p[1]; } return [x0, y0, x1, y1]; }
export function pip(pt, poly) { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if ((a[1] > pt[1]) !== (b[1] > pt[1]) && pt[0] < (b[0] - a[0]) * (pt[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; }
function cleanLoop(l) {
  const out = [];
  for (const p of l) { const q = out[out.length - 1]; if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-4) out.push(p); }
  if (out.length > 2 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < 1e-4) out.pop();
  return out;
}
export function loopStats(l) {
  const A = Math.abs(area(l)), P = perim(l);
  const t = P > 0 ? 2 * A / P : 0; // espessura equivalente (faixa fina: ~largura)
  return { A, P, t, L: Math.max(0, P / 2 - t) };
}

// Une polígonos de um mesmo preenchimento que compartilham arestas (ex.: paredes triangularizadas no PDF)
export function mergedLoops(fill) {
  if (fill._m) return fill._m;
  const loops = fill.loops.map(cleanLoop).filter(l => l.length > 2);
  if (loops.length < 2 || loops.length > 4000) return (fill._m = loops);
  const K = p => Math.round(p[0] * 1000) + ',' + Math.round(p[1] * 1000);
  const edges = new Map(); // "a|b" -> count
  const pts = new Map();
  for (const l0 of loops) {
    const l = area(l0) < 0 ? l0.slice().reverse() : l0;
    for (let i = 0; i < l.length; i++) {
      const a = K(l[i]), b = K(l[(i + 1) % l.length]); if (a === b) continue;
      pts.set(a, l[i]); pts.set(b, l[(i + 1) % l.length]);
      const rev = b + '|' + a;
      if (edges.get(rev) > 0) { edges.set(rev, edges.get(rev) - 1); continue; }
      edges.set(a + '|' + b, (edges.get(a + '|' + b) || 0) + 1);
    }
  }
  const out = new Map(); let total = 0;
  for (const [k, c] of edges) for (let n = 0; n < c; n++) { const [a, b] = k.split('|'); (out.get(a) || out.set(a, []).get(a)).push(b); total++; }
  if (total === loops.reduce((s, l) => s + l.length, 0)) return (fill._m = loops); // nada a unir
  const res = [];
  for (const start of [...out.keys()]) {
    while ((out.get(start) || []).length) {
      const loop = [start]; let cur = out.get(start).pop(), guard = 0;
      while (cur !== start && guard++ < 100000) { loop.push(cur); const nx = out.get(cur); if (!nx || !nx.length) break; cur = nx.pop(); }
      if (cur === start && loop.length > 2) res.push(simplify(loop.map(k => pts.get(k))));
    }
  }
  return (fill._m = res.filter(l => l.length > 2));
}
function simplify(l) {
  const out = [];
  for (let i = 0; i < l.length; i++) {
    const a = l[(i - 1 + l.length) % l.length], b = l[i], c = l[(i + 1) % l.length];
    const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]) * Math.hypot(c[0] - b[0], c[1] - b[1]);
    if (L > 0 && Math.abs(cr) / L < 1e-3) continue; // colinear
    out.push(b);
  }
  return out;
}

// ---------- análise das fontes (camadas / cores) ----------
export function analyzeSources(dr) {
  const opts = scaleOptions(dr);
  const loopsBy = {};
  for (const f of dr.fills) for (const l of mergedLoops(f)) (loopsBy[f.src] || (loopsBy[f.src] = [])).push(l);
  const res = [];
  for (const [key, loops] of Object.entries(loopsBy)) {
    const st = loops.map(l => loopStats(l));
    const scores = opts.map(o => {
      let len = 0, n = 0, sc = 0;
      for (const s of st) {
        const t = s.t * o.f, L = s.L * o.f;
        if (t >= 0.06 && t <= 0.45 && L >= 1.5 * t && L < 40) { len += L; n++; sc += Math.exp(-(((t - 0.17) / 0.08) ** 2)); } // pico em paredes de ~15–20 cm
      }
      // hachuras valem mais que polilinhas fechadas (que costumam ser contornos repetidos)
      const w = key[0] === 'P' ? 0.7 : 1;
      return { len, n, s: sc * w };
    });
    res.push({ ...dr.sources[key], key, loops: loops.length, scores });
  }
  // escolha da escala: a que dá mais metros de "parede" na melhor fonte (com preferência ao $INSUNITS do DXF)
  let best = { s: -1, si: 0 };
  opts.forEach((o, si) => {
    let top = 0; for (const r of res) top = Math.max(top, r.scores[si].s);
    let s = top; if (dr.unitGuess && Math.abs(o.f - dr.unitGuess) < 1e-9) s *= 1.5;
    if (dr.kind === 'pdf' && o.label === '1:50') s *= 1.15; // escala mais comum de planta
    if (s > best.s) best = { s, si };
  });
  const si = best.si;
  res.sort((a, b) => b.scores[si].s - a.scores[si].s);
  return { sources: res.map(r => ({ key: r.key, label: r.label, color: r.color, loops: r.loops, wallLen: r.scores[si].len, n: r.scores[si].n })), scaleIndex: si, selected: res.slice(0, 1).map(r => r.key) };
}

// ---------- paredes ----------
export function buildWalls(dr, keys, f) {
  const set = new Set(keys), shapes = [];
  for (const fill of dr.fills) {
    if (!set.has(fill.src)) continue;
    const loops = mergedLoops(fill).map(l => cleanLoop(l.map(p => [p[0] * f, p[1] * f]))).filter(l => l.length > 2);
    const info = loops.map(l => ({ l, ...loopStats(l), bb: bboxOf(l) }));
    // aninhamento (furos) dentro do mesmo preenchimento
    const parent = info.map(() => -1);
    info.forEach((a, i) => {
      let best = -1;
      info.forEach((b, j) => {
        if (i === j || b.A <= a.A) return;
        const e = 1e-6;
        if (a.bb[0] > b.bb[0] + e && a.bb[1] > b.bb[1] + e && a.bb[2] < b.bb[2] - e && a.bb[3] < b.bb[3] - e && pip(a.l[0], b.l)) if (best < 0 || info[best].A > b.A) best = j;
      });
      parent[i] = best;
    });
    const depth = i => { let d = 0, p = parent[i]; while (p >= 0 && d < 10) { d++; p = parent[p]; } return d; };
    info.forEach((a, i) => {
      if (depth(i) % 2) return; // furo
      const holes = info.filter((b, j) => parent[j] === i && depth(j) % 2).map(b => b.l);
      const hA = holes.reduce((s, h) => s + Math.abs(area(h)), 0);
      const A = a.A - hA, P = a.P + holes.reduce((s, h) => s + perim(h), 0), t = 2 * A / P;
      if (A < 0.0015 || t > 0.6 || t < 0.03) return; // descarta áreas grandes (pisos) e riscos
      shapes.push({ outer: a.l, holes, bb: a.bb, A, t, L: P / 2 - t, src: fill.src });
    });
  }
  return shapes;
}

// ---------- agrupamento em plantas ----------
export function clusterShapes(shapes, gap = 3.0) {
  const n = shapes.length, par = [...Array(n).keys()];
  const find = i => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
  const C = 4, grid = new Map();
  shapes.forEach((s, i) => {
    const b = s.bb;
    for (let gx = Math.floor((b[0] - gap) / C); gx <= Math.floor((b[2] + gap) / C); gx++)
      for (let gy = Math.floor((b[1] - gap) / C); gy <= Math.floor((b[3] + gap) / C); gy++) {
        const k = gx + ',' + gy, list = grid.get(k);
        if (list) { for (const j of list) { const c = shapes[j].bb; if (b[0] - gap <= c[2] && c[0] - gap <= b[2] && b[1] - gap <= c[3] && c[1] - gap <= b[3]) par[find(i)] = find(j); } list.push(i); }
        else grid.set(k, [i]);
      }
  });
  const groups = new Map();
  shapes.forEach((s, i) => { const r = find(i); (groups.get(r) || groups.set(r, []).get(r)).push(i); });
  const clusters = [];
  for (const ids of groups.values()) {
    const len = ids.reduce((a, i) => a + shapes[i].L, 0);
    if (len < 8 || ids.length < 4) continue;
    const bb = bboxOf(ids.flatMap(i => [[shapes[i].bb[0], shapes[i].bb[1]], [shapes[i].bb[2], shapes[i].bb[3]]]));
    clusters.push({ ids, bb, wallLen: len });
  }
  clusters.sort((a, b) => b.wallLen - a.wallLen);
  return clusters;
}

// ---------- índice espacial ----------
export function makeIndex(shapes, C = 1) {
  const grid = new Map();
  shapes.forEach((s, i) => {
    for (let gx = Math.floor(s.bb[0] / C); gx <= Math.floor(s.bb[2] / C); gx++)
      for (let gy = Math.floor(s.bb[1] / C); gy <= Math.floor(s.bb[3] / C); gy++) {
        const k = gx + ',' + gy; (grid.get(k) || grid.set(k, []).get(k)).push(i);
      }
  });
  const inside = pt => {
    const list = grid.get(Math.floor(pt[0] / C) + ',' + Math.floor(pt[1] / C)); if (!list) return false;
    for (const i of list) { const s = shapes[i], b = s.bb; if (pt[0] < b[0] || pt[0] > b[2] || pt[1] < b[1] || pt[1] > b[3]) continue; if (pip(pt, s.outer) && !s.holes.some(h => pip(pt, h))) return true; }
    return false;
  };
  return { inside };
}

// ---------- vãos (portas, janelas, passagens) ----------
export const DEFAULTS = {
  porta: { sill: 0, h: 2.10 },
  janela: { sill: 1.00, h: 1.20 },
  basculante: { sill: 1.60, h: 0.60 },
  vao: { sill: 0, h: 2.20 },
};
export const KIND_LABEL = { porta: 'Porta', janela: 'Janela', vao: 'Passagem (sem porta)', basculante: 'Janela basculante' };

export function detectOpenings(shapes, strokes, texts) {
  const idx = makeIndex(shapes);
  const faces = [];
  for (const s of shapes) for (const l of [s.outer, ...s.holes]) for (let i = 0; i < l.length; i++) {
    const a = l[i], b = l[(i + 1) % l.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 0.06 || len > 0.46) continue;
    const d = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    faces.push({ a, b, m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], d, n: [-d[1], d[0]], len });
  }
  // grade para buscar pares
  const C = 2, grid = new Map();
  faces.forEach((f, i) => { const k = Math.floor(f.m[0] / C) + ',' + Math.floor(f.m[1] / C); (grid.get(k) || grid.set(k, []).get(k)).push(i); });
  const MAXW = 5.5, R = Math.ceil(MAXW / C);
  const cands = [];
  faces.forEach((e, i) => {
    const gx = Math.floor(e.m[0] / C), gy = Math.floor(e.m[1] / C);
    let best = null;
    for (let x = gx - R; x <= gx + R; x++) for (let y = gy - R; y <= gy + R; y++) {
      const list = grid.get(x + ',' + y); if (!list) continue;
      for (const j of list) {
        if (j === i) continue; const f = faces[j];
        if (Math.abs(e.d[0] * f.d[0] + e.d[1] * f.d[1]) < 0.995) continue;
        const v = [f.m[0] - e.m[0], f.m[1] - e.m[1]];
        const dist = v[0] * e.n[0] + v[1] * e.n[1];
        if (Math.abs(dist) < 0.4 || Math.abs(dist) > MAXW) continue;
        // sobreposição lateral (ao longo da face)
        const pa = (f.a[0] - e.m[0]) * e.d[0] + (f.a[1] - e.m[1]) * e.d[1], pb = (f.b[0] - e.m[0]) * e.d[0] + (f.b[1] - e.m[1]) * e.d[1];
        const lo = Math.max(-e.len / 2, Math.min(pa, pb)), hi = Math.min(e.len / 2, Math.max(pa, pb));
        if (hi - lo < 0.6 * Math.min(e.len, f.len)) continue;
        if (best && Math.abs(dist) >= Math.abs(best.dist)) continue;
        const s = Math.sign(dist), mid = (lo + hi) / 2;
        const P = t => [e.m[0] + e.d[0] * mid + e.n[0] * t, e.m[1] + e.d[1] * mid + e.n[1] * t];
        if (idx.inside(P(s * 0.02)) || idx.inside(P(dist - s * 0.02))) continue;
        let blocked = false; const steps = Math.max(6, Math.ceil(Math.abs(dist) / 0.15));
        for (let k = 1; k < steps; k++) if (idx.inside(P(dist * k / steps))) { blocked = true; break; }
        if (blocked) continue;
        const ulo = Math.min(-e.len / 2, Math.min(pa, pb)), uhi = Math.max(e.len / 2, Math.max(pa, pb));
        best = { j, dist, P, mid: (ulo + uhi) / 2, th: uhi - ulo };
      }
    }
    if (best) cands.push({ i, ...best });
  });
  const seen = new Set(), ops = [];
  for (const c of cands) {
    const key = Math.min(c.i, c.j) + '-' + Math.max(c.i, c.j); if (seen.has(key)) continue; seen.add(key);
    const e = faces[c.i];
    const Q = t => [e.m[0] + e.d[0] * c.mid + e.n[0] * t, e.m[1] + e.d[1] * c.mid + e.n[1] * t];
    let A = Q(0), B = Q(c.dist); if (A[0] > B[0] + 1e-6 || (Math.abs(A[0] - B[0]) < 1e-6 && A[1] > B[1])) [A, B] = [B, A];
    ops.push({ a: A, b: B, th: Math.min(0.5, c.th), w: Math.abs(c.dist) });
  }
  // remove vãos sobrepostos (fica o menor)
  ops.sort((p, q) => p.w - q.w);
  const keep = [];
  for (const o of ops) {
    const m = [(o.a[0] + o.b[0]) / 2, (o.a[1] + o.b[1]) / 2];
    if (keep.some(k => segDist(m, k.a, k.b) < Math.max(o.th, k.th) / 2 && overlap1d(o, k) > 0.1)) continue;
    keep.push(o);
  }
  classify(keep, strokes, texts);
  return keep.filter(o => !(o.kind === 'vao' && o.w > 3.2));
}

function segDist(p, a, b) { const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy; let t = L2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2 : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); }
function overlap1d(o, k) {
  const u = [(o.b[0] - o.a[0]) / o.w, (o.b[1] - o.a[1]) / o.w];
  const pr = p => (p[0] - o.a[0]) * u[0] + (p[1] - o.a[1]) * u[1];
  const k0 = pr(k.a), k1 = pr(k.b);
  return Math.min(o.w, Math.max(k0, k1)) - Math.max(0, Math.min(k0, k1));
}

function classify(ops, strokes, texts) {
  // segmentos e curvas com bbox para busca rápida
  const C = 1, grid = new Map(), items = [];
  for (const s of strokes) {
    if (s.curve) { items.push({ curve: true, pts: s.pts, bb: bboxOf(s.pts) }); continue; }
    for (let i = 1; i < s.pts.length; i++) { const a = s.pts[i - 1], b = s.pts[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L > 0.03 && L < 6) items.push({ a, b, L, bb: bboxOf([a, b]) }); }
  }
  items.forEach((it, k) => { for (let gx = Math.floor(it.bb[0] / C); gx <= Math.floor(it.bb[2] / C); gx++) for (let gy = Math.floor(it.bb[1] / C); gy <= Math.floor(it.bb[3] / C); gy++) { const key = gx + ',' + gy; (grid.get(key) || grid.set(key, []).get(key)).push(k); } });
  const near = bb => { const set = new Set(); for (let gx = Math.floor(bb[0] / C); gx <= Math.floor(bb[2] / C); gx++) for (let gy = Math.floor(bb[1] / C); gy <= Math.floor(bb[3] / C); gy++) for (const k of grid.get(gx + ',' + gy) || []) set.add(k); return [...set].map(k => items[k]); };
  for (const o of ops) {
    const w = o.w, u = [(o.b[0] - o.a[0]) / w, (o.b[1] - o.a[1]) / w], n = [-u[1], u[0]];
    const m = [(o.a[0] + o.b[0]) / 2, (o.a[1] + o.b[1]) / 2];
    const loc = p => [(p[0] - o.a[0]) * u[0] + (p[1] - o.a[1]) * u[1], (p[0] - o.a[0]) * n[0] + (p[1] - o.a[1]) * n[1]];
    const R = w * 1.3 + 0.2, cand = near([m[0] - R, m[1] - R, m[0] + R, m[1] + R]);
    let parallel = 0, door = false;
    const endTol = Math.max(0.15, 0.25 * w);
    const nearEnd = p => Math.hypot(p[0] - o.a[0], p[1] - o.a[1]) < endTol || Math.hypot(p[0] - o.b[0], p[1] - o.b[1]) < endTol;
    for (const it of cand) {
      if (it.curve) {
        const p0 = it.pts[0], p1 = it.pts[it.pts.length - 1];
        if (!(nearEnd(p0) || nearEnd(p1))) continue;
        const far = it.pts.every(p => Math.hypot(p[0] - m[0], p[1] - m[1]) < R);
        let len = 0; for (let i = 1; i < it.pts.length; i++) len += Math.hypot(it.pts[i][0] - it.pts[i - 1][0], it.pts[i][1] - it.pts[i - 1][1]);
        const offWall = it.pts.some(p => Math.abs(loc(p)[1]) > Math.max(0.25, o.th / 2 + 0.15));
        if (far && offWall && len > 0.5 * w && len < 2.2 * w) door = true;
        continue;
      }
      const la = loc(it.a), lb = loc(it.b), half = o.th / 2 + 0.03;
      const par = Math.abs((it.b[0] - it.a[0]) * n[0] + (it.b[1] - it.a[1]) * n[1]) / it.L < 0.05;
      if (par && Math.abs(la[1]) < half && Math.abs(lb[1]) < half && Math.min(la[0], lb[0]) > -0.05 && Math.max(la[0], lb[0]) < w + 0.05 && it.L > 0.4 * w) parallel++;
      // folha de porta desenhada como linha (aberta)
      const ang = Math.abs((it.b[0] - it.a[0]) * u[0] + (it.b[1] - it.a[1]) * u[1]) / it.L;
      if (it.L > 0.6 * w && it.L < 1.2 * w && ang < 0.94 && (nearEnd(it.a) || nearEnd(it.b))) {
        const tip = nearEnd(it.a) ? lb : la; if (Math.abs(tip[1]) > Math.max(0.3, 0.4 * w)) door = true;
      }
    }
    o.kind = door ? 'porta' : parallel >= 2 ? (w <= 0.8 ? 'basculante' : 'janela') : 'vao';
    Object.assign(o, DEFAULTS[o.kind]);
    o.auto = true;
    // cotas de esquadria próximas (ex.: "120x100", "1,20x1,00", "PEIT. 110")
    const tx = texts.filter(t => Math.hypot(t.x - m[0], t.y - m[1]) < 1.4);
    for (const t of tx) {
      const mm = t.s.match(/(\d+[.,]?\d*)\s*[xX×]\s*(\d+[.,]?\d*)/);
      if (mm) {
        let W = parseFloat(mm[1].replace(',', '.')), H = parseFloat(mm[2].replace(',', '.'));
        if (W > 10) { W /= 100; H /= 100; }
        if (Math.abs(W - w) < 0.16 && H > 0.2 && H < 3.2) { o.h = +H.toFixed(2); o.fromText = t.s; if (o.kind === 'vao' && H < 1.9) { o.kind = 'janela'; o.sill = 1.0; } }
      }
      const pm = t.s.match(/peit\w*\.?\s*[:=]?\s*(\d+[.,]?\d*)/i);
      if (pm) { let s = parseFloat(pm[1].replace(',', '.')); if (s > 5) s /= 100; if (s >= 0 && s < 2.5) o.sill = +s.toFixed(2); }
    }
  }
}

// ---------- texto: nomes de ambientes ----------
export function roomTexts(texts) {
  return texts.filter(t => {
    const s = t.s.trim();
    if (s.length < 3 || s.length > 32) return false;
    if (!/[A-Za-zÀ-ú]{3,}/.test(s)) return false;
    if (/^(A|Á)rea|m²|m2\b|peit|^h\s*=|^n[íi]vel|^esc|^cota|^pd\b|^p\.?d\.?|^\d|x\s*\d|^corte|^vista|^planta|^detalhe|^obs|^nota/i.test(s)) return false;
    return true;
  });
}

// ---------- alinhamento entre pavimentos ----------
// procura a translação que mais faz coincidir vértices de paredes entre dois pavimentos
export function autoAlign(shapesA, shapesB) {
  const corners = sh => { const pts = []; for (const s of sh) for (const p of s.outer) pts.push(p); return pts; };
  const A = corners(shapesA), B = corners(shapesB);
  if (!A.length || !B.length) return [0, 0];
  const pick = (pts, n) => { const bb = bboxOf(pts); const sc = p => Math.min(p[0] - bb[0], bb[2] - p[0]) + Math.min(p[1] - bb[1], bb[3] - p[1]); return pts.slice().sort((p, q) => sc(p) - sc(q)).slice(0, n); };
  const sa = pick(A, 50), sb = pick(B, 50);
  const C = 0.05, set = new Set(A.map(p => Math.round(p[0] / C) + ',' + Math.round(p[1] / C)));
  const sampleB = B.length > 400 ? B.filter((_, i) => i % Math.ceil(B.length / 400) === 0) : B;
  let best = { s: -1, t: [0, 0] };
  const bbA = bboxOf(A), bbB = bboxOf(B);
  const tried = new Set();
  const test = t => {
    const k = Math.round(t[0] / C) + ',' + Math.round(t[1] / C); if (tried.has(k)) return; tried.add(k);
    let s = 0; for (const p of sampleB) { const x = Math.round((p[0] + t[0]) / C), y = Math.round((p[1] + t[1]) / C); if (set.has(x + ',' + y) || set.has((x + 1) + ',' + y) || set.has(x + ',' + (y + 1)) || set.has((x - 1) + ',' + y) || set.has(x + ',' + (y - 1))) s++; }
    if (s > best.s) best = { s, t };
  };
  test([bbA[0] - bbB[0], bbA[1] - bbB[1]]);
  test([(bbA[0] + bbA[2] - bbB[0] - bbB[2]) / 2, (bbA[1] + bbA[3] - bbB[1] - bbB[3]) / 2]);
  for (const p of sa) for (const q of sb) test([p[0] - q[0], p[1] - q[1]]);
  return best.t;
}

// ---------- pipeline completo de um desenho ----------
// opts: { scaleIndex, selected } (opcionais — se ausentes, usa a sugestão automática)
export function analyzeDrawing(dr, opts = {}) {
  const an = dr._an || (dr._an = analyzeSources(dr));
  const scales = scaleOptions(dr);
  const scaleIndex = opts.scaleIndex ?? an.scaleIndex;
  const selected = opts.selected ?? an.selected;
  const f = scales[scaleIndex].f;
  const shapes = buildWalls(dr, selected, f);
  const clusters = clusterShapes(shapes).slice(0, 16);
  for (const c of clusters) {
    const m = 1.0, bb = c.bb, inb = p => p[0] > bb[0] - m && p[0] < bb[2] + m && p[1] > bb[1] - m && p[1] < bb[3] + m;
    c.shapes = c.ids.map(i => shapes[i]);
    c.strokes = [];
    for (const s of dr.strokes) {
      if (s.pts.length > 400) continue;
      const pts = s.pts.map(p => [p[0] * f, p[1] * f]);
      if (pts.some(inb)) c.strokes.push({ pts, curve: s.curve });
    }
    c.texts = dr.texts.map(t => ({ s: t.s, x: t.x * f, y: t.y * f, h: t.h * f })).filter(t => inb([t.x, t.y]));
    c.openings = detectOpenings(c.shapes, c.strokes, c.texts);
    c.score = c.wallLen + 8 * c.openings.length;
  }
  clusters.sort((a, b) => b.score - a.score);
  return { sources: an.sources, scales, scaleIndex, selected, f, clusters };
}
