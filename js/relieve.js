/* Relieve real por lugares (S6) para «El cielo visto desde otros cuerpos».
 *
 * Datos (generados por cielo_relieve.py):
 *   datos/lugares.js          índice window.CIELO_LUGARES = {lugares: [{id, clave, cuerpo, nombre, lat, lon, h0, MB}]}
 *   datos/lugares/<id>.js     window.CIELO_LUGAR[id] = {R, h0, anillos: [{L (km), n, h (int16, m o esc m), esc?, alb (uint8, %)}]}
 *   datos/globos/<clave>.js   window.CIELO_GLOBO[clave] = {R, ancho, h (int16, m; filas de norte a sur)}
 * Proyección azimutal equidistante centrada en el lugar; 4 anillos (8, 32, 128, 256 km de semiancho) o, con MDE local de
 * alta resolución (S8), 5 anillos (1, 4, 16, 64, 256 km); la textura tiene siempre 5 (con 4 se repite el primero).
 * Fuera de los lugares se construyen los mismos anillos a partir del globo de baja resolución.
 * Con el servidor local (cielo_servidor.py) se pueden preparar lugares nuevos desde la página.
 */
(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const CLAVE = { 301: "luna", 499: "marte", 199: "mercurio", 999: "pluton", 901: "caronte", 401: "fobos", 602: "encelado", 299: "venus" };
  // Fobos y Encélado: solo globo de alturas desde modelos de forma DSK de NAIF (cielo_formas.py), sin lugares preparados
  const SOLO_GLOBO = new Set(["fobos", "encelado"]);
  const sinGlobo = {};
  const NT = 512, NA = 5;   // 5 anillos; con 4 (lugares sin MDE de alta resolución, globo) se repite el primero
  const DEG = Math.PI / 180;
  const cargados = {};             // url → Promise
  const est = { servidor: false, srvInfo: null, clave: "", tex: null, version: 0, actual: null, construyendo: false };

  function script(url) {
    if (!cargados[url]) cargados[url] = new Promise((ok, mal) => {
      const s = document.createElement("script");
      s.src = url; s.onload = ok; s.onerror = () => { delete cargados[url]; mal(new Error("No se pudo cargar " + url)); };
      document.head.appendChild(s);
    });
    return cargados[url];
  }
  const b64 = (t, Tipo) => { const s = atob(t), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return new Tipo(u.buffer); };
  const lugares = () => ((window.CIELO_LUGARES && window.CIELO_LUGARES.lugares) || []);

  // distancia sobre la esfera (km)
  function dist(R, la1, lo1, la2, lo2) {
    const a = Math.sin((la2 - la1) * DEG / 2) ** 2 + Math.cos(la1 * DEG) * Math.cos(la2 * DEG) * Math.sin((lo2 - lo1) * DEG / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
  }
  // azimutal equidistante: (x este, y norte) km → lat, lon (grados)
  function aeqdInv(x, y, la0, lo0, R) {
    const rho = Math.hypot(x, y), c = rho / R, f0 = la0 * DEG;
    if (rho < 1e-9) return [la0, lo0];
    const lat = Math.asin(Math.max(-1, Math.min(1, Math.cos(c) * Math.sin(f0) + y * Math.sin(c) * Math.cos(f0) / rho)));
    const lon = lo0 * DEG + Math.atan2(x * Math.sin(c), rho * Math.cos(f0) * Math.cos(c) - y * Math.sin(f0) * Math.sin(c));
    return [lat / DEG, lon / DEG];
  }
  // azimutal equidistante directa: lat, lon → (x, y) km
  function aeqd(la, lo, la0, lo0, R) {
    const f = la * DEG, f0 = la0 * DEG, dl = (lo - lo0) * DEG;
    const cc = Math.sin(f0) * Math.sin(f) + Math.cos(f0) * Math.cos(f) * Math.cos(dl), c = Math.acos(Math.max(-1, Math.min(1, cc)));
    const k = c < 1e-12 ? 1 : c / Math.sin(c);
    return [R * k * Math.cos(f) * Math.sin(dl), R * k * (Math.cos(f0) * Math.sin(f) - Math.sin(f0) * Math.cos(f) * Math.cos(dl))];
  }

  // ---- textura de anillos: RGBA float, 512 × (5·512); r = altura (km, respecto al lugar), g = albedo relativo ----
  // alturas int16 en unidades de an.esc m (0,1 m en los anillos finos de los MDE de alta resolución; 1 m por defecto)
  function texturaDesdeLugar(d) {
    const A = new Float32Array(NT * NT * NA * 4);
    let hmax = -1e9;
    const an5 = d.anillos.length < NA ? [d.anillos[0]].concat(d.anillos) : d.anillos;
    an5.forEach((an, k) => {
      const h = b64(an.h, Int16Array), al = an.alb ? b64(an.alb, Uint8Array) : null, n = an.n, f = NT / n, esc = (an.esc || 1) / 1000;
      for (let i = 0; i < NT; i++) for (let j = 0; j < NT; j++) {
        // n < 512 (anillo interior de 256): bilineal en el origen
        const fi = Math.min(n - 1.0001, Math.max(0, (i + 0.5) / f - 0.5)), fj = Math.min(n - 1.0001, Math.max(0, (j + 0.5) / f - 0.5));
        const i0 = Math.floor(fi), j0 = Math.floor(fj), u = fi - i0, v = fj - j0;
        const q = (a) => (1 - u) * ((1 - v) * a[i0 * n + j0] + v * a[i0 * n + j0 + 1]) + u * ((1 - v) * a[(i0 + 1) * n + j0] + v * a[(i0 + 1) * n + j0 + 1]);
        const o = ((k * NT + i) * NT + j) * 4;
        A[o] = q(h) * esc; A[o + 1] = al ? q(al) / 100 : 1;
        if (A[o] > hmax) hmax = A[o];
      }
    });
    return { A, hmax, L: an5.map(a => a.L), h0: (d.h0 || 0) / 1000 };
  }
  /* radios (a, b, c): la vertical de la página es la normal del elipsoide triaxial, y las alturas del globo son radiales;
   * en cuerpos muy alargados (Fobos) ambas difieren varios grados. Se resta el plano tangente del elipsoide respecto a la
   * esfera en el observador, para que el terreno quede referido a la misma vertical que el cielo. */
  function texturaDesdeGlobo(g, la0, lo0, radios) {
    const h = g._h || (g._h = b64(g.h, Int16Array)), W = g.ancho, H = W / 2, R = g.R;
    const A = new Float32Array(NT * NT * NA * 4), Ls = [8, 8, 32, 128, 256];
    const muestra = (la, lo) => {
      const fi = Math.min(H - 1.0001, Math.max(0, (90 - la) / 180 * H - 0.5));
      let fj = ((lo + 180) / 360 * W - 0.5); fj = ((fj % W) + W) % W;
      const i0 = Math.floor(fi), j0 = Math.floor(fj), j1 = (j0 + 1) % W, u = fi - i0, v = fj - j0;
      return (1 - u) * ((1 - v) * h[i0 * W + j0] + v * h[i0 * W + j1]) + u * ((1 - v) * h[(i0 + 1) * W + j0] + v * h[(i0 + 1) * W + j1]);
    };
    const h0 = muestra(la0, lo0);
    let gx = 0, gy = 0;
    if (radios) {
      const re = (la, lo) => { const f = la * DEG, l = lo * DEG;
        return 1 / Math.hypot(Math.cos(f) * Math.cos(l) / radios[0], Math.cos(f) * Math.sin(l) / radios[1], Math.sin(f) / radios[2]); };
      const e = 0.5, px = aeqdInv(e, 0, la0, lo0, R), mx = aeqdInv(-e, 0, la0, lo0, R), py = aeqdInv(0, e, la0, lo0, R), my = aeqdInv(0, -e, la0, lo0, R);
      gx = (re(px[0], px[1]) - re(mx[0], mx[1])) / (2 * e); gy = (re(py[0], py[1]) - re(my[0], my[1])) / (2 * e);
    }
    let hmax = -1e9;
    Ls.forEach((L, k) => {
      if (k > 0 && L === Ls[k - 1]) { A.copyWithin(k * NT * NT * 4, (k - 1) * NT * NT * 4, k * NT * NT * 4); return; }
      for (let i = 0; i < NT; i++) {
        const y = L - (i + 0.5) / NT * 2 * L;
        for (let j = 0; j < NT; j++) {
          const x = (j + 0.5) / NT * 2 * L - L;
          const [la, lo] = aeqdInv(x, y, la0, lo0, R);
          const o = ((k * NT + i) * NT + j) * 4;
          // en cuerpos pequeños los anillos exteriores pasan del antípoda: más allá de ~70° de arco el suelo se hunde
          A[o] = Math.hypot(x, y) > 1.2 * R ? -2 * R : (muestra(la, lo) - h0) / 1000 - gx * x - gy * y; A[o + 1] = 1;
          if (A[o] > hmax) hmax = A[o];
        }
      }
    });
    return { A, hmax, L: Ls, h0: h0 / 1000 };
  }
  function ponerTextura(r, R, info) {
    if (est.tex) est.tex.dispose();
    const t = new THREE.DataTexture(r.A, NT, NT * NA, THREE.RGBAFormat, THREE.FloatType);
    t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true;
    est.tex = t; est.version++;
    est.actual = Object.assign({ R, L: r.L, hmax: r.hmax, A: r.A, h0: r.h0 || 0 }, info);
  }
  // altura (km) del terreno en (x este, y norte): misma interpolación bilineal que el sombreador (terMuestra)
  function alturaEn(x, y) {
    const a = est.actual; if (!a) return 0;
    const d = Math.max(Math.abs(x), Math.abs(y));
    let k = 0;
    for (let q = 0; q < NA - 1; q++) if (d > 0.97 * a.L[q]) k = q + 1;
    const L = a.L[k];
    const fx = Math.min(510.999, Math.max(0, (x + L) / (2 * L) * NT - 0.5)), fy = Math.min(510.999, Math.max(0, (L - y) / (2 * L) * NT - 0.5));
    const j0 = Math.floor(fx), i0 = Math.floor(fy), u = fx - j0, v = fy - i0;
    const h = (i, j) => a.A[((k * NT + i) * NT + j) * 4];
    return (1 - v) * ((1 - u) * h(i0, j0) + u * h(i0, j0 + 1)) + v * ((1 - u) * h(i0 + 1, j0) + u * h(i0 + 1, j0 + 1));
  }

  /* (20-dic) Suelo más allá del último anillo: mediana de las alturas en el borde (0,95 L) del anillo exterior, respecto a
   * la referencia del lugar. La página pone ahí el elipsoide del cuerpo, para que los rayos que salen del relieve sin
   * tocarlo encuentren suelo a la altura real del entorno (Maxwell, Olympus) y no cielo. */
  function sueloExterior(a) {
    if (a.hB !== undefined) return a.hB;
    const L = a.L[a.L.length - 1] * 0.95, v = [];
    for (let k = 0; k < 64; k++) { const t = 2 * Math.PI * k / 64; v.push(alturaEn(L * Math.cos(t), L * Math.sin(t))); }
    v.sort((x, y) => x - y);
    return (a.hB = v[32]);
  }
  /* (20-dic) Elevación (rad) del horizonte del relieve en el acimut az (rad, desde el norte hacia el este), para no
   * rotular lo que tapa el suelo. Tabla de 720 acimutes por posición del ojo; marcha logarítmica de 5 m al borde. */
  const hz = { clave: "", t: null };
  function horizonte(az) {
    const a = est.actual, o = est.ojo;
    if (!a || !o || o.clv !== a.clv) return -Math.PI / 2;
    const clave = a.clv + ":" + o.off[0].toFixed(4) + ":" + o.off[1].toFixed(4) + ":" + o.hObs.toFixed(5);
    if (hz.clave !== clave) {
      const n = 720, t = new Float32Array(n), Lm = a.L[a.L.length - 1] * 0.99, R = a.R;
      for (let k = 0; k < n; k++) {
        const th = 2 * Math.PI * k / n, ce = Math.sin(th), cn = Math.cos(th);
        let m = -Math.PI / 2;
        for (let s = 0.005; s < Lm; s *= 1.03) {
          const x = o.off[0] + s * ce, y = o.off[1] + s * cn;
          if (Math.max(Math.abs(x), Math.abs(y)) > Lm) break;
          const e = Math.atan2(alturaEn(x, y) - o.hObs - s * s / (2 * R), s);
          if (e > m) m = e;
        }
        t[k] = m;
      }
      hz.clave = clave; hz.t = t;
    }
    const n = hz.t.length, f = ((az / (2 * Math.PI)) % 1 + 1) % 1 * n, k = Math.floor(f) % n;
    return Math.max(hz.t[k], hz.t[(k + 1) % n]);
  }

  // ---- elección del modo para el observador actual ----
  /* Relieve procedimental (S7) en los cuerpos sólidos sin modelo de elevación global: suelo base plano (con la curvatura
   * del cuerpo) al que el sombreador añade cráteres, rocas y rugosidad fractal con los parámetros del cuerpo.
   * Titán: solo procedimental (no hay MDE global publicado en USGS; la iluminación sale de las tablas DISORT de la S4). */
  // sistemas propios (21-dic): todos los planetas rocosos y satélites, con parámetros genéricos; los gigantes no tienen suelo
  const claseMundo = id => { const c = window.CIELO_MUNDO && window.CIELO_CUERPOS.cuerpos.find(x => x.id === +id); return c ? c.clase : null; };
  const esGigante = id => GIGANTES.has(+id) || /^(jupiter|neptuno)$/.test(claseMundo(id) || "");
  const esProc = id => PROC.has(+id) || (!!claseMundo(id) && !esGigante(id));
  const PROC = new Set([401, 501, 502, 503, 504, 505, 601, 602, 606, 607, 608, 705, 801, 802]);
  const proc = { tex: null, A: null };
  function estadoProc(cfg, id, R) {
    if (!proc.tex) {
      proc.A = new Float32Array(NT * NT * NA * 4);
      for (let i = 1; i < proc.A.length; i += 4) proc.A[i] = 1;
      proc.tex = new THREE.DataTexture(proc.A, NT, NT * NA, THREE.RGBAFormat, THREE.FloatType);
      proc.tex.minFilter = proc.tex.magFilter = THREE.NearestFilter; proc.tex.needsUpdate = true;
    }
    if (est.clave !== "") { est.clave = ""; est.actual = null; }
    const hObs = cfg.h || 0.0017;
    return { tex: proc.tex, version: -1, R, L: [8, 8, 32, 128, 256], off: [0, 0], hObs, hmax: 1.5 - hObs, modo: "procedimental", nombre: "" };
  }
  function estado(cfg, idCuerpo, Rmedio, detalle, radios) {
    const clave = CLAVE[idCuerpo];
    if (cfg.modo !== "superficie" || ($("oRelieve") && !$("oRelieve").checked)) return null;
    if (!clave || sinGlobo[clave]) return detalle && esProc(idCuerpo) && Rmedio ? estadoProc(cfg, idCuerpo, Rmedio) : null;
    if (est.clave !== clave) { est.clave = clave; cambioCuerpo(clave); }
    const g = window.CIELO_GLOBO && window.CIELO_GLOBO[clave];
    const R = g ? g.R : null;
    // ¿lugar preparado a menos de 6 km?
    let L = null;
    for (const x of lugares()) if (x.clave === clave && (!R || dist(R, cfg.lat, cfg.lon, x.lat, x.lon) < 6)) { L = x; break; }
    const clv = L ? "L:" + L.id : "G:" + clave + ":" + cfg.lat.toFixed(3) + ":" + cfg.lon.toFixed(3);
    if (!est.actual || est.actual.clv !== clv) {
      if (!est.construyendo) {
        est.construyendo = true;
        (async () => {
          try {
            if (L) {
              await script("datos/lugares/" + L.id + ".js");
              const d = window.CIELO_LUGAR[L.id];
              ponerTextura(texturaDesdeLugar(d), d.R, { clv, modo: "lugar", nombre: L.nombre, lat: L.lat, lon: L.lon });
            } else if (g) {
              ponerTextura(texturaDesdeGlobo(g, cfg.lat, cfg.lon, radios), g.R, { clv, modo: "global", lat: cfg.lat, lon: cfg.lon, ancho: g.ancho });
            }
          } catch (e) { console.warn(e); }
          est.construyendo = false; mostrarAviso(); dibujarGlobo();
        })();
      }
      return null;
    }
    const a = est.actual;
    let off = [0, 0];
    if (a.modo === "lugar") off = aeqd(cfg.lat, cfg.lon, a.lat, a.lon, a.R);
    const hObs = alturaEn(off[0], off[1]) + (cfg.h || 0.0017);
    est.ojo = { clv: a.clv, off, hObs };
    return { tex: est.tex, version: est.version, R: a.R, L: a.L, off, hObs, hmax: a.hmax - hObs, modo: a.modo, nombre: a.nombre, h0: a.h0, hB: sueloExterior(a), ancho: a.ancho };
  }

  // ---- interfaz: lista de lugares, globo y preparación de lugares nuevos ----
  function cambioCuerpo(clave) {
    llenarLista();
    script("datos/globos/" + clave + ".js").then(() => { prepGlobo(); dibujarGlobo(); }).catch(() => { sinGlobo[clave] = true; dibujarGlobo(); });
  }
  function llenarLista() {
    const s = $("lugarRelieve"); if (!s) return;
    const id = +(window.CIELO_ESTADO && window.CIELO_ESTADO.cfg.cuerpo), clave = CLAVE[id];
    s.innerHTML = "";
    const o0 = document.createElement("option"); o0.value = ""; o0.textContent = "(punto libre)";
    s.appendChild(o0);
    // puntos guardados por el usuario (cualquier cuerpo, en el almacenamiento local del navegador)
    misPuntos().forEach((x, k) => { if (x.cuerpo !== id) return;
      const o = document.createElement("option"); o.value = "p:" + k;
      o.textContent = `★ ${x.nombre} (${x.lat.toFixed(1).replace(".", ",")}°, ${x.lon.toFixed(1).replace(".", ",")}°)`; s.appendChild(o); });
    for (const x of lugares()) if (x.clave === clave) {
      const o = document.createElement("option"); o.value = x.id;
      o.textContent = `${x.nombre} (${x.lat.toFixed(1).replace(".", ",")}°, ${x.lon.toFixed(1).replace(".", ",")}°)` +
        (x.fuentes && x.fuentes.alta ? " · MDE de alta resolución" : "");
      s.appendChild(o);
    }
    s.disabled = s.options.length < 2;
    marcarLista();
  }
  const CLAVE_PUNTOS = "cielo.misPuntos";
  function misPuntos() { try { return JSON.parse(localStorage.getItem(CLAVE_PUNTOS) || "[]"); } catch (e) { return []; } }
  function guardarPunto() {
    const cfg = window.CIELO_ESTADO.cfg, L = misPuntos();
    const nombre = ($("nombreLugar") && $("nombreLugar").value.trim()) || `Punto ${(+cfg.lat).toFixed(1).replace(".", ",")}°, ${(+cfg.lon).toFixed(1).replace(".", ",")}°`;
    L.push({ cuerpo: +cfg.cuerpo, nombre, lat: +cfg.lat, lon: +cfg.lon });
    localStorage.setItem(CLAVE_PUNTOS, JSON.stringify(L));
    llenarLista(); $("lugarRelieve").value = "p:" + (L.length - 1); botonQuitar(); dibujarGlobo();
  }
  function quitarPunto() {
    const v = $("lugarRelieve").value; if (!v.startsWith("p:")) return;
    const L = misPuntos(); L.splice(+v.slice(2), 1); localStorage.setItem(CLAVE_PUNTOS, JSON.stringify(L));
    llenarLista(); botonQuitar(); dibujarGlobo();
  }
  function botonQuitar() { const b = $("quitarPunto"); if (b) b.style.display = $("lugarRelieve").value.startsWith("p:") ? "" : "none"; }
  function marcarLista() {
    const s = $("lugarRelieve"); if (!s) return;
    const a = est.actual;
    if (s.value.startsWith("p:")) { const x = misPuntos()[+s.value.slice(2)], cfg = window.CIELO_ESTADO.cfg;
      if (x && Math.abs(x.lat - cfg.lat) < 1e-3 && Math.abs(x.lon - cfg.lon) < 1e-3) return; }
    s.value = a && a.modo === "lugar" ? a.clv.slice(2) : "";
    botonQuitar();
  }
  function irA(lat, lon) {
    const m = $("modo");
    if (m.value !== "superficie") { m.value = "superficie"; m.dispatchEvent(new Event("change")); }
    $("lat").value = String(+lat.toFixed(4)).replace(".", ",");
    $("lon").value = String(+lon.toFixed(4)).replace(".", ",");
    $("lat").dispatchEvent(new Event("change"));
    $("lon").dispatchEvent(new Event("change"));
  }
  function mostrarAviso() {
    const av = $("avisoLugar"), bt = $("prepLugar"); if (!av) return;
    const a = est.actual, cfg = window.CIELO_ESTADO && window.CIELO_ESTADO.cfg;
    const clave = cfg && CLAVE[+cfg.cuerpo];
    let t = "";
    if (!clave && window.CIELO_MUNDO) t = "Relieve procedimental (cráteres, rocas y rugosidad con parámetros genéricos): requiere «Relieve real del suelo» y un nivel de detalle distinto de «Sin detalle».";
    else if (!clave) t = PROC.has(+cfg.cuerpo) ? "Sin modelo de elevación de este cuerpo: relieve procedimental (cráteres, rocas y rugosidad con " +
      "parámetros del cuerpo; no reproduce el terreno real del punto). Relieve real disponible para la Luna, Marte, Mercurio, Plutón, Caronte, Fobos, Encélado y Venus."
      : "Relieve real disponible para la Luna, Marte, Mercurio, Plutón, Caronte, Fobos, Encélado y Venus.";
    else if (cfg.modo !== "superficie") t = "El relieve se dibuja con el observador en la superficie.";
    else if (a && a.modo === "lugar") t = a.L[0] < a.L[1]
      ? `Relieve de ${a.nombre}: MDE local de alta resolución (anillos de 3,9 m hasta 1 km, 15,6 m hasta 4 km, 62 m hasta 16 km) y MDE global hasta 256 km.`
      : `Relieve de ${a.nombre}: MDE a resolución completa hasta 256 km (anillos de 62 m a 1 km).`;
    else if (a && a.modo === "global") t = "Fuera de los lugares preparados: relieve del MDE global reducido (resolución mínima, ~" +
      Math.round(2 * Math.PI * a.R / 1024) + " km por píxel); solo se aprecian las grandes formas.";
    if (t && clave && cfg.modo === "superficie" && !(a && a.modo === "lugar") && !est.servidor)
      t += window.CIELO_LOCAL === false ? " En la versión web solo están los lugares ya preparados."
        : " Para preparar este punto a resolución completa, abra la página con «El cielo visto desde otros cuerpos: relieve y servidor local».";
    else if (clave && !(window.CIELO_GLOBO && window.CIELO_GLOBO[clave]) && !sinGlobo[clave] && !est.construyendo) { /* globo cargándose */ }
    else if (clave && sinGlobo[clave]) t = "Sin datos de relieve de este cuerpo: ejecute el exportador con la parte «relieve».";
    av.textContent = t;
    if (bt) {
      const ver = est.servidor && clave && !SOLO_GLOBO.has(clave) && est.srvInfo && est.srvInfo.cuerpos && est.srvInfo.cuerpos[clave] &&
        cfg.modo === "superficie" && !(a && a.modo === "lugar");
      bt.style.display = ver ? "" : "none";
      if (ver && est.srvInfo) bt.textContent = `Preparar el relieve de este punto (≈${est.srvInfo.cuerpos[clave].MB} MB, 1-3 min)`;
    }
    marcarLista();
  }
  async function preparar() {
    const cfg = window.CIELO_ESTADO.cfg, clave = CLAVE[+cfg.cuerpo], bt = $("prepLugar"), av = $("avisoLugar");
    const nombre = ($("nombreLugar") && $("nombreLugar").value.trim()) || "";
    bt.disabled = true;
    try {
      const r = await fetch("/api/lugar", { method: "POST", body: JSON.stringify({ clave, lat: cfg.lat, lon: cfg.lon, nombre }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || r.status);
      for (;;) {
        await new Promise(ok => setTimeout(ok, 2000));
        const e = await (await fetch("/api/estado")).json();
        av.textContent = `${e.tarea.mensajes.slice(-1)[0] || ""} (${e.tarea.s} s)`;
        if (e.tarea.estado === "error") throw new Error(e.tarea.error);
        if (e.tarea.estado === "hecho") break;
      }
      delete cargados["datos/lugares.js"];
      await script("datos/lugares.js?v=" + Date.now());
      est.actual = null; llenarLista(); dibujarGlobo();
    } catch (e) { av.textContent = "No se pudo preparar el lugar: " + e.message; }
    bt.disabled = false;
  }

  // ---- globo: proyección ortográfica con sombreado del MDE global y la textura del cuerpo ----
  const G = { lat: 0, lon: 0, img: null, col: null, W: 0 };
  function prepGlobo() {
    const id = +window.CIELO_ESTADO.cfg.cuerpo;
    G.col = null; G.id = id;
    const T = window.CIELO_TEXTURAS && window.CIELO_TEXTURAS.cuerpos && window.CIELO_TEXTURAS.cuerpos[id];
    if (T) {
      const im = new Image();
      im.onload = () => {
        // (20-dic) color a la resolución de la textura (hasta 2048 × 1024; antes 512 × 256)
        const cw = Math.min(2048, im.naturalWidth || 512), ch = cw / 2;
        const c = document.createElement("canvas"); c.width = cw; c.height = ch;
        const x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(im, 0, 0, cw, ch);
        if (G.id === id) { G.col = x.getImageData(0, 0, cw, ch).data; G.cw = cw; G.ch = ch; dibujarGlobo(); }
      };
      im.src = T.url;
    }
    const cfg = window.CIELO_ESTADO.cfg; G.lat = cfg.lat; G.lon = cfg.lon;
  }
  function dibujarGlobo() {
    const cv = $("globo"); if (!cv || !cv.offsetParent) return;
    const ctx = cv.getContext("2d"), N = cv.width, r0 = (N / 2 - 14) * (G.z || 1);
    const g = est.clave && window.CIELO_GLOBO && window.CIELO_GLOBO[est.clave];
    ctx.clearRect(0, 0, N, N);
    const idC = +window.CIELO_ESTADO.cfg.cuerpo;
    if (G.id !== idC) prepGlobo();
    // sin globo de alturas: esfera lisa (con la textura del cuerpo si la hay)
    const h = g ? (g._h || (g._h = b64(g.h, Int16Array))) : null, W = g ? g.ancho : 2, H = W / 2;
    // zonas de visibilidad del Sol o del planeta (CIELO_ZONAS, cielo.js)
    let que = $("zonasGlobo") ? $("zonasGlobo").value : "no";
    let Z = que !== "no" && window.CIELO_ZONAS ? window.CIELO_ZONAS(idC, que) : null;
    if (!Z && que === "planeta" && window.CIELO_ZONAS) { Z = window.CIELO_ZONAS(idC, "sol"); que = Z ? "sol" : que; }
    leyendaZonas(Z, que);
    const im = ctx.createImageData(N, N), z = im.data;
    const f0 = G.lat * DEG, l0 = G.lon * DEG, sf0 = Math.sin(f0), cf0 = Math.cos(f0);
    const esc = g ? 2 * Math.PI * g.R * 1000 / W : 1;    // m por píxel del globo
    const Hm = (i, j) => h[Math.max(0, Math.min(H - 1, i)) * W + ((j % W) + W) % W];
    // (20-dic) interpolación bilineal de alturas y color: con el zoom ya no se ven los píxeles del globo como bloques
    const Hb = (fi, fj) => {
      const i0 = Math.floor(fi), j0 = Math.floor(fj), u = fi - i0, v = fj - j0;
      return (1 - u) * ((1 - v) * Hm(i0, j0) + v * Hm(i0, j0 + 1)) + u * ((1 - v) * Hm(i0 + 1, j0) + v * Hm(i0 + 1, j0 + 1));
    };
    const CW = G.cw || 512, CH = G.ch || 256;
    const Cb = (fi, fj, k) => {
      fi = Math.max(0, Math.min(CH - 1.0001, fi));
      const i0 = Math.floor(fi), j0 = Math.floor(fj), u = fi - i0, v = fj - j0, i1 = Math.min(CH - 1, i0 + 1);
      const a = ((j0 % CW) + CW) % CW, b = (a + 1) % CW, q = (i, j) => G.col[(i * CW + j) * 4 + k];
      return (1 - u) * ((1 - v) * q(i0, a) + v * q(i0, b)) + u * ((1 - v) * q(i1, a) + v * q(i1, b));
    };
    for (let py = 0; py < N; py++) for (let px = 0; px < N; px++) {
      const x = (px - N / 2) / r0, y = (N / 2 - py) / r0, rr = x * x + y * y;
      if (rr > 1) continue;
      const zc = Math.sqrt(1 - rr);
      const lat = Math.asin(zc * sf0 + y * cf0), lon = l0 + Math.atan2(x, zc * cf0 - y * sf0);
      const fi = (90 - lat / DEG) / 180 * H - 0.5, fj = ((lon / DEG + 180) / 360) * W - 0.5;
      // sombreado: iluminación desde el noroeste, relieve exagerado ×8
      let sh = 1;
      if (h) {
        const dzx = (Hb(fi, fj + 0.5) - Hb(fi, fj - 0.5)) / (esc * Math.max(Math.cos(lat), 0.05)), dzy = (Hb(fi - 0.5, fj) - Hb(fi + 0.5, fj)) / esc;
        sh = Math.max(0.15, Math.min(1.6, 0.75 + 8 * (-0.7 * dzx + 0.7 * dzy)));
      }
      let c = [150, 150, 150];
      if (G.col) {
        const ci = (90 - lat / DEG) / 180 * CH - 0.5, cj = ((lon / DEG + 180) / 360) * CW - 0.5;
        c = [Cb(ci, cj, 0), Cb(ci, cj, 1), Cb(ci, cj, 2)];
      }
      if (Z) {
        const zi = Math.min(Z.nLa - 1, Math.floor((90 - lat / DEG) / 2)), zj = ((Math.floor((lon / DEG + 180) / 2) % Z.nLo) + Z.nLo) % Z.nLo;
        const q = Z.cod[zi * Z.nLo + zj];
        if (q === 1) c = [0.55 * c[0] + 0.45 * 255, 0.55 * c[1] + 0.45 * 207, 0.55 * c[2] + 0.45 * 107];      // siempre: acento
        else if (q === 2) c = [0.3 * c[0] + 0.7 * 26, 0.3 * c[1] + 0.7 * 33, 0.3 * c[2] + 0.7 * 64];          // nunca: oscuro
      }
      const limbo = 0.55 + 0.45 * zc, o = (py * N + px) * 4;
      z[o] = Math.min(255, c[0] * sh * limbo); z[o + 1] = Math.min(255, c[1] * sh * limbo); z[o + 2] = Math.min(255, c[2] * sh * limbo); z[o + 3] = 255;
    }
    ctx.putImageData(im, 0, 0);
    // (20-dic) rótulos y marcas con tamaño constante en pantalla (el lienzo ampliado tiene más píxeles que su caja) y algo
    // mayores con el globo ampliado
    const cw = cv.getBoundingClientRect().width || N, gr = cv.closest(".grande") ? 1.35 : 1, fs = N / cw * gr;
    const F = px => Math.round(px * fs) + "px Inter, system-ui";
    const proy = (la, lo) => {
      const f = la * DEG, dl = lo * DEG - l0, cz = sf0 * Math.sin(f) + cf0 * Math.cos(f) * Math.cos(dl);
      if (cz < 0) return null;
      const q = [N / 2 + r0 * Math.cos(f) * Math.sin(dl), N / 2 - r0 * (cf0 * Math.sin(f) - sf0 * Math.cos(f) * Math.cos(dl))];
      return q[0] < -20 || q[0] > N + 20 || q[1] < -20 || q[1] > N + 20 ? null : q;     // fuera del lienzo (globo ampliado con zoom)
    };
    ctx.font = F(11); ctx.textBaseline = "middle";
    // ecuador (trazo discontinuo), meridiano 0 (punteado) y polos
    const linea = (pts, guion) => {
      ctx.setLineDash(guion); ctx.beginPath(); let prim = true;
      for (const [la, lo] of pts) { const q = proy(la, lo); if (!q) { prim = true; continue; } if (prim) ctx.moveTo(q[0], q[1]); else ctx.lineTo(q[0], q[1]); prim = false; }
      ctx.stroke(); ctx.setLineDash([]);
    };
    ctx.strokeStyle = "rgba(232,235,245,0.75)"; ctx.lineWidth = 1.2;
    linea(Array.from({ length: 181 }, (_, k) => [0, -180 + 2 * k]), [5, 4]);
    ctx.strokeStyle = "rgba(232,235,245,0.4)"; ctx.lineWidth = 1;
    linea(Array.from({ length: 91 }, (_, k) => [-90 + 2 * k, 0]), [2, 3]);
    for (const [la, t] of [[90, "N"], [-90, "S"]]) {
      const q = proy(la, 0); if (!q) continue;
      ctx.fillStyle = "#e8ebf5"; ctx.beginPath(); ctx.arc(q[0], q[1], 2.5 * fs, 0, 2 * Math.PI); ctx.fill();
      ctx.font = "600 " + F(12); ctx.fillText(t, q[0] + 5 * fs, q[1] + (la > 0 ? -7 : 7) * fs); ctx.font = F(11);
    }
    G.marcas = [];
    for (const x of lugares()) if (x.clave === est.clave) {
      const p = proy(x.lat, x.lon); if (!p) continue;
      G.marcas.push({ p, x });
      ctx.fillStyle = "#ffcf6b"; ctx.beginPath(); ctx.arc(p[0], p[1], 3.5 * fs, 0, 2 * Math.PI); ctx.fill();
      // lugares con MDE local de alta resolución (S8): anillo adicional
      if (x.fuentes && x.fuentes.alta) { ctx.strokeStyle = "#ffcf6b"; ctx.lineWidth = 1.5 * fs; ctx.beginPath(); ctx.arc(p[0], p[1], 6.5 * fs, 0, 2 * Math.PI); ctx.stroke(); }
      ctx.fillStyle = "#e8ebf5"; ctx.fillText(x.nombre.split(" (")[0], p[0] + 6 * fs, p[1]);
    }
    // accidentes mayores de la nomenclatura (opcionales desde el 20-dic: los 25 de mayor diámetro visibles, 80 con el
    // globo ampliado, sin solaparse con otros rótulos)
    // cajas ocupadas por los rótulos de los lugares (anchura medida del texto)
    const caja = (q, t, dx) => [q[0] - 3 * fs, q[1] - 8 * fs, q[0] + dx + ctx.measureText(t).width + 4 * fs, q[1] + 8 * fs];
    const ocup = G.marcas.map(m => caja(m.p, m.x.nombre.split(" (")[0], 6 * fs));
    const choca = c => ocup.some(o => c[0] < o[2] && c[2] > o[0] && c[1] < o[3] && c[3] > o[1]);
    let nRot = 0;
    const nMax = $("oNombresGlobo") && $("oNombresGlobo").checked ? (N > 400 ? 80 : 25) : 0;   // solo cuentan los que caen en el lienzo
    for (const e of ((window.CIELO_NOMBRES || {})[idC] || [])) {
      if (nRot >= nMax) break;
      const q = proy(e[1], e[2]); if (!q) continue;
      ctx.font = F(10);
      const cj = caja(q, e[5] || e[0], 4 * fs); if (choca(cj)) continue;
      ocup.push(cj); nRot++;
      ctx.fillStyle = "rgba(232,235,245,0.75)"; ctx.beginPath(); ctx.arc(q[0], q[1], 1.6 * fs, 0, 2 * Math.PI); ctx.fill(); ctx.fillStyle = "rgba(232,235,245,0.8)"; ctx.fillText(e[5] || e[0], q[0] + 4 * fs, q[1]);
    }
    ctx.font = F(11);
    for (const x of misPuntos()) if (x.cuerpo === idC) {
      const q = proy(x.lat, x.lon); if (!q) continue;
      ctx.strokeStyle = "#9aa3c0"; ctx.lineWidth = 1.5 * fs; ctx.beginPath(); ctx.arc(q[0], q[1], 4.5 * fs, 0, 2 * Math.PI); ctx.stroke();
      ctx.fillStyle = "#9aa3c0"; ctx.fillText(x.nombre, q[0] + 7 * fs, q[1]);
      G.marcas.push({ p: q, x });
    }
    const b = est.buscado && est.buscado.cuerpo === +window.CIELO_ESTADO.cfg.cuerpo ? proy(est.buscado.lat, est.buscado.lon) : null;
    if (b) { ctx.fillStyle = "#e8ebf5"; ctx.fillText(est.buscado.nombre, b[0] + 10 * fs, b[1] - 10 * fs); }
    const cfg = window.CIELO_ESTADO.cfg;
    const p = cfg.modo === "superficie" ? proy(cfg.lat, cfg.lon) : null;
    if (p) { ctx.strokeStyle = "#ffcf6b"; ctx.lineWidth = 2 * fs; ctx.beginPath(); ctx.arc(p[0], p[1], 7 * fs, 0, 2 * Math.PI); ctx.stroke(); }
  }
  function leyendaZonas(Z, que) {
    const e = $("leyendaZonas"); if (!e) return;
    if (!Z) { e.textContent = que === "no" ? "" : "Sin zonas que mostrar para este cuerpo."; return; }
    const f = jd => new Date((jd - 2440587.5) * 864e5).toISOString().slice(0, 10).split("-").reverse().join("-");
    const quien = que === "sol" ? "el Sol" : Z.comp;
    e.textContent = `Amarillo: ${quien} siempre por encima del horizonte (al menos parte del disco); azul oscuro: nunca; ` +
      `sin color: a veces. Del ${f(Z.jd0)} al ${f(Z.jd1)} (ventana de efemérides), superficie esférica sin relieve. ` +
      `Línea discontinua: ecuador; punteada: meridiano 0.`;
  }
  function iniciarGlobo() {
    const cv = $("globo"); if (!cv) return;
    let arr = null, movido = false;
    cv.addEventListener("pointerdown", e => { arr = [e.clientX, e.clientY, G.lat, G.lon]; movido = false; cv.setPointerCapture(e.pointerId); });
    cv.addEventListener("pointermove", e => {
      if (!arr) return;
      const dx = e.clientX - arr[0], dy = e.clientY - arr[1];
      if (Math.abs(dx) + Math.abs(dy) > 3) movido = true;
      const k = 0.5 * 300 / cv.getBoundingClientRect().width / (G.z || 1);      // ° por píxel de pantalla
      G.lon = arr[3] - dx * k; G.lat = Math.max(-90, Math.min(90, arr[2] + dy * k));
      dibujarGlobo();
    });
    cv.addEventListener("pointerup", e => {
      const a = arr; arr = null;
      if (movido || !a) return;
      const rc = cv.getBoundingClientRect(), N = cv.width, r0 = (N / 2 - 14) * (G.z || 1);
      const px = (e.clientX - rc.left) * N / rc.width, py = (e.clientY - rc.top) * N / rc.height;
      const m = (G.marcas || []).find(m => Math.hypot(m.p[0] - px, m.p[1] - py) < 9 * N / rc.width);
      if (m) return irA(m.x.lat, m.x.lon);
      const x = (px - N / 2) / r0, y = (N / 2 - py) / r0, rr = x * x + y * y;
      if (rr > 1) return;
      const zc = Math.sqrt(1 - rr), f0 = G.lat * DEG;
      const lat = Math.asin(zc * Math.sin(f0) + y * Math.cos(f0)) / DEG;
      let lon = G.lon + Math.atan2(x, zc * Math.cos(f0) - y * Math.sin(f0)) / DEG;
      lon = ((lon + 180) % 360 + 360) % 360 - 180;
      irA(lat, lon);
    });
    const d = cv.closest("details"); if (d) d.addEventListener("toggle", () => { prepGlobo(); dibujarGlobo(); });
    if ($("oNombresGlobo")) $("oNombresGlobo").addEventListener("change", dibujarGlobo);
    // globo ampliado (20-dic): la caja pasa a ocupar la ventana y el lienzo se dibuja con más píxeles
    const caja = $("cajaGlobo"), bA = $("ampliarGlobo");
    // la casilla de nombres y el buscador de accidentes pasan a la barra del globo ampliado y vuelven a su sitio al reducir
    const barra = $("barraGlobo"), mover = ["chkNombresGlobo", "filtroBuscar"].map(id => $(id)).filter(Boolean)
      .map(e => ({ e, padre: e.parentNode, sig: e.nextSibling }));
    const zoom = f => { G.z = Math.max(1, Math.min(8, (G.z || 1) * f)); if ($("zoomGlobo")) $("zoomGlobo").textContent = "×" + (Math.round(G.z * 10) / 10).toString().replace(".", ","); dibujarGlobo(); };
    const ampliar = si => {
      if (!caja) return;
      caja.classList.toggle("grande", si);
      if (barra) { barra.hidden = !si; for (const m of mover) if (si) barra.appendChild(m.e); else m.padre.insertBefore(m.e, m.sig); }
      if (!si) { G.z = 1; zoom(1); }
      const n = si ? Math.max(300, Math.min(900, Math.round(Math.min(innerHeight * 0.88, innerWidth * 0.92) * Math.min(devicePixelRatio || 1, 1.5)))) : 300;
      cv.width = cv.height = n;
      bA.textContent = si ? "Reducir el globo" : "Ampliar el globo";
      dibujarGlobo();
    };
    if (bA) bA.addEventListener("click", () => ampliar(!caja.classList.contains("grande")));
    if ($("masGlobo")) $("masGlobo").addEventListener("click", () => zoom(1.5));
    if ($("menosGlobo")) $("menosGlobo").addEventListener("click", () => zoom(1 / 1.5));
    // rueda del ratón: zoom solo con el globo ampliado (en el panel la rueda desplaza la página)
    cv.addEventListener("wheel", e => { if (!caja || !caja.classList.contains("grande")) return; e.preventDefault(); zoom(e.deltaY < 0 ? 1.25 : 1 / 1.25); }, { passive: false });
    addEventListener("keydown", e => { if (e.key === "Escape" && caja && caja.classList.contains("grande")) ampliar(false); });
  }
  /* Buscador de nombres (S7): lista de accidentes del cuerpo (datos/nombres.js); al elegir uno, el observador se sitúa
   * en su centro, el globo se centra en él y lo rotula. */
  let mapaNombres = new Map();
  function llenarNombres() {
    const dl = $("listaNombres"), inp = $("buscarNombre"); if (!dl || !inp) return;
    const id = +window.CIELO_ESTADO.cfg.cuerpo, L = (window.CIELO_NOMBRES || {})[id] || [];
    mapaNombres = new Map(); dl.textContent = ""; inp.value = "";
    inp.placeholder = L.length ? "nombre de la IAU o del aterrizaje (" + L.length + ")" : "sin nombres para este cuerpo";
    inp.disabled = !L.length;
    const fr = document.createDocumentFragment();
    for (const e of L) {
      const det = e[4] + (e[3] ? ", " + String(Math.round(e[3])).replace(".", ",") + " km" : "");
      const textos = [e[0] + " · " + det];
      if (e[5]) textos.push(e[5] + " (" + e[0] + ") · " + det);
      for (const t of textos) { mapaNombres.set(t, e); const o = document.createElement("option"); o.value = t; fr.appendChild(o); }
    }
    dl.appendChild(fr);
  }
  function elegirNombre() {
    const e = mapaNombres.get($("buscarNombre").value); if (!e) return;
    est.buscado = { cuerpo: +window.CIELO_ESTADO.cfg.cuerpo, nombre: e[0], lat: e[1], lon: e[2] };
    G.lat = e[1]; G.lon = e[2];
    irA(e[1], e[2]);
  }
  // los gigantes gaseosos no tienen suelo: sin sección de relieve (19-dic)
  const GIGANTES = new Set([599, 699, 799, 899]);
  function seccionRelieve() {
    const d = $("plegRelieve"); if (!d) return;
    const gig = esGigante(window.CIELO_ESTADO.cfg.cuerpo);
    d.hidden = gig;
    if (gig && $("oRelieve") && $("oRelieve").checked) { $("oRelieve").checked = false; $("oRelieve").dispatchEvent(new Event("change", { bubbles: true })); }
  }
  function iniciar() {
    setTimeout(seccionRelieve, 0);
    iniciarGlobo();
    if ($("buscarNombre")) { $("buscarNombre").addEventListener("change", elegirNombre); llenarNombres(); }
    const s = $("lugarRelieve");
    if (s) s.addEventListener("change", () => {
      if (s.value.startsWith("p:")) { const x = misPuntos()[+s.value.slice(2)]; botonQuitar(); if (x) irA(x.lat, x.lon); return; }
      const x = lugares().find(l => l.id === s.value); botonQuitar(); if (x) irA(x.lat, x.lon); });
    if ($("guardarPunto")) $("guardarPunto").addEventListener("click", guardarPunto);
    if ($("quitarPunto")) $("quitarPunto").addEventListener("click", quitarPunto);
    ["cuerpo", "modo", "lat", "lon"].forEach(id => $(id) && $(id).addEventListener("change", () => setTimeout(() => {
      if (id === "cuerpo") { est.clave = ""; est.actual = null; est.buscado = null; llenarNombres(); seccionRelieve(); }
      llenarLista(); mostrarAviso(); dibujarGlobo();
    }, 0)));
    if ($("oRelieve")) $("oRelieve").addEventListener("change", mostrarAviso);
    if ($("zonasGlobo")) $("zonasGlobo").addEventListener("change", dibujarGlobo);
    if ($("prepLugar")) $("prepLugar").addEventListener("click", preparar);
    if (location.protocol.startsWith("http")) {
      fetch("/api/estado").then(r => r.ok ? r.json() : null).then(j => { if (j && j.servidor) { est.servidor = true; est.srvInfo = j; mostrarAviso(); } }).catch(() => {});
    }
    llenarLista(); mostrarAviso();
  }
  window.CIELO_RELIEVE = { estado, iniciar, dibujarGlobo, horizonte, _est: est };
})();
// arranque: después de cielo.js (que crea window.CIELO_ESTADO)
(function arrancar() {
  if (window.CIELO_ESTADO && document.getElementById("lat")) window.CIELO_RELIEVE.iniciar();
  else setTimeout(arrancar, 100);
})();
