// Planta 3D — interface: arquivos → conferência → 3D
import { dxfToDrawing } from './dxf.js';
import { pdfToDrawings } from './pdf.js';
import { analyzeDrawing, autoAlign, DEFAULTS, KIND_LABEL, bboxOf } from './detect.js';
import { buildModel } from './model.js';

if (globalThis.pdfjsLib) pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (v, d = 2) => (+v).toFixed(d).replace('.', ',');
const num = s => parseFloat(String(s).replace(',', '.'));
const COLORS = { porta: '#d9822b', janela: '#2f7fd1', basculante: '#7b5bd6', vao: '#8c9692' };
const ROOFS = { hip: 'Telhado 4 águas', gable: 'Telhado 2 águas', flat: 'Laje plana', parapet: 'Laje com platibanda', none: 'Sem cobertura' };

const S = { files: [], drawings: [], floors: [], cur: 0, sel: null, mode: 'floor', moving: false, viewer: null, model: null };

// ---------------- ocupado ----------------
const busy = (msg) => { $('busy').hidden = !msg; if (msg) $('busyMsg').textContent = msg; };
const tick = () => new Promise(r => setTimeout(r, 16));

// ---------------- passos ----------------
function go(step) {
  for (const n of [1, 2, 3]) { $('s' + n).hidden = n !== step; document.querySelector(`.steps li[data-step="${n}"]`).classList.toggle('on', n === step); }
  if (step === 2) { renderAll(); requestAnimationFrame(() => { resizeCanvas(); fit(); }); }
  if (step !== 3 && S.viewer) { S.viewer.dispose(); S.viewer = null; }
}

// ---------------- 1. arquivos ----------------
const drop = $('drop');
drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('hover'); });
drop.addEventListener('dragleave', () => drop.classList.remove('hover'));
drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('hover'); addFiles([...e.dataTransfer.files]); });
$('file').addEventListener('change', e => { addFiles([...e.target.files]); e.target.value = ''; });

async function addFiles(list) {
  for (const f of list) await addFile(f.name, () => f.arrayBuffer());
}
async function addFile(name, getBuf) {
  const ext = name.split('.').pop().toLowerCase();
  const entry = { name, status: 'Lendo…', drawings: [], err: false };
  S.files.push(entry); renderFiles();
  if (ext === 'dwg') { entry.status = 'DWG: converta para DXF ou PDF (veja abaixo)'; entry.err = true; $('dwgnote').hidden = false; renderFiles(); return; }
  try {
    busy('Lendo ' + name + '…'); await tick();
    const buf = await getBuf();
    if (ext === 'dxf') {
      const head = new TextDecoder('latin1').decode(buf.slice(0, 4000));
      const ver = (head.match(/\$ACADVER\s*\r?\n\s*1\s*\r?\n\s*(AC\d+)/) || [])[1] || 'AC1032';
      const txt = new TextDecoder(+ver.slice(2) >= 1021 ? 'utf-8' : 'windows-1252').decode(buf);
      if (/^\s*AutoCAD Binary DXF/.test(head)) throw new Error('DXF binário — salve como DXF ASCII');
      entry.drawings = [dxfToDrawing(txt, name)];
    } else if (ext === 'pdf') {
      entry.drawings = await pdfToDrawings(buf, name, m => busy(m));
    } else throw new Error('formato não suportado (use DXF ou PDF)');
    busy('Procurando paredes, portas e janelas…'); await tick();
    for (const dr of entry.drawings) {
      const an = analyzeDrawing(dr); an.autoScale = an.scaleIndex;
      if (!an.clusters.length) { entry.warn = (entry.warn || 0) + 1; }
      S.drawings.push({ dr, an, scaleIndex: an.scaleIndex, selected: an.selected });
    }
    const n = entry.drawings.reduce((a, dr) => a + (S.drawings.find(d => d.dr === dr).an.clusters.length ? 1 : 0), 0);
    entry.status = n ? `${entry.drawings.length > 1 ? entry.drawings.length + ' páginas · ' : ''}planta encontrada` : 'nenhuma parede preenchida encontrada — é um PDF escaneado ou sem hachura?';
    entry.err = !n;
  } catch (e) {
    console.error(e); entry.status = 'Erro: ' + e.message; entry.err = true;
  }
  busy(null); renderFiles();
}
function renderFiles() {
  $('files').innerHTML = S.files.map((f, i) => `<div class="file ${f.err ? 'err' : ''}"><span>${f.name.toLowerCase().endsWith('.pdf') ? '📄' : '📐'}</span><span class="nm">${esc(f.name)}</span><span class="st ${f.err ? 'danger' : 'muted'}">${esc(f.status)}</span><button data-rm="${i}" title="Remover">✕</button></div>`).join('');
  $('go2').disabled = !S.drawings.some(d => d.an.clusters.length);
  if (!$('title').value && S.files.length) $('title').value = S.files[0].name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 60);
}
$('files').addEventListener('click', e => {
  const i = e.target.dataset.rm; if (i === undefined) return;
  const f = S.files.splice(+i, 1)[0];
  S.drawings = S.drawings.filter(d => !f.drawings.includes(d.dr));
  S.floors = S.floors.filter(F => S.drawings.includes(F.D));
  renderFiles();
});
$('go2').addEventListener('click', () => { if (!S.floors.length) autoFloors(); else syncFloors(); go(2); });

