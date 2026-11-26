// Leitor de DXF (ASCII) -> desenho genérico { fills, strokes, texts, sources, unitGuess }
// Funciona no navegador e no Node (recebe o texto do arquivo).

const ACI = ['#000000', '#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff', '#ffffff', '#808080', '#c0c0c0'];

function readPairs(txt) {
  const lines = txt.split(/\r?\n/);
  const pairs = [];
  for (let i = 0; i + 1 < lines.length; i += 2) pairs.push([parseInt(lines[i], 10), lines[i + 1]]);
  return pairs;
}

export function parseDXF(txt) {
  const pairs = readPairs(txt);
  let i = 0;
  const out = { blocks: {}, ents: [], layers: {}, header: {} };
  const readEnt = () => {
    const e = { type: pairs[i][1].trim(), codes: [] };
    i++;
    while (i < pairs.length && pairs[i][0] !== 0) { e.codes.push(pairs[i]); i++; }
    return e;
  };
  const endsec = () => i >= pairs.length || (pairs[i][0] === 0 && pairs[i][1].trim() === 'ENDSEC');
  while (i < pairs.length) {
    const [c, v] = pairs[i];
    if (c === 0 && v.trim() === 'SECTION') {
      const name = (pairs[i + 1] || [0, ''])[1].trim(); i += 2;
      if (name === 'ENTITIES') { while (!endsec()) out.ents.push(readEnt()); }
      else if (name === 'BLOCKS') {
        let cur = null;
        while (!endsec()) {
          const e = readEnt();
          if (e.type === 'BLOCK') { cur = { name: get(e, 2), base: [num(e, 10), num(e, 20)], ents: [] }; out.blocks[cur.name] = cur; }
          else if (e.type === 'ENDBLK') cur = null;
          else if (cur) cur.ents.push(e);
        }
      } else if (name === 'TABLES') {
        while (!endsec()) {
          const e = readEnt();
          if (e.type === 'LAYER') out.layers[get(e, 2)] = { color: Math.abs(+get(e, 62) || 7), off: (+get(e, 62) || 0) < 0 || ((+get(e, 70) || 0) & 1) === 1 };
        }
      } else if (name === 'HEADER') {
        let key = null;
        while (!endsec()) { const [hc, hv] = pairs[i]; if (hc === 9) key = hv.trim(); else if (key && out.header[key] === undefined) out.header[key] = hv.trim(); i++; }
      } else { while (!endsec()) i++; }
      i++;
    } else i++;
  }
  return out;
}

export function get(e, code) { const p = e.codes.find(p => p[0] === code); return p ? p[1].trim() : undefined; }
export function num(e, code, d = 0) { const v = get(e, code); return v === undefined ? d : parseFloat(v); }
const all = (e, code) => e.codes.filter(p => p[0] === code).map(p => p[1]);

function lwVerts(e) {
  const v = []; let cur = null;
  for (const [c, val] of e.codes) {
    if (c === 10) { cur = [parseFloat(val), 0, 0]; v.push(cur); }
    else if (c === 20 && cur) cur[1] = parseFloat(val);
    else if (c === 42 && cur) cur[2] = parseFloat(val);
  }
  return v;
}

