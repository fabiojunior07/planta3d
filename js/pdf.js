// Leitor de PDF vetorial (via pdf.js, global pdfjsLib) -> um desenho genérico por página.
// Coordenadas em pontos (1/72"), eixo Y para cima.

const hex2 = v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
function colorOf(a) {
  if (!a || !a.length) return '#000000';
  if (typeof a[0] === 'string') return a[0].length === 7 ? a[0].toLowerCase() : a[0];
  const k = a.slice(0, 3).some(v => v > 1) ? 1 : 255;
  return '#' + a.slice(0, 3).map(v => hex2(v * k)).join('');
}
const cmyk = a => { const [c, m, y, k] = a.map(v => v > 1 ? v / 255 : v); return '#' + [c, m, y].map(v => hex2(255 * (1 - v) * (1 - k))).join(''); };

export async function pdfToDrawings(arrayBuffer, name = 'planta.pdf', onProgress) {
  const pdfjsLib = globalThis.pdfjsLib;
  const doc = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  const O = pdfjsLib.OPS, inv = {}; for (const k in O) inv[O[k]] = k;
  const out = [];
  for (let pn = 1; pn <= doc.numPages; pn++) {
    onProgress && onProgress(`Lendo ${name} — página ${pn}/${doc.numPages}`);
    const page = await doc.getPage(pn);
    const ol = await page.getOperatorList();
    let ctm = [1, 0, 0, 1, 0, 0]; const stack = []; let fill = '#000000', stroke = '#000000'; let cur = [];
    const fills = [], strokes = [];
    const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
    const tp = (x, y) => [ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]];
    const emit = (doFill, doStroke) => {
      if (!cur.length) return;
      if (doFill) { const loops = cur.map(s => s.pts).filter(l => l.length > 2); if (loops.length) fills.push({ src: 'C:' + fill, loops }); }
      if (doStroke) for (const s of cur) if (s.pts.length > 1) strokes.push({ src: 'S:' + stroke, pts: s.pts, curve: s.curve });
      cur = [];
    };
    for (let i = 0; i < ol.fnArray.length; i++) {
      const fn = inv[ol.fnArray[i]], a = ol.argsArray[i];
      switch (fn) {
        case 'save': stack.push([ctm, fill, stroke]); break;
        case 'restore': { const s = stack.pop(); if (s) [ctm, fill, stroke] = s; break; }
        case 'transform': ctm = mul(ctm, a); break;
        case 'paintFormXObjectBegin': stack.push([ctm, fill, stroke]); if (a && a[0]) ctm = mul(ctm, a[0]); break;
        case 'paintFormXObjectEnd': { const s = stack.pop(); if (s) [ctm, fill, stroke] = s; break; }
        case 'setFillRGBColor': case 'setFillColor': fill = colorOf(a); break;
        case 'setStrokeRGBColor': case 'setStrokeColor': stroke = colorOf(a); break;
        case 'setFillGray': fill = colorOf([a[0], a[0], a[0]]); break;
        case 'setStrokeGray': stroke = colorOf([a[0], a[0], a[0]]); break;
        case 'setFillCMYKColor': fill = cmyk(a); break;
        case 'setStrokeCMYKColor': stroke = cmyk(a); break;
        case 'constructPath': {
          const ops = a[0], c = a[1]; let j = 0, sp = null;
          for (const op of ops) {
            const n = inv[op];
            if (n === 'moveTo') { sp = { pts: [tp(c[j], c[j + 1])], curve: false }; cur.push(sp); j += 2; }
            else if (n === 'lineTo') { if (!sp) { sp = { pts: [], curve: false }; cur.push(sp); } sp.pts.push(tp(c[j], c[j + 1])); j += 2; }
            else if (n === 'curveTo') {
              if (sp) { const p0 = sp.pts[sp.pts.length - 1], p1 = tp(c[j], c[j + 1]), p2 = tp(c[j + 2], c[j + 3]), p3 = tp(c[j + 4], c[j + 5]);
                for (let t = 0.25; t <= 1.001; t += 0.25) { const u = 1 - t; sp.pts.push([u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0], u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]]); }
                sp.curve = true; }
              j += 6;
            } else if (n === 'curveTo2' || n === 'curveTo3') { if (sp) { sp.pts.push(tp(c[j + 2], c[j + 3])); sp.curve = true; } j += 4; }
            else if (n === 'rectangle') { const [x, y, w, h] = c.slice(j, j + 4); sp = { pts: [tp(x, y), tp(x + w, y), tp(x + w, y + h), tp(x, y + h), tp(x, y)], curve: false }; cur.push(sp); j += 4; }
            else if (n === 'closePath') { if (sp && sp.pts.length) sp.pts.push(sp.pts[0]); }
          }
          break;
        }
        case 'fill': case 'eoFill': emit(true, false); break;
        case 'stroke': case 'closeStroke': emit(false, true); break;
        case 'fillStroke': case 'eoFillStroke': case 'closeFillStroke': case 'closeEOFillStroke': emit(true, true); break;
        case 'endPath': cur = []; break;
      }
    }
    const tc = await page.getTextContent();
    const texts = tc.items.filter(t => t.str && t.str.trim()).map(t => ({ s: t.str.trim(), x: t.transform[4], y: t.transform[5], h: Math.hypot(t.transform[2], t.transform[3]) }));
    const sources = {};
    for (const f of fills) { const s = sources[f.src] || (sources[f.src] = { key: f.src, label: 'Preenchimento ' + f.src.slice(2), color: f.src.slice(2), nFill: 0, nStroke: 0 }); s.nFill++; }
    for (const st of strokes) { const s = sources[st.src] || (sources[st.src] = { key: st.src, label: 'Traço ' + st.src.slice(2), color: st.src.slice(2), nFill: 0, nStroke: 0 }); s.nStroke++; }
    out.push({ kind: 'pdf', name: doc.numPages > 1 ? `${name} (p. ${pn})` : name, fills, strokes, texts, sources, unitGuess: null });
  }
  return out;
}

// Conversão do formato usado nos scripts antigos (terreo.json) — útil para testes no Node
export function legacyPdfJsonToDrawing(d, name) {
  const fills = [], strokes = [];
  for (const p of d.paths) {
    if (p.k === 'f' || p.k === 'fs') fills.push({ src: 'C:' + p.f, loops: p.p.filter(l => l.length > 2) });
    if (p.k === 's' || p.k === 'fs') for (const sp of p.p) strokes.push({ src: 'S:' + p.s, pts: sp, curve: false });
  }
  const sources = {};
  for (const f of fills) { const s = sources[f.src] || (sources[f.src] = { key: f.src, label: f.src, color: f.src.slice(2), nFill: 0, nStroke: 0 }); s.nFill++; }
  for (const st of strokes) { const s = sources[st.src] || (sources[st.src] = { key: st.src, label: st.src, color: st.src.slice(2), nFill: 0, nStroke: 0 }); s.nStroke++; }
  return { kind: 'pdf', name, fills, strokes, texts: d.texts.map(t => ({ s: t.s, x: t.x, y: t.y, h: t.h })), sources, unitGuess: null };
}