// ---------------- pavimentos ----------------
const FLOOR_NAMES = ['Térreo', 'Pavimento superior', '2º pavimento superior', '3º pavimento superior', 'Ático'];
function newFloor(D, ci, k) {
  return { D, ci, name: FLOOR_NAMES[k] || `Pavimento ${k + 1}`, offset: [0, 0], level: +(k * 2.95).toFixed(2), height: 2.8, slab: 0.12, roof: { type: 'hip', slope: 0.30, eave: 0.6, parapet: 0.8 } };
}
function autoFloors() {
  S.floors = [];
  for (const D of S.drawings) if (D.an.clusters.length) S.floors.push(newFloor(D, 0, S.floors.length));
  S.floors.forEach((F, k) => { if (k) F.offset = alignOffset(k); });
  S.cur = 0; S.sel = null;
}
function syncFloors() { // novos arquivos depois da conferência: acrescenta pavimentos
  for (const D of S.drawings) if (D.an.clusters.length && !S.floors.some(F => F.D === D)) { const F = newFloor(D, 0, S.floors.length); S.floors.push(F); F.offset = alignOffset(S.floors.length - 1); }
}
const clusterOf = F => F.D.an.clusters[F.ci];
function alignOffset(k) {
  const A = S.floors[k - 1], Bf = S.floors[k]; const ca = clusterOf(A), cb = clusterOf(Bf); if (!ca || !cb) return [0, 0];
  const t = autoAlign(ca.shapes, cb.shapes);
  return [A.offset[0] + t[0], A.offset[1] + t[1]];
}