// contornos de HATCH a partir dos códigos brutos
function hatchLoops(codes) {
  const loops = []; let i = codes.findIndex(p => p[0] === 91); if (i < 0) return loops;
  const n = +codes[i][1]; i++;
  const want = c => { while (i < codes.length && codes[i][0] !== c) i++; if (i >= codes.length) return NaN; return parseFloat(codes[i++][1]); };
  for (let k = 0; k < n; k++) {
    const flag = want(92); if (isNaN(flag)) break; const pts = [];
    if (flag & 2) {
      const hb = want(72); want(73); const nv = want(93);
      for (let j = 0; j < nv; j++) { const x = want(10), y = want(20); if (hb && codes[i] && codes[i][0] === 42) i++; pts.push([x, y]); }
    } else {
      const ne = want(93);
      for (let j = 0; j < ne; j++) {
        const t = want(72);
        if (t === 1) { pts.push([want(10), want(20)]); pts.push([want(11), want(21)]); }
        else if (t === 2) {
          const cx = want(10), cy = want(20), r = want(40), a0 = want(50), a1 = want(51), ccw = want(73);
          let s = a0, e = a1; if (e < s) e += 360;
          for (let q = 0; q <= 8; q++) { let a = (s + (e - s) * q / 8) * Math.PI / 180; if (!ccw) a = -a; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
        } else if (t === 3) { pts.push([want(10), want(20)]); want(11); want(21); want(40); want(50); want(51); want(73); }
        else if (t === 4) { want(94); const nk = want(95), nc = want(96); for (let q = 0; q < nk; q++) want(40); for (let q = 0; q < nc; q++) pts.push([want(10), want(20)]); }
      }
    }
    const clean = pts.filter(p => isFinite(p[0]) && isFinite(p[1]));
    if (clean.length > 2) loops.push(clean);
  }
  return loops;
}

function bulgeArc(a, b, bulge, out) {
  const th = 4 * Math.atan(bulge), L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 1e-9) return;
  const nx = -(b[1] - a[1]) / L, ny = (b[0] - a[0]) / L, dist = (L / 2) / Math.tan(th / 2);
  const cx = (a[0] + b[0]) / 2 + nx * dist, cy = (a[1] + b[1]) / 2 + ny * dist;
  const r = Math.hypot(a[0] - cx, a[1] - cy), a0 = Math.atan2(a[1] - cy, a[0] - cx);
  const n = 8; for (let k = 1; k < n; k++) { const t = a0 + th * k / n; out.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]); }
}

const cleanText = s => s.replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\[A-Za-z][^;\\]*;/g, '').replace(/\\P/g, ' ').replace(/[{}]/g, '').replace(/%%[cCdDpP]/g, '').trim();

