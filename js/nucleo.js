/* Núcleo de cálculo de «El cielo visto desde otros cuerpos» (sin Three.js; también se usa en Node
 * para la validación frente a Horizons).
 * Tiempo en días julianos TDB; marco ICRF; km, km/s.  */
(function (raiz) {
  "use strict";
  const DEG = Math.PI / 180, C_KMS = 299792.458, J2000 = 2451545.0, UA = 149597870.7;
  /* (21-dic) Sistemas propios (js/mundo.js): la estrella principal ocupa el lugar del Sol (id 10) con su temperatura, su
   * radio y su iluminancia; sin sistema propio, todo queda como en el Sistema Solar. */
  const MUNDO = raiz.CIELO_MUNDO || null;
  const E_SOL_1UA = MUNDO ? MUNDO.E1 : 1.27e5;    // iluminancia de la estrella principal a 1 ua (lx)
  const T_LUZ = MUNDO ? MUNDO.T : 5772, R_LUZ = MUNDO ? MUNDO.Rkm : 695700, S_LUZ = MUNDO ? MUNDO.S1 : 1361;
  const E_V0 = 2.54e-6;              // iluminancia de una estrella de V = 0 (lx)
  const DELTA_TT_UTC = 69.184;       // s (37 s de segundos intercalares + 32,184 s), válido 2017-2027

  // ---------- vectores ----------
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = a => Math.hypot(a[0], a[1], a[2]);
  const unit = a => mul(a, 1 / norm(a));
  // matrices 3x3 como arrays de 9 (fila mayor)
  const mv = (M, v) => [M[0] * v[0] + M[1] * v[1] + M[2] * v[2], M[3] * v[0] + M[4] * v[1] + M[5] * v[2], M[6] * v[0] + M[7] * v[1] + M[8] * v[2]];
  const mtv = (M, v) => [M[0] * v[0] + M[3] * v[1] + M[6] * v[2], M[1] * v[0] + M[4] * v[1] + M[7] * v[2], M[2] * v[0] + M[5] * v[1] + M[8] * v[2]];
  function mm(A, B) {
    const R = new Array(9);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++)
      R[3 * i + j] = A[3 * i] * B[j] + A[3 * i + 1] * B[3 + j] + A[3 * i + 2] * B[6 + j];
    return R;
  }
  const rotZ = a => { const c = Math.cos(a), s = Math.sin(a); return [c, s, 0, -s, c, 0, 0, 0, 1]; };
  const rotX = a => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, c, s, 0, -s, c]; };

  function decodificar(b64, f32) {
    let bytes;
    if (typeof atob === "function") {
      const s = atob(b64); bytes = new Uint8Array(s.length);
      for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
    } else bytes = new Uint8Array(Buffer.from(b64, "base64"));
    return f32 ? new Float32Array(bytes.buffer) : new Float64Array(bytes.buffer);
  }

  // ---------- efemérides (Chebyshev por tramos) ----------
  class Efemerides {
    constructor(E) {
      this.jd0 = E.jd0; this.jd1 = E.jd1; this.n = E.grado + 1; this.c = {};
      for (const id in E.cuerpos) {
        const b = E.cuerpos[id];
        this.c[id] = { centro: b.centro, L: b.L, nseg: b.nseg, k: b.k || decodificar(b.datos, b.f32) };
      }
    }
    dentro(jd) { return jd >= this.jd0 && jd <= this.jd1; }
    // posición y velocidad respecto a su centro
    rel(id, jd) {
      const b = this.c[id], n = this.n;
      let s = Math.floor((jd - this.jd0) / b.L);
      if (s < 0) s = 0; if (s >= b.nseg) s = b.nseg - 1;
      const tau = 2 * (jd - this.jd0 - s * b.L) / b.L - 1;
      const T = new Float64Array(n), dT = new Float64Array(n);
      T[0] = 1; T[1] = tau; dT[0] = 0; dT[1] = 1;
      for (let j = 2; j < n; j++) { T[j] = 2 * tau * T[j - 1] - T[j - 2]; dT[j] = 2 * T[j - 1] + 2 * tau * dT[j - 1] - dT[j - 2]; }
      const out = [0, 0, 0, 0, 0, 0], f = 2 / (b.L * 86400);
      for (let c = 0; c < 3; c++) {
        const o = (s * 3 + c) * n; let x = 0, v = 0;
        for (let j = 0; j < n; j++) { x += b.k[o + j] * T[j]; v += b.k[o + j] * dT[j]; }
        out[c] = x; out[3 + c] = v * f;
      }
      return out;
    }
    // respecto al baricentro del sistema solar
    bar(id, jd) {
      if (+id === 0) return [0, 0, 0, 0, 0, 0];
      const r = this.rel(id, jd), cen = this.c[id].centro;
      if (!cen) return r;
      const p = this.bar(cen, jd);
      return [r[0] + p[0], r[1] + p[1], r[2] + p[2], r[3] + p[3], r[4] + p[4], r[5] + p[5]];
    }
  }

  // ---------- rotación IAU ----------
  function angulosSistema(A, T) {
    if (!A) return [];
    const g = A.grado + 1, th = [];
    for (let i = 0; i + g <= A.c.length; i += g) {
      let v = 0, p = 1;
      for (let j = 0; j < g; j++) { v += A.c[i + j] * p; p *= T; }
      th.push(v * DEG);
    }
    return th;
  }
  // Devuelve {M (ICRF -> fijo al cuerpo), ra, dec, W} en radianes
  const rotY = a => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, -s, 0, 1, 0, s, 0, c]; };
  /* Tierra: el modelo IAU lineal (WGCCRE) da errores de ~0,08° en 2027. Se usa la precesión IAU 1976
   * (Lieske et al. 1977) y el tiempo sidéreo medio a partir del ángulo de rotación terrestre (IERS 2003),
   * con UT1 ≈ UTC; sin nutación (≤ 17″) ni movimiento del polo. */
  function orientacionTierra(jd) {
    const T = (jd - J2000) / 36525, AS = DEG / 3600;
    const zeta = (2306.2181 * T + 0.30188 * T * T) * AS, z = (2306.2181 * T + 1.09468 * T * T) * AS,
      th = (2004.3109 * T - 0.42665 * T * T) * AS;
    const P = mm(rotZ(-z), mm(rotY(th), rotZ(-zeta)));
    const Du = jd - DELTA_TT_UTC / 86400 - J2000;
    const era = 2 * Math.PI * ((0.7790572732640 + 1.00273781191135448 * Du) % 1);
    const gmst = era + (0.014506 + 4612.15739966 * T + 1.39667721 * T * T) * AS;
    const M = mm(rotZ(gmst), P);
    return { M, ra: Math.atan2(M[7], M[6]), dec: Math.asin(M[8]), W: gmst };
  }
  function orientacion(cu, angulos, jd) {
    if (cu.id === 399) return orientacionTierra(jd);
    const r = cu.rot, d = jd - J2000, T = d / 36525;
    const th = r.sis ? angulosSistema(angulos[r.sis], T) : [];
    const pol = (c, x) => c[0] + (c[1] || 0) * x + (c[2] || 0) * x * x;
    let ra = pol(r.ra, T), dec = pol(r.dec, T), W = pol(r.pm, d);
    for (let i = 0; i < th.length; i++) {
      if (r.nra[i]) ra += r.nra[i] * Math.sin(th[i]);
      if (r.ndec[i]) dec += r.ndec[i] * Math.cos(th[i]);
      if (r.npm[i]) W += r.npm[i] * Math.sin(th[i]);
    }
    ra *= DEG; dec *= DEG; W = (W % 360) * DEG;
    const M = mm(rotZ(W), mm(rotX(Math.PI / 2 - dec), rotZ(Math.PI / 2 + ra)));
    return { M, ra, dec, W };
  }

  // ---------- Hiperión: integración de Euler ----------
  function ortonormal(M) {         // filas ortonormales (Gram-Schmidt)
    let x = unit([M[0], M[1], M[2]]), y = [M[3], M[4], M[5]];
    y = unit(sub(y, mul(x, dot(x, y))));
    const z = cross(x, y);
    return [x[0], x[1], x[2], y[0], y[1], y[2], z[0], z[1], z[2]];
  }
  const HIP_I = [0.314, 0.474, 0.542];
  function tablaHiperion(sis) {
    const ef = sis.ef, jd0 = ef.jd0, jd1 = ef.jd1, paso = 0.02, sub_ = 2, h = paso / sub_;
    const GM = sis.por[699].gm * 86400 * 86400;           // km³/día²
    const [A, B, C] = HIP_I;
    // estado: M (ICRF → cuerpo, 9) y ω en el cuerpo (rad/día, 3)
    const r0 = mul(ef.rel(607, jd0).slice(0, 3), -1), ex = unit(r0);
    let ez = unit(cross(ex, ef.rel(607, jd0).slice(3))), ey = cross(ez, ex);
    let M = [ex[0], ex[1], ex[2], ey[0], ey[1], ey[2], ez[0], ez[1], ez[2]];
    const w0 = 72 * DEG; let w = [w0 * Math.cos(20 * DEG), w0 * Math.sin(20 * DEG), 0];
    const deriv = (t, M, w) => {
      const r = mul(ef.rel(607, t).slice(0, 3), -1), d = norm(r), u = mv(M, mul(r, 1 / d)), k = 3 * GM / (d * d * d);
      const dw = [((B - C) * w[1] * w[2] + k * (C - B) * u[1] * u[2]) / A,
                  ((C - A) * w[2] * w[0] + k * (A - C) * u[2] * u[0]) / B,
                  ((A - B) * w[0] * w[1] + k * (B - A) * u[0] * u[1]) / C];
      const W = [0, -w[2], w[1], w[2], 0, -w[0], -w[1], w[0], 0];          // [ω]×
      const dM = mm(W, M).map(v => -v);
      return [dM, dw];
    };
    const n = Math.floor((jd1 - jd0) / paso) + 1, T = new Float64Array(9 * n);
    T.set(M, 0);
    let t = jd0;
    for (let i = 1; i < n; i++) {
      for (let k = 0; k < sub_; k++) {
        const [m1, w1] = deriv(t, M, w);
        const [m2, w2] = deriv(t + h / 2, M.map((v, j) => v + h / 2 * m1[j]), w.map((v, j) => v + h / 2 * w1[j]));
        const [m3, w3] = deriv(t + h / 2, M.map((v, j) => v + h / 2 * m2[j]), w.map((v, j) => v + h / 2 * w2[j]));
        const [m4, w4] = deriv(t + h, M.map((v, j) => v + h * m3[j]), w.map((v, j) => v + h * w3[j]));
        M = ortonormal(M.map((v, j) => v + h / 6 * (m1[j] + 2 * m2[j] + 2 * m3[j] + m4[j])));
        w = w.map((v, j) => v + h / 6 * (w1[j] + 2 * w2[j] + 2 * w3[j] + w4[j]));
        t += h;
      }
      T.set(M, 9 * i);
    }
    return { jd0, paso, n, M: T, wFinal: w };
  }

  // ---------- modelo del sistema ----------
  class Sistema {
    constructor(CU, EF) {
      this.lista = CU.cuerpos; this.angulos = CU.angulos;
      this.por = {}; for (const c of this.lista) this.por[c.id] = c;
      this.ef = new Efemerides(EF);
    }
    cuerpo(id) { return this.por[id]; }
    orient(id, jd) {
      if (+id === 607 && this.ef.c[607]) return this.orientHiperion(jd);
      return orientacion(this.por[id], this.angulos, jd);
    }
    /* Hiperión (S5): rotación caótica integrada con las ecuaciones de Euler de un sólido rígido con el par
     * gravitatorio de Saturno (gradiente de marea, 3GM/r³ · r̂ × I r̂). Momentos principales relativos
     * A : B : C = 0,314 : 0,474 : 0,542 (forma de densidad uniforme, Thomas et al. 2007, Nature 448, 50); eje
     * x = eje largo (momento A). Estado inicial representativo al principio de la ventana de efemérides: eje
     * largo hacia Saturno y giro de 72°/día en torno a un eje a 20° del eje largo (Thomas et al. 2007). Como el
     * movimiento es caótico (tiempo de Lyapunov de pocas decenas de días), la orientación NO predice la real;
     * solo muestra un comportamiento típico. RK4 con paso de 0,01 d; tabla cada 0,02 d interpolada. */
    orientHiperion(jd) {
      if (!this._hip) this._hip = tablaHiperion(this);
      const H = this._hip, x = Math.max(0, Math.min(H.n - 1.000001, (jd - H.jd0) / H.paso)), i = Math.floor(x), f = x - i;
      const a = H.M.subarray(9 * i, 9 * i + 9), b = H.M.subarray(9 * i + 9, 9 * i + 18);
      const M = ortonormal(Array.from({ length: 9 }, (_, k) => a[k] * (1 - f) + b[k] * f));
      return { M, ra: Math.atan2(M[7], M[6]), dec: Math.asin(Math.max(-1, Math.min(1, M[8]))), W: 0, caotica: true };
    }
    radioMedio(id) { const r = this.por[id].radios; return Math.cbrt(r[0] * r[1] * r[2]); }

    // Radio de Hill y radio de la órbita estacionaria (km)
    hill(id) {
      const c = this.por[id];
      if (!c.a) return Infinity;
      const gmCentral = c.padre ? this.por[c.padre].gm : this.por[c.central || 10].gm;
      return c.a * Math.cbrt(c.gm / (3 * gmCentral));
    }
    radioEstacionario(id) {
      const c = this.por[id], w = Math.abs(c.rot.pm[1]) * DEG / 86400;
      return w > 0 ? Math.cbrt(c.gm / (w * w)) : Infinity;
    }
    estacionariaPosible(id) {
      const r = this.radioEstacionario(id), h = this.hill(id), R = this.por[id].radios[0];
      return { posible: r < 0.5 * h && r > R, r, hill: h };
    }

    /* Observador. cfg = {cuerpo, modo: 'superficie'|'altura'|'estacionaria', lat, lon (grados,
     * planetocéntricas, longitud este), h (km sobre la superficie)}  */
    observador(cfg, jd) {
      const c = this.por[cfg.cuerpo], R = c.radios;
      let lat = cfg.lat * DEG, lon = cfg.lon * DEG, h = cfg.h;
      if (cfg.modo === "estacionaria") { lat = 0; h = this.radioEstacionario(c.id) - R[0]; }
      const u = [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)];
      const q = Math.sqrt(u[0] * u[0] / (R[0] * R[0]) + u[1] * u[1] / (R[1] * R[1]) + u[2] * u[2] / (R[2] * R[2]));
      const ps = mul(u, 1 / q);                                     // punto de la superficie
      const nb = unit([ps[0] / (R[0] * R[0]), ps[1] / (R[1] * R[1]), ps[2] / (R[2] * R[2])]);  // normal
      const pb = add(ps, mul(nb, h));                               // observador, marco del cuerpo
      const O = this.orient(c.id, jd);
      // base local (marco del cuerpo): arriba, este, norte
      let eb = cross([0, 0, 1], nb);
      if (norm(eb) < 1e-9) eb = [0, 1, 0];
      eb = unit(eb);
      const nob = cross(nb, eb);
      const B = this.ef.bar(c.id, jd);
      // velocidad de rotación del punto (aberración diurna)
      const w = c.rot.pm[1] * DEG / 86400;
      const vrot = mtv(O.M, [-w * pb[1], w * pb[0], 0]);
      return {
        id: c.id, jd, pb, nb, hKm: h, superficie: ps, O,
        pos: add(B.slice(0, 3), mtv(O.M, pb)),
        vel: add(B.slice(3), vrot),
        arriba: mtv(O.M, nb), este: mtv(O.M, eb), norte: mtv(O.M, nob),
        // depresión del horizonte geométrico (rad)
        dip: Math.acos(Math.min(1, norm(ps) / norm(pb))),
      };
    }

    /* Posición aparente de un cuerpo para el observador: tiempo de luz (2 iteraciones) y
     * aberración (primer orden). Devuelve dirección unitaria (ICRF), distancia, instante de
     * emisión y posición baricéntrica del cuerpo en ese instante. */
    aparente(id, ob, conAberracion = true) {
      let jdE = ob.jd, P = this.ef.bar(id, jdE), r;
      for (let k = 0; k < 2; k++) {
        r = sub(P.slice(0, 3), ob.pos);
        jdE = ob.jd - norm(r) / C_KMS / 86400;
        P = this.ef.bar(id, jdE);
      }
      r = sub(P.slice(0, 3), ob.pos);
      const d = norm(r);
      let u = mul(r, 1 / d);
      if (conAberracion) u = unit(add(u, mul(ob.vel, 1 / C_KMS)));
      return { id, u, d, jdE, P: P.slice(0, 3) };
    }

    // Vector del cuerpo al Sol en el instante de emisión (corrección de luz Sol-cuerpo)
    haciaSol(ap) {
      let S = this.ef.bar(10, ap.jdE).slice(0, 3);
      const dt = norm(sub(S, ap.P)) / C_KMS / 86400;
      S = this.ef.bar(10, ap.jdE - dt).slice(0, 3);
      return sub(S, ap.P);
    }

    /* Fotometría de un cuerpo: iluminancia (lx) en el observador a distancia d (km), ángulo de fase
     * alfa (rad), distancia al Sol dS (km). Ley de Minnaert con el albedo geométrico p, escalada para
     * reproducir las curvas de fase de Mallama y Hilton (2018) en los planetas que las tienen; fuera de
     * su intervalo se conserva el factor del extremo. Devuelve {E, f}. */
    fotometria(id, d, alfa, dS) {
      const c = this.por[id], R = this.radioMedio(id), Es = eSol(dS);
      const E = iluminanciaCuerpo(R, d, alfa, Es, c.p, c.k, 20);
      const m = MH[id];
      if (!m) {
        // (20-dic) efecto de oposición (Hapke, SHOE) en los cuerpos sin curva de fase medida (satélites): la ley de
        // Minnaert con el albedo geométrico p ya da el brillo a α = 0 (que incluye el pico), pero fuera de él sobrestima
        // el brillo. Factor normalizado a 1 en α = 0: (1 + B(α)) / (1 + B0), B(α) = B0 / (1 + tan(α/2)/h). Valores
        // genéricos (pico de ≈0,3-0,4 mag): hielo B0 = 0,35, h = 0,03; oscuros (p < 0,2) B0 = 0,5, h = 0,06.
        if (c.tipo === "planeta" || id === 10) return { E, f: 1 };
        const [B0, h] = (c.p || 0.2) < 0.2 ? [0.5, 0.06] : [0.35, 0.03];
        const f = (1 + B0 / (1 + Math.tan(alfa / 2) / h)) / (1 + B0);
        return { E: E * f, f };
      }
      const ag = alfa / DEG, ac = Math.max(m.a0, Math.min(m.a1, ag));
      const Ec = ac === ag ? E : iluminanciaCuerpo(R, d, ac * DEG, Es, c.p, c.k, 20);
      const V = 5 * Math.log10((dS / UA) * (d / UA)) + m.f(ac);
      const f = Ec > 0 ? EdeMagnitud(V) / Ec : 1;
      return { E: E * f, f };
    }
    /* Fracción del disco solar visible desde un punto P (baricéntrico, km) en el instante jd, por los
     * cuerpos de la lista (ids). Usa radios medios y disco solar uniforme. */
    fraccionSol(P, jd, ids, idSol = 10) {
      const S = this.ef.bar(idSol, jd).slice(0, 3), ws = sub(S, P), ds = norm(ws), us = mul(ws, 1 / ds);
      const rs = Math.asin(this.por[idSol].radios[0] / ds);
      let tap = 0;
      for (const id of ids) {
        if (id === idSol) continue;
        const w = sub(this.ef.bar(id, jd).slice(0, 3), P), d = norm(w);
        if (d > ds) continue;
        const rc = Math.asin(Math.min(1, this.radioMedio(id) / d));
        const th = Math.atan2(norm(cross(w, us)), dot(w, us));
        tap += tapado(rs, rc, th);
      }
      return Math.max(0, 1 - tap);
    }
    acimutAltura(u, ob) {
      const e = dot(u, ob.este), n = dot(u, ob.norte), a = dot(u, ob.arriba);
      let az = Math.atan2(e, n); if (az < 0) az += 2 * Math.PI;
      return { az, alt: Math.asin(Math.max(-1, Math.min(1, a))) };
    }
  }

  // ---------- fotometría ----------
  // Factor A de la ley de Minnaert (I/F = A μ0^k μ^(k-1)) que reproduce el albedo geométrico p.
  const minnaertA = (p, k) => p * (2 * k + 1) / 2;
  const eSol = dSolKm => E_SOL_1UA * (UA / dSolKm) * (UA / dSolKm);
  const magnitudDeE = E => -2.5 * Math.log10(E / E_V0);
  const EdeMagnitud = m => E_V0 * Math.pow(10, -0.4 * m);

  /* Iluminancia (lx) que produce en el observador un cuerpo de radio medio R (km) a distancia d,
   * con ángulo de fase alfa (rad), iluminado con E (lx), ley de Minnaert (p, k).
   * Integración numérica sobre el disco proyectado. */
  function iluminanciaCuerpo(R, d, alfa, E, p, k, N = 24) {
    const A = minnaertA(p, k), s = [Math.sin(alfa), 0, Math.cos(alfa)];
    let suma = 0;
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const x = -1 + (2 * i + 1) / N, y = -1 + (2 * j + 1) / N, rr = x * x + y * y;
      if (rr >= 1) continue;
      const mu = Math.sqrt(1 - rr), mu0 = x * s[0] + mu * s[2];
      if (mu0 <= 0) continue;
      suma += Math.pow(mu0, k) * Math.pow(Math.max(mu, 1e-3), k - 1);
    }
    const area = (4 / (N * N)) * suma;                      // ∫ μ0^k μ^(k-1) dx dy sobre el disco unidad
    return (E / Math.PI) * A * area * (R / d) * (R / d);    // L·dΩ con dΩ = (R/d)² dx dy
  }


  // ---------- anillos de Saturno ----------
  /* Perfil radial esquemático (radios en km; τ normal en el visible; ϖ0 albedo de dispersión simple).
   * Bordes de Cuzzi et al. (2009, «Saturn from Cassini-Huygens», cap. 15) y Colwell et al. (2009);
   * τ representativos de las ocultaciones de Cassini UVIS/VIMS (B3 opaco, τ > 4). */
  const ANILLOS = [
    // r1, r2, τ, ϖ0, nombre
    [74490, 77870, 0.06, 0.25, "C"], [77870, 77930, 0.0, 0, "hueco de Colombo"], [77930, 87490, 0.08, 0.25, "C"],
    [87490, 87590, 0.0, 0, "hueco de Maxwell"], [87590, 91983, 0.12, 0.28, "C"],
    [91983, 99000, 1.0, 0.55, "B1"], [99000, 104000, 2.2, 0.6, "B2"], [104000, 110000, 4.5, 0.62, "B3"],
    [110000, 117516, 1.8, 0.6, "B4"],
    [117516, 117930, 0.0, 0, "hueco de Huygens"], [117930, 122053, 0.12, 0.3, "división de Cassini"],
    [122053, 126500, 0.65, 0.55, "A interior"], [126500, 133423, 0.5, 0.55, "A"],
    [133423, 133745, 0.0, 0, "hueco de Encke"], [133745, 136485, 0.4, 0.55, "A exterior"],
    [136485, 136527, 0.0, 0, "hueco de Keeler"], [136527, 136774, 0.3, 0.55, "A borde"],
    [140130, 140230, 0.3, 0.5, "F"],
  ];
  const ANILLO_RMIN = 74490, ANILLO_RMAX = 140230;
  function anillo(r) {
    for (const a of ANILLOS) if (r >= a[0] && r < a[1]) return { tau: a[2], w: a[3], nombre: a[4] };
    return { tau: 0, w: 0, nombre: "" };
  }
  const G_ANILLOS = -0.30;     // asimetría de Henyey-Greenstein (partículas que retrodispersan)
  function faseHG(cosAlfa, g = G_ANILLOS) {   // cosAlfa: coseno del ángulo de fase (dispersión = π − α)
    return (1 - g * g) / Math.pow(1 + g * g + 2 * g * cosAlfa, 1.5);
  }
  /* I/F de una capa clásica de dispersión simple (Chandrasekhar; Cuzzi et al. 1984).
   * Cara iluminada si el observador está del lado del Sol. */
  function anilloIF(tau, w, mu0, mu, mismaCara, cosAlfa, g = G_ANILLOS) {   // g: asimetría del sistema (Júpiter: hacia delante)
    if (tau <= 0 || mu0 <= 0) return 0;
    const k = w * faseHG(cosAlfa, g) / 4;
    if (mismaCara) return k * mu0 / (mu0 + mu) * (1 - Math.exp(-tau * (1 / mu + 1 / mu0)));
    if (Math.abs(mu - mu0) < 1e-4) return k * tau / mu * Math.exp(-tau / mu);
    return k * mu0 / (mu0 - mu) * (Math.exp(-tau / mu0) - Math.exp(-tau / mu));
  }


  /* Sistemas de anillos (S4). Radios en km, τ normal en el visible, ϖ0 albedo de dispersión simple.
   * Júpiter: Burns et al. (2004), Throop et al. (2004): polvo fino, dispersión hacia delante.
   * Urano: radios y anchuras de French et al. (1991), τ de las ocultaciones de Voyager (Esposito et al. 1991),
   *   partículas muy oscuras; anillos excéntricos e inclinados aproximados como circulares y ecuatoriales.
   * Neptuno: Porco et al. (1995), de Pater et al. (2018); sin los arcos del anillo Adams. */
  const SISTEMAS_ANILLOS = {
    599: { g: 0.6, color: [1.0, 0.86, 0.72], anillos: [
      [92000, 122500, 1e-6, 0.5, "halo"], [122500, 129200, 5e-6, 0.5, "principal"],
      [129200, 182000, 1e-7, 0.5, "telaraña de Amaltea"], [182000, 226000, 3e-8, 0.5, "telaraña de Tebe"]] },
    699: { g: G_ANILLOS, color: [1.0, 0.92, 0.80], anillos: ANILLOS },
    799: { g: -0.3, color: [0.95, 0.95, 0.95], anillos: [
      [41836, 41838, 0.3, 0.03, "6"], [42233, 42235, 0.5, 0.03, "5"], [42570, 42572, 0.3, 0.03, "4"],
      [44714, 44722, 0.4, 0.03, "α"], [45657, 45665, 0.3, 0.03, "β"], [47175, 47177, 0.4, 0.03, "η"],
      [47176, 47231, 0.001, 0.03, "η ancho"], [47626, 47629, 1.5, 0.03, "γ"], [48298, 48303, 0.5, 0.03, "δ"],
      [50023, 50025, 0.1, 0.03, "λ"], [51120, 51178, 1.5, 0.03, "ε"]] },
    899: { g: 0.5, color: [1.0, 0.9, 0.8], anillos: [
      [40900, 42900, 1e-4, 0.05, "Galle"], [53143, 53256, 0.01, 0.05, "Le Verrier"], [53256, 57200, 1.5e-4, 0.05, "Lassell"],
      [57200, 57300, 5e-4, 0.05, "Arago"], [62914, 62964, 0.004, 0.05, "Adams"]] },
  };
  for (const id in SISTEMAS_ANILLOS) {
    const S = SISTEMAS_ANILLOS[id];
    S.rmin = Math.min(...S.anillos.map(a => a[0])); S.rmax = Math.max(...S.anillos.map(a => a[1]));
  }
  /* Perfil muestreado en n intervalos conservando la fracción de luz bloqueada en incidencia normal:
   * 1 − e^(−τ_ef) = Σ f_k (1 − e^(−τ_k)), con f_k la fracción del intervalo ocupada por el anillo k
   * (los anillos estrechos de Urano miden 2-10 km). Devuelve [τ_ef, ϖ0] por intervalo. */
  function perfilAnillos(id, n) {
    const S = SISTEMAS_ANILLOS[id], d = (S.rmax - S.rmin) / n, out = new Float32Array(2 * n);
    for (let j = 0; j < n; j++) {
      const a0 = S.rmin + j * d, a1 = a0 + d;
      let b = 0, bw = 0;
      for (const a of S.anillos) {
        const f = Math.max(0, Math.min(a1, a[1]) - Math.max(a0, a[0])) / d;
        if (f > 0 && a[2] > 0) { const x = f * (1 - Math.exp(-a[2])); b += x; bw += x * a[3]; }
      }
      b = Math.min(b, 0.999999);
      out[2 * j] = -Math.log(1 - b); out[2 * j + 1] = b > 0 ? bw / b : 0;
    }
    return out;
  }

  // ---------- eclipses ----------
  // Fracción del disco solar (uniforme) tapada por un disco de radio rc a separación th (radianes).
  function tapado(rs, rc, th) {
    if (th >= rs + rc) return 0;
    if (th <= Math.abs(rc - rs)) return rc >= rs ? 1 : (rc * rc) / (rs * rs);
    const a = (th * th + rs * rs - rc * rc) / (2 * th * rs), b = (th * th + rc * rc - rs * rs) / (2 * th * rc);
    const A = rs * rs * Math.acos(Math.max(-1, Math.min(1, a))) + rc * rc * Math.acos(Math.max(-1, Math.min(1, b))) -
      0.5 * Math.sqrt(Math.max(0, (-th + rs + rc) * (th + rs - rc) * (th - rs + rc) * (th + rs + rc)));
    return A / (Math.PI * rs * rs);
  }

  // ---------- fotometría calibrada (Mallama y Hilton 2018, Astron. Comput. 25, 10; Luna, Allen 1976) ----------
  // Magnitud V a 1 ua del Sol y del observador en función del ángulo de fase α (grados) y su intervalo válido.
  const MH = {
    199: { f: a => -0.613 + 6.3280e-2 * a - 1.6336e-3 * a ** 2 + 3.3644e-5 * a ** 3 - 3.4265e-7 * a ** 4 + 1.6893e-9 * a ** 5 - 3.0334e-12 * a ** 6, a0: 2, a1: 170 },
    299: { f: a => a <= 163.7 ? -4.384 - 1.044e-3 * a + 3.687e-4 * a ** 2 - 2.814e-6 * a ** 3 + 8.938e-9 * a ** 4
                             : 236.05828 - 2.81914 * a + 8.39034e-3 * a ** 2, a0: 0, a1: 179 },
    399: { f: a => -3.99 - 1.060e-3 * a + 2.054e-4 * a ** 2, a0: 0, a1: 170 },
    499: { f: a => a <= 50 ? -1.601 + 2.267e-2 * a - 1.302e-4 * a ** 2 : -0.367 - 2.573e-2 * a + 3.445e-4 * a ** 2, a0: 0, a1: 120 },
    599: { f: a => -9.395 - 3.7e-4 * a + 6.16e-4 * a ** 2, a0: 0, a1: 12 },
    799: { f: a => -7.110 + 6.587e-3 * a + 1.045e-4 * a ** 2, a0: 0, a1: 3.1 },
    899: { f: a => -7.00 + 7.944e-3 * a + 9.617e-5 * a ** 2, a0: 0, a1: 1.9 },
    // Luna: Allen (1976), «Astrophysical Quantities», 3.ª ed.
    301: { f: a => 0.21 + 0.026 * a + 4.0e-9 * a ** 4, a0: 0, a1: 150 },
  };

  // ---------- selección de cuerpos que pueden eclipsar ----------
  function sistemaDe(lista, id) {
    const c = lista.find(x => x.id === id);
    if (MUNDO) return lista.filter(x => x.id !== id && x.id !== 10 && (x.raiz === c.raiz || x.tipo === "estrella"));     // incluye satélites de satélites y eclipses entre estrellas
    const raiz = c.padre ? c.padre : c.id;
    return lista.filter(x => x.id !== id && x.id !== 10 && (x.id === raiz || x.padre === raiz));
  }


  // ---------- atmósferas (S3) ----------
  // Longitudes de onda del cálculo espectral (nm)
  const LAMBDAS = [410, 450, 490, 530, 570, 610, 650, 690];
  /* Sección eficaz de Rayleigh relativa al aire (cociente de (n−1)², factores de King incluidos de forma
   * aproximada; Sneep y Ubachs 2005, Peck y Hung 1977). Aire a 550 nm: 4,5·10⁻²⁷ cm², ∝ λ^−4,08. */
  const RAYLEIGH_REL = { aire: 1.0, N2: 1.04, CO2: 2.45, H2: 0.22, He: 0.014, CH4: 2.3, Ar: 0.92 };
  const SIGMA_AIRE_550 = 4.5e-31;   // m²
  // Absorción del CH₄ (km-amagat⁻¹) efectiva en bandas de 40 nm, estimada a partir de Karkoschka (1994); media de banda
  // rebajada en 610-690 nm porque las líneas fuertes se saturan (sin método de k correlacionadas)
  const K_CH4 = [0.0002, 0.0004, 0.001, 0.003, 0.012, 0.10, 0.03, 0.08];
  const LOSCHMIDT = 2.6868e25;      // m⁻³
  /* Atmósferas reales en superficie (gigantes: nivel de 1 bar). P en Pa, T en K, mezcla en fracción molar.
   * Partículas: tau a 550 nm (vertical), exponente de Ångström, ϖ0 (número o lista por λ), g de
   * Henyey-Greenstein y altura de escala (km). Valores representativos, aproximados. */
  const ATMOSFERAS = {
    399: { P: 101325, T: 288, mezcla: { aire: 1 }, mu: 28.97, nombre: "aire",
           part: { nombre: "aerosoles", tau: 0.10, ang: 1.3, w: 0.92, wIR: [0.9, 0.9, 0.89, 0.88, 0.85], g: 0.70, H: 1.2, max: 1.0 } },
    499: { P: 610, T: 210, mezcla: { CO2: 0.953, N2: 0.027, Ar: 0.02 }, mu: 43.3, nombre: "CO₂",
           part: { nombre: "polvo", tau: 0.5, ang: 0, w: [0.63, 0.72, 0.83, 0.91, 0.94, 0.965, 0.97, 0.975], wIR: [0.975, 0.975, 0.975, 0.97, 0.96], g: 0.65, H: 11, max: 5,
                   // (20-dic) fase de dos términos de Henyey-Greenstein: lóbulo de difracción estrecho (g = 0,96) con más
                   // peso en el azul (partículas de r_ef ≈ 1,5 µm: el pico de difracción es más intenso y estrecho a λ
                   // corta) más un lóbulo ancho (g = 0,55). Reproduce el halo azulado de unos 10-15° alrededor del Sol en el
                   // ocaso (Lemmon et al. 2015); aproximación a la fase de Mie, sin calcularla.
                   fase2: { g1: 0.96, g2: 0.55, f: [0.30, 0.27, 0.23, 0.19, 0.16, 0.13, 0.11, 0.10] },
                   ref: "Wolff et al. 2009" } },
    599: { P: 1e5, T: 165, mezcla: { H2: 0.862, He: 0.136, CH4: 0.0021 }, mu: 2.31, nombre: "H₂ + He + CH₄" },
    699: { P: 1e5, T: 135, mezcla: { H2: 0.88, He: 0.115, CH4: 0.0045 }, mu: 2.25, nombre: "H₂ + He + CH₄" },
    799: { P: 1e5, T: 76, mezcla: { H2: 0.825, He: 0.152, CH4: 0.023 }, mu: 2.64, nombre: "H₂ + He + CH₄" },
    899: { P: 1e5, T: 72, mezcla: { H2: 0.80, He: 0.19, CH4: 0.015 }, mu: 2.69, nombre: "H₂ + He + CH₄" },
    801: { P: 1.4, T: 38, mezcla: { N2: 0.9998, CH4: 0.0002 }, mu: 28.0, nombre: "N₂",
           part: { nombre: "neblina", tau: 0.003, ang: 1.0, w: 0.98, g: 0.6, H: 10, max: 0.01, ref: "Rages y Pollack 1992" } },
    999: { P: 1.1, T: 40, mezcla: { N2: 0.995, CH4: 0.004, CO: 0.001 }, mu: 28.0, nombre: "N₂",
           part: { nombre: "neblina", tau: 0.008, ang: 2.0, w: 0.95, g: 0.6, H: 50, max: 0.02, ref: "Gladstone et al. 2016; Cheng et al. 2017" } },
  };
  // Ajuste analítico de las funciones de igualación CIE 1931 (Wyman, Sloan y Shirley 2013)
  function gp(l, m, s1, s2) { const t = (l - m) / (l < m ? s1 : s2); return Math.exp(-0.5 * t * t); }
  const cieX = l => 1.056 * gp(l, 599.8, 37.9, 31.0) + 0.362 * gp(l, 442.0, 16.0, 26.7) - 0.065 * gp(l, 501.1, 20.4, 26.2);
  const cieY = l => 0.821 * gp(l, 568.8, 46.9, 40.5) + 0.286 * gp(l, 530.9, 16.3, 31.1);
  const cieZ = l => 1.217 * gp(l, 437.0, 11.8, 36.0) + 0.681 * gp(l, 459.0, 26.0, 13.8);
  const planck = (l, T) => 1 / (Math.pow(l * 1e-9, 5) * (Math.exp(1.4388e-2 / (l * 1e-9 * T)) - 1));
  /* Pesos W[c][j] (c = R, G, B lineales de sRGB) tales que, para un factor espectral R(λ) aplicado a la
   * luz solar, el color es E · Σ_j W[c][j] R_j con luminancia E·Σ W_Y R. Σ_j W_Y = 1. */
  const PESOS_RGB = (() => {
    const X = [], Y = [], Z = [];
    for (const l of LAMBDAS) { const s = planck(l, T_LUZ); X.push(cieX(l) * s); Y.push(cieY(l) * s); Z.push(cieZ(l) * s); }
    const sy = Y.reduce((a, b) => a + b, 0);
    const n = v => v.map(x => x / sy);
    const x = n(X), y = n(Y), z = n(Z);
    const r = x.map((_, j) => 3.2406 * x[j] - 1.5372 * y[j] - 0.4986 * z[j]);
    const g = x.map((_, j) => -0.9689 * x[j] + 1.8758 * y[j] + 0.0415 * z[j]);
    const b = x.map((_, j) => 0.0557 * x[j] - 0.2040 * y[j] + 1.0570 * z[j]);
    // normaliza para que R = 1 en todas las λ dé el blanco del Sol con luminancia 1
    const sr = r.reduce((a, c) => a + c, 0), sg = g.reduce((a, c) => a + c, 0), sb = b.reduce((a, c) => a + c, 0);
    const Ys = 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;
    return { r: r.map(v => v / Ys), g: g.map(v => v / Ys), b: b.map(v => v / Ys), y };
  })();
  const aRGB = R => [0, 1, 2].map(c => { const w = [PESOS_RGB.r, PESOS_RGB.g, PESOS_RGB.b][c]; let s = 0; for (let j = 0; j < 8; j++) s += w[j] * R[j]; return s; });

  // Color relativo al de la luz solar sin atenuar (R ≡ 1 → [1, 1, 1])
  const BLANCO_SOL = aRGB([1, 1, 1, 1, 1, 1, 1, 1]);
  const aRel = R => aRGB(R).map((v, c) => v / BLANCO_SOL[c]);

  // ---------- bandas del infrarrojo cercano (S5) ----------
  /* Cada banda se muestrea con 8 subcanales equiespaciados entre l0 y l1 (nm), que sustituyen a las 8 λ del
   * visible en todo el cálculo; la imagen es monocroma (los 8 subcanales pesan lo mismo). Son las ventanas
   * del CH₄ en Titán (Griffith et al. 1991; Lemmon et al. 1993). kCH4: coeficiente de absorción del CH₄
   * (km-amagat⁻¹) en el centro de la ventana y en sus bordes, perfil gaussiano en log k: estimación a partir
   * de Karkoschka (1994) y de los modelos de bandas de Irwin et al. (2006) y Karkoschka y Tomasko (2010),
   * incertidumbre de un factor 2-3 (no hay cálculo línea a línea). */
  const BANDAS = {
    vis: { clave: "vis", nombre: "Visible (410-690 nm)", ir: false },
    b094: { clave: "b094", i: 0, nombre: "0,94 µm", l0: 920, l1: 960, kmin: 0.03, kbor: 1.0 },
    b108: { clave: "b108", i: 1, nombre: "1,08 µm", l0: 1050, l1: 1100, kmin: 0.01, kbor: 2.0 },
    b128: { clave: "b128", i: 2, nombre: "1,28 µm", l0: 1250, l1: 1310, kmin: 0.005, kbor: 2.0 },
    b159: { clave: "b159", i: 3, nombre: "1,59 µm", l0: 1540, l1: 1640, kmin: 0.004, kbor: 3.0 },
    b202: { clave: "b202", i: 4, nombre: "2,02 µm", l0: 1970, l1: 2090, kmin: 0.008, kbor: 5.0 },
  };
  const VIS = { L: LAMBDAS.slice(), K: K_CH4.slice(), r: PESOS_RGB.r.slice(), g: PESOS_RGB.g.slice(), b: PESOS_RGB.b.slice(), y: PESOS_RGB.y.slice(), B: BLANCO_SOL.slice() };
  // Radiancia de cuerpo negro (W m⁻² sr⁻¹ µm⁻¹), λ en nm
  const planckRad = (lnm, T) => { const l = lnm / 1000; return 1.191042e8 / Math.pow(l, 5) / (Math.exp(14387.77 / (l * T)) - 1); };
  for (const k in BANDAS) {
    const B = BANDAS[k];
    if (k === "vis") { B.lambdas = VIS.L.slice(); B.kch4 = VIS.K.slice(); B.kB = 1; continue; }
    B.ir = true; B.lc = (B.l0 + B.l1) / 2;
    B.lambdas = Array.from({ length: 8 }, (_, j) => B.l0 + (j + 0.5) * (B.l1 - B.l0) / 8);
    B.kch4 = B.lambdas.map(l => { const x = (l - B.lc) / ((B.l1 - B.l0) / 2); return B.kmin * Math.pow(B.kbor / B.kmin, x * x); });
    // irradiancia solar de la banda a 1 ua (W m⁻² µm⁻¹, cuerpo negro de 5772 K) y su equivalencia con los lux
    B.Esol = Math.PI * planckRad(B.lc, T_LUZ) * Math.pow(R_LUZ / UA, 2);
    B.kB = B.Esol / E_SOL_1UA;
  }
  /* Albedo geométrico en cada banda relativo al de V (orden b094, b108, b128, b159, b202). Valores aproximados
   * (±20-30 %) de: Karkoschka (1994, 1998) y Fink y Larson (1979) para los gigantes (bandas de CH₄ y absorción
   * inducida por colisiones de H₂); McCord y Westphal (1971), Lucey et al. para la Luna y Mercurio; Mustard y
   * Bell, OMEGA para Marte; Clark et al. (2008), Cruikshank para los satélites helados (bandas del hielo de agua
   * a 1,5 y 2,0 µm); Grundy y Fink (1996), Protopapa et al. (2017) para Tritón y Plutón (hielos de N₂ y CH₄). */
  const ALB_IR = {
    199: [1.30, 1.40, 1.50, 1.65, 1.80], 299: [0.90, 0.85, 0.80, 0.70, 0.20], 399: [1.00, 0.95, 0.90, 0.75, 0.35],
    301: [1.50, 1.65, 1.80, 2.00, 2.20], 499: [2.00, 2.10, 2.20, 2.20, 1.60], 401: [1.30, 1.40, 1.50, 1.60, 1.70],
    402: [1.30, 1.40, 1.50, 1.60, 1.70],
    599: [0.80, 0.75, 0.60, 0.40, 0.08], 501: [1.20, 1.20, 1.20, 1.15, 1.10], 502: [0.95, 0.90, 0.75, 0.40, 0.25],
    503: [0.95, 0.90, 0.80, 0.50, 0.35], 504: [1.10, 1.10, 1.05, 0.80, 0.60], 505: [1.60, 1.80, 2.00, 2.10, 2.20],
    699: [0.85, 0.80, 0.65, 0.45, 0.10], 606: [0.90, 0.85, 0.75, 0.55, 0.40], 607: [1.10, 1.10, 1.00, 0.80, 0.60],
    608: [1.20, 1.20, 1.10, 0.80, 0.60],
    799: [0.25, 0.20, 0.10, 0.04, 0.02], 899: [0.25, 0.20, 0.10, 0.04, 0.02],
    801: [0.95, 0.95, 0.90, 0.75, 0.50], 802: [1.00, 1.00, 0.90, 0.70, 0.50],
    999: [0.90, 0.95, 0.90, 0.60, 0.50],
    10: [1, 1, 1, 1, 1],
  };
  const ALB_IR_HIELO = [0.90, 0.85, 0.70, 0.35, 0.20];          // satélites helados de Saturno y Urano, Caronte
  for (const id of [601, 602, 603, 604, 605, 701, 702, 703, 704, 705, 901]) ALB_IR[id] = ALB_IR_HIELO;
  const ANILLOS_IR = { 599: [1.2, 1.3, 1.4, 1.5, 1.6], 699: ALB_IR_HIELO, 799: [1.0, 1.0, 1.0, 1.0, 1.0], 899: [1.1, 1.2, 1.3, 1.3, 1.4] };
  // Suelos locales (nota → factor); el resto usa el factor del cuerpo
  const SUELO_IR = { 399: [2.0, 2.1, 2.2, 2.2, 1.6], hieloCO2: [1.0, 1.0, 1.0, 0.95, 0.85], hieloH2O: ALB_IR_HIELO,
    N2: [0.90, 0.95, 0.90, 0.60, 0.50], tolinas: [2.5, 2.8, 3.0, 3.2, 3.2],
    basalto: [1.5, 1.5, 1.5, 1.5, 1.5], huygens: [1.07, 1.07, 1.0, 0.86, 0.71] };
  /* Absorción de gases que no se modela con K_CH4: profundidad óptica vertical a la presión real en cada
   * subcanal, proporcional a la presión (régimen de líneas fuertes ensanchadas por presión, τ ∝ √(S u γ) ∝ P).
   * Tierra: H₂O (2 cm de agua precipitable), O₂ (1,27 µm) y CO₂ (2,0 µm), atmósfera estándar; Marte: bandas
   * de CO₂ de 1,6 y 2,0 µm (profundidades de OMEGA); gigantes: absorción inducida por colisiones de H₂
   * (bandas 2-0 de 1,2 µm y 1-0 de 2,1 µm) al nivel de 1 bar. Estimaciones, incertidumbre de un factor 2. */
  const ABS_IR = {
    399: { b094: [0.5, 1.0, 1.5, 1.2, 0.8, 0.6, 0.4, 0.3], b108: [0.03, 0.02, 0.02, 0.02, 0.03, 0.05, 0.1, 0.2],
           b128: [0.03, 0.05, 0.25, 0.15, 0.05, 0.05, 0.08, 0.15], b159: [0.05, 0.04, 0.08, 0.1, 0.08, 0.05, 0.06, 0.1],
           b202: [1.5, 0.8, 1.0, 0.5, 0.3, 0.8, 0.4, 0.15] },
    499: { b128: [0, 0, 0.005, 0.005, 0, 0, 0, 0], b159: [0, 0.01, 0.03, 0.01, 0.03, 0.01, 0, 0],
           b202: [0.05, 0.2, 0.7, 0.35, 0.15, 0.6, 0.25, 0.05] },
  };
  for (const id of [599, 699, 799, 899]) {
    const f = id === 799 || id === 899 ? 2 : 1;
    ABS_IR[id] = { b128: Array(8).fill(0.05 * f), b159: Array(8).fill(0.02 * f), b202: Array(8).fill(0.4 * f) };
  }
  let BANDA = BANDAS.vis;
  /* Cambia la banda de todo el cálculo espectral: las 8 λ, la absorción del CH₄ y los pesos de color (en el
   * infrarrojo, gris: cada subcanal 1/8). Modifica los vectores en su sitio para que las referencias sigan valiendo. */
  function ponerBanda(clave) {
    const B = BANDAS[clave] || BANDAS.vis;
    BANDA = B; api.banda = B;
    for (let j = 0; j < 8; j++) {
      LAMBDAS[j] = B.lambdas[j]; K_CH4[j] = B.kch4[j];
      for (const c of ["r", "g", "b", "y"]) PESOS_RGB[c][j] = B.ir ? 0.125 : VIS[c][j];
    }
    for (let c = 0; c < 3; c++) BLANCO_SOL[c] = B.ir ? 1 : VIS.B[c];
    return B;
  }
  // Factor del albedo en la banda actual respecto a V
  const factorIR = (tabla, id) => BANDA.ir ? ((tabla[id] || [1, 1, 1, 1, 1])[BANDA.i]) : 1;
  const factorSueloIR = su => {
    if (!BANDA.ir || !su) return 1;
    const n = su.nota || "";
    const t = /CO₂/.test(n) ? "hieloCO2" : /agua/.test(n) ? "hieloH2O" : /N₂|CH₄/.test(n) ? "N2" : /tolinas/.test(n) ? "tolinas" : /continental/.test(n) ? 399 :
      /basalto/.test(n) ? "basalto" : /Huygens/.test(n) ? "huygens" : null;
    return t === null ? null : SUELO_IR[t][BANDA.i];
  };
  /* Temperatura subsolar de un cuerpo sin atmósfera apreciable (equilibrio instantáneo, ε = 0,9):
   * T = [S (1 − A) / (ε σ)]^¼ con S a la distancia dS (km). La del punto con coseno μ0 es T·μ0^¼. */
  const T_SUBSOLAR = (Abond, dS) => Math.pow(S_LUZ * Math.pow(UA / dS, 2) * (1 - Abond) / (0.9 * 5.670374e-8), 0.25);
  // Factor sin dimensiones para estrellas: E(banda)/E(V) de un cuerpo negro de temperatura T relativo al Sol
  const colorIRestrella = T => BANDA.ir ? (planckRad(BANDA.lc, T) / planckRad(550, T)) / (planckRad(BANDA.lc, T_LUZ) / planckRad(550, T_LUZ)) : 1;

  /* Parámetros físicos de la atmósfera del cuerpo con presión P (Pa) y τ de partículas tauP.
   * Coeficientes en km⁻¹ en la superficie: bR (Rayleigh), bK (absorción del gas), bA (extinción de
   * partículas), wA (ϖ0 de partículas); alturas de escala Hg, Ha (km). */
  function atmosfera(id, g_ms2, P, tauP) {
    const A = ATMOSFERAS[id];
    if (!A || P <= 0) return null;
    const kB = 1.380649e-23, mu = A.mu;
    const Hg = 8.314462 * A.T / (mu * 1e-3 * g_ms2) / 1000;            // km
    const n0 = P / (kB * A.T);                                       // m⁻³
    let rel = 0;
    for (const gas in A.mezcla) rel += A.mezcla[gas] * (RAYLEIGH_REL[gas] || 1);
    const xCH4 = A.mezcla.CH4 || 0;
    const bR = LAMBDAS.map(l => SIGMA_AIRE_550 * rel * Math.pow(550 / l, 4.08) * n0 * 1000);
    const absIR = BANDA.ir && ABS_IR[id] && ABS_IR[id][BANDA.clave];
    const bK = K_CH4.map((k, j) => k * xCH4 * n0 / LOSCHMIDT + (absIR ? absIR[j] * (P / A.P) / Hg : 0));
    let bA = LAMBDAS.map(() => 0), wA = LAMBDAS.map(() => 0), g = 0, Ha = 1;
    if (A.part && tauP > 0) {
      Ha = A.part.H; g = A.part.g;
      bA = LAMBDAS.map(l => tauP * Math.pow(l / 550, -A.part.ang) / Ha);
      if (BANDA.ir && A.part.wIR) wA = LAMBDAS.map(() => A.part.wIR[BANDA.i]);
      else wA = Array.isArray(A.part.w) ? A.part.w.slice() : LAMBDAS.map(() => A.part.w);
    }
    const tauR = bR.map(b => b * Hg), tauK = bK.map(b => b * Hg), tauA = bA.map(b => b * Ha);
    const fase2 = A.part && A.part.fase2 && !BANDA.ir ? A.part.fase2 : null;
    return { id, P, Hg, Ha, g, fase2, bR, bK, bA, wA, tauR, tauK, tauA, top: Math.max(12 * Hg, 8 * Ha) };
  }
  // Función de Chapman (aproximación de Schüler 2012): X = (R+h)/H, cz = cos del ángulo cenital
  function chapman(X, cz) {
    const c = Math.sqrt(Math.PI * X / 2);
    if (cz >= 0) return c / ((c - 1) * cz + 1);
    const sz = Math.sqrt(Math.max(0, 1 - cz * cz));
    const c2 = Math.sqrt(Math.PI * X * sz / 2);
    return 2 * Math.exp(X - X * sz) * c2 - c / ((c - 1) * (-cz) + 1);
  }
  /* Transmitancia espectral hacia el Sol desde la altura h (km) con coseno cenital cz y radio R, e
   * irradiancia difusa relativa en el suelo (aproximación de dispersión simple, mitad hacia abajo en
   * Rayleigh y (1+g)/2 en partículas). */
  function luzEnSuelo(at, R, h, cz) {
    const T = [], D = [];
    for (let j = 0; j < 8; j++) {
      const tg = (at.bR[j] + at.bK[j]) * at.Hg * Math.exp(-h / at.Hg) * chapman((R + h) / at.Hg, cz);
      const ta = at.bA[j] * at.Ha * Math.exp(-h / at.Ha) * chapman((R + h) / at.Ha, cz);
      T.push(Math.exp(-(tg + ta)));
      const sR = at.bR[j] * at.Hg * Math.exp(-h / at.Hg), sA = at.wA[j] * at.bA[j] * at.Ha * Math.exp(-h / at.Ha);
      const tot = Math.max(1e-12, tg + ta);
      const disp = (1 - T[j]) * (0.5 * sR + 0.5 * (1 + at.g) * sA) / Math.max(1e-12, sR + at.bK[j] * at.Hg * Math.exp(-h / at.Hg) + at.bA[j] * at.Ha * Math.exp(-h / at.Ha));
      D.push(cz > 0 ? cz * disp : 0);
      void tot;
    }
    return { T, D };
  }

  /* Factor de dispersión múltiple (aproximación): la radiancia de dispersión simple se multiplica por
   * 1 + x/(1−x), x = 0,5·τ_disp vertical (acotado), como suma geométrica de órdenes sucesivos. */
  function factorMultiple(at) {
    return LAMBDAS.map((_, j) => { const x = Math.min(0.8, 0.5 * (at.tauR[j] + at.wA[j] * at.tauA[j])); return x / (1 - x); });
  }
  const faseR = c => 3 / (16 * Math.PI) * (1 + c * c);
  const faseHGn = (c, g) => (1 - g * g) / (4 * Math.PI * Math.pow(1 + g * g - 2 * g * c, 1.5));

  /* Tabla de dispersión múltiple de Hillaire (2020): para cada altura h y coseno cenital del Sol μs,
   * Ψ_ms = L₂/(1 − f_ms) con fase isótropa, integrando en 32 direcciones (esfera de Fibonacci) y con
   * reflexión lambertiana del suelo (albedo Ag). La radiancia de órdenes ≥ 2 a lo largo de una visual es
   * ∫ T σ_disp Ψ_ms dt. Devuelve Float32Array NH × NM × 8 (λ) por unidad de irradiancia solar. */
  const MS_NH = 32, MS_NM = 32, MS_ND = 32, MS_NP = 12;
  function tablaMultiple(at, R, Ag) {
    const tab = new Float32Array(MS_NH * MS_NM * 8), Rt = R + at.top, pu = 1 / (4 * Math.PI);
    const dirs = [];
    for (let k = 0; k < MS_ND; k++) {
      const z = 1 - 2 * (k + 0.5) / MS_ND, rr = Math.sqrt(1 - z * z), f = k * Math.PI * (3 - Math.sqrt(5));
      dirs.push([rr * Math.cos(f), rr * Math.sin(f), z]);
    }
    const L2 = new Float64Array(8), Fm = new Float64Array(8), tau = new Float64Array(8), Ls = new Float64Array(8), Lf = new Float64Array(8);
    for (let ih = 0; ih < MS_NH; ih++) {
      const vh = ih / (MS_NH - 1), h0 = vh * vh * at.top, r0 = R + h0;
      for (let im = 0; im < MS_NM; im++) {
        const mu = 2 * im / (MS_NM - 1) - 1, s = [Math.sqrt(Math.max(0, 1 - mu * mu)), 0, mu];
        L2.fill(0); Fm.fill(0);
        for (const v of dirs) {
          const b = v[2] * r0, c = r0 * r0 - Rt * Rt, disc = b * b - c;
          if (disc <= 0) continue;
          let tb = -b + Math.sqrt(disc), suelo = false;
          const dg = b * b - (r0 * r0 - R * R);
          if (b < 0 && dg > 0) { tb = -b - Math.sqrt(dg); suelo = true; }
          if (tb <= 0) continue;
          tau.fill(0); Ls.fill(0); Lf.fill(0);
          const dt = tb / MS_NP;
          for (let k = 0; k < MS_NP; k++) {
            const t = (k + 0.5) * dt, p = [t * v[0], t * v[1], r0 + t * v[2]], r = Math.hypot(p[0], p[1], p[2]);
            const h = Math.max(0, r - R), cz = (p[0] * s[0] + p[2] * s[2]) / r;
            const bs = cz * r, sombra = bs < 0 && bs * bs - (r * r - R * R) > 0;
            const eg = Math.exp(-h / at.Hg), ea = Math.exp(-h / at.Ha);
            let fg = 0, fa = 0;
            if (!sombra) { fg = at.Hg * eg * chapman(r / at.Hg, cz); fa = at.Ha * ea * chapman(r / at.Ha, cz); }
            for (let j = 0; j < 8; j++) {
              const bR = at.bR[j] * eg, bA = at.bA[j] * ea, sd = bR + at.wA[j] * bA, ext = bR + at.bK[j] * eg + bA;
              tau[j] += ext * dt / 2;
              const T = Math.exp(-tau[j]);
              Lf[j] += T * sd * dt;
              if (!sombra) Ls[j] += T * sd * pu * Math.exp(-((at.bR[j] + at.bK[j]) * fg + at.bA[j] * fa)) * dt;
              tau[j] += ext * dt / 2;
            }
          }
          if (suelo && Ag > 0) {
            const p = [tb * v[0], tb * v[1], r0 + tb * v[2]], r = Math.hypot(p[0], p[1], p[2]);
            const cz = (p[0] * s[0] + p[2] * s[2]) / r;
            if (cz > 0) {
              const fg = at.Hg * chapman(r / at.Hg, cz), fa = at.Ha * chapman(r / at.Ha, cz);
              for (let j = 0; j < 8; j++)
                Ls[j] += Math.exp(-tau[j]) * Math.exp(-((at.bR[j] + at.bK[j]) * fg + at.bA[j] * fa)) * cz * Ag / Math.PI;
            }
          }
          for (let j = 0; j < 8; j++) { L2[j] += Ls[j] / MS_ND; Fm[j] += Lf[j] / MS_ND; }
        }
        const o = (ih * MS_NM + im) * 8;
        for (let j = 0; j < 8; j++) tab[o + j] = L2[j] / (1 - Math.min(0.95, Fm[j]));
      }
    }
    return tab;
  }
  function psiMultiple(tab, top, h, mu) {
    const x = (Math.max(-1, Math.min(1, mu)) * 0.5 + 0.5) * (MS_NM - 1), y = Math.sqrt(Math.max(0, Math.min(1, h / top))) * (MS_NH - 1);
    const i0 = Math.min(MS_NM - 2, Math.floor(x)), j0 = Math.min(MS_NH - 2, Math.floor(y)), fx = x - i0, fy = y - j0;
    const out = new Array(8);
    for (let k = 0; k < 8; k++) {
      const a = tab[(j0 * MS_NM + i0) * 8 + k], b = tab[(j0 * MS_NM + i0 + 1) * 8 + k];
      const c = tab[((j0 + 1) * MS_NM + i0) * 8 + k], d = tab[((j0 + 1) * MS_NM + i0 + 1) * 8 + k];
      out[k] = (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
    }
    return out;
  }
  /* Radiancia espectral del cielo por unidad de irradiancia solar fuera de la atmósfera (sr⁻¹) y
   * transmitancia de la visual. Capa esférica de radio R (km), observador a la altura h0 (km), visual v y
   * Sol s como vectores unitarios con el cénit en z. Dispersión simple + término múltiple aproximado,
   * sombra del cuerpo incluida. Es la misma integración que hace el sombreador (para el panel y pruebas). */
  function brilloCielo(at, R, h0, v, s, n = 64) {
    const O = [0, 0, R + h0], Rt = R + at.top;
    const b = v[2] * O[2], c = O[2] * O[2] - Rt * Rt, disc = b * b - c;
    const L = LAMBDAS.map(() => 0), tau = LAMBDAS.map(() => 0);
    if (disc <= 0) return { L, T: tau.map(() => 1) };
    let ta = Math.max(0, -b - Math.sqrt(disc)), tb = -b + Math.sqrt(disc);
    const cg = O[2] * O[2] - R * R, dg = b * b - cg;
    if (b < 0 && dg > 0) tb = Math.min(tb, -b - Math.sqrt(dg));
    if (tb <= ta) return { L, T: tau.map(() => 1) };
    const F = factorMultiple(at), cth = v[0] * s[0] + v[1] * s[1] + v[2] * s[2];
    const PR = faseR(cth), PA0 = faseHGn(cth, at.g), f2 = at.fase2;
    const PAj = f2 ? f2.f.map(f => f * faseHGn(cth, f2.g1) + (1 - f) * faseHGn(cth, f2.g2)) : null;
    for (let k = 0; k < n; k++) {
      const u = (k + 0.5) / n, t = ta + (tb - ta) * u * u, dt = (tb - ta) * 2 * u / n;
      const p = [O[0] + t * v[0], O[1] + t * v[1], O[2] + t * v[2]], r = Math.hypot(...p), h = Math.max(0, r - R);
      const cz = (p[0] * s[0] + p[1] * s[1] + p[2] * s[2]) / r;
      const bs = cz * r, sombra = bs < 0 && bs * bs - (r * r - R * R) > 0;
      const eg = Math.exp(-h / at.Hg), ea = Math.exp(-h / at.Ha);
      const fg = at.Hg * eg * chapman(r / at.Hg, cz), fa = at.Ha * ea * chapman(r / at.Ha, cz);
      const psi = at.tabMS ? psiMultiple(at.tabMS, at.top, h, cz) : null;
      for (let j = 0; j < 8; j++) {
        const bR = at.bR[j] * eg, bA = at.bA[j] * ea, ext = bR + at.bK[j] * eg + bA;
        tau[j] += ext * dt / 2;
        if (psi) L[j] += Math.exp(-tau[j]) * (bR + at.wA[j] * bA) * psi[j] * dt;
        if (!sombra) {
          const Ts = Math.exp(-((at.bR[j] + at.bK[j]) * fg + at.bA[j] * fa));
          const J = bR * PR + at.wA[j] * bA * (PAj ? PAj[j] : PA0) + (at.tabMS ? 0 : (bR + at.wA[j] * bA) * F[j] / (4 * Math.PI));
          L[j] += Math.exp(-tau[j]) * J * Ts * dt;
        }
        tau[j] += ext * dt / 2;
      }
    }
    return { L, T: tau.map(x => Math.exp(-x)) };
  }
  // Luminancia (cd/m² por lx de irradiancia) de un espectro relativo al solar
  const lumRel = S => { let y = 0; for (let j = 0; j < 8; j++) y += PESOS_RGB.y[j] * S[j]; return y; };
  /* Magnitud límite a simple vista para una fuente puntual sobre un fondo de luminancia L (cd/m²):
   * umbral de Hecht (1947) con las constantes de Schaefer (1990): I = c1 (1 + √(c2 B))², B en nanolamberts,
   * rama escotópica (B < 1479 nL) y fotópica; m = −16,57 − 2,5 log10 I (I en pies-candela). Observador medio,
   * sin correcciones de edad, experiencia ni tiempo de búsqueda. */
  function magnitudLimite(L) {
    const B = Math.max(L, 1e-9) * 1e5 * Math.PI;                      // nL
    const [c1, c2] = B < 1479 ? [Math.pow(10, -9.8), Math.pow(10, -1.9)] : [Math.pow(10, -8.35), Math.pow(10, -5.9)];
    const I = c1 * Math.pow(1 + Math.sqrt(c2 * B), 2);
    return -16.57 - 2.5 * Math.log10(I);
  }
  // Suelo del cuerpo propio cuando el albedo del disco no lo representa (Tierra: nubes y océanos)
  const SUELO = { 399: { p: 0.13, k: 1.0, color: [0.46, 0.43, 0.33] } };

  // ---------- estaciones (S4) ----------
  /* Longitud solar Ls (rad) del cuerpo: ángulo del Sol medido desde el equinoccio de primavera del
   * hemisferio norte (polo IAU), en el plano de la órbita heliocéntrica. */
  function longitudSolar(sis, id, jd) {
    const cen = sis.por[id].central || 10;
    const r = sis.ef.bar(id, jd).slice(0, 3), r2 = sis.ef.bar(id, jd + 0.5).slice(0, 3), S0 = sis.ef.bar(cen, jd).slice(0, 3);
    const rh = sub(r, S0), v = sub(sub(r2, sis.ef.bar(cen, jd + 0.5).slice(0, 3)), rh);
    const h = unit(cross(rh, v)), M = sis.orient(id, jd).M, Np = [M[6], M[7], M[8]];
    const eg = unit(cross(Np, h)), s = unit(mul(rh, -1));
    let L = Math.atan2(dot(cross(h, eg), s), dot(eg, s));
    return L < 0 ? L + 2 * Math.PI : L;
  }
  /* Presión media global de Marte relativa a la media anual, en función de Ls: ajuste de dos armónicos a
   * la curva anual del Viking Lander 1 (Hess et al. 1980; Tillman et al. 1993): mínimo hacia Ls 145°
   * (CO₂ depositado en el casquete sur), máximo hacia Ls 250°. Amplitud ±13 %. */
  function presionMarte(Ls) {
    return 1 + 0.01921 * Math.cos(Ls) - 0.08382 * Math.sin(Ls) - 0.02430 * Math.cos(2 * Ls) + 0.06859 * Math.sin(2 * Ls);
  }
  /* Presión de Plutón (Pa) por año: ocultaciones estelares (Elliot et al. 2003; Sicardy et al. 2016, 2021;
   * New Horizons, Gladstone et al. 2016). Fuera de 1988-2020 se mantiene el extremo (no hay medidas;
   * los modelos de Meza et al. 2019 predicen un descenso lento tras ~2020). Valores aproximados. */
  const PRESION_PLUTON = [[1988.4, 0.40], [2002.6, 0.75], [2006.4, 0.90], [2012.5, 1.05], [2015.5, 1.10], [2020.0, 1.15]];
  function presionPluton(anio) {
    const T = PRESION_PLUTON;
    if (anio <= T[0][0]) return { P: T[0][1], fuera: true };
    if (anio >= T[T.length - 1][0]) return { P: T[T.length - 1][1], fuera: anio > T[T.length - 1][0] + 1 };
    for (let i = 1; i < T.length; i++) if (anio < T[i][0]) {
      const f = (anio - T[i - 1][0]) / (T[i][0] - T[i - 1][0]);
      return { P: T[i - 1][1] + f * (T[i][1] - T[i - 1][1]), fuera: false };
    }
  }
  /* Límite del casquete estacional de CO₂ de Marte (latitud planetocéntrica, grados) frente a Ls (grados):
   * aproximación a las curvas de retroceso y avance de TES/MOC (James et al. 1992-2001; Piqueux et al. 2015).
   * Casquetes residuales: norte de hielo de agua (polo de 80° N), sur de CO₂ (polo de 87° S). */
  const CASQ_N = [[0, 58], [30, 65], [60, 75], [90, 80], [165, 80], [195, 70], [225, 60], [255, 56], [300, 55], [360, 58]];
  const CASQ_S = [[0, -85], [30, -70], [60, -60], [90, -55], [120, -52], [150, -52], [180, -55], [210, -60], [240, -70], [270, -80], [300, -86], [330, -87], [360, -85]];
  function interpTabla(T, x) {
    for (let i = 1; i < T.length; i++) if (x <= T[i][0]) { const f = (x - T[i - 1][0]) / (T[i][0] - T[i - 1][0]); return T[i - 1][1] + f * (T[i][1] - T[i - 1][1]); }
    return T[T.length - 1][1];
  }
  /* Albedo del suelo local (p geométrico, k de Minnaert, color) según cuerpo, latitud y longitud E (grados)
   * y Ls (grados). Devuelve null si se usa el del disco. Mapas de Plutón esquemáticos (New Horizons). */
  function sueloLocal(id, lat, lon, Ls) {
    if (id === 399) return Object.assign({ nota: "suelo continental medio" }, SUELO[399]);
    // Venus y Titán: el albedo del disco es el de las nubes o la neblina; suelo con el albedo de las tablas DISORT
    if (id === 299) return { p: 0.10, k: 1.0, color: [0.62, 0.55, 0.47], nota: "basalto (Venera 13-14)" };
    if (id === 606) return { p: 0.14, k: 1.0, color: [0.55, 0.45, 0.35], nota: "llanura de Huygens (hielo y orgánicos)" };
    if (id === 499) {
      const n = interpTabla(CASQ_N, Ls), sS = interpTabla(CASQ_S, Ls);
      if (lat >= 80) return { p: 0.40, k: 1.0, color: [0.93, 0.90, 0.86], nota: "casquete residual norte (hielo de agua)" };
      if (lat <= -87) return { p: 0.55, k: 1.0, color: [0.95, 0.94, 0.92], nota: "casquete residual sur (hielo de CO₂)" };
      if (lat >= n || lat <= sS) return { p: 0.50, k: 1.0, color: [0.95, 0.93, 0.90], nota: "escarcha estacional de CO₂ (casquete " + (lat > 0 ? "norte" : "sur") + ")" };
      return null;
    }
    if (id === 999) {
      const L = ((lon % 360) + 360) % 360;
      const dSp = Math.hypot(lat - 25, (((L - 177 + 540) % 360) - 180) * Math.cos(25 * DEG));
      if (dSp < 22) return { p: 0.90, k: 1.0, color: [1.0, 0.97, 0.94], nota: "Sputnik Planitia (hielo de N₂)" };
      if (lat > -20 && lat < 15 && L > 20 && L < 160) return { p: 0.10, k: 0.8, color: [0.55, 0.32, 0.22], nota: "Cthulhu (tolinas oscuras)" };
      if (lat > 60) return { p: 0.50, k: 0.9, color: [0.85, 0.72, 0.55], nota: "región polar norte (hielo de CH₄)" };
      return null;
    }
    return null;
  }


  var api = { DEG, C_KMS, J2000, UA, E_SOL_1UA, E_V0, DELTA_TT_UTC, sub, add, mul, dot, cross, norm, unit, mv, mtv, mm,
    BANDAS, ponerBanda, factorIR, factorSueloIR, ALB_IR, ANILLOS_IR, planckRad, T_SUBSOLAR, colorIRestrella, Efemerides, Sistema, orientacion, ANILLOS, SISTEMAS_ANILLOS, perfilAnillos, ANILLO_RMIN, ANILLO_RMAX, anillo, anilloIF, faseHG, G_ANILLOS, tapado, MH, sistemaDe, LAMBDAS, ATMOSFERAS, PESOS_RGB, aRGB, aRel, BLANCO_SOL, atmosfera, chapman, factorMultiple, tablaMultiple, psiMultiple, MS_NH, MS_NM, brilloCielo, lumRel, SUELO, longitudSolar, presionMarte, presionPluton, sueloLocal, luzEnSuelo, magnitudLimite, minnaertA, eSol, magnitudDeE, EdeMagnitud, iluminanciaCuerpo, decodificar,
    jdUTCdeFecha: f => f.getTime() / 86400000 + 2440587.5,
    fechaDeJdUTC: jd => new Date((jd - 2440587.5) * 86400000),
    tdbDeUtc: jd => jd + DELTA_TT_UTC / 86400 };
  api.banda = BANDAS.vis;
  if (typeof module !== "undefined" && module.exports) module.exports = api; else raiz.CieloNucleo = api;
})(typeof window !== "undefined" ? window : globalThis);
