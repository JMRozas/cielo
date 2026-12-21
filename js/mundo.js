/* Sistemas propios (21-dic): convierte un sistema del editor «Sistema a medida» de animaciones-3d en los mismos datos que
 * usa el cielo del Sistema Solar (CIELO_CUERPOS y CIELO_EFEM). Sin Three.js; también se usa en Node para las pruebas.
 * Se carga después de datos/*.js y antes de nucleo.js. El sistema llega en la dirección: #sistema=<JSON en base64url>.
 * Marco: el plano de referencia del editor se toma como la eclíptica J2000 (así la plantilla «Sistema solar» da posiciones
 * reales) y t = 0 es J2000 (1 de enero de 2000, 12:00 TDB); en los demás sistemas la fecha es convencional.
 * Unidades internas: ua, días, M☉. Salida: km y km/s en el marco ICRF. */
(function (raiz) {
  "use strict";
  const DEG = Math.PI / 180, UA = 149597870.7, G = 2.959122082855911e-4, GMSOL = 132712440041.0, J2000 = 2451545.0;
  const MTIE = 3.003489e-6, RTIE = 6378.1 / UA, RSOL = 695700 / UA, OBL = 23.4392911 * DEG;
  const GRADO = 11, NC = GRADO + 1;                       // polinomios de Chebyshev como los del Sistema Solar
  const PASOS_ORBITA = 60;                                // pasos por periodo del cuerpo más rápido
  const PRESUPUESTO = 1.6e8;                              // evaluaciones de pares (≈ 1-3 s)
  const E_SOL = 1.27e5;                                   // iluminancia solar a 1 ua (lx), la de nucleo.js

  // ---------- valores por defecto de cada tipo (los mismos en editor.js) ----------
  // p: albedo geométrico V; k: exponente de Minnaert; C: momento de inercia C/MR²; h: rotación (horas); ob: oblicuidad (°)
  const TIPO = {
    rocoso: { p: 0.30, k: 0.80, color: "#d1b89a", C: 0.33, h: 24, ob: 23, Qk: 300 },
    supertierra: { p: 0.30, k: 0.80, color: "#c9b7a0", C: 0.33, h: 24, ob: 23, Qk: 300 },
    neptuno: { p: 0.45, k: 0.85, color: "#a8cdf2", C: 0.23, h: 16.1, ob: 28, Qk: 3e5 },
    jupiter: { p: 0.52, k: 0.85, color: "#ede3d3", C: 0.26, h: 9.925, ob: 3, Qk: 3e5 },
    luna: { p: 0.12, k: 0.55, color: "#cbc6c1", C: 0.39, h: 0, ob: 0, Qk: 300 },
    luna_grande: { p: 0.43, k: 0.60, color: "#d2cec8", C: 0.33, h: 0, ob: 0, Qk: 300 },
  };
  const CAT = t => TIPO[t] ? (t.startsWith("luna") ? "satélite" : "planeta") : /^agujero/.test(t) ? "agujero" : "estrella";
  /* Rotación por defecto: síncrona si el tiempo de frenado por marea hasta la sincronía (Goldreich y Soter 1966; Gladman et al.
   * 1996), t = ω a⁶ (C/MR²) m (Q/k₂) / (3 G M² R³), es menor que 1000 millones de años; si no, el periodo típico del tipo. */
  function sincrona(c, Mp) {
    const T = TIPO[c.tipo]; if (!T.h) return true;
    const w = 2 * Math.PI / (T.h / 24);
    return w * Math.pow(c.a, 6) * T.C * c.M * T.Qk / (3 * G * Mp * Mp * Math.pow(c.R, 3)) < 3.65e11;
  }
  function mundoDe(c, Mp) {
    const T = TIPO[c.tipo], m = c.mundo || {}, si = m.sinc === undefined ? sincrona(c, Mp) : !!m.sinc;
    const num = (x, d) => x !== undefined && x !== null && isFinite(+x) ? +x : d;
    return { sinc: si, h: Math.max(0.1, num(m.h, T.h || 24)), ob: num(m.ob, si ? 0 : T.ob), az: num(m.az, 90),
      p: Math.min(1.5, Math.max(0.01, num(m.p, T.p))), k: T.k, color: /^#[0-9a-f]{6}$/i.test(m.color || "") ? m.color : T.color, C: T.C };
  }
  // color sRGB (#rrggbb) → componentes lineales
  const lineal = h => [1, 3, 5].map(i => { const x = parseInt(h.slice(i, i + 2), 16) / 255; return Math.max(0.002, x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4); });

  // ---------- luz de una estrella (cuerpo negro) ----------
  const gp = (l, m, a, b) => { const t = (l - m) / (l < m ? a : b); return Math.exp(-0.5 * t * t); };
  const cieY = l => 0.821 * gp(l, 568.8, 46.9, 40.5) + 0.286 * gp(l, 530.9, 16.3, 31.1);       // Wyman et al. (2013)
  function luzNegro(T) { let s = 0; for (let l = 385; l <= 765; l += 5) s += cieY(l) / (Math.pow(l * 1e-9, 5) * Math.expm1(1.4388e-2 / (l * 1e-9 * T))); return s; }
  // iluminancia a 1 ua (lx) e irradiancia (W/m²), escaladas a las del Sol
  const iluminancia = (R, T) => E_SOL * (R / RSOL) ** 2 * luzNegro(T) / luzNegro(5772);
  const irradiancia = (R, T) => 1361 * (R / RSOL) ** 2 * (T / 5772) ** 4;

  // ---------- condiciones iniciales (igual que el editor) ----------
  function kepler(M, e) {
    M = ((M + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
    let E = e < 0.8 ? M : Math.PI * Math.sign(M || 1);
    for (let k = 0; k < 100; k++) { const d = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E)); E -= d; if (Math.abs(d) < 1e-15) break; }
    return E;
  }
  function estado(c, mu) {
    const a = c.a, e = Math.min(Math.max(c.e, 0), 0.999), i = c.i * DEG, W = c.W * DEG, w = c.w * DEG;
    const E = kepler(c.M0 * DEG, e), cE = Math.cos(E), sE = Math.sin(E), sq = Math.sqrt(1 - e * e), n = Math.sqrt(mu / a ** 3), den = 1 - e * cE;
    const x = a * (cE - e), y = a * sq * sE, vx = -n * a * sE / den, vy = n * a * sq * cE / den;
    const cW = Math.cos(W), sW = Math.sin(W), ci = Math.cos(i), si = Math.sin(i), cw = Math.cos(w), sw = Math.sin(w);
    const P = [cW * cw - sW * sw * ci, sW * cw + cW * sw * ci, sw * si], Q = [-cW * sw - sW * cw * ci, -sW * sw + cW * cw * ci, cw * si];
    return [0, 1, 2].map(k => x * P[k] + y * Q[k]).concat([0, 1, 2].map(k => vx * P[k] + vy * Q[k]));
  }
  function iniciales(L) {
    const n = L.length, X = new Float64Array(3 * n), V = new Float64Array(3 * n);
    const cm = k => { const r = [0, 0, 0, 0, 0, 0]; let M = 0;
      for (let j = 0; j < k; j++) { M += L[j].M; for (let d = 0; d < 3; d++) { r[d] += L[j].M * X[3 * j + d]; r[3 + d] += L[j].M * V[3 * j + d]; } }
      return { r: r.map(x => x / (M || 1)), M }; };
    for (let k = 1; k < n; k++) {
      const c = L[k], p = c.padre; let b, Mp;
      if (!(p >= 0 && p < k)) { const q = cm(k); b = q.r; Mp = q.M; }
      else { b = [X[3 * p], X[3 * p + 1], X[3 * p + 2], V[3 * p], V[3 * p + 1], V[3 * p + 2]]; Mp = L[p].M; }
      const s = estado(c, G * (Mp + c.M));
      for (let d = 0; d < 3; d++) { X[3 * k + d] = b[d] + s[d]; V[3 * k + d] = b[3 + d] + s[3 + d]; }
    }
    const q = cm(n);
    for (let k = 0; k < n; k++) for (let d = 0; d < 3; d++) { X[3 * k + d] -= q.r[d]; V[3 * k + d] -= q.r[3 + d]; }
    return { X, V };
  }

  // ---------- integrador: composición simétrica de 8.º orden (15 etapas; Suzuki y Umeno 1993, McLachlan 1995) ----------
  const W8 = [0.74167036435061295345, -0.40910082580003159400, 0.19075471029623837995, -0.57386247111608226666,
    0.29906418130365592384, 0.33462491824529818378, 0.31529309239676659663];
  const COMP = W8.concat([1 - 2 * W8.reduce((a, b) => a + b, 0)], W8.slice().reverse());
  function integrador(m, X, V) {
    const n = m.length, A = new Float64Array(3 * n), gm = m.map(x => G * x);
    const est = { r2min: Infinity, par: null, sumR: null };
    function acel() {
      A.fill(0);
      for (let i = 0; i < n; i++) { const xi = X[3 * i], yi = X[3 * i + 1], zi = X[3 * i + 2]; let ax = 0, ay = 0, az = 0;
        for (let j = i + 1; j < n; j++) {
          const dx = X[3 * j] - xi, dy = X[3 * j + 1] - yi, dz = X[3 * j + 2] - zi, r2 = dx * dx + dy * dy + dz * dz, u = 1 / (r2 * Math.sqrt(r2));
          const fj = gm[j] * u, fi = gm[i] * u;
          ax += fj * dx; ay += fj * dy; az += fj * dz;
          A[3 * j] -= fi * dx; A[3 * j + 1] -= fi * dy; A[3 * j + 2] -= fi * dz;
        }
        A[3 * i] += ax; A[3 * i + 1] += ay; A[3 * i + 2] += az; }
    }
    // deriva - impulso - deriva, con las derivas contiguas unidas
    const der = COMP.map((w, k) => (w + (k ? COMP[k - 1] : 0)) / 2).concat([COMP[COMP.length - 1] / 2]);
    function paso(h) {
      for (let s = 0; s < COMP.length; s++) {
        const d = der[s] * h; for (let k = 0; k < 3 * n; k++) X[k] += d * V[k];
        acel();
        const q = COMP[s] * h; for (let k = 0; k < 3 * n; k++) V[k] += q * A[k];
      }
      const d = der[COMP.length] * h; for (let k = 0; k < 3 * n; k++) X[k] += d * V[k];
    }
    function energia() {
      let E = 0;
      for (let i = 0; i < n; i++) { E += 0.5 * m[i] * (V[3 * i] ** 2 + V[3 * i + 1] ** 2 + V[3 * i + 2] ** 2);
        for (let j = i + 1; j < n; j++) E -= G * m[i] * m[j] / Math.hypot(X[3 * j] - X[3 * i], X[3 * j + 1] - X[3 * i + 1], X[3 * j + 2] - X[3 * i + 2]); }
      return E;
    }
    return { A, acel, paso, energia, est };
  }

  // ---------- vectores ----------
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], nrm = a => Math.hypot(a[0], a[1], a[2]);
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const uni = a => { const n = nrm(a) || 1; return [a[0] / n, a[1] / n, a[2] / n]; };
  const cO = Math.cos(OBL), sO = Math.sin(OBL), aICRF = v => [v[0], cO * v[1] - sO * v[2], sO * v[1] + cO * v[2]];

  /* Convierte el sistema. op.anios: intervalo pedido (años; 0 = automático). Devuelve {cuerpos, efem, info} o lanza un error
   * con el motivo en español. */
  function construir(D, op) {
    op = op || {};
    if (!D || !Array.isArray(D.cuerpos) || !D.cuerpos.length) throw new Error("El fichero no contiene un sistema del editor «Sistema a medida».");
    const L = D.cuerpos.map((c, k) => Object.assign({ e: 0, i: 0, W: 0, w: 0, M0: 0 }, c, { padre: k ? (c.padre === undefined ? 0 : c.padre) : -1, cat: CAT(c.tipo) }));
    for (const c of L) if (!(c.M >= 0) || !(c.R > 0)) throw new Error(`Masa o radio no válidos en «${c.nombre}».`);
    for (let k = 1; k < L.length; k++) if (!(L[k].a > 0)) throw new Error(`Semieje no válido en «${L[k].nombre}».`);
    const n = L.length, avisos = [];
    const estrellas = L.map((c, k) => k).filter(k => L[k].cat === "estrella" && L[k].T > 0);
    const mundos = L.map((c, k) => k).filter(k => L[k].cat === "planeta" || L[k].cat === "satélite");
    if (!estrellas.length) throw new Error("El sistema no tiene ninguna estrella que ilumine a los planetas.");
    if (!mundos.length) throw new Error("El sistema no tiene planetas ni lunas desde los que observar.");
    const { X, V } = iniciales(L);
    const m = L.map(c => c.M);

    // jerarquía: un planeta o luna que orbita a otro planeta o luna es satélite suyo
    const esMundo = k => k >= 0 && (L[k].cat === "planeta" || L[k].cat === "satélite");
    const padreM = k => { const p = L[k].padre; return esMundo(k) && p >= 0 && p < k && esMundo(p) ? p : -1; };
    const Mc = k => { const p = L[k].padre; return p >= 0 && p < k ? L[p].M : L.slice(0, k).reduce((s, c) => s + c.M, 0); };
    const Per = L.map((c, k) => k ? 2 * Math.PI * Math.sqrt(c.a ** 3 / (G * (Mc(k) + c.M))) : Infinity);
    const fe = k => Math.pow(1 - Math.min(L[k].e, 0.98), 1.5) / Math.sqrt(1 + L[k].e);     // paso por el pericentro
    // estrella principal (id 10): la que más ilumina al conjunto de los mundos
    const E1 = L.map(c => c.cat === "estrella" && c.T > 0 ? iluminancia(c.R, c.T) : 0);
    const dist = (i, j) => Math.hypot(X[3 * i] - X[3 * j], X[3 * i + 1] - X[3 * j + 1], X[3 * i + 2] - X[3 * j + 2]);
    let pri = estrellas[0], mx = -1;
    for (const s of estrellas) { let q = 0; for (const k of mundos) q += Math.log(E1[s] / dist(s, k) ** 2 + 1e-30); if (mx === -1 || q > mx) { mx = q; pri = s; } }

    // identificadores: estrellas 10, 11…; planetas 2000, 2100…; satélites, los siguientes a su planeta (fuera de los códigos NAIF)
    const id = new Array(n).fill(0); id[pri] = 10; let ne = 11, np = 2000;
    for (const s of estrellas) if (s !== pri) id[s] = ne++;
    const raizK = k => { while (padreM(k) >= 0) k = padreM(k); return k; };
    const orden = estrellas.slice().sort((a, b) => id[a] - id[b]);
    const dAst = k => L[k].padre >= 0 && L[k].cat !== "satélite" ? L[k].a : dist(k, pri);
    for (const k of mundos.filter(k => padreM(k) < 0).sort((a, b) => dAst(a) - dAst(b))) {
      id[k] = np; orden.push(k); let q = 1;
      for (const j of mundos.filter(j => j !== k && raizK(j) === k).sort((a, b) => L[a].a - L[b].a)) { id[j] = np + q++; orden.push(j); }
      np += 100;
    }

    // intervalo y paso
    const Pmin = Math.min(...L.map((c, k) => k ? Per[k] * fe(k) : Infinity));
    const hMax = Pmin / PASOS_ORBITA, pares = n * (n - 1) / 2;
    const Pmundo = Math.max(...mundos.map(k => Per[raizK(k)]).filter(isFinite), 1);
    let dur = op.anios > 0 ? op.anios * 365.25 : Math.min(Math.max(1.05 * Pmundo, 2 * 365.25), 60 * 365.25);
    const durPos = PRESUPUESTO / (COMP.length * (pares + 4)) * hMax;
    let recortado = false; if (dur > durPos) { dur = durPos; recortado = true; }
    // tramos de Chebyshev: un cuarto del periodo (menos si es excéntrico); los cuerpos que se perturban comparten el más corto
    const Lt = L.map((c, k) => k ? Per[k] / 4 * Math.max(fe(k), 0.02) * (c.e > 0.05 ? 1.3 : 1) : Infinity), Lb = Lt.slice();
    for (let k = 1; k < n; k++) { const p = padreM(k); if (p >= 0 && L[k].M / L[p].M * L[k].a * UA > 0.005) Lb[p] = Math.min(Lb[p], Lt[k]); }
    let Lc = Infinity; for (let k = 0; k < n; k++) if (padreM(k) < 0) Lc = Math.min(Lc, Lb[k]);
    for (let k = 0; k < n; k++) if (padreM(k) < 0) Lb[k] = Lc;
    const vis = orden, bd = vis.map(k => {
      const nseg = Math.max(1, Math.ceil(dur / Math.min(Lb[k], dur)));
      return { k, p: padreM(k), L: dur / nseg, nseg, c: new Float64Array(nseg * 3 * NC), s: 0, j: 0, y: new Float64Array(3 * NC) };
    });
    const bytes = bd.reduce((s, b) => s + b.c.byteLength, 0);
    if (bytes > 4e8) throw new Error("El intervalo pedido es demasiado largo para el satélite más rápido: reduce los años integrados.");
    const nodo = [], cosn = [];
    for (let j = 0; j < NC; j++) nodo.push(0.5 - 0.5 * Math.cos(Math.PI * (j + 0.5) / NC));        // crecientes en [0, 1]
    for (let q = 0; q < NC; q++) for (let j = 0; j < NC; j++) cosn.push(Math.cos(q * Math.acos(2 * nodo[j] - 1)) * (q ? 2 : 1) / NC);
    // nodo como instante absoluto; interpolación de Hermite de 5.º grado (x, v, a) dentro del paso
    const I = integrador(m, X, V), pasos = Math.ceil(dur / hMax), h = dur / pasos;
    I.acel(); const A = I.A, E0 = I.energia();
    const X0 = X.slice(), V0 = V.slice(), A0 = A.slice(), sumR = [];
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) sumR.push([i, j, (L[i].R + L[j].R) ** 2]);
    let t = 0, fin = null, tFin = dur, emax = 0;
    const cierra = b => { const o = b.s * 3 * NC;
      for (let d = 0; d < 3; d++) for (let q = 0; q < NC; q++) { let s = 0; for (let j = 0; j < NC; j++) s += cosn[q * NC + j] * b.y[d * NC + j]; b.c[o + d * NC + q] = s; }
      b.s++; b.j = 0; };
    const r = [0, 0, 0];
    bucle: for (let ip = 0; ip < pasos; ip++) {
      X0.set(X); V0.set(V); A0.set(A);
      I.paso(h); I.acel();
      const t1 = (ip + 1) * h;
      for (const [i, j, R2] of sumR) {
        const dx = X[3 * j] - X[3 * i], dy = X[3 * j + 1] - X[3 * i + 1], dz = X[3 * j + 2] - X[3 * i + 2];
        if (dx * dx + dy * dy + dz * dz < R2) { fin = [i, j]; tFin = t; break bucle; }
      }
      for (const b of bd) while (b.s < b.nseg) {
        const tn = (b.s + nodo[b.j]) * b.L; if (tn > t1) break;
        const u = Math.min(1, Math.max(0, (tn - t) / h)), u2 = u * u, u3 = u2 * u, w = 1 - u;
        const h01 = u3 * (10 - 15 * u + 6 * u2), h00 = 1 - h01, h10 = u * w * w * w * (1 + 3 * u), h11 = -u3 * w * (4 - 3 * u) , h20 = 0.5 * u2 * w * w * w, h21 = 0.5 * u3 * w * w;
        const val = q => h00 * X0[q] + h01 * X[q] + h * (h10 * V0[q] + h11 * V[q]) + h * h * (h20 * A0[q] + h21 * A[q]);
        for (let d = 0; d < 3; d++) r[d] = val(3 * b.k + d) - (b.p >= 0 ? val(3 * b.p + d) : 0);
        const e = aICRF(r); for (let d = 0; d < 3; d++) b.y[d * NC + b.j] = e[d] * UA;
        if (++b.j === NC) cierra(b);
      }
      t = t1;
      if ((ip & 1023) === 0) emax = Math.max(emax, Math.abs(I.energia() / E0 - 1));
    }
    emax = Math.max(emax, fin ? 0 : Math.abs(I.energia() / E0 - 1));
    if (fin) { tFin = Math.min(...bd.map(b => b.s * b.L)); for (const b of bd) b.nseg = Math.max(1, b.s);
      if (tFin < 0.02) throw new Error(`«${L[fin[0]].nombre}» y «${L[fin[1]].nombre}» chocan al empezar la simulación: revisa sus órbitas y radios.`); }

    // ---------- cuerpos ----------
    const efem = { version: 1, jd0: J2000, jd1: J2000 + tFin, grado: GRADO, cuerpos: {} };
    for (const b of bd) efem.cuerpos[id[b.k]] = { centro: b.p >= 0 ? id[b.p] : 0, L: b.L, nseg: b.nseg, k: b.c };
    const bdDe = {}; for (const b of bd) bdDe[b.k] = b;
    const T = new Float64Array(NC);
    const pos = (k, td) => { const b = bdDe[k], s = Math.min(b.nseg - 1, Math.max(0, Math.floor(td / b.L))), x = 2 * (td / b.L - s) - 1, o = [0, 0, 0];
      T[0] = 1; T[1] = x; for (let j = 2; j < NC; j++) T[j] = 2 * x * T[j - 1] - T[j - 2];
      for (let d = 0; d < 3; d++) for (let j = 0; j < NC; j++) o[d] += b.c[(s * 3 + d) * NC + j] * T[j];
      return o; };
    const lista = [];
    for (const k of orden) {
      const c = L[k], Rk = c.R * UA;
      if (c.cat === "estrella") {
        lista.push({ id: id[k], nombre: c.nombre, padre: 0, tipo: "estrella", radios: [Rk, Rk, Rk], gm: c.M * GMSOL, P: null, a: null, p: null, k: null, color: [1, 1, 1],
          obs: false, T: c.T, E1: E1[k], S1: irradiancia(c.R, c.T), rot: { ra: [0, 0, 0], dec: [90, 0, 0], pm: [0, 14, 0], nra: [], ndec: [], npm: [], sis: null } });
        continue;
      }
      const p = padreM(k), w = mundoDe(c, Mc(k));
      // cuerpo central: su planeta; si es planeta, su estrella (la principal cuando gira alrededor de varias)
      const cen = p >= 0 ? p : (c.padre >= 0 && id[c.padre] ? c.padre : pri);
      const rel = td => { const a = pos(k, td); if (p >= 0) return a; const b = pos(cen, td); return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; };
      // normal media de la órbita y movimiento medio medidos en la integración
      const Pk = Per[k], nV = Math.min(400, Math.max(1, tFin / Pk)), nm = Math.max(48, Math.min(6000, Math.ceil(nV * 24))), tv = Math.min(tFin, nV * Pk), dt = tv / nm;
      let N3 = [0, 0, 0], a0 = rel(0); const S = [a0];
      for (let j = 1; j <= nm; j++) { const b = rel(j * dt), x = uni(cross(a0, b)); N3 = [N3[0] + x[0], N3[1] + x[1], N3[2] + x[2]]; a0 = b; S.push(b); }
      N3 = uni(N3);
      // polo: inclinado «ob» grados respecto a la normal, hacia la longitud eclíptica «az»
      const ec = v => aICRF(v); let u = ec([Math.cos(w.az * DEG), Math.sin(w.az * DEG), 0]); u = uni([0, 1, 2].map(d => u[d] - dot(u, N3) * N3[d]));
      const pol = uni([0, 1, 2].map(d => Math.cos(w.ob * DEG) * N3[d] + Math.sin(w.ob * DEG) * u[d]));
      const ra = Math.atan2(pol[1], pol[0]), dec = Math.asin(Math.max(-1, Math.min(1, pol[2])));
      const q1 = [-Math.sin(ra), Math.cos(ra), 0], q2 = cross(pol, q1);                       // origen de W: nodo del ecuador en el ICRF
      let vel = 360 / (w.h / 24), W0 = 0;
      const ang = v => Math.atan2(-dot(v, q2), -dot(v, q1));                                 // dirección del cuerpo central
      if (w.sinc) {
        // ángulo de la dirección al cuerpo central en torno al polo: ajuste lineal (la libración por excentricidad queda libre)
        let prev = ang(S[0]), ac = prev, sx = 0, sy = 0, sxx = 0, sxy = 0; const signo = Math.cos(w.ob * DEG) < 0 ? -1 : 1;
        // ventana en un número entero de periodos para no sesgar el ajuste
        const jm = nV >= 1 ? Math.min(nm, Math.floor(Math.floor(nV) * Pk / dt + 0.5)) : nm;
        for (let j = 0; j <= jm; j++) { const q = ang(S[j]); let d = q - prev; d -= 2 * Math.PI * Math.round(d / (2 * Math.PI)); ac += d; prev = q; const x = j * dt; sx += x; sy += ac; sxx += x * x; sxy += x * ac; }
        const nn = jm + 1, m1 = (nn * sxy - sx * sy) / (nn * sxx - sx * sx);
        if (nV >= 1) { vel = m1 / DEG; W0 = (sy - m1 * sx) / nn / DEG; } else { vel = signo * 360 / Pk; W0 = ang(S[0]) / DEG; }
      } else W0 = ang(S[0]) / DEG;                                                            // la longitud 0 mira a la estrella en t = 0
      // achatamiento hidrostático (Darwin-Radau) a partir del periodo de rotación
      const om = Math.abs(vel) * DEG, qr = om * om * c.R ** 3 / (G * c.M), f = Math.min(0.35, 2.5 * qr / (1 + 6.25 * (1 - 1.5 * w.C) ** 2));
      if (qr > 0.6) avisos.push(`${c.nombre}: rotación próxima a la de rotura (fuerza centrífuga ${(qr * 100).toFixed(0)} % de la gravedad en el ecuador).`);
      if (p >= 0) {
        const RH = Per[p] < Infinity ? L[p].a * Math.cbrt(L[p].M / (3 * (Mc(p) + L[p].M))) : Infinity, retro = c.i > 90;
        const lim = retro ? 0.9309 * (1 - 1.0764 * L[p].e - 0.9812 * c.e) : 0.4895 * (1 - 1.0305 * L[p].e - 0.2738 * c.e);
        if (c.a > lim * RH) avisos.push(`${c.nombre}: semieje de ${(c.a / RH).toFixed(2).replace(".", ",")} radios de Hill de ${L[p].nombre}, por encima del límite de estabilidad a largo plazo (${lim.toFixed(2).replace(".", ",")}).`);
        if (c.a * (1 - c.e) < 2.44 * c.R * Math.cbrt(L[p].M / c.M)) avisos.push(`${c.nombre}: pericentro dentro del límite de Roche (cuerpo fluido) de ${L[p].nombre}.`);
      }
      lista.push({ id: id[k], nombre: c.nombre, padre: p >= 0 ? id[p] : 0, raiz: id[raizK(k)], central: id[cen], tipo: c.cat === "satélite" || p >= 0 ? "satélite" : "planeta",
        radios: [Rk, Rk, Rk * (1 - f)], gm: c.M * GMSOL, P: Pk, a: c.a * UA, p: w.p, k: w.k, color: lineal(w.color), obs: true, sincrona: w.sinc, oblicuidad: w.ob, clase: c.tipo,
        rot: { ra: [ra / DEG, 0, 0], dec: [dec / DEG, 0, 0], pm: [W0, vel, 0], nra: [], ndec: [], npm: [], sis: null } });
    }

    // ---------- estabilidad en el intervalo integrado ----------
    if (fin) avisos.unshift(`Colisión entre ${L[fin[0]].nombre} y ${L[fin[1]].nombre} a los ${(t / 365.25).toFixed(2).replace(".", ",")} años: el cielo termina ahí.`);
    else for (const k of mundos) {
      const p = padreM(k), q = p >= 0 ? p : (L[k].padre >= 0 ? L[k].padre : -1); if (q < 0) continue;
      const rr = [0, 1, 2].map(d => X[3 * k + d] - X[3 * q + d]), vv = [0, 1, 2].map(d => V[3 * k + d] - V[3 * q + d]);
      const a = 1 / (2 / nrm(rr) - dot(vv, vv) / (G * (L[q].M + L[k].M)));
      if (!(a > 0)) avisos.push(`${L[k].nombre} deja de estar ligado a ${L[q].nombre} dentro del intervalo: sistema inestable.`);
      else if (Math.abs(a / L[k].a - 1) > 0.15) avisos.push(`El semieje de ${L[k].nombre} cambia un ${(100 * Math.abs(a / L[k].a - 1)).toFixed(0)} % en el intervalo: posible inestabilidad.`);
    }
    if (emax > 1e-6) avisos.push(`Error relativo de la energía de la integración: ${emax.toExponential(0).replace("e-", "·10⁻").replace(/\d+$/, x => x.replace(/\d/g, y => "⁰¹²³⁴⁵⁶⁷⁸⁹"[y]))}; posiciones poco fiables al final del intervalo.`);
    const oscuros = L.filter(c => c.cat === "agujero").map(c => c.nombre);
    if (oscuros.length) avisos.push(`${oscuros.join(", ")}: se tiene en cuenta su gravedad, pero no se dibuja.`);
    if (estrellas.length > 2) avisos.push("Solo iluminan el suelo y los cuerpos las dos fuentes principales; las demás estrellas se dibujan sin contribuir a la iluminación.");
    if (G * Math.max(...m) / (173.1446 ** 2) / Math.min(...L.slice(1).map(c => c.a * (1 - c.e))) > 1e-5) avisos.push("Órbitas integradas con gravedad newtoniana (sin los términos relativistas del editor).");
    const E = L[pri];
    return { cuerpos: { version: 1, cuerpos: lista, angulos: {} }, efem,
      info: { titulo: D.titulo || "Sistema propio", avisos, dias: tFin, recortado, pasos, error: emax, principal: E.nombre, T: E.T, E1: E1[pri], S1: irradiancia(E.R, E.T), Rkm: E.R * UA, estrellas: estrellas.length } };
  }

  // ---------- transporte en la dirección ----------
  function codificar(D) {
    const b = typeof Buffer !== "undefined" ? Buffer.from(JSON.stringify(D), "utf8").toString("base64") : btoa(Array.from(new TextEncoder().encode(JSON.stringify(D)), x => String.fromCharCode(x)).join(""));
    return b.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function descodificar(s) {
    const b = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(b, c => c.charCodeAt(0))));
  }
  const api = { construir, codificar, descodificar, iluminancia, mundoDe, TIPO, iniciales, integrador };
  if (typeof module !== "undefined" && module.exports) { module.exports = api; return; }
  raiz.CieloMundo = api;
  const q = new URLSearchParams((raiz.location.hash || "").replace(/^#/, ""));
  if (q.get("sistema")) {
    try {
      const D = descodificar(q.get("sistema")), t0 = performance.now(), M = construir(D, { anios: parseFloat(q.get("anios")) || 0 });
      raiz.CIELO_CUERPOS = M.cuerpos; raiz.CIELO_EFEM = M.efem; raiz.CIELO_MUNDO = Object.assign(M.info, { sistema: D, ms: performance.now() - t0 });
    } catch (e) { raiz.CIELO_MUNDO_ERROR = e instanceof SyntaxError || e.name === "InvalidCharacterError" ? "La dirección no contiene un sistema válido." : e.message; }
  }
})(typeof window !== "undefined" ? window : globalThis);