function renderFloors() {
  const opts = (F) => S.drawings.flatMap((D, di) => D.an.clusters.map((c, ci) => `<option value="${di}:${ci}" ${F.D === D && F.ci === ci ? 'selected' : ''}>${esc(shortName(D.dr.name))} — planta ${ci + 1} (${c.openings.length} vãos)</option>`)).join('');
  $('floors').innerHTML = S.floors.map((F, k) => `
    <div class="fl ${k === S.cur ? 'on' : ''}" data-k="${k}">
      <div class="hd"><input data-f="name" value="${esc(F.name)}"><button class="x" data-del="${k}" title="Remover pavimento">✕</button></div>
      ${k === S.cur ? `<div class="grid2">
        <label class="full">Planta<select data-f="plan">${opts(F)}</select></label>
        <label>Nível do piso (m)<input data-f="level" value="${fmt(F.level)}"></label>
        <label>Pé-direito (m)<input data-f="height" value="${fmt(F.height)}"></label>
        <label class="full">Cobertura (parte não coberta por outro pavimento)<select data-f="roof">${Object.entries(ROOFS).map(([v, l]) => `<option value="${v}" ${F.roof.type === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        ${F.roof.type === 'hip' || F.roof.type === 'gable' ? `<label>Inclinação (%)<input data-f="slope" value="${Math.round(F.roof.slope * 100)}"></label><label>Beiral (m)<input data-f="eave" value="${fmt(F.roof.eave)}"></label>` : ''}
        ${F.roof.type === 'parapet' ? `<label>Platibanda (m)<input data-f="parapet" value="${fmt(F.roof.parapet)}"></label>` : ''}
      </div>` : `<div class="muted" style="font-size:12px">nível ${fmt(F.level)} · pé-direito ${fmt(F.height)} · ${ROOFS[F.roof.type]}</div>`}
    </div>`).join('');
  renderDrawingCfg(); renderSummary();
}
const shortName = n => n.length > 34 ? n.slice(0, 31) + '…' : n;
$('floors').addEventListener('click', e => {
  const del = e.target.dataset.del;
  if (del !== undefined) { S.floors.splice(+del, 1); S.cur = Math.max(0, Math.min(S.cur, S.floors.length - 1)); S.sel = null; renderAll(); return; }
  const card = e.target.closest('.fl'); if (!card) return;
  const k = +card.dataset.k; if (k !== S.cur) { S.cur = k; S.sel = null; S.mode = 'floor'; renderAll(); fit(); }
});
$('floors').addEventListener('change', e => {
  const F = S.floors[S.cur], f = e.target.dataset.f; if (!F || !f) return;
  const v = e.target.value;
  if (f === 'name') F.name = v;
  else if (f === 'plan') { const [di, ci] = v.split(':').map(Number); F.D = S.drawings[di]; F.ci = ci; S.sel = null; if (S.cur) F.offset = alignOffset(S.cur); fit(); }
  else if (f === 'level' || f === 'height') { const x = num(v); if (isFinite(x)) { const d = f === 'height' ? x - F.height : 0; F[f] = x; if (f === 'height') for (let q = S.cur + 1; q < S.floors.length; q++) S.floors[q].level = +(S.floors[q].level + d).toFixed(3); } }
  else if (f === 'roof') F.roof.type = v;
  else if (f === 'slope') { const x = num(v); if (isFinite(x)) F.roof.slope = x / 100; }
  else if (f === 'eave' || f === 'parapet') { const x = num(v); if (isFinite(x)) F.roof[f] = x; }
  renderAll();
});
$('addFloor').addEventListener('click', () => {
  // sugere a próxima planta ainda não usada
  let D = null, ci = 0;
  outer: for (const d of S.drawings) for (let c = 0; c < d.an.clusters.length; c++) if (!S.floors.some(F => F.D === d && F.ci === c)) { D = d; ci = c; break outer; }
  if (!D) { D = S.drawings.find(d => d.an.clusters.length); ci = 0; }
  if (!D) return;
  const F = newFloor(D, ci, S.floors.length);
  const last = S.floors[S.floors.length - 1]; if (last) F.level = +(last.level + last.height + 0.15).toFixed(2);
  S.floors.push(F); S.cur = S.floors.length - 1; F.offset = S.cur ? alignOffset(S.cur) : [0, 0]; S.sel = null; renderAll(); fit();
});

// ---------------- configuração do desenho (escala / fontes) ----------------
function renderDrawingCfg() {
  const F = S.floors[S.cur]; if (!F) { $('drawingCfg').innerHTML = ''; $('drName').textContent = ''; return; }
  const D = F.D; $('drName').textContent = '· ' + shortName(D.dr.name);
  const srcs = D.an.sources.filter(s => s.n > 0 || D.selected.includes(s.key)).slice(0, 14);
  $('drawingCfg').innerHTML = `
    <label class="fld">Escala / unidade<select id="scaleSel">${D.an.scales.map((s, i) => `<option value="${i}" ${i === D.scaleIndex ? 'selected' : ''}>${s.label}${i === D.an.autoScale ? ' (detectada)' : ''}</option>`).join('')}</select></label>
    <div class="fld" style="margin-top:8px">O que é parede (${D.dr.kind === 'pdf' ? 'cor do preenchimento' : 'camada / hachura'})</div>
    <div class="srcs">${srcs.map(s => `<label class="src"><input type="checkbox" value="${esc(s.key)}" ${D.selected.includes(s.key) ? 'checked' : ''}><span class="sw" style="background:${s.color.startsWith('#') ? s.color : '#999'}"></span>${esc(s.label.replace(/^Preenchimento /, 'Cor ').replace(/^Hachura · /, '').replace(/^Polilinha fechada · /, 'Polilinha · '))}<span class="ln">${Math.round(s.wallLen)} m</span></label>`).join('') || '<span class="muted">nenhum preenchimento</span>'}</div>
    <p class="muted" style="font-size:12px;margin:8px 0 0">Se as paredes não aparecerem certas, troque a escala ou marque outra camada/cor.</p>`;
}
$('drawingCfg').addEventListener('change', e => {
  const F = S.floors[S.cur]; if (!F) return; const D = F.D;
  if (e.target.id === 'scaleSel') D.scaleIndex = +e.target.value;
  else if (e.target.type === 'checkbox') { const k = e.target.value; D.selected = e.target.checked ? [...new Set([...D.selected, k])] : D.selected.filter(x => x !== k); }
  reanalyze(D);
});
function reanalyze(D) {
  busy('Reprocessando…');
  setTimeout(() => {
    const oldCenters = S.floors.filter(F => F.D === D).map(F => { const c = clusterOf(F); return c ? [(c.bb[0] + c.bb[2]) / 2 / D.an.f, (c.bb[1] + c.bb[3]) / 2 / D.an.f] : null; });
    const auto = D.an.autoScale ?? D.an.scaleIndex;
    D.an = analyzeDrawing(D.dr, { scaleIndex: D.scaleIndex, selected: D.selected }); D.an.autoScale = auto;
    // mantém cada pavimento na planta mais próxima da anterior
    S.floors.filter(F => F.D === D).forEach((F, i) => {
      const c0 = oldCenters[i]; let best = 0, bd = Infinity;
      D.an.clusters.forEach((c, ci) => { if (!c0) return; const d = Math.hypot((c.bb[0] + c.bb[2]) / 2 / D.an.f - c0[0], (c.bb[1] + c.bb[3]) / 2 / D.an.f - c0[1]); if (d < bd) { bd = d; best = ci; } });
      F.ci = best;
    });
    S.floors.forEach((F, k) => { if (k && (F.D === D || S.floors[k - 1].D === D)) F.offset = alignOffset(k); });
    S.sel = null; busy(null); renderAll(); fit();
  }, 20);
}

// ---------------- resumo ----------------
function renderSummary() {
  const rows = S.floors.map(F => { const c = clusterOf(F); const ops = c ? c.openings.filter(o => o.kind !== 'remover') : []; const cnt = k => ops.filter(o => o.kind === k).length;
    return `<div class="row"><b>${esc(F.name)}</b><span>${c ? Math.round(c.wallLen) + ' m de parede' : '—'}</span></div><div class="muted" style="font-size:12px;margin:2px 0 6px">${cnt('porta')} portas · ${cnt('janela') + cnt('basculante')} janelas · ${cnt('vao')} passagens</div>`; }).join('');
  $('summary').innerHTML = rows || '<span class="muted">Nenhum pavimento.</span>';
  $('go3').disabled = !S.floors.length;
}

// ---------------- editor de vão ----------------
function renderOpEdit() {
  const o = S.sel;
  if (!o) { $('opEdit').className = 'muted'; $('opEdit').innerHTML = 'Clique numa porta ou janela na planta para ajustar. <br><br>Tecla <b>Delete</b> remove o vão selecionado.'; return; }
  $('opEdit').className = 'opbox';
  $('opEdit').innerHTML = `
    <label class="fld">Tipo<select data-o="kind">${Object.entries(KIND_LABEL).map(([v, l]) => `<option value="${v}" ${o.kind === v ? 'selected' : ''}>${l}</option>`).join('')}<option value="remover" ${o.kind === 'remover' ? 'selected' : ''}>Não é vão (remover)</option></select></label>
    <div class="grid2" style="margin:0"><label>Largura (m)<input value="${fmt(o.w)}" disabled></label><label>Peitoril (m)<input data-o="sill" value="${fmt(o.sill)}"></label><label>Altura (m)<input data-o="h" value="${fmt(o.h)}"></label></div>
    ${o.fromText ? `<div class="muted" style="font-size:12px">Altura lida da cota "${esc(o.fromText)}"</div>` : ''}
    <label class="src" style="margin-top:2px"><input type="checkbox" data-o="all"> aplicar a todos os vãos iguais (mesmo tipo e largura)</label>`;
}
$('opEdit').addEventListener('change', e => {
  const o = S.sel; if (!o) return; const f = e.target.dataset.o; if (!f || f === 'all') return;
  const F = S.floors[S.cur], c = clusterOf(F);
  const all = $('opEdit').querySelector('[data-o="all"]').checked;
  const targets = all ? c.openings.filter(x => x.kind === o.kind && Math.abs(x.w - o.w) < 0.03) : [o];
  for (const t of targets) {
    if (f === 'kind') { const k = e.target.value; t.kind = k; if (DEFAULTS[k]) Object.assign(t, DEFAULTS[k]); }
    else { const x = num(e.target.value); if (isFinite(x)) t[f] = x; }
  }
  renderOpEdit(); renderSummary(); draw();
});

// ---------------- canvas 2D ----------------
const cv = $('cv'), ctx = cv.getContext('2d');
const V = { cx: 0, cy: 0, s: 30 };
function resizeCanvas() { const r = cv.getBoundingClientRect(); cv.width = Math.max(1, r.width * devicePixelRatio); cv.height = Math.max(1, r.height * devicePixelRatio); }
new ResizeObserver(() => { if (!$('s2').hidden) { resizeCanvas(); draw(); } }).observe(cv);
const toS = p => [(p[0] - V.cx) * V.s + cv.width / 2, cv.height / 2 - (p[1] - V.cy) * V.s];
const toW = (x, y) => [(x - cv.width / 2) / V.s + V.cx, (cv.height / 2 - y) / V.s + V.cy];
const off = (p, d) => [p[0] + d[0], p[1] + d[1]];
function fit() {
  const F = S.floors[S.cur]; if (!F) return;
  let bb;
  if (S.mode === 'sheet') { const cs = F.D.an.clusters; bb = bboxOf(cs.flatMap(c => [[c.bb[0], c.bb[1]], [c.bb[2], c.bb[3]]])); }
  else { const c = clusterOf(F); if (!c) return; bb = [c.bb[0] + F.offset[0], c.bb[1] + F.offset[1], c.bb[2] + F.offset[0], c.bb[3] + F.offset[1]]; }
  V.cx = (bb[0] + bb[2]) / 2; V.cy = (bb[1] + bb[3]) / 2;
  V.s = Math.min(cv.width / ((bb[2] - bb[0]) + 2), cv.height / ((bb[3] - bb[1]) + 2)) * 0.92;
  draw();
}
function pathLoop(l, d) { l.forEach((p, i) => { const q = toS(off(p, d)); i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); }); ctx.closePath(); }
function fillShapes(shapes, d, color) { ctx.fillStyle = color; ctx.beginPath(); for (const s of shapes) { pathLoop(s.outer, d); for (const h of s.holes) pathLoop(h, d); } ctx.fill('evenodd'); }
function draw() {
  if ($('s2').hidden) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height);
  const F = S.floors[S.cur]; if (!F) return;
  const dpr = devicePixelRatio;
  if (S.mode === 'sheet') {
    F.D.an.clusters.forEach((c, ci) => {
      fillShapes(c.shapes, [0, 0], ci === F.ci ? '#1d2422' : '#8a948f');
      const a = toS([c.bb[0], c.bb[3]]), b = toS([c.bb[2], c.bb[1]]);
      ctx.strokeStyle = ci === F.ci ? '#1f6a58' : '#b5c0bb'; ctx.lineWidth = (ci === F.ci ? 2.5 : 1.2) * dpr; ctx.setLineDash(ci === F.ci ? [] : [6 * dpr, 4 * dpr]);
      ctx.strokeRect(a[0] - 8 * dpr, a[1] - 8 * dpr, b[0] - a[0] + 16 * dpr, b[1] - a[1] + 16 * dpr); ctx.setLineDash([]);
      ctx.fillStyle = ci === F.ci ? '#1f6a58' : '#5d6965'; ctx.font = `${600} ${13 * dpr}px system-ui`;
      ctx.fillText(`Planta ${ci + 1} · ${c.openings.length} vãos${ci === F.ci ? ' · ' + F.name : ''}`, a[0] - 6 * dpr, a[1] - 14 * dpr);
    });
    return;
  }
  const c = clusterOf(F); if (!c) return;
  // pavimento de baixo (fantasma)
  const below = S.floors[S.cur - 1];
  if (below && clusterOf(below)) fillShapes(clusterOf(below).shapes, below.offset, 'rgba(120,145,200,.35)');
  // traços (contexto)
  ctx.strokeStyle = 'rgba(60,70,66,.28)'; ctx.lineWidth = 1 * dpr; ctx.beginPath();
  for (const s of c.strokes) { s.pts.forEach((p, i) => { const q = toS(off(p, F.offset)); i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); }); }
  ctx.stroke();
  fillShapes(c.shapes, F.offset, S.moving ? 'rgba(29,36,34,.75)' : '#1d2422');
  // vãos
  for (const o of c.openings) {
    if (o.kind === 'remover') continue;
    const a = toS(off(o.a, F.offset)), b = toS(off(o.b, F.offset));
    ctx.strokeStyle = COLORS[o.kind] || '#999'; ctx.lineCap = 'butt';
    ctx.lineWidth = Math.max(4 * dpr, o.th * V.s * 0.9); ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
    if (o === S.sel) { ctx.strokeStyle = '#111'; ctx.lineWidth = 2 * dpr; ctx.setLineDash([4 * dpr, 3 * dpr]); const r = Math.max(8 * dpr, o.th * V.s); ctx.strokeRect(Math.min(a[0], b[0]) - r, Math.min(a[1], b[1]) - r, Math.abs(b[0] - a[0]) + 2 * r, Math.abs(b[1] - a[1]) + 2 * r); ctx.setLineDash([]); }
  }
  if (V.s > 25) { // larguras
    ctx.font = `${11 * dpr}px system-ui`; ctx.fillStyle = '#33403c'; ctx.textAlign = 'center';
    for (const o of c.openings) { if (o.kind === 'remover') continue; const m = toS(off([(o.a[0] + o.b[0]) / 2, (o.a[1] + o.b[1]) / 2], F.offset)); ctx.fillText(fmt(o.w), m[0], m[1] - Math.max(9 * dpr, o.th * V.s)); }
    ctx.textAlign = 'start';
  }
}
function renderAll() { renderFloors(); renderOpEdit(); draw(); $('modeSheet').classList.toggle('on', S.mode === 'sheet'); $('modeMove').classList.toggle('on', S.moving); cv.classList.toggle('move', S.moving); $('autoAlign').disabled = S.cur === 0; }

// interação: zoom, arrastar, clicar
let drag = null;
cv.addEventListener('wheel', e => {
  e.preventDefault(); const r = cv.getBoundingClientRect(), x = (e.clientX - r.left) * devicePixelRatio, y = (e.clientY - r.top) * devicePixelRatio;
  const w0 = toW(x, y); V.s *= Math.exp(-e.deltaY * 0.0015); const w1 = toW(x, y); V.cx += w0[0] - w1[0]; V.cy += w0[1] - w1[1]; draw();
}, { passive: false });
cv.addEventListener('pointerdown', e => {
  const r = cv.getBoundingClientRect(); drag = { x: e.clientX, y: e.clientY, sx: (e.clientX - r.left) * devicePixelRatio, sy: (e.clientY - r.top) * devicePixelRatio, moved: false, cx: V.cx, cy: V.cy, off: S.floors[S.cur] ? S.floors[S.cur].offset.slice() : null, btn: e.button };
  cv.setPointerCapture(e.pointerId);
});
cv.addEventListener('pointermove', e => {
  if (!drag) return; const dx = (e.clientX - drag.x) * devicePixelRatio, dy = (e.clientY - drag.y) * devicePixelRatio;
  if (Math.hypot(dx, dy) > 3) drag.moved = true;
  const F = S.floors[S.cur];
  if (S.moving && F && drag.btn === 0 && S.mode === 'floor') { F.offset = [drag.off[0] + dx / V.s, drag.off[1] - dy / V.s]; }
  else { V.cx = drag.cx - dx / V.s; V.cy = drag.cy + dy / V.s; }
  draw();
});
cv.addEventListener('pointerup', e => {
  const d = drag; drag = null; if (!d) return;
  const F = S.floors[S.cur]; if (!F) return;
  if (d.moved) { if (S.moving) snapOffset(F); return; }
  const w = toW(d.sx, d.sy);
  if (S.mode === 'sheet') {
    const ci = F.D.an.clusters.findIndex(c => w[0] >= c.bb[0] - 1 && w[0] <= c.bb[2] + 1 && w[1] >= c.bb[1] - 1 && w[1] <= c.bb[3] + 1);
    if (ci >= 0) { F.ci = ci; if (S.cur) F.offset = alignOffset(S.cur); S.mode = 'floor'; S.sel = null; renderAll(); fit(); }
    return;
  }
  const c = clusterOf(F); if (!c) return;
  let best = null, bd = 12 / V.s * devicePixelRatio;
  for (const o of c.openings) { if (o.kind === 'remover') continue; const dd = segDist(w, off(o.a, F.offset), off(o.b, F.offset)) - o.th / 2; if (dd < bd) { bd = dd; best = o; } }
  S.sel = best; renderOpEdit(); draw();
});
function segDist(p, a, b) { const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy; let t = L2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2 : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); }
function snapOffset(F) { // encaixa um vértice no pavimento de baixo, se estiver perto
  const below = S.floors[S.cur - 1]; if (!below) return; const cb = clusterOf(below), c = clusterOf(F); if (!cb || !c) return;
  const tol = 10 * devicePixelRatio / V.s; let best = null;
  const A = cb.shapes.flatMap(s => s.outer.map(p => off(p, below.offset))), Bp = c.shapes.flatMap(s => s.outer.map(p => off(p, F.offset)));
  for (const p of Bp) for (const q of A) { const d = Math.hypot(p[0] - q[0], p[1] - q[1]); if (d < tol && (!best || d < best.d)) best = { d, t: [q[0] - p[0], q[1] - p[1]] }; }
  if (best) F.offset = [F.offset[0] + best.t[0], F.offset[1] + best.t[1]];
  draw();
}
window.addEventListener('keydown', e => {
  if ($('s2').hidden || /INPUT|SELECT/.test(document.activeElement.tagName)) return;
  const F = S.floors[S.cur]; if (!F) return;
  if ((e.key === 'Delete' || e.key === 'Backspace') && S.sel) { S.sel.kind = 'remover'; S.sel = null; renderAll(); return; }
  if (S.moving && e.key.startsWith('Arrow')) {
    e.preventDefault(); const st = e.shiftKey ? 0.1 : 0.01;
    const d = { ArrowLeft: [-st, 0], ArrowRight: [st, 0], ArrowUp: [0, st], ArrowDown: [0, -st] }[e.key];
    F.offset = [F.offset[0] + d[0], F.offset[1] + d[1]]; draw();
  }
});
$('modeSheet').addEventListener('click', () => { S.mode = S.mode === 'sheet' ? 'floor' : 'sheet'; S.moving = false; $('tip').style.display = S.mode === 'sheet' ? 'block' : 'none'; $('tip').textContent = 'Clique na planta que corresponde a este pavimento.'; renderAll(); fit(); });
$('modeMove').addEventListener('click', () => { if (!S.cur) { flashTip('O primeiro pavimento é a referência; mova os de cima.'); return; } S.moving = !S.moving; S.mode = 'floor'; $('tip').style.display = S.moving ? 'block' : 'none'; $('tip').textContent = 'Arraste a planta para encaixar no pavimento de baixo (em azul). Setas movem 1 cm (Shift: 10 cm).'; renderAll(); });
$('autoAlign').addEventListener('click', () => { if (!S.cur) return; S.floors[S.cur].offset = alignOffset(S.cur); draw(); flashTip('Alinhado pelos cantos das paredes do pavimento de baixo.'); });
$('fit').addEventListener('click', fit);
function flashTip(t) { const el = $('tip'); el.textContent = t; el.style.display = 'block'; clearTimeout(flashTip.h); flashTip.h = setTimeout(() => { if (!S.moving && S.mode !== 'sheet') el.style.display = 'none'; }, 2600); }

// ---------------- 3. gerar 3D ----------------
function floorsForModel() {
  return S.floors.map(F => { const c = clusterOf(F); return { name: F.name, shapes: c.shapes, openings: c.openings, texts: c.texts, offset: F.offset, level: F.level, height: F.height, slab: F.slab, roof: F.roof }; }).filter(F => F.shapes);
}
$('go3').addEventListener('click', async () => {
  busy('Gerando o 3D…'); await tick();
  try {
    S.model = buildModel(floorsForModel());
    go(3);
    S.viewer = Planta3D.mount($('viewer'), S.model, { title: $('title').value || 'Modelo 3D' });
  } catch (e) { console.error(e); alert('Não consegui gerar o 3D: ' + e.message); }
  busy(null);
});
$('back2').addEventListener('click', () => go(2));
$('dl').addEventListener('click', async () => {
  const title = $('title').value || 'Modelo 3D';
  const viewerSrc = await (await fetch('js/viewer.js')).text();
  const data = JSON.stringify(S.model, (k, v) => typeof v === 'number' ? +v.toFixed(3) : v).replace(/</g, '\\u003c');
  const html = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} — 3D</title>
<style>html,body{margin:0;height:100%;overflow:hidden}#app{position:fixed;inset:0}</style>
<script src="https://cdnjs.cloudflare.com/ajax/libs/three.js/0.147.0/three.min.js"><\/script>
<script src="https://cdn.jsdelivr.net/npm/three@0.147.0/examples/js/controls/OrbitControls.js"><\/script>
</head><body><div id="app"></div>
<script>${viewerSrc.replace(/<\/script/gi, '<\\/script')}<\/script>
<script>Planta3D.mount(document.getElementById('app'), ${data}, { title: ${JSON.stringify(title).replace(/</g, '\\u003c')} });<\/script>
</body></html>`;
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  a.download = title.replace(/[^\wÀ-ú\- ]+/g, '').trim().replace(/\s+/g, '-') + '-3d.html'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
});

// ---------------- arquivos por URL (?arquivo=...) — útil para testes ----------------
(async () => {
  const urls = new URLSearchParams(location.search).getAll('arquivo');
  for (const u of urls) await addFile(decodeURIComponent(u.split('/').pop()), async () => (await fetch(u)).arrayBuffer());
  if (urls.length && S.drawings.length && new URLSearchParams(location.search).has('conferir')) { autoFloors(); go(2); }
})();
