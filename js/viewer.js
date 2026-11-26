/* Planta 3D — visualizador (script clássico; precisa de THREE r147 + OrbitControls globais).
   Uso: const v = Planta3D.mount(elemento, modelo, { title }); v.dispose(); v.snapshot() */
(function () {
  const CSS = `
.p3d{position:relative;width:100%;height:100%;overflow:hidden;font:13px/1.35 system-ui,-apple-system,"Segoe UI",sans-serif;color:#1d2422;background:#cfdfea}
.p3d canvas{display:block}
.p3d-panel{position:absolute;top:12px;left:12px;background:rgba(255,255,255,.92);border-radius:10px;padding:10px 12px;box-shadow:0 2px 10px rgba(0,0,0,.12);min-width:170px;max-width:240px}
.p3d-panel h3{margin:0 0 6px;font-size:13px;font-weight:650}
.p3d-panel label{display:flex;align-items:center;gap:6px;margin:3px 0;cursor:pointer;user-select:none}
.p3d-panel hr{border:0;border-top:1px solid #e3e7e5;margin:7px 0}
.p3d-views{position:absolute;right:12px;bottom:12px;display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}
.p3d-views button{border:0;background:rgba(255,255,255,.92);border-radius:8px;padding:7px 11px;font:inherit;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.1)}
.p3d-views button:hover{background:#fff}
.p3d-lbl{position:absolute;transform:translate(-50%,-50%);background:rgba(255,255,255,.88);padding:2px 6px;border-radius:5px;font-size:11px;white-space:nowrap;pointer-events:none}
.p3d-hint{position:absolute;left:12px;bottom:12px;font-size:11px;color:#3a4744;background:rgba(255,255,255,.75);padding:4px 8px;border-radius:6px}
`;
  function injectCSS() { if (document.getElementById('p3d-css')) return; const s = document.createElement('style'); s.id = 'p3d-css'; s.textContent = CSS; document.head.appendChild(s); }

  function mount(container, M, opts = {}) {
    const THREE = window.THREE; injectCSS();
    container.classList.add('p3d'); container.innerHTML = '';
    const O = M.origin, B = M.bounds, diag = Math.hypot(B[2] - B[0], B[3] - B[1]);
    if (THREE.ColorManagement) THREE.ColorManagement.legacyMode = false;
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputEncoding = THREE.sRGBEncoding; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.95;
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);
    const scene = new THREE.Scene(); scene.background = new THREE.Color(0xcfdfea); scene.fog = new THREE.Fog(0xcfdfea, diag * 3, diag * 8);
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, diag * 20);
    const controls = new THREE.OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true; controls.dampingFactor = 0.08; controls.maxPolarAngle = Math.PI * 0.495; controls.minDistance = 1.5; controls.maxDistance = diag * 6;
    scene.add(new THREE.HemisphereLight(0xeef6ff, 0x6b7a55, 0.6));
    const sun = new THREE.DirectionalLight(0xfff1dc, 1.25); sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096);
    const S = diag * 0.8 + 6; Object.assign(sun.shadow.camera, { left: -S, right: S, top: S, bottom: -S, near: 1, far: diag * 6 + 60 }); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02;
    scene.add(sun, sun.target);
    const setSun = deg => { const a = deg * Math.PI / 180, R = diag * 1.5 + 25; sun.position.set(Math.cos(a) * R * 0.8, R * 0.9, -Math.sin(a) * R * 0.6 + R * 0.3); };
    setSun(40);

    // ---------- texturas e materiais ----------
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    function canvasTex(w, h, draw, rep) { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep[0], rep[1]); t.encoding = THREE.sRGBEncoding; t.anisotropy = 4; return t; }
    const tileTex = canvasTex(64, 64, (g, w, h) => { g.fillStyle = '#7a4a36'; g.fillRect(0, 0, w, h); g.fillStyle = '#93604a'; g.fillRect(0, 0, w, 22); g.fillStyle = '#5d3828'; g.fillRect(0, 54, w, 10); for (let x = 0; x < w; x += 16) { g.fillStyle = 'rgba(0,0,0,.12)'; g.fillRect(x, 0, 2, h); } }, [1, 1]);
    const woodTex = canvasTex(64, 256, (g, w, h) => { g.fillStyle = '#8a5a35'; g.fillRect(0, 0, w, h); for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(${60 + rnd() * 40},${30 + rnd() * 20},10,.25)`; g.fillRect(rnd() * w, 0, 1 + rnd() * 3, h); } }, [1, 1]);
    const grassTex = canvasTex(128, 128, (g, w, h) => { g.fillStyle = '#6f9a4e'; g.fillRect(0, 0, w, h); for (let i = 0; i < 900; i++) { const s = 90 + rnd() * 60; g.fillStyle = `rgba(${s * 0.55},${s},${s * 0.4},.35)`; g.fillRect(rnd() * w, rnd() * h, 2, 2); } }, [diag / 2, diag / 2]);
    const mat = (c, o = {}) => new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.9, metalness: 0 }, o));
    const MAT = {
      wall: mat(0xeae3d8), slab: mat(0xeee8de), floor: mat(0xd3c7b5, { roughness: 0.6 }), flat: mat(0xbdb6ab),
      roof: mat(0xffffff, { map: tileTex, roughness: 0.85, side: THREE.DoubleSide }), soffit: mat(0xffffff, { map: woodTex, roughness: 0.7 }),
      grass: mat(0xffffff, { map: grassTex, roughness: 1 }), wood: mat(0xffffff, { map: woodTex, roughness: 0.6 }), frame: mat(0x3d3f40, { roughness: 0.5, metalness: 0.2 }),
      glass: new THREE.MeshPhysicalMaterial({ color: 0x9cc4d2, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.38, side: THREE.DoubleSide, depthWrite: false }),
    };
    const edgeMat = new THREE.LineBasicMaterial({ color: 0x27302d, transparent: true, opacity: 0.22 });

    // ---------- auxiliares (planta x/y -> mundo X, Z=-y, Y=altura) ----------
    const v2 = p => new THREE.Vector2(p[0] - O[0], p[1] - O[1]);
    const W3 = (x, y, z) => new THREE.Vector3(x - O[0], z, -(y - O[1]));
    const area = l => THREE.ShapeUtils.area(l.map(v2));
    function shapeOf(loops) {
      const ls = loops.filter(l => l.length > 2).slice(); ls.sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)));
      const s = new THREE.Shape(ls[0].map(v2)); ls.slice(1).forEach(h => s.holes.push(new THREE.Path(h.map(v2)))); return s;
    }
    function prism(loops, z0, z1, m, group, edges = true) {
      if (!loops.length || !loops[0] || loops[0].length < 3 || z1 - z0 < 1e-3) return null;
      const g = new THREE.ExtrudeGeometry(shapeOf(loops), { depth: z1 - z0, bevelEnabled: false }); g.rotateX(-Math.PI / 2); g.translate(0, z0, 0);
      const mesh = new THREE.Mesh(g, m); mesh.castShadow = mesh.receiveShadow = true; group.add(mesh);
      if (edges) { const e = new THREE.LineSegments(new THREE.EdgesGeometry(g, 25), edgeMat); e.userData.edge = true; mesh.add(e); }
      return mesh;
    }
    const quad = (a, b, n, t0, t1) => [[a[0] + n[0] * t0, a[1] + n[1] * t0], [b[0] + n[0] * t0, b[1] + n[1] * t0], [b[0] + n[0] * t1, b[1] + n[1] * t1], [a[0] + n[0] * t1, a[1] + n[1] * t1]];
    const rectL = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

    // ---------- terreno ----------
    const site = new THREE.Group(); scene.add(site);
    const z0 = M.floors.length ? M.floors[0].level - (M.floors[0].slabT || 0.15) : 0;
    { const R = diag * 4 + 40, g = new THREE.PlaneGeometry(R, R); g.rotateX(-Math.PI / 2); g.translate((B[0] + B[2]) / 2 - O[0], z0 + 0.001, -((B[1] + B[3]) / 2 - O[1])); const m = new THREE.Mesh(g, MAT.grass); m.receiveShadow = true; site.add(m); }

    // ---------- pavimentos ----------
    const floorGroups = [], roofGroup = new THREE.Group(); scene.add(roofGroup);
    M.floors.forEach((F, k) => {
      const g = new THREE.Group(); scene.add(g); floorGroups.push(g);
      for (const loops of F.slab) prism(loops, F.level - F.slabT, F.level, k === 0 ? MAT.floor : MAT.slab, g);
      for (const w of F.walls) prism(w.loops, w.z0, w.z1, MAT.wall, g);
      for (const o of F.openings) {
        const u = [(o.b[0] - o.a[0]) / o.w, (o.b[1] - o.a[1]) / o.w], n = [-u[1], u[0]], t = o.th / 2;
        const sill = o.base + (o.sill || 0), head = Math.min(o.top, sill + o.h);
        if (head < o.top - 0.01) prism([quad(o.a, o.b, n, -t, t)], head, o.top, MAT.wall, g);
        if (o.sill > 0.01) prism([quad(o.a, o.b, n, -t, t)], o.base - 0.02, sill, MAT.wall, g);
        if (o.kind === 'vao') continue;
        const along = (s0, s1) => [[o.a[0] + u[0] * s0, o.a[1] + u[1] * s0], [o.a[0] + u[0] * s1, o.a[1] + u[1] * s1]];
        const seg = (s0, s1, zA, zB, th, m) => { const [p, q] = along(s0, s1); prism([quad(p, q, n, -th, th)], zA, zB, m, g, false); };
        const Fr = 0.05, w = o.w;
        if (o.kind === 'porta' && w < 1.6) {
          seg(0, Fr, sill, head, t * 0.6, MAT.frame); seg(w - Fr, w, sill, head, t * 0.6, MAT.frame); seg(0, w, head - Fr, head, t * 0.6, MAT.frame);
          seg(Fr, w - Fr, sill, head - Fr, 0.02, MAT.wood);
        } else {
          seg(0, w, sill, sill + Fr, 0.035, MAT.frame); seg(0, w, head - Fr, head, 0.035, MAT.frame);
          seg(0, Fr, sill, head, 0.035, MAT.frame); seg(w - Fr, w, sill, head, 0.035, MAT.frame);
          const nDiv = Math.max(1, Math.round(w / 0.8)); for (let q = 1; q < nDiv; q++) { const c = w * q / nDiv; seg(c - 0.02, c + 0.02, sill, head, 0.04, MAT.frame); }
          seg(Fr, w - Fr, sill + Fr, head - Fr, 0.008, MAT.glass);
        }
      }
    });
    // lajes planas / platibandas
    for (const f of M.flats) prism(f.loops, f.z0, f.z1, f.wall ? MAT.wall : MAT.flat, f.floor < M.floors.length - 1 ? floorGroups[f.floor] : roofGroup);
    // telhados
    function roofMesh(r) {
      const e = r.eave, x0 = r.r[0] - e, y0 = r.r[1] - e, x1 = r.r[2] + e, y1 = r.r[3] + e, z = r.z + 0.05;
      const w = x1 - x0, d = y1 - y0, alongX = w >= d, h = r.slope * Math.min(w, d) / 2;
      const A = [x0, y0, z], Bp = [x1, y0, z], C = [x1, y1, z], D = [x0, y1, z];
      let faces, gables = [];
      if (r.type === 'gable') {
        if (alongX) { const R1 = [x0, (y0 + y1) / 2, z + h], R2 = [x1, (y0 + y1) / 2, z + h]; faces = [[A, Bp, R2], [A, R2, R1], [C, D, R1], [C, R1, R2]]; gables = [[A, R1, D], [Bp, C, R2]]; }
        else { const R1 = [(x0 + x1) / 2, y0, z + h], R2 = [(x0 + x1) / 2, y1, z + h]; faces = [[Bp, C, R2], [Bp, R2, R1], [D, A, R1], [D, R1, R2]]; gables = [[A, Bp, R1], [C, D, R2]]; }
      } else if (alongX) { const R1 = [x0 + d / 2, (y0 + y1) / 2, z + h], R2 = [x1 - d / 2, (y0 + y1) / 2, z + h]; faces = [[A, Bp, R2], [A, R2, R1], [C, D, R1], [C, R1, R2], [D, A, R1], [Bp, C, R2]]; }
      else { const R1 = [(x0 + x1) / 2, y0 + w / 2, z + h], R2 = [(x0 + x1) / 2, y1 - w / 2, z + h]; faces = [[Bp, C, R2], [Bp, R2, R1], [D, A, R1], [D, R1, R2], [A, Bp, R1], [C, D, R2]]; }
      const tri = (list, m, uvScale) => {
        const pos = [], uv = [];
        for (const f of list) for (const p of f) { const v = W3(...p); pos.push(v.x, v.y, v.z); uv.push(p[0] * uvScale, (alongX ? p[1] : p[0]) * 3.3 + p[2] * 3.3); }
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.computeVertexNormals();
        const mesh = new THREE.Mesh(g, m); mesh.castShadow = mesh.receiveShadow = true; roofGroup.add(mesh);
        const ed = new THREE.LineSegments(new THREE.EdgesGeometry(g, 20), edgeMat); ed.userData.edge = true; mesh.add(ed);
      };
      tri(faces, MAT.roof, 1.2);
      if (gables.length) tri(gables, new THREE.MeshStandardMaterial({ color: 0xeae3d8, roughness: 0.9, side: THREE.DoubleSide }), 1);
      prism([rectL(x0, y0, x1, y1)], z - 0.17, z - 0.15, MAT.soffit, roofGroup, false);
      [[x0, y0, x1, y0 + 0.04], [x0, y1 - 0.04, x1, y1], [x0, y0, x0 + 0.04, y1], [x1 - 0.04, y0, x1, y1]].forEach(q => prism([rectL(...q)], z - 0.17, z + 0.02, MAT.frame, roofGroup, false));
    }
    M.roofs.forEach(roofMesh);

    // ---------- rótulos ----------
    const labelsEl = document.createElement('div'); container.appendChild(labelsEl);
    const labels = [];
    M.floors.forEach((F, k) => F.rooms.forEach(r => { const el = document.createElement('div'); el.className = 'p3d-lbl'; el.textContent = r.t; labelsEl.appendChild(el); labels.push({ el, k, p: W3(r.pt[0], r.pt[1], F.level + 1.0) }); }));

    // ---------- interface ----------
    const state = { labels: false, edges: true, roof: true, floors: M.floors.map(() => true) };
    const panel = document.createElement('div'); panel.className = 'p3d-panel';
    panel.innerHTML = `<h3>${opts.title || 'Modelo 3D'}</h3>` + M.floors.map((F, k) => `<label><input type="checkbox" data-f="${k}" checked> ${F.name}</label>`).join('') +
      `<label><input type="checkbox" data-t="roof" checked> Cobertura</label><hr><label><input type="checkbox" data-t="labels"> Nomes dos ambientes</label><label><input type="checkbox" data-t="edges" checked> Contornos</label>` +
      `<label style="display:block;margin-top:6px">Sol <input type="range" min="0" max="180" value="40" data-t="sun" style="width:100%"></label>`;
    container.appendChild(panel);
    const views = document.createElement('div'); views.className = 'p3d-views';
    views.innerHTML = '<button data-v="persp">3D</button><button data-v="front">Frente</button><button data-v="back">Fundos</button><button data-v="top">Planta</button><button data-v="shot">Salvar imagem</button>';
    container.appendChild(views);
    const hint = document.createElement('div'); hint.className = 'p3d-hint'; hint.textContent = 'Arraste para girar · botão direito para mover · roda para zoom'; container.appendChild(hint);
    const apply = () => {
      floorGroups.forEach((g, k) => g.visible = state.floors[k]);
      const topVisible = state.floors.lastIndexOf(true);
      roofGroup.visible = state.roof && topVisible === M.floors.length - 1;
      scene.traverse(o => { if (o.userData.edge) o.visible = state.edges; });
      labels.forEach(l => l.el.style.display = state.labels && state.floors[l.k] && (l.k === topVisible || !state.roof) ? '' : 'none');
    };
    panel.addEventListener('input', e => {
      const t = e.target;
      if (t.dataset.f !== undefined) { const k = +t.dataset.f; state.floors[k] = t.checked; if (!t.checked) for (let q = k + 1; q < M.floors.length; q++) { state.floors[q] = false; panel.querySelector(`[data-f="${q}"]`).checked = false; } else for (let q = 0; q < k; q++) { state.floors[q] = true; panel.querySelector(`[data-f="${q}"]`).checked = true; } }
      else if (t.dataset.t === 'sun') setSun(+t.value);
      else if (t.dataset.t) state[t.dataset.t] = t.checked;
      apply();
    });
    const H = M.floors.length ? M.floors[M.floors.length - 1].level + 3 : 3;
    const tgt = new THREE.Vector3((B[0] + B[2]) / 2 - O[0], H * 0.35, -((B[1] + B[3]) / 2 - O[1]));
    const D0 = diag * 1.25 + 8;
    const setView = v => {
      controls.target.copy(tgt);
      if (v === 'top') camera.position.set(tgt.x, D0 * 1.6, tgt.z + 0.01);
      else if (v === 'front') camera.position.set(tgt.x, tgt.y + D0 * 0.25, tgt.z + D0);
      else if (v === 'back') camera.position.set(tgt.x, tgt.y + D0 * 0.25, tgt.z - D0);
      else camera.position.set(tgt.x + D0 * 0.7, tgt.y + D0 * 0.55, tgt.z + D0 * 0.75);
      controls.update();
    };
    const snapshot = () => { renderer.render(scene, camera); return renderer.domElement.toDataURL('image/png'); };
    views.addEventListener('click', e => {
      const v = e.target.dataset.v; if (!v) return;
      if (v === 'shot') { const a = document.createElement('a'); a.href = snapshot(); a.download = (opts.title || 'modelo-3d').replace(/[^\w\-]+/g, '_') + '.png'; a.click(); }
      else setView(v);
    });
    setView('persp'); apply();

    // ---------- laço ----------
    const resize = () => { const w = container.clientWidth, h = container.clientHeight; if (!w || !h) return; renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); };
    const ro = new ResizeObserver(resize); ro.observe(container); resize();
    let raf, alive = true; const tmp = new THREE.Vector3();
    const loop = () => {
      if (!alive) return; raf = requestAnimationFrame(loop); controls.update(); renderer.render(scene, camera);
      if (state.labels) { const w = container.clientWidth, h = container.clientHeight; for (const l of labels) { if (l.el.style.display === 'none') continue; tmp.copy(l.p).project(camera); l.el.style.left = ((tmp.x + 1) / 2 * w) + 'px'; l.el.style.top = ((1 - tmp.y) / 2 * h) + 'px'; l.el.style.visibility = tmp.z < 1 ? 'visible' : 'hidden'; } }
    };
    loop();
    return {
      snapshot,
      dispose() { alive = false; cancelAnimationFrame(raf); ro.disconnect(); controls.dispose(); renderer.dispose(); scene.traverse(o => { if (o.geometry) o.geometry.dispose(); }); container.innerHTML = ''; },
    };
  }
  window.Planta3D = { mount };
})();