// Converte o DXF em desenho genérico, expandindo blocos (INSERT)
export function dxfToDrawing(txt, name = 'desenho.dxf') {
  const d = parseDXF(txt);
  const fills = [], strokes = [], texts = [];
  const xf = (m, x, y) => [m[0] * x + m[1] * y + m[2], m[3] * x + m[4] * y + m[5]];
  const mul = (a, b) => [a[0] * b[0] + a[1] * b[3], a[0] * b[1] + a[1] * b[4], a[0] * b[2] + a[1] * b[5] + a[2], a[3] * b[0] + a[4] * b[3], a[3] * b[1] + a[4] * b[4], a[3] * b[2] + a[4] * b[5] + a[5]];
  const scaleOf = m => Math.sqrt(Math.abs(m[0] * m[4] - m[1] * m[3]));
  let count = 0; const LIMIT = 3e6;
  function walk(ents, m, layerOverride, depth) {
    for (const e of ents) {
      if (++count > LIMIT) return;
      let layer = get(e, 8) || '0';
      if (layer === '0' && layerOverride) layer = layerOverride;
      if (d.layers[layer] && d.layers[layer].off) continue;
      const ext = num(e, 230, 1), fx = ext < 0 ? -1 : 1; // OCS espelhado
      const P = (x, y) => xf(m, fx * x, y);
      switch (e.type) {
        case 'INSERT': {
          if (depth >= 8) break;
          const b = d.blocks[get(e, 2)]; if (!b) break;
          const ix = num(e, 10), iy = num(e, 20), sx = num(e, 41, 1), sy = num(e, 42, 1), rot = num(e, 50) * Math.PI / 180;
          const c = Math.cos(rot), s = Math.sin(rot);
          const nc = Math.max(1, num(e, 70, 1)), nr = Math.max(1, num(e, 71, 1)), dc = num(e, 44), dr = num(e, 45);
          for (let ci = 0; ci < Math.min(nc, 50); ci++) for (let ri = 0; ri < Math.min(nr, 50); ri++) {
            const ox = ci * dc, oy = ri * dr;
            const local = [fx * c * sx, -fx * s * sy, fx * (ix + c * ox - s * oy), s * sx, c * sy, iy + s * ox + c * oy];
            const mm = mul(m, mul(local, [1, 0, -b.base[0], 0, 1, -b.base[1]]));
            walk(b.ents, mm, layer, depth + 1);
          }
          break;
        }
        case 'LINE': strokes.push({ src: 'L:' + layer, pts: [P(num(e, 10), num(e, 20)), P(num(e, 11), num(e, 21))] }); break;
        case 'LWPOLYLINE': {
          const v = lwVerts(e), closed = (num(e, 70) & 1) === 1;
          const pts = []; let curve = false;
          for (let k = 0; k < v.length; k++) {
            pts.push([v[k][0], v[k][1]]);
            const nxt = v[(k + 1) % v.length];
            if (v[k][2] && (k < v.length - 1 || closed)) { curve = true; bulgeArc(v[k], nxt, v[k][2], pts); }
          }
          const wp = pts.map(p => P(p[0], p[1]));
          if (closed && wp.length > 2) { fills.push({ src: 'P:' + layer, loops: [wp] }); wp.push(wp[0]); }
          strokes.push({ src: 'L:' + layer, pts: wp, curve });
          break;
        }
        case 'POLYLINE': break; // vértices vêm como VERTEX separados (raro em plantas) — ignorado
        case 'ARC': {
          const cx = num(e, 10), cy = num(e, 20), r = num(e, 40); let a0 = num(e, 50), a1 = num(e, 51); if (a1 < a0) a1 += 360;
          const pts = []; const n = Math.max(4, Math.ceil((a1 - a0) / 10));
          for (let k = 0; k <= n; k++) { const a = (a0 + (a1 - a0) * k / n) * Math.PI / 180; pts.push(P(cx + r * Math.cos(a), cy + r * Math.sin(a))); }
          strokes.push({ src: 'L:' + layer, pts, curve: true });
          break;
        }
        case 'SOLID': case 'TRACE': {
          const q = [P(num(e, 10), num(e, 20)), P(num(e, 11), num(e, 21)), P(num(e, 13), num(e, 23)), P(num(e, 12), num(e, 22))];
          fills.push({ src: 'H:' + layer, loops: [q] });
          break;
        }
        case 'HATCH': {
          const loops = hatchLoops(e.codes).map(l => l.map(p => P(p[0], p[1])));
          if (loops.length) fills.push({ src: 'H:' + layer, loops, pattern: get(e, 2) });
          break;
        }
        case 'TEXT': case 'MTEXT': case 'ATTRIB': {
          const s = cleanText(all(e, 3).join('') + (get(e, 1) || ''));
          if (s) { const p = P(num(e, 10), num(e, 20)); texts.push({ s, x: p[0], y: p[1], h: num(e, 40) * scaleOf(m) }); }
          break;
        }
        case 'DIMENSION': break;
      }
    }
  }
  walk(d.ents, [1, 0, 0, 0, 1, 0], null, 0);

  const sources = {};
  const layerColor = l => ACI[(d.layers[l] || {}).color] || '#7a8a99';
  for (const f of fills) { const s = sources[f.src] || (sources[f.src] = mkSource(f.src, layerColor(f.src.slice(2)))); s.nFill++; }
  for (const st of strokes) { const s = sources[st.src] || (sources[st.src] = mkSource(st.src, layerColor(st.src.slice(2)))); s.nStroke++; }
  const ins = +d.header.$INSUNITS;
  const unitGuess = { 4: 0.001, 5: 0.01, 6: 1, 1: 0.0254, 2: 0.3048 }[ins] || null;
  return { kind: 'dxf', name, fills, strokes, texts, sources, unitGuess };
}

function mkSource(key, color) {
  const kind = key[0], layer = key.slice(2);
  const label = (kind === 'H' ? 'Hachura · ' : kind === 'P' ? 'Polilinha fechada · ' : 'Linhas · ') + layer;
  return { key, label, color, nFill: 0, nStroke: 0 };
}
