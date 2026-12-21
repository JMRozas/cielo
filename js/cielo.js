/* «El cielo visto desde otros cuerpos» — dibujo con Three.js r147 (S1: geometría, cuerpos con fase,
 * estrellas, exposición y panel numérico). Unidades físicas: luminancia en cd/m², iluminancia en lx. */
(function () {
  "use strict";
  const N = window.CieloNucleo, DEG = N.DEG;
  const $ = id => document.getElementById(id);
  const NB = 16;                     // cuerpos trazados por rayos a la vez
  const SIGMA = 0.65;                // desviación típica de la PSF de las fuentes puntuales (píxeles)
  const LIMBO_SOL = 0.6;             // oscurecimiento hacia el limbo lineal (banda V)
  const T_SOL = 5772;

  if (!window.CIELO_CUERPOS || !window.CIELO_EFEM) {
    document.body.innerHTML = '<p style="color:#ddd;padding:2em">Faltan los datos (datos\\cuerpos.js y datos\\efemerides.js). ' +
      'Ejecute antes «cielo_exportar.py».</p>';
    return;
  }
  const S = new N.Sistema(window.CIELO_CUERPOS, window.CIELO_EFEM);
  /* (21-dic) Sistema propio (js/mundo.js): null en el Sistema Solar. La estrella principal es el id 10; las demás estrellas
   * tienen tipo «estrella» e ids 11, 12…; los planetas y satélites, ids ≥ 2000, que no coinciden con ningún código NAIF, de modo que
   * los casos particulares de los cuerpos reales no se aplican. */
  const MUNDO = window.CIELO_MUNDO || null;
  const esEstrella = c => c.id === 10 || c.tipo === "estrella";
  const NOM_SOL = S.cuerpo(10).nombre;

  // ---------------- formato ----------------
  const ESP = " ";
  function fmt(x, dec = 1) {
    if (!isFinite(x)) return "—";
    const s = Math.abs(x).toFixed(dec).split(".");
    s[0] = s[0].replace(/\B(?=(\d{3})+(?!\d))/g, ESP);
    return (x < 0 ? "−" : "") + s.join(",");
  }
  const fmtDist = km => km < 2e6 ? fmt(km, km < 100 ? 2 : 0) + " km" : fmt(km / N.UA, 4) + " ua";
  function fmtAng(rad) {
    const g = rad / DEG;
    if (g >= 1) return fmt(g, 2) + "°";
    if (g * 60 >= 1) return fmt(g * 60, 2) + "′";
    return fmt(g * 3600, 2) + "″";
  }

  // ---------------- color ----------------
  function colorTemperatura(T) {
    T = Math.max(1667, Math.min(25000, T));
    const x = T <= 4000 ? -0.2661239e9 / T ** 3 - 0.2343589e6 / T ** 2 + 0.8776956e3 / T + 0.179910
                        : -3.0258469e9 / T ** 3 + 2.1070379e6 / T ** 2 + 0.2226347e3 / T + 0.240390;
    const y = T <= 2222 ? -1.1063814 * x ** 3 - 1.34811020 * x ** 2 + 2.18555832 * x - 0.20219683
            : T <= 4000 ? -0.9549476 * x ** 3 - 1.37418593 * x ** 2 + 2.09137015 * x - 0.16748867
                        : 3.0817580 * x ** 3 - 5.87338670 * x ** 2 + 3.75112997 * x - 0.37001483;
    const X = x / y, Z = (1 - x - y) / y;
    return normLum([3.2406 * X - 1.5372 - 0.4986 * Z, -0.9689 * X + 1.8758 + 0.0415 * Z, 0.0557 * X - 0.2040 + 1.0570 * Z]);
  }
  function normLum(c) {
    c = c.map(v => Math.max(0, v));
    const Y = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    return c.map(v => v / Y);
  }
  const tempDeBV = bv => 4600 * (1 / (0.92 * bv + 1.7) + 1 / (0.92 * bv + 0.62));
  const COLOR_SOL_VIS = colorTemperatura(MUNDO ? MUNDO.T : T_SOL);
  let COLOR_SOL = COLOR_SOL_VIS;
  // color de la luz de una estrella de temperatura T relativo al de la luz solar, y tinte que da a un cuerpo de color c
  const tinteDe = T => { const a = colorTemperatura(T), b = colorTemperatura(T_SOL); return normLum(a.map((v, k) => v / b[k])); };
  const TINTE = MUNDO ? tinteDe(MUNDO.T) : null;
  // Color normalizado de un cuerpo: en el infrarrojo, gris (el factor de albedo de la banda va aparte)
  const colorPropio = c => N.banda && N.banda.ir ? [1, 1, 1] : normLum(c);                    // con luz solar
  const colorCuerpo = c => TINTE && !(N.banda && N.banda.ir) ? normLum(normLum(c).map((v, k) => v * TINTE[k])) : colorPropio(c);   // con la luz de la estrella
  const colorEstrella = c => N.banda && N.banda.ir ? [1, 1, 1] : c.id === 10 ? COLOR_SOL : colorTemperatura(c.T);
  const eEstrella = (c, d) => c.id === 10 ? N.eSol(d) : c.E1 * (N.UA / d) ** 2;               // iluminancia a la distancia d (km)
  const fIR = id => N.factorIR(N.ALB_IR, id);
  const esIR = () => !!(N.banda && N.banda.ir);
  const mlimOn = () => st.mlim && !esIR();

  // ---------------- estado ----------------
  const st = {
    nivelDet: 0,                   // S7: nivel de detalle cercano del suelo (0 sin, 1 solo sombreado, 3 completo; el 2 se quitó el 20-dic)
    cfg: { cuerpo: 501, modo: "superficie", lat: 0, lon: 30, h: 0.0017 },
    jdUTC: N.jdUTCdeFecha(new Date()), jugando: false, velFr: 0.01,
    az: 270 * DEG, alt: 45 * DEG, fov: 60, seguir: 0,
    expModo: "ojo", ev: 10, curva: "suave",
    nombres: true, rejilla: true, estrellas: true, psf: true,
    evAuto: 10,
    atm: { on: true, pct: 100, tauP: null }, mlim: true,
  };

  const JD_INI = S.ef.jd0 - N.DELTA_TT_UTC / 86400 + 1e-6;     // inicio de un sistema propio
  if (MUNDO) {
    // cuerpo inicial: el pedido por el editor (&desde=nombre) o, si no, el mayor satélite del sistema o el primer planeta
    const q = new URLSearchParams(location.hash.slice(1)), ob = S.lista.filter(c => c.obs), sat = ob.filter(c => c.padre).sort((a, b) => b.radios[0] - a.radios[0]);
    st.cfg.cuerpo = (ob.find(c => c.nombre === q.get("desde")) || sat[0] || ob[0]).id;
    st.jdUTC = JD_INI;
  }

  window.CIELO_ESTADO = st;
  // ---------------- Three ----------------
  const lienzo = $("lienzo");
  const R = new THREE.WebGLRenderer({ canvas: lienzo, antialias: false, alpha: false });
  R.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  R.autoClear = false;
  const cam = new THREE.PerspectiveCamera(st.fov, 1, 0.001, 10);
  const etiquetas = new THREE.CSS2DRenderer();
  etiquetas.domElement.className = "etiquetas";
  $("vista").appendChild(etiquetas.domElement);

  const rtOpts = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
  // (20-dic) con flotantes de 32 bits renderizables y filtrables, la imagen HDR no se recorta en 6·10⁴ (semiflotante):
  // el disco solar conserva su luminancia real y el halo del ojo (PSF) recibe toda su energía
  const HDR32 = R.capabilities.isWebGL2 && !!R.extensions.get("EXT_color_buffer_float") && !!R.extensions.get("OES_texture_float_linear");
  const rtHDR = Object.assign({}, rtOpts, { type: HDR32 ? THREE.FloatType : THREE.HalfFloatType });
  let hdr = new THREE.WebGLRenderTarget(4, 4, rtHDR);
  const rtMed = new THREE.WebGLRenderTarget(64, 64, rtOpts);   // para la exposición automática

  const escenaHDR = new THREE.Scene();
  const escenaPost = new THREE.Scene();
  const escenaSup = new THREE.Scene();        // rejilla (tras la exposición)
  const camOrto = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  // ---- estrellas ----
  const VS_PUNTOS = `
    attribute float aE; attribute vec3 aCol;
    uniform float uEsc, uOmega, uSigma;
    uniform vec4 uLim; uniform vec2 uChX;     // (E mínima, τ vertical gas, τ vertical partículas, activo), X de Chapman
    uniform vec4 uOcl[8]; uniform float uNOcl; // discos que tapan (dirección, cos del radio angular): solo estrellas
    varying vec3 vC; varying float vS;
    float chap(float X, float cz) {
      float c = sqrt(1.5707963 * X);
      if (cz >= 0.0) return c / ((c - 1.0) * cz + 1.0);
      float sz = sqrt(max(0.0, 1.0 - cz * cz));
      return 2.0 * exp(min(80.0, X - X * sz)) * sqrt(1.5707963 * X * sz) - c / ((c - 1.0) * (-cz) + 1.0);
    }
    void main(){
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mv;
      if (uNOcl > 0.5) {
        vec3 wd = normalize((modelMatrix * vec4(position, 1.0)).xyz);
        for (int i = 0; i < 8; i++) {
          if (float(i) >= uNOcl) break;
          if (dot(wd, uOcl[i].xyz) > uOcl[i].w) { gl_PointSize = 0.0; vC = vec3(0.0); vS = 1.0; return; }
        }
      }
      if (uLim.w > 0.5) {                     // ojo: se ocultan las fuentes más débiles que la magnitud límite
        vec3 wp = (modelMatrix * vec4(position, 1.0)).xyz;
        float cz = wp.y / length(wp), T = 1.0;
        if (uLim.y + uLim.z > 0.0) T = exp(-(uLim.y * chap(uChX.x, cz) + uLim.z * chap(uChX.y, cz)));
        if (aE * T < uLim.x) { gl_PointSize = 0.0; vC = vec3(0.0); vS = 1.0; return; }
      }
      float pico = aE / (uOmega * 6.2831853 * uSigma * uSigma) * uEsc;
      float r = uSigma * sqrt(2.0 * log(max(pico * 16.0, 1.0)));
      gl_PointSize = clamp(2.0 * (r + 2.0 * uSigma) + 1.0, 3.0, 48.0);
      vC = aCol * pico; vS = gl_PointSize;
      if (pico < 1e-4) gl_PointSize = 0.0;
    }`;
  const FS_PUNTOS = `
    uniform float uSigma;
    varying vec3 vC; varying float vS;
    void main(){
      vec2 p = (gl_PointCoord - 0.5) * vS;
      float w = exp(-dot(p, p) / (2.0 * uSigma * uSigma));
      gl_FragColor = vec4(vC * w, 1.0);
    }`;
  const uniPuntos = () => ({ uEsc: { value: 1 }, uOmega: { value: 1e-6 }, uSigma: { value: SIGMA },
    uLim: { value: new THREE.Vector4(0, 0, 0, 0) }, uChX: { value: new THREE.Vector2(100, 100) },
    uOcl: { value: Array.from({ length: 8 }, () => new THREE.Vector4()) }, uNOcl: { value: 0 } });
  function materialPuntos() {
    return new THREE.ShaderMaterial({ uniforms: uniPuntos(), vertexShader: VS_PUNTOS, fragmentShader: FS_PUNTOS,
      blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, transparent: true });
  }

  const ES = window.CIELO_ESTRELLAS;
  let estrellas = null, estrellasBanda = () => {};
  const nombresEstrellas = [];
  if (ES) {
    const d = N.decodificar(ES.datos, true), n = ES.n;
    const pos = new Float32Array(3 * n), E = new Float32Array(n), col = new Float32Array(3 * n);
    const Tst = new Float32Array(n), Vst = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const ra = d[4 * i], de = d[4 * i + 1], V = d[4 * i + 2], bv = d[4 * i + 3];
      pos.set([Math.cos(de) * Math.cos(ra), Math.cos(de) * Math.sin(ra), Math.sin(de)], 3 * i);
      E[i] = N.EdeMagnitud(V); Tst[i] = tempDeBV(bv); Vst[i] = V;
      col.set(colorTemperatura(Tst[i]), 3 * i);
    }
    /* Infrarrojo: brillo de la estrella en la banda a partir de V y de la temperatura de color de B−V (cuerpo
     * negro relativo al Sol). Subestima las gigantes M (bandas de TiO en V); la selección sigue siendo V ≤ 7. */
    estrellasBanda = () => {
      const ir = esIR();
      for (let i = 0; i < n; i++) {
        E[i] = N.EdeMagnitud(Vst[i]) * (ir ? N.colorIRestrella(Tst[i]) : 1);
        col.set(ir ? [1, 1, 1] : colorTemperatura(Tst[i]), 3 * i);
      }
      estrellas.geometry.attributes.aE.needsUpdate = estrellas.geometry.attributes.aCol.needsUpdate = true;
    };
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("aE", new THREE.BufferAttribute(E, 1));
    g.setAttribute("aCol", new THREE.BufferAttribute(col, 3));
    estrellas = new THREE.Points(g, materialPuntos());
    estrellas.matrixAutoUpdate = false; estrellas.frustumCulled = false;
    escenaHDR.add(estrellas);
    for (const k in ES.nombres) {
      const i = +k;
      nombresEstrellas.push({ nombre: ES.nombres[k], u: [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]], V: d[4 * i + 2] });
    }
  }

  // ---- cuerpos trazados por rayos (con anillos de Saturno, eclipses y luz del planeta) ----
  const NC = 4;                      // cuerpos que pueden eclipsar a cada cuerpo
  const v4 = n => Array.from({ length: n }, () => new THREE.Vector4());
  // Anillos: una fila de la textura por sistema (Júpiter, Saturno, Urano, Neptuno)
  const NTAU = 8192, ID_ANILLOS = [599, 699, 799, 899];
  const ANILLO_MAX = ID_ANILLOS.map(() => ({ bw: 0, tau: 0, w: 0 }));   // intervalo más brillante de cada sistema
  const texTau = (() => {
    const d = new Float32Array(4 * NTAU * 4);
    ID_ANILLOS.forEach((id, k) => {
      // R, G: acumulados de b = 1 − e^(−τ) y de b·ϖ0 (para promediar sobre la huella del píxel); B, A: b y ϖ0
      const p = N.perfilAnillos(id, NTAU);
      let cb = 0, cw = 0;
      for (let j = 0; j < NTAU; j++) {
        const o = 4 * (k * NTAU + j), b = 1 - Math.exp(-p[2 * j]);
        cb += b; cw += b * p[2 * j + 1];
        d[o] = cb; d[o + 1] = cw; d[o + 2] = b; d[o + 3] = p[2 * j + 1];
        if (b * p[2 * j + 1] > ANILLO_MAX[k].bw) ANILLO_MAX[k] = { bw: b * p[2 * j + 1], tau: p[2 * j], w: p[2 * j + 1] };
      }
    });
    const t = new THREE.DataTexture(d, NTAU, 4, THREE.RGBAFormat, THREE.FloatType);
    t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true;
    return t;
  })();
  const uniRayos = {
    uInvPV: { value: new THREE.Matrix4() }, uN: { value: 0 }, uEsc: { value: 1 },
    uSM: { value: Array.from({ length: NB }, () => new THREE.Matrix3()) },
    uP: { value: v4(NB) }, uK: { value: v4(NB) }, uR: { value: v4(NB) }, uS: { value: v4(NB) }, uC: { value: v4(NB) },
    uS2: { value: v4(NB) }, uC2: { value: v4(NB) }, uE: { value: v4(NB * NC) },
    uPix: { value: 1e-3 }, uAnI: { value: new THREE.Vector4(-1, -1, -1, -1) }, uAnC: { value: v4(4) }, tTau: { value: texTau },
    uAnS: { value: v4(NB) }, uAnZ: { value: v4(NB) }, uRS: { value: new THREE.Vector4(0, 0, 0, -1) }, tRS: { value: null },
    uAnR: { value: ID_ANILLOS.map(id => new THREE.Vector2(N.SISTEMAS_ANILLOS[id].rmin, N.SISTEMAS_ANILLOS[id].rmax)) },
    uAnG: { value: new THREE.Vector4(...ID_ANILLOS.map(id => N.SISTEMAS_ANILLOS[id].g)) },
    // atmósfera del cuerpo del observador (S3): coeficientes espectrales en km⁻¹ (8 λ en dos vec4)
    uAtm: { value: 0 }, uBR: { value: v4(2) }, uBK: { value: v4(2) }, uBA: { value: v4(2) }, uWA: { value: v4(2) },
    uMS: { value: v4(2) }, tMS0: { value: null }, tMS1: { value: null }, uTop: { value: 100 }, uAtmH: { value: new THREE.Vector4(8, 1, 0.7, 0.02) },
    uWr: { value: v4(2) }, uWg: { value: v4(2) }, uWb: { value: v4(2) }, uWy: { value: v4(2) },
    tG0: { value: null }, tG1: { value: null }, uTauG: { value: v4(2) }, uBetaG: { value: v4(2) },
    uMu0: { value: ((window.CIELO_GRUESAS || window.CIELO_GRUESAS_IR) ? (window.CIELO_GRUESAS || window.CIELO_GRUESAS_IR).mu0 : [1, .85, .7, .55, .4, .28, .18, .1, .05, .02]) },
    uSolW: { value: new THREE.Vector3(0, 1, 0) }, uL2W: { value: new THREE.Vector3(0, 1, 0) }, uTdirG: { value: new THREE.Vector3() },
    uSolAtm: { value: new THREE.Vector3() }, uL2Atm: { value: new THREE.Vector4() }, uDifSuelo: { value: new THREE.Vector4() }, uDifDir: { value: new THREE.Vector4(0.5, 0.5, 0, 0) }, uFase2: { value: new THREE.Vector3() }, uTopeHDR: { value: HDR32 ? 1e30 : 6e4 }, uSolRad: { value: 0.00465 }, uFaseF: { value: v4(2) }, uSolH: { value: new THREE.Vector3(0, 0, -1) },
    // infrarrojo (S5): emisión térmica de cada cuerpo (prefactor, c2/λ, T, modo) y del gas caliente de Venus
    uTh: { value: v4(NB) }, uThAtm: { value: 0 }, uTauK: { value: v4(2) },
    // texturas de los cuerpos: (ranura o −1, 1/media lineal r, g, b) y (log2(H/π), gris)
    uTx: { value: v4(NB) }, uTxB: { value: v4(NB) },
    tX0: { value: null }, tX1: { value: null }, tX2: { value: null }, tX3: { value: null },
    tX4: { value: null }, tX5: { value: null }, tX6: { value: null }, tX7: { value: null },
    // relieve real (S6): anillos de alturas; uTer = (activo, R km, altura máx. sobre el ojo km, altura del ojo km)
    tTer: { value: null }, uTer: { value: new THREE.Vector4() }, uTerL0: { value: 8 }, uTerTodo: { value: 0 }, uTerB: { value: 0 }, uTerL: { value: new THREE.Vector4(8, 32, 128, 256) },
    uTerS: { value: new THREE.Vector4(0, 1, 0, 1) }, uTerO: { value: new THREE.Vector2() }, uTerS2: { value: new THREE.Vector3() },
    // S7: detalle cercano procedimental y fotometría de Hapke del suelo
    uDet: { value: new THREE.Vector4() }, uDet2: { value: new THREE.Vector4() }, uDet3: { value: new THREE.Vector2() }, uDetX: { value: new THREE.Vector2(1, 1) },
    tDet: { value: null }, uDetH0: { value: 0.003 },     // detalle precalculado (20-dic): 14 anillos de 1024², semilado uDetH0·2^k km
    uHap: { value: new THREE.Vector4(0.25, 0.25, 0.4, 0.4) }, uHapB: { value: new THREE.Vector2(1, 0.06) },
  };
  const VS_PANTALLA = `varying vec2 vNdc; void main(){ vNdc = position.xy; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
  const FS_RAYOS = `
    precision highp float;
    #define NB ${NB}
    #define NC ${NC}
    // variantes (19-dic): solo se compila lo que es apreciable para el observador actual (ver variante() en JS)
    #if ATM == 1
    #define ATM_D (uAtm == 1)
    #else
    #define ATM_D false
    #endif
    #if ATM == 2
    #define ATM_G (uAtm == 2)
    #else
    #define ATM_G false
    #endif
    #if RELIEVE == 1
    #define TER_ON (uTer.x > 0.5)
    #else
    #define TER_ON false
    #endif
    #if ANILLOS == 1
    #define ANILLOS_ON true
    #else
    #define ANILLOS_ON false
    #endif
    uniform mat4 uInvPV; uniform int uN; uniform float uEsc;
    uniform mat3 uSM[NB]; uniform vec4 uP[NB]; uniform vec4 uK[NB]; uniform vec4 uR[NB]; uniform vec4 uS[NB]; uniform vec4 uC[NB];
    uniform vec4 uS2[NB]; uniform vec4 uC2[NB]; uniform vec4 uE[NB * NC];
    uniform float uPix; uniform vec4 uAnI; uniform vec4 uAnC[4]; uniform sampler2D tTau; uniform vec2 uAnR[4]; uniform vec4 uAnG;
    uniform vec4 uAnS[NB]; uniform vec4 uAnZ[NB]; uniform vec4 uRS; uniform sampler2D tRS;
    uniform int uAtm; uniform vec4 uBR[2]; uniform vec4 uBK[2]; uniform vec4 uBA[2]; uniform vec4 uWA[2]; uniform vec4 uMS[2];
    uniform vec4 uAtmH; uniform vec4 uWr[2]; uniform vec4 uWg[2]; uniform vec4 uWb[2]; uniform vec4 uWy[2];
    uniform vec3 uSolAtm; uniform vec4 uL2Atm; uniform float uTopeHDR; uniform float uSolRad; uniform vec4 uDifSuelo; uniform vec3 uFase2; uniform vec4 uFaseF[2]; uniform vec4 uDifDir; uniform vec3 uSolH;
    uniform sampler2D tMS0; uniform sampler2D tMS1; uniform float uTop;
    uniform sampler2D tG0; uniform sampler2D tG1; uniform vec4 uTauG[2]; uniform vec4 uBetaG[2]; uniform float uMu0[10];
    uniform vec3 uSolW; uniform vec3 uL2W; uniform vec3 uTdirG;
    uniform vec4 uTh[NB]; uniform float uThAtm; uniform vec4 uTauK[2];
    uniform vec4 uTx[NB]; uniform vec4 uTxB[NB];
    uniform sampler2D tTer; uniform vec3 uTerS2; uniform vec4 uTer; uniform float uTerL0; uniform float uTerTodo; uniform float uTerB; uniform vec4 uTerL; uniform vec4 uTerS; uniform vec2 uTerO;
    //@DET_INI
    uniform vec4 uDet; uniform vec4 uDet2; uniform vec2 uDet3; uniform vec2 uDetX; uniform vec4 uHap; uniform vec2 uHapB;
    // ---- S7: detalle por debajo de la resolución del MDE (cráteres con distribución de equilibrio y rugosidad fractal) ----
    // uDet = (activo, densidad relativa de cráteres, exponente de degradación, ν a 1 m en m); uDet2 = (H de Hurst, contraste de albedo, resolución del MDE km, -)
    float gDet0 = 0.0, gLodC = 80.0, gLodF = 160.0; bool gConDet = true;     // LOD: escala mínima visible = distancia / gLod
    float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
    vec2 hash22(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
    float vruido(vec2 x) {
      vec2 i = floor(x), f = fract(x), u = f * f * (3.0 - 2.0 * f);
      return 2.0 * mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x), mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y) - 1.0;
    }
    #if NIVEL_DET > 0
    // nivel 1: solo sombreado (la geometría y las sombras no llevan detalle); nivel 2: geometría con pocas octavas;
    // nivel 3: todas las octavas también en las sombras (coste ≈ 5 veces el del relieve sin detalle)
    #if NIVEL_DET >= 3
    #define N_CRA 16
    #define N_ROC 5
    #define N_FBM 19
    #elif NIVEL_DET == 2
    #define N_CRA 6
    #define N_ROC 3
    #define N_FBM 8
    #else
    #define N_CRA 5
    #define N_ROC 3
    #define N_FBM 6
    #endif
    #if DET_TEX
    /* Detalle precalculado (20-dic): la misma función detalle() evaluada una vez por la tarjeta en 14 anillos
     * cuadrados de 1024² centrados en el ojo (semilado 3 m · 2^k, de 6 mm a 48 m por texel; alturas en m), dispuestos
     * en una textura de 4 × 4 casillas (64 MB). Cada paso del rayo es entonces una lectura bilineal, como el MDE. Más allá de
     * 25,6 km no hay detalle (no se distingue). */
    uniform sampler2D tDet; uniform float uDetH0;
    float detTexel(float k, vec2 ij) {
      float fi = floor(k / 4.0), co = k - 4.0 * fi;
      return texture2D(tDet, vec2((co * 1024.0 + ij.x + 0.5) / 4096.0, (fi * 1024.0 + ij.y + 0.5) / 4096.0)).r;
    }
    float detAnillo(float k, vec2 q) {
      float L = uDetH0 * exp2(k);
      vec2 f = clamp((q + L) / (2.0 * L) * 1024.0 - 0.5, 0.0, 1022.999), i0 = floor(f), u = f - i0;
      return mix(mix(detTexel(k, i0), detTexel(k, i0 + vec2(1.0, 0.0)), u.x),
                 mix(detTexel(k, i0 + vec2(0.0, 1.0)), detTexel(k, i0 + vec2(1.0, 1.0)), u.x), u.y);
    }
    float detalle(vec2 en, float d) {
      vec2 q = en - uTerO; float m = max(abs(q.x), abs(q.y));
      float k = max(0.0, ceil(log2(max(m, 1e-9) / (0.97 * uDetH0))));
      if (k > 13.0) return 0.0;
      float b = smoothstep(0.85, 0.97, m / (uDetH0 * exp2(k))), z = detAnillo(k, q);
      if (b > 0.0) z = k < 13.0 ? mix(z, detAnillo(k + 1.0, q), b) : z * (1.0 - b);
      return 0.001 * z;
    }
    #else
    float detalle(vec2 en, float d) {
      float z = 0.0, res = uDet2.z;
      // cráteres: octavas de diámetro D0 = 0,4 m · 2^k (hasta 12,8 km); celdas de 4·D0 con ≈1 cráter
      // (población de equilibrio N(>D) = 10^-1,1 D^-2 km^-2, Gault 1970)
      // solo las octavas visibles a esta distancia y por debajo de la resolución del MDE
      int k0 = int(max(0.0, floor(log2(max(d, 1e-6) / (gLodC * 0.000390625)))));
      int k1 = int(min(15.0, ceil(log2(1.5 * res / 0.000390625))));
      for (int j = 0; j < N_CRA; j++) {
        int k = k0 + j; if (k > k1) break;
        float D0 = 0.000390625 * exp2(float(k));
        float w = (1.0 - smoothstep(0.5 * res, 1.5 * res, D0)) * (1.0 - smoothstep(0.6, 1.0, d / (D0 * gLodC)));
        if (w <= 0.0) continue;
        float c = 4.0 * D0; vec2 ci = floor(en / c), hh = hash22(ci + float(k) * 17.0);
        if (hh.x > 0.95 * uDet.y) continue;
        float u = hash12(ci + 3.1 + float(k) * 5.0);
        float D = inversesqrt((1.0 - 0.75 * u) / (D0 * D0));
        vec2 c0 = (ci + 0.25 + 0.5 * hash22(ci + 31.0 + float(k))) * c;
        float r = length(en - c0) / (0.5 * D);
        if (r > 2.0) continue;
        float deg = mix(0.12, 1.0, pow(hh.y, uDet.z));      // 1 = cráter fresco (profundidad 0,2 D)
        // exageración opcional (uDetX.x): cráteres más frescos y profundos que la población real
        deg = min(1.0, deg * uDetX.x);
        float fx = 1.0 + 0.5 * (uDetX.x - 1.0), dep = 0.2 * D * deg * fx, rim = 0.04 * D * deg * fx;   // d/D ≤ 0,3 (×2) o 0,4 (×3)
        z += w * (r < 1.0 ? (dep + rim) * r * r - dep : rim * (2.0 - r) * (2.0 - r));
      }
      // rocas: semiesferas medio enterradas de 0,1 a 1,6 m; probabilidad por celda proporcional a la cobertura de rocas
      // (uDet2.w, fracción del área: Luna ~0,5-1 %, Marte en los lugares de aterrizaje 5-10 %, Golombek y Rapp 1997)
      for (int k = 0; k < N_ROC; k++) {
        float D0 = 0.0001 * exp2(float(k));
        if (d > D0 * gLodC) continue;
        float w = 1.0 - smoothstep(0.6, 1.0, d / (D0 * gLodC));
        if (w <= 0.0) continue;
        float c = 4.0 * D0; vec2 ci = floor(en / c), hh = hash22(ci + 91.0 + float(k) * 13.0);
        if (hh.x > uDet2.w * uDetX.y * 12.0 * exp2(-0.5 * float(k))) continue;   // exageración: cobertura ×f
        float D = D0 * (1.0 + hh.y);              // D ≤ 2·D0: la roca cabe en su celda de 4·D0
        vec2 c0 = (ci + 0.25 + 0.5 * hash22(ci + 57.0 + float(k))) * c;
        vec2 dd = (en - c0) / (0.5 * D);
        float r2 = dot(dd, dd);
        if (r2 < 1.0) z += w * 0.3 * D * sqrt(1.0 - r2);
      }
      // rugosidad fractal: σ(L) = ν1·(L/1 m)^H, de 12,8 km a 4,9 cm (solo por debajo de la resolución del MDE)
      // octavas de 12,8 km · 2^-k, desde la mayor por debajo de la resolución hasta la menor visible
      int m0 = int(max(0.0, floor(log2(12.8 / (1.5 * res)))));
      int m1 = int(min(18.0, ceil(log2(12.8 * gLodF / max(d, 1e-6)))));
      for (int j = 0; j < N_FBM; j++) {
        int k = m0 + j; if (k > m1) break;
        float L = 12.8 * exp2(-float(k));
        float w = (1.0 - smoothstep(0.5 * res, 1.5 * res, L)) * (1.0 - smoothstep(0.6, 1.0, d / (L * gLodF)));
        if (w > 0.0) z += w * 0.001 * uDet.w * pow(L * 1000.0, uDet2.x) * vruido(en / L + float(k) * 7.3);
      }
      // grietas y crestas de las lunas heladas (uDet3.x; Europa: dobles crestas de 1-2 km de anchura y 100-300 m de altura,
      // Prockter y Pappalardo 2000; fracturas cada vez más finas): líneas de nivel cero de ruido, perfil de doble cresta
      if (uDet3.x > 0.0) {
        for (int k = 0; k < 6; k++) {
          float L = 8.0 * exp2(-2.0 * float(k));                  // separación típica: 8 km … 7,8 m
          float w = (1.0 - smoothstep(0.5 * res, 1.5 * res, L)) * (1.0 - smoothstep(0.6, 1.0, d / (L * gLodF)));
          if (w <= 0.0) continue;
          float t = abs(vruido(en / L + float(k) * 3.7 + 11.0)) / 0.1;    // distancia relativa a la línea
          if (t > 2.0) continue;
          float perfil = exp(-(t - 0.7) * (t - 0.7) / 0.08) - 0.6 * exp(-t * t / 0.04);
          z += w * uDet3.x * 0.015 * L * perfil;
        }
      }
      return z;
    }
    #endif
    #endif
    //@DET_FIN
    // ---- relieve real: alturas en anillos de proyección azimutal equidistante (x este, y norte, km) ----
    // 5 anillos (uTerL0, uTerL): en los lugares sin MDE de alta resolución el primero repite el segundo
    vec2 terTexel(float k, vec2 ij) { return texture2D(tTer, vec2((ij.x + 0.5) / 512.0, (k * 512.0 + ij.y + 0.5) / 2560.0)).rg; }
    vec2 terMuestra(vec2 en, out float paso) {
      float d = max(abs(en.x), abs(en.y)), k = 0.0, L = uTerL0;
      if (d > 0.97 * uTerL0) { k = 1.0; L = uTerL.x; }
      if (d > 0.97 * uTerL.x) { k = 2.0; L = uTerL.y; }
      if (d > 0.97 * uTerL.y) { k = 3.0; L = uTerL.z; }
      if (d > 0.97 * uTerL.z) { k = 4.0; L = uTerL.w; }
      paso = L / 256.0;
      vec2 f = clamp(vec2((en.x + L) / (2.0 * L), (L - en.y) / (2.0 * L)) * 512.0 - 0.5, 0.0, 510.999);
      vec2 i0 = floor(f), u = f - i0;
      return mix(mix(terTexel(k, i0), terTexel(k, i0 + vec2(1.0, 0.0)), u.x),
                 mix(terTexel(k, i0 + vec2(0.0, 1.0)), terTexel(k, i0 + vec2(1.0, 1.0)), u.x), u.y);
    }
    // altura del terreno en el marco del observador (y hacia arriba, origen en el ojo), con la curvatura
    float terZ(vec3 p, out float alb, out float paso) {
      vec2 en = vec2(p.x, -p.z) + uTerO;
      vec2 m = terMuestra(en, paso); alb = m.y;
      float z = m.x - uTer.w - (uTer.y - sqrt(max(uTer.y * uTer.y - dot(p.xz, p.xz), 0.0)));   // caída de la esfera
      #if NIVEL_DET >= 2
      if (gConDet) z += detalle(en, length(p.xz)) - gDet0;
      #endif
      return z;
    }
    // altura para la normal: en el nivel 1 el detalle solo entra aquí
    float terZn(vec3 p, out float alb, out float paso) {
      float z = terZ(p, alb, paso);
      #if NIVEL_DET == 1
      z += detalle(vec2(p.x, -p.z) + uTerO, length(p.xz));
      #endif
      return z;
    }
    bool terTrazar(vec3 r, out float tH, out float alb, out float paso) {
      float t = 0.0005, dt = 0.0005;
      for (int k = 0; k < 700; k++) {
        vec3 p = r * t;
        float z = terZ(p, alb, paso), dh = p.y - z;
        if (dh < 0.0) {
          float t0 = t - dt, t1 = t;
          for (int j = 0; j < 10; j++) { float tm = 0.5 * (t0 + t1); vec3 q = r * tm; if (q.y < terZ(q, alb, paso)) t1 = tm; else t0 = tm; }
          tH = t1; terZ(r * t1, alb, paso); return true;
        }
        if ((r.y >= 0.0 && p.y > uTer.z) || max(abs(p.x + uTerO.x), abs(-p.z + uTerO.y)) > uTerL.w) return false;
        dt = max(0.4 * dh, 0.012 * t + (NIVEL_DET >= 3 ? 0.00005 : NIVEL_DET == 2 ? 0.0001 : 0.0003));
        t += dt;
      }
      return false;
    }
    // (20-dic) penumbra: fracción visible del disco solar ≈ 0,5 + (ángulo libre sobre el obstáculo)/(2 α_sol), con el
    // mínimo a lo largo del rayo. Con Sol rasante la sombra binaria dejaba bordes dentados y estrías negras donde el
    // obstáculo apenas tapaba una parte del disco (a 2° de altura, un resalte de 1 cm a 1 m tapa medio Sol).
    float terSombra0(vec3 p0, vec3 s) {
      float t = 0.002, alb, paso, v = 1.0, a2 = 2.0 * max(uSolRad, 1e-4);
      for (int k = 0; k < 160; k++) {
        vec3 p = p0 + s * t;
        if (p.y > uTer.z || max(abs(p.x + uTerO.x), abs(-p.z + uTerO.y)) > uTerL.w) return v;
        float dh = p.y - terZ(p, alb, paso);
        v = min(v, clamp(0.5 + dh * sqrt(max(1.0 - s.y * s.y, 0.0)) / (t * a2), 0.0, 1.0));
        if (v <= 0.0) return 0.0;
        t += max(0.4 * abs(dh), 0.02 * t + 0.001);
      }
      return v;
    }
    float terSombra(vec3 p0, vec3 s) {
      gLodC = 40.0; gLodF = 80.0;       // sombras: detalle más grueso (nivel 3) o sin detalle (niveles 1 y 2)
      gConDet = NIVEL_DET >= 3;
      // el punto de partida (con todo el detalle) puede quedar bajo el suelo más grueso que usa la sombra: se sube a él
      float aS, pS; p0.y = max(p0.y, terZ(p0, aS, pS) + 0.0005);
      float v = terSombra0(p0, s);
      gLodC = 80.0; gLodF = 160.0; gConDet = true;
      return v;
    }
    // ---- fotometría de Hapke (Hapke 2012: H de dos términos aproximada, HG de dos lóbulos, oposición por ocultación
    // de sombras, rugosidad macroscópica de Hapke 1984). uHap = (w, b, c, θ̄ en rad); uHapB = (B0, h) ----
    float hapH(float x, float w) {
      float g = sqrt(1.0 - w), r0 = (1.0 - g) / (1.0 + g);
      return 1.0 / (1.0 - w * x * (r0 + 0.5 * (1.0 - 2.0 * r0 * x) * log((1.0 + x) / max(x, 1e-4))));
    }
    float hapE1(float tt, float x) { return exp(-2.0 / 3.14159265 / tt / max(tan(x), 1e-4)); }
    float hapE2(float tt, float x) { float q = 1.0 / (tt * max(tan(x), 1e-4)); return exp(-q * q / 3.14159265); }
    float hapke(float mu0, float mu, float cpsi, float g) {
      float w = uHap.x, b = uHap.y, c = uHap.z, tt = max(tan(uHap.w), 1e-3);
      float i = acos(clamp(mu0, 1e-3, 1.0)), e = acos(clamp(mu, 1e-3, 1.0)), psi = acos(clamp(cpsi, -1.0, 1.0));
      float chi = 1.0 / sqrt(1.0 + 3.14159265 * tt * tt), s2 = pow(sin(0.5 * psi), 2.0), fp = exp(-2.0 * tan(min(0.5 * psi, 1.55)));
      float E1i = hapE1(tt, i), E1e = hapE1(tt, e), E2i = hapE2(tt, i), E2e = hapE2(tt, e);
      float etai = chi * (cos(i) + sin(i) * tt * E2i / (2.0 - E1i)), etae = chi * (cos(e) + sin(e) * tt * E2e / (2.0 - E1e));
      float m0e, me, S;
      if (i <= e) {
        float den = 2.0 - E1e - psi / 3.14159265 * E1i;
        m0e = chi * (cos(i) + sin(i) * tt * (cpsi * E2e + s2 * E2i) / den);
        me = chi * (cos(e) + sin(e) * tt * (E2e - s2 * E2i) / den);
        S = me / etae * cos(i) / etai * chi / (1.0 - fp + fp * chi * cos(i) / etai);
      } else {
        float den = 2.0 - E1i - psi / 3.14159265 * E1e;
        m0e = chi * (cos(i) + sin(i) * tt * (E2i - s2 * E2e) / den);
        me = chi * (cos(e) + sin(e) * tt * (cpsi * E2i + s2 * E2e) / den);
        S = me / etae * cos(i) / etai * chi / (1.0 - fp + fp * chi * cos(e) / etae);
      }
      float cg = cos(g), b2 = b * b;
      float P = 0.5 * (1.0 + c) * (1.0 - b2) / pow(1.0 + 2.0 * b * cg + b2, 1.5) + 0.5 * (1.0 - c) * (1.0 - b2) / pow(1.0 - 2.0 * b * cg + b2, 1.5);
      float B = uHapB.x / (1.0 + tan(0.5 * min(g, 3.0)) / uHapB.y);
      return w / 12.566371 * m0e / (m0e + me) * ((1.0 + B) * P + hapH(m0e, w) * hapH(me, w) - 1.0) * S;
    }
    // reflectancia relativa a la geometría normal (i = e = g = 0), que es la que fija el albedo del mapa
    float hapkeRel(vec3 n, vec3 s, vec3 v) {
      float mu0 = dot(n, s), mu = max(dot(n, v), 0.02);
      vec3 sp = s - n * mu0, vp = v - n * mu;
      float ls = length(sp), lv = length(vp);
      float cpsi = (ls < 1e-4 || lv < 1e-4) ? 1.0 : dot(sp, vp) / (ls * lv);
      float g = acos(clamp(dot(s, v), -1.0, 1.0));
      return hapke(mu0, mu, cpsi, g) / hapke(1.0, 1.0, 1.0, 0.0);
    }
    uniform sampler2D tX0; uniform sampler2D tX1; uniform sampler2D tX2; uniform sampler2D tX3;
    uniform sampler2D tX4; uniform sampler2D tX5; uniform sampler2D tX6; uniform sampler2D tX7;
    #if __VERSION__ < 300
    #define textureLod(t, u, l) texture2D(t, u)
    #endif
    vec3 texelX(float k, vec2 uv, float l) {
      vec4 c;
      if (k < 0.5) c = textureLod(tX0, uv, l); else if (k < 1.5) c = textureLod(tX1, uv, l);
      else if (k < 2.5) c = textureLod(tX2, uv, l); else if (k < 3.5) c = textureLod(tX3, uv, l);
      else if (k < 4.5) c = textureLod(tX4, uv, l); else if (k < 5.5) c = textureLod(tX5, uv, l);
      else if (k < 6.5) c = textureLod(tX6, uv, l); else c = textureLod(tX7, uv, l);
      vec3 x = c.rgb;
      return mix(x / 12.92, pow((x + 0.055) / 1.055, vec3(2.4)), step(0.04045, x));
    }
    // ---- atmósfera gruesa: tabla DISORT (μ0 × φ en x, elevación en y), interpolación trilineal manual ----
    vec2 celdaG(float im, float ip, float ie) { return vec2((im * 13.0 + ip + 0.5) / 130.0, (ie + 0.5) / 16.0); }
    void cieloG(vec3 v, vec3 src, out vec4 a, out vec4 b) {
      float m0 = clamp(src.y, 0.02, 1.0), fi = 8.999;
      for (int k = 0; k < 9; k++) {
        if (m0 <= uMu0[k] && m0 >= uMu0[k + 1]) { fi = float(k) + (uMu0[k] - m0) / (uMu0[k] - uMu0[k + 1]); break; }
      }
      float el = degrees(asin(clamp(v.y, 0.0, 1.0)));
      float ei = clamp((el - 0.5) / (89.5 / 15.0), 0.0, 14.999);
      float ph = 0.0;
      if (length(v.xz) > 1e-5 && length(src.xz) > 1e-5) ph = degrees(acos(clamp(dot(normalize(v.xz), normalize(src.xz)), -1.0, 1.0)));
      float pi = clamp(ph / 15.0, 0.0, 11.999);
      float m = floor(fi), e = floor(ei), q = floor(pi), fm = fi - m, fe = ei - e, fq = pi - q;
      a = vec4(0.0); b = vec4(0.0);
      for (int dm = 0; dm < 2; dm++) for (int de = 0; de < 2; de++) for (int dq = 0; dq < 2; dq++) {
        float w = (dm == 0 ? 1.0 - fm : fm) * (de == 0 ? 1.0 - fe : fe) * (dq == 0 ? 1.0 - fq : fq);
        vec2 c = celdaG(min(m + float(dm), 9.0), q + float(dq), e + float(de));
        a += w * texture2D(tG0, c); b += w * texture2D(tG1, c);
      }
    }
    float fundidoG(float mu0) { return clamp((mu0 + 0.1) / 0.12, 0.0, 1.0); }   // fuente bajo el horizonte
    varying vec2 vNdc;
    // tabla de dispersión múltiple (Hillaire 2020), interpolación bilineal manual (texturas float sin filtrado)
    const vec2 NMS = vec2(${N.MS_NM}.0, ${N.MS_NH}.0);
    void psiMS(float h, float mu, out vec4 a, out vec4 b) {
      vec2 x = vec2((clamp(mu, -1.0, 1.0) * 0.5 + 0.5), sqrt(clamp(h / uTop, 0.0, 1.0))) * (NMS - 1.0);
      vec2 i0 = min(floor(x), NMS - 2.0), f = x - i0;
      vec2 c00 = (i0 + 0.5) / NMS, c10 = (i0 + vec2(1.5, 0.5)) / NMS, c01 = (i0 + vec2(0.5, 1.5)) / NMS, c11 = (i0 + 1.5) / NMS;
      a = mix(mix(texture2D(tMS0, c00), texture2D(tMS0, c10), f.x), mix(texture2D(tMS0, c01), texture2D(tMS0, c11), f.x), f.y);
      b = mix(mix(texture2D(tMS1, c00), texture2D(tMS1, c10), f.x), mix(texture2D(tMS1, c01), texture2D(tMS1, c11), f.x), f.y);
    }
    // ---- atmósfera ----
    vec3 aRGB(vec4 a, vec4 b) {
      return max(vec3(dot(uWr[0], a) + dot(uWr[1], b), dot(uWg[0], a) + dot(uWg[1], b), dot(uWb[0], a) + dot(uWb[1], b)), 0.0);
    }
    float chap(float X, float cz) {             // función de Chapman (Schüler 2012)
      float c = sqrt(1.5707963 * X);
      if (cz >= 0.0) return c / ((c - 1.0) * cz + 1.0);
      float sz = sqrt(max(0.0, 1.0 - cz * cz));
      return 2.0 * exp(X - X * sz) * sqrt(1.5707963 * X * sz) - c / ((c - 1.0) * (-cz) + 1.0);
    }
    // profundidad óptica hacia una fuente desde la altura h (km), radio local rho, coseno cenital cz
    void tauFuente(float h, float rho, float cz, out vec4 t0, out vec4 t1) {
      float Hg = uAtmH.x, Ha = uAtmH.y;
      float fg = Hg * exp(-h / Hg) * chap((rho + h) / Hg, cz);
      float fa = Ha * exp(-h / Ha) * chap((rho + h) / Ha, cz);
      t0 = (uBR[0] + uBK[0]) * fg + uBA[0] * fa; t1 = (uBR[1] + uBK[1]) * fg + uBA[1] * fa;
    }
    // ¿el cuerpo (elipsoide unidad en coordenadas escaladas) tapa la fuente vista desde X?
    bool enSombra(vec3 X, vec3 ds) {
      float b = dot(X, ds), c = dot(X, X) - 1.0, h = b * b - dot(ds, ds) * c;
      return b < 0.0 && h > 0.0;
    }
    float faseHGn(float c, float g) { return (1.0 - g * g) / (12.566371 * pow(1.0 + g * g - 2.0 * g * c, 1.5)); }
    float tapado(float rs, float rc, float th) {
      if (th >= rs + rc) return 0.0;
      if (th <= abs(rc - rs)) return rc >= rs ? 1.0 : (rc * rc) / (rs * rs);
      float a = clamp((th * th + rs * rs - rc * rc) / (2.0 * th * rs), -1.0, 1.0);
      float b = clamp((th * th + rc * rc - rs * rs) / (2.0 * th * rc), -1.0, 1.0);
      float A = rs * rs * acos(a) + rc * rc * acos(b) -
        0.5 * sqrt(max(0.0, (-th + rs + rc) * (th + rs - rc) * (th - rs + rc) * (th + rs + rc)));
      return A / (3.14159265 * rs * rs);
    }
    int sistemaAnillos(int i) {
      for (int k = 0; k < 4; k++) if (float(i) == uAnI[k]) return k;
      return -1;
    }
    const float NT = ${NTAU}.0;
    vec4 filaTau(int k, float j) { return texture2D(tTau, vec2((j + 0.5) / NT, (float(k) + 0.5) / 4.0)); }
    vec2 acumTau(int k, float u) {             // acumulados (b, b·ϖ) hasta la posición u (en intervalos)
      u = clamp(u, 0.0, NT);
      float j = min(floor(u), NT - 1.0), f = u - j;
      vec2 c1 = filaTau(k, j).rg, c0 = j > 0.0 ? filaTau(k, j - 1.0).rg : vec2(0.0);
      return mix(c0, c1, f);
    }
    // (τ, ϖ0) en el radio rr promediando sobre la extensión radial dr de la huella del píxel
    vec2 anilloF(int k, float rr, float dr) {
      vec2 R = uAnR[k];
      float sc = NT / (R.y - R.x), u = (rr - R.x) * sc, du = max(dr * sc, 0.0);
      if (u + 0.5 * du < 0.0 || u - 0.5 * du >= NT) return vec2(0.0);
      float b, w;
      if (du < 2.0) {
        if (u < 0.0 || u >= NT) return vec2(0.0);
        vec4 t = filaTau(k, floor(u)); b = t.b; w = t.a;
      } else {
        vec2 c = acumTau(k, u + 0.5 * du) - acumTau(k, u - 0.5 * du);
        b = c.x / du; w = c.x > 0.0 ? c.y / c.x : 0.0;
      }
      return b > 0.0 ? vec2(-log(max(1.0 - b, 1e-6)), w) : vec2(0.0);
    }
    vec2 anillo(int k, float rr) { return anilloF(k, rr, 0.0); }
    // fracción visible del disco solar desde el punto p (marco del cuerpo i, km)
    float solVisible(int i, vec3 p, vec3 s) {
      float rs = uR[i].w, tap = 0.0;
      int nc = int(uK[i].w);
      for (int k = 0; k < NC; k++) {
        if (k >= nc) break;
        vec4 e = uE[i * NC + k];
        vec3 w = e.xyz - p; float d = length(w);
        float rc = asin(min(1.0, e.w / d));
        float th = atan(length(cross(w, s)), dot(w, s));
        tap += tapado(rs, rc, th);
      }
      return max(0.0, 1.0 - tap);
    }
    void main(){
      vec4 w = uInvPV * vec4(vNdc, 1.0, 1.0);
      vec3 r = normalize(w.xyz / w.w);
      vec3 acc = vec3(0.0); float tr = 1.0;
      // ---- atmósfera del cuerpo propio (índice 0): dispersión simple + término múltiple aproximado ----
      vec3 Latm = vec3(0.0); vec3 Tvis = vec3(1.0); float Tgris = 1.0;
      // relieve: se traza antes que la atmósfera para que la perspectiva aérea use la distancia al terreno (S7)
      bool terHit = false; float tH = 0.0, alb = 1.0, paso = 0.0;
      if (TER_ON) {
        #if NIVEL_DET >= 2
        gDet0 = detalle(uTerO, 0.0);
        #endif
        terHit = terTrazar(r, tH, alb, paso);
      }
      if (ATM_G) {
        // r está en el marco local (x = este, y = arriba, z = −norte)
        vec4 a, b; vec3 vv = normalize(vec3(r.x, max(r.y, 0.0087), r.z));
        vec3 Lc = vec3(0.0);
        if (uSolAtm.g > 0.0) { cieloG(vv, uSolW, a, b); Lc += uSolAtm * aRGB(a, b) * fundidoG(uSolW.y); }
        if (uL2Atm.w > 0.0) { cieloG(vv, uL2W, a, b); Lc += uL2Atm.rgb * aRGB(a, b) * fundidoG(uL2W.y); }
        float mv = max(r.y, 0.03);
        if (uThAtm > 0.0)        // emisión térmica del gas caliente cerca de la superficie (Venus, infrarrojo)
          Lc += vec3(uThAtm * (1.0 - dot(uWy[0], exp(-uTauK[0] / mv)) - dot(uWy[1], exp(-uTauK[1] / mv))));
        vec4 T0 = exp(-uTauG[0] / mv), T1 = exp(-uTauG[1] / mv);
        Tvis = aRGB(T0, T1); Tgris = dot(uWy[0], T0) + dot(uWy[1], T1);
        Latm = Lc;
        // suelo: perspectiva aérea con la extinción de la superficie
        vec3 D = uSM[0] * r, ph = uP[0].xyz; float Dp = dot(D, ph);
        if (Dp > 0.0 && !(TER_ON && uTerTodo > 0.5)) {
          vec3 cr = cross(D, ph); float dg = uK[0].y * dot(D, D) - dot(cr, cr);
          if (dg >= 0.0) {
            float tg = uK[0].x / (Dp + sqrt(dg)) * uP[0].w;
            vec4 g0 = exp(-uBetaG[0] * tg), g1 = exp(-uBetaG[1] * tg);
            Tvis = aRGB(g0, g1); Tgris = 0.0; Latm = Lc * max(vec3(1.0) - Tvis, 0.0);
          }
        }
        if (terHit) {             // terreno: extinción de la capa próxima a la superficie hasta el punto del relieve
          vec4 g0 = exp(-uBetaG[0] * tH), g1 = exp(-uBetaG[1] * tH);
          Tvis = aRGB(g0, g1); Tgris = 0.0; Latm = Lc * max(vec3(1.0) - Tvis, 0.0);
        }
      }
      if (ATM_D) {
        vec3 D = uSM[0] * r, X0 = -uP[0].xyz * uP[0].w, rad = uR[0].xyz;
        float DD = dot(D, D), Rt = 1.0 + uAtmH.w;
        float b = dot(X0, D), c = dot(X0, X0) - Rt * Rt, disc = b * b - DD * c;
        if (disc > 0.0) {
          float ta = max(0.0, (-b - sqrt(disc)) / DD), tb = (-b + sqrt(disc)) / DD;
          // suelo (misma fórmula que el trazado del cuerpo, sin cancelación)
          // con relieve, el suelo es el del relieve: el elipsoide solo cuenta si el relieve no cubre todo el suelo visible
          vec3 ph = uP[0].xyz; float Dp = dot(D, ph);
          if (Dp > 0.0 && !(TER_ON && (terHit || uTerTodo > 0.5))) {
            vec3 cr = cross(D, ph); float dg = uK[0].y * DD - dot(cr, cr);
            if (dg >= 0.0) tb = min(tb, uK[0].x / (Dp + sqrt(dg)) * uP[0].w);
          }
          if (terHit) tb = min(tb, tH);       // perspectiva aérea hasta el relieve (S7)
          if (tb > ta) {
            vec3 rb = normalize(rad * D), s = uS[0].xyz, s2 = uL2Atm.w > 0.0 ? uS2[0].xyz : vec3(0.0);
            vec3 ds = s / rad, ds2 = s2 / rad;
            float c1 = dot(rb, s), c2 = dot(rb, s2), g = uAtmH.z;
            float PR1 = 0.0596831 * (1.0 + c1 * c1), PR2 = 0.0596831 * (1.0 + c2 * c2);
            vec4 PA1a = vec4(faseHGn(c1, g)), PA1b = PA1a, PA2a = vec4(faseHGn(c2, g)), PA2b = PA2a;
            if (uFase2.z > 0.5) {         // (20-dic) polvo de Marte: dos términos de HG con peso del lóbulo estrecho por λ
              float h1 = faseHGn(c1, uFase2.x), h2 = faseHGn(c1, uFase2.y), k1 = faseHGn(c2, uFase2.x), k2 = faseHGn(c2, uFase2.y);
              PA1a = uFaseF[0] * h1 + (1.0 - uFaseF[0]) * h2; PA1b = uFaseF[1] * h1 + (1.0 - uFaseF[1]) * h2;
              PA2a = uFaseF[0] * k1 + (1.0 - uFaseF[0]) * k2; PA2b = uFaseF[1] * k1 + (1.0 - uFaseF[1]) * k2;
            }
            vec4 tv0 = vec4(0.0), tv1 = vec4(0.0), L10 = vec4(0.0), L11 = vec4(0.0), L20 = vec4(0.0), L21 = vec4(0.0);
            const int NP = 24;
            for (int k = 0; k < NP; k++) {
              float u = (float(k) + 0.5) / float(NP);
              float t = ta + (tb - ta) * u * u, dt = (tb - ta) * 2.0 * u / float(NP);
              vec3 X = X0 + t * D; float lx = length(X);
              vec3 pb = rad * X; float rho = length(pb) / lx, h = max(0.0, (lx - 1.0) * rho);
              vec3 nr = pb / (lx * rho);
              float eg = exp(-h / uAtmH.x), ea = exp(-h / uAtmH.y);
              vec4 bR0 = uBR[0] * eg, bR1 = uBR[1] * eg, bA0 = uBA[0] * ea, bA1 = uBA[1] * ea;
              vec4 e0 = bR0 + uBK[0] * eg + bA0, e1 = bR1 + uBK[1] * eg + bA1;
              tv0 += e0 * dt * 0.5; tv1 += e1 * dt * 0.5;
              vec4 sA0 = uWA[0] * bA0, sA1 = uWA[1] * bA1;
              vec4 T0 = exp(-tv0), T1 = exp(-tv1), q0, q1, p0, p1;
              float cs = dot(nr, s);
              if (uSolAtm.g > 0.0) {
              psiMS(h, cs, p0, p1);                              // órdenes ≥ 2
              L10 += T0 * (bR0 + sA0) * p0 * dt; L11 += T1 * (bR1 + sA1) * p1 * dt;
              }
              if (uSolAtm.g > 0.0 && !enSombra(X, ds)) {
                tauFuente(h, rho, cs, q0, q1);
                L10 += T0 * (bR0 * PR1 + sA0 * PA1a) * exp(-q0) * dt;
                L11 += T1 * (bR1 * PR1 + sA1 * PA1b) * exp(-q1) * dt;
              }
              if (uL2Atm.w > 0.0) {
                float cs2 = dot(nr, s2);
                psiMS(h, cs2, p0, p1);
                L20 += T0 * (bR0 + sA0) * p0 * dt; L21 += T1 * (bR1 + sA1) * p1 * dt;
                if (!enSombra(X, ds2)) {
                  tauFuente(h, rho, cs2, q0, q1);
                  L20 += T0 * (bR0 * PR2 + sA0 * PA2a) * exp(-q0) * dt;
                  L21 += T1 * (bR1 * PR2 + sA1 * PA2b) * exp(-q1) * dt;
                }
              }
              tv0 += e0 * dt * 0.5; tv1 += e1 * dt * 0.5;
            }
            Latm = uSolAtm * aRGB(L10, L11) + uL2Atm.rgb * aRGB(L20, L21);
            vec4 T0 = exp(-tv0), T1 = exp(-tv1);
            Tvis = aRGB(T0, T1); Tgris = dot(uWy[0], T0) + dot(uWy[1], T1);
          }
        }
      }
      if (TER_ON) {
        if (terHit) {
          vec3 P = r * tH, s = uTerS.xyz;
          float a1, p1, e = NIVEL_DET > 0 ? clamp(0.0015 * tH, 0.00002, paso) : paso;
          float zx = (terZn(P + vec3(e, 0.0, 0.0), a1, p1) - terZn(P - vec3(e, 0.0, 0.0), a1, p1)) / (2.0 * e);
          float zz = (terZn(P + vec3(0.0, 0.0, e), a1, p1) - terZn(P - vec3(0.0, 0.0, e), a1, p1)) / (2.0 * e);
          vec3 n = normalize(vec3(-zx, 1.0, -zz));
          float mu0 = dot(n, s), mu = max(dot(n, -r), 0.02), k = uS[0].w;
          bool hap = uHap.x > 0.0;
          #if NIVEL_DET > 0
          { vec2 en = vec2(P.x, -P.z) + uTerO; alb *= 1.0 + uDet2.y * (0.6 * vruido(en / 0.04) + 0.4 * vruido(en / 0.011));
            // líneas oscuras (lineae) a lo largo de las grietas grandes
            if (uDet3.y > 0.0) for (int k = 0; k < 3; k++) {
              float L = 8.0 * exp2(-2.0 * float(k));
              float t = abs(vruido(en / L + float(k) * 3.7 + 11.0)) / 0.1;
              alb *= 1.0 - uDet3.y * exp(-t * t / 0.6) * (1.0 - smoothstep(0.6, 1.0, tH / (L * 160.0)));
            } }
          #endif
          vec3 Lt = vec3(0.0);
          if (mu0 > 0.0 && uTerS.w > 0.0) {
            float vis = terSombra(P + n * 0.001, s);
            float fot = hap ? hapkeRel(n, s, -r) : pow(mu0, k) * pow(mu, k - 1.0);
            Lt = uC[0].rgb * alb * fot * vis * uTerS.w;
            if (ATM_G) Lt *= uTdirG;              // atmósfera gruesa: transmisión directa (Venus, Titán)
            if (ATM_D) {                          // Sol atenuado por la atmósfera delgada (Marte)
              vec4 q0, q1; float hq = max(P.y + uTer.w - uTerB, 0.0);
              tauFuente(hq, uTer.y + hq, s.y, q0, q1); Lt *= aRGB(exp(-q0), exp(-q1));
            }
          }
          if (ATM_D && uDifSuelo.w < 0.5) Lt += uC[0].rgb * alb * uDifSuelo.rgb * 0.5 * (1.0 + n.y);
          if (ATM_G && uDifSuelo.w < 0.5) Lt += uC[0].rgb * alb * uDifSuelo.rgb * max(uDifDir.x + uDifDir.y * n.y + uDifDir.z * dot(n, uSolH), 0.0);
          if (uS2[0].w > 0.0) { float m2 = dot(n, uTerS2); if (m2 > 0.0) Lt += uC2[0].rgb * alb * (hap ? hapkeRel(n, uTerS2, -r) : pow(m2, k) * pow(mu, k - 1.0)); }
          acc += tr * Lt; tr = 0.0;
        }
      }
      for (int i = 0; i < NB; i++) {
        if (i >= uN || terHit) break;
        // si el relieve cubre todo el suelo visible, el rayo que no lo toca va al cielo: el elipsoide del cuerpo propio
        // (forma aproximada) asomaría como una franja lisa más allá del horizonte real (Fobos)
        if (i == 0 && TER_ON && uTerTodo > 0.5) continue;
        vec3 D = uSM[i] * r;
        vec3 ph = uP[i].xyz; float q = uP[i].w;
        float kk = uK[i].x, rho2 = uK[i].y, tipo = uK[i].z;
        vec3 rad = uR[i].xyz, s = uS[i].xyz;
        float DD = dot(D, D), Dp = dot(D, ph);
        int ka = ANILLOS_ON ? sistemaAnillos(i) : -1;
        // esfera (elipsoide)
        bool hS = false; float tS = 1e30; vec3 Ls = vec3(0.0);
        if (Dp > 0.0) {
          vec3 cr = cross(D, ph);
          float disc = rho2 * DD - dot(cr, cr);
          if (disc >= 0.0) {
            float tm = kk / (Dp + sqrt(disc));
            tS = tm * q; hS = true;
            vec3 Hs = (tm * D - ph) * q;
            vec3 n = normalize(Hs / rad);
            vec3 vb = -normalize(rad * D);
            float mu = max(dot(n, vb), 0.0);
            if (tipo < 0.5) {
              Ls = uC[i].rgb * (1.0 - uC[i].w * (1.0 - mu));
            } else {
              vec3 p = rad * Hs;
              float k = uS[i].w, mk = pow(max(mu, 0.05), k - 1.0);
              // textura (mapa equirrectangular en longitud y latitud planetocéntricas del cuerpo), normalizada
              // por su media lineal ponderada por el área: conserva la V calibrada y modula el albedo local
              vec3 fx = vec3(1.0);
              vec2 uv = vec2(0.0); float lod = 0.0;
              if (uTx[i].x > -0.5) {
                vec3 hn = normalize(Hs);
                uv = vec2(atan(hn.y, hn.x) / 6.2831853 + 0.5, asin(clamp(hn.z, -1.0, 1.0)) / 3.1415927 + 0.5);
                lod = max(uTxB[i].x + log2(max(tS * sqrt(DD) * uPix / max(mu, 0.2), 1e-9)), 0.0);   // huella en radios
                vec3 tl = texelX(uTx[i].x, uv, lod);
                if (uTxB[i].y > 0.5) tl = vec3(dot(tl, vec3(0.2126, 0.7152, 0.0722)));
                fx = tl * uTx[i].yzw;
              }
              vec3 Cc = uC[i].rgb * fx;
              float mu0 = dot(n, s);
              if (mu0 > 0.0) {
                float vis = solVisible(i, p, s);
                if (ka >= 0 && abs(s.z) > 1e-6) {             // sombra de los anillos sobre el planeta
                  float l = -p.z / s.z;
                  if (l > 0.0) { vec2 a = anillo(ka, length((p + l * s).xy)); vis *= exp(-a.x / abs(s.z)); }
                }
                if (uAnZ[i].w > -0.5) {                        // (20-dic) sombra de los anillos de Saturno sobre un satélite
                  float sz = dot(s, uAnZ[i].xyz);
                  if (abs(sz) > 1e-6) {
                    float l = dot(uAnS[i].xyz - p, uAnZ[i].xyz) / sz;
                    if (l > 0.0) { vec2 a = anillo(int(uAnZ[i].w + 0.5), length(p + l * s - uAnS[i].xyz)); vis *= exp(-a.x / abs(sz)); }
                  }
                }
                Ls = Cc * pow(mu0, k) * mk * vis;
                if (i == 0 && ATM_G) Ls *= uTdirG;        // atmósfera gruesa: transmisión directa (CPU)
                if (i == 0 && ATM_D) {                     // suelo propio: Sol directo atenuado + cielo difuso
                  vec4 q0, q1; float rho = length(p);
                  tauFuente(0.0, rho, dot(p / rho, s), q0, q1);
                  Ls *= aRGB(exp(-q0), exp(-q1));
                  if (uDifSuelo.w > 0.5) Ls += Cc * uDifSuelo.rgb * mu0 * vis;   // observador alto: local
                }
              }
              // (20-dic) luz de los anillos sobre Saturno (tabla de irradiancia por latitud y hora solar, calculada en CPU)
              if (float(i) == uRS.w) {
                vec3 hn = normalize(Hs);
                float la = asin(clamp(hn.z, -1.0, 1.0)) / 3.1415927 * 36.0 + 18.0;
                float lo = fract((atan(hn.y, hn.x) - atan(s.y, s.x)) / 6.2831853) * 36.0 - 0.5;
                float la0 = clamp(floor(la), 0.0, 35.0), fl = clamp(la - la0, 0.0, 1.0);
                float lo0 = floor(lo), fo = lo - lo0;
                float lo1 = mod(lo0 + 1.0, 36.0); lo0 = mod(lo0 + 36.0, 36.0);
                float e00 = texture2D(tRS, vec2((lo0 + 0.5) / 36.0, (la0 + 0.5) / 37.0)).r, e01 = texture2D(tRS, vec2((lo1 + 0.5) / 36.0, (la0 + 0.5) / 37.0)).r;
                float e10 = texture2D(tRS, vec2((lo0 + 0.5) / 36.0, (la0 + 1.5) / 37.0)).r, e11 = texture2D(tRS, vec2((lo1 + 0.5) / 36.0, (la0 + 1.5) / 37.0)).r;
                float Er = mix(mix(e00, e01, fo), mix(e10, e11, fo), fl);
                Ls += Cc * uRS.rgb * Er * mk;
              }
              // observador en el suelo: irradiancia difusa del cielo integrada en el hemisferio (CPU)
              if (i == 0 && (ATM_D || ATM_G) && uDifSuelo.w < 0.5) Ls += Cc * uDifSuelo.rgb * mk;
              if (uTh[i].w > 0.5) {                            // emisión térmica (infrarrojo): T = T_ss μ0^¼ o fija
                float Tt = uTh[i].w > 1.5 ? uTh[i].z : uTh[i].z * sqrt(sqrt(max(dot(n, s), 0.0)));
                if (Tt > 30.0) Ls += vec3(uTh[i].x / (exp(min(uTh[i].y / Tt, 80.0)) - 1.0));
              }
              if (uTxB[i].z > -0.5 && uTx[i].x > -0.5) {       // Tierra: luces nocturnas (emisión), se apagan en el crepúsculo
                float fn = 1.0 - smoothstep(-0.10, 0.05, dot(n, s));
                if (fn > 0.0) Ls += texelX(uTxB[i].z, uv, lod) * (uTxB[i].w * fn);
              }
              if (uS2[i].w > 0.0) {                            // luz del planeta (o de la Luna) en la cara nocturna
                float mu2 = dot(n, uS2[i].xyz);
                if (mu2 > 0.0) Ls += uC2[i].rgb * fx * pow(mu2, k) * mk;
              }
            }
          }
        }
        // anillos (Júpiter, Saturno, Urano, Neptuno)
        bool hR = false; float tR = 1e30, T = 1.0; vec3 Lr = vec3(0.0);
        if (ka >= 0 && abs(D.z) > 1e-12) {
          float t = q * ph.z / D.z;
          if (t > 0.0) {
            vec3 X = t * D - q * ph;
            float rr = length(rad.xy * X.xy);
            // huella radial del píxel en el plano de los anillos (eje mayor t·pix/μ en la dirección de la visual)
            vec3 vb = -normalize(rad * D);
            float mu = max(abs(vb.z), 1e-4), mu0 = abs(s.z);
            vec2 er = normalize(rad.xy * X.xy), um = length(vb.xy) > 1e-6 ? normalize(vb.xy) : vec2(1.0, 0.0);
            float cm = dot(er, um), cn = er.x * um.y - er.y * um.x;
            // (acotada a rr/2: con incidencia rasante la aproximación lineal de la huella alcanzaba los anillos
            // desde radios muy lejanos y dibujaba una línea a lo largo de todo el plano de los anillos)
            float dr = min(t * uPix * sqrt(cm * cm / (mu * mu) + cn * cn), 0.5 * rr);
            vec2 a = anilloF(ka, rr, dr);
            if (a.x > 0.0) {
              hR = true; tR = t;
              T = exp(-a.x / mu);
              // sombra del planeta sobre los anillos
              vec3 dd = s / rad; float b = dot(X, dd), c = dot(X, X) - 1.0, h = b * b - dot(dd, dd) * c;
              bool sombra = h > 0.0 && (-b - sqrt(h)) > 0.0;
              if (!sombra && mu0 > 1e-6) {
                float ca = dot(s, vb);
                float gA = uAnG[ka];
                float P = (1.0 - gA * gA) / pow(1.0 + gA * gA + 2.0 * gA * ca, 1.5);
                float kf = a.y * P / 4.0, IF;
                if (s.z * vb.z > 0.0) IF = kf * mu0 / (mu0 + mu) * (1.0 - exp(-a.x * (1.0 / mu + 1.0 / mu0)));
                else if (abs(mu - mu0) < 1e-4) IF = kf * a.x / mu * exp(-a.x / mu);
                else IF = kf * mu0 / (mu0 - mu) * (exp(-a.x / mu0) - exp(-a.x / mu));
                Lr = uAnC[ka].rgb * IF;
              }
            }
          }
        }
        if (hS && (!hR || tR > tS)) { acc += tr * Ls; tr = 0.0; break; }
        if (hS && hR) { acc += tr * (Lr + T * Ls); tr = 0.0; break; }
        if (hR) { acc += tr * Lr; tr *= T; }
      }
      acc = Latm + Tvis * acc;
      tr *= Tgris;
      if (tr > 0.99999 && dot(acc, acc) == 0.0) discard;
      gl_FragColor = vec4(min(acc * uEsc, vec3(uTopeHDR)), 1.0 - tr);
    }`;
  const triangulo = new THREE.BufferGeometry();
  triangulo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const mallaRayos = new THREE.Mesh(triangulo, new THREE.ShaderMaterial({
    uniforms: uniRayos, vertexShader: VS_PANTALLA, fragmentShader: FS_RAYOS, depthTest: false, depthWrite: false,
    defines: { NIVEL_DET: 0, ATM: 0, RELIEVE: 0, ANILLOS: 0, DET_TEX: 0 },
    transparent: true, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor }));
  mallaRayos.frustumCulled = false; mallaRayos.renderOrder = 10;
  escenaHDR.add(mallaRayos);
  /* Detalle cercano precalculado (20-dic). Requiere render a textura de coma flotante (WebGL2 + EXT_color_buffer_float);
   * sin ello se evalúa como antes en cada paso del rayo. Se recalcula al cambiar de lugar, de cuerpo, de resolución del
   * MDE o de contraste; con todas las octavas (las del nivel alto) sea cual sea el nivel: cuesta < 1 s. */
  const detTex = { ok: false, rt: null, clave: "", mat: null, esc: null, cam: null, n: 0 };
  try {
    if (R.capabilities.isWebGL2 && R.extensions.get("EXT_color_buffer_float")) {
      detTex.rt = new THREE.WebGLRenderTarget(4096, 4096, { type: THREE.FloatType, format: THREE.RedFormat,
        minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false, stencilBuffer: false, generateMipmaps: false });
      const i0 = FS_RAYOS.indexOf("//@DET_INI"), i1 = FS_RAYOS.indexOf("//@DET_FIN");
      const fs = "precision highp float;\nuniform vec2 uTerO; uniform float uDetH0;\n" + FS_RAYOS.slice(i0, i1) + `
        void main() {
          vec2 ij = gl_FragCoord.xy - 0.5, c = floor(ij / 1024.0);
          float k = c.y * 4.0 + c.x, L = uDetH0 * exp2(k);
          vec2 q = (ij - c * 1024.0 + 0.5) / 1024.0 * 2.0 * L - L;
          gl_FragColor = vec4(k > 13.0 ? 0.0 : 1000.0 * detalle(uTerO + q, 0.25 * L), 0.0, 0.0, 1.0);
        }`;
      const U = uniRayos;
      detTex.mat = new THREE.ShaderMaterial({ vertexShader: VS_PANTALLA, fragmentShader: fs, depthTest: false, depthWrite: false,
        defines: { NIVEL_DET: 3, DET_TEX: 0 },
        uniforms: { uDet: U.uDet, uDet2: U.uDet2, uDet3: U.uDet3, uDetX: U.uDetX, uTerO: U.uTerO, uDetH0: U.uDetH0 } });
      detTex.esc = new THREE.Scene();
      const mm = new THREE.Mesh(triangulo, detTex.mat); mm.frustumCulled = false; detTex.esc.add(mm);
      detTex.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      detTex.ok = true;
      mallaRayos.material.defines.DET_TEX = 1;
      U.tDet.value = detTex.rt.texture;
    }
  } catch (e) { console.warn("Detalle precalculado no disponible:", e); detTex.ok = false; }
  function hornearDetalle() {
    const U = uniRayos;
    const clave = [st.cfg.cuerpo, U.uTerO.value.x.toFixed(6), U.uTerO.value.y.toFixed(6), U.uDet.value.toArray().slice(1).join(","),
      U.uDet2.value.toArray().join(","), U.uDet3.value.x, U.uDet3.value.y, U.uDetX.value.x].join("|");
    if (clave === detTex.clave) return;
    detTex.clave = clave;
    const prev = R.getRenderTarget(), rt = detTex.rt;
    rt.scissorTest = true;
    for (let k = 0; k < 14; k++) {           // un anillo por llamada: ninguna dura lo bastante para el TDR de Windows
      rt.scissor.set((k % 4) * 1024, Math.floor(k / 4) * 1024, 1024, 1024);
      R.setRenderTarget(rt); R.render(detTex.esc, detTex.cam);
    }
    rt.scissorTest = false;
    R.setRenderTarget(prev);
    detTex.n++;
  }

  // ---- cuerpos como fuentes puntuales ----
  const MAXP = 64;
  const gPC = new THREE.BufferGeometry();
  gPC.setAttribute("position", new THREE.BufferAttribute(new Float32Array(3 * MAXP), 3));
  gPC.setAttribute("aE", new THREE.BufferAttribute(new Float32Array(MAXP), 1));
  gPC.setAttribute("aCol", new THREE.BufferAttribute(new Float32Array(3 * MAXP), 3));
  const puntosCuerpos = new THREE.Points(gPC, materialPuntos());
  puntosCuerpos.frustumCulled = false; puntosCuerpos.renderOrder = 20;
  escenaHDR.add(puntosCuerpos);

  // ---- (20-dic) halo de las fuentes brillantes: PSF del ojo (Spencer et al. 1995, fotópica) ----
  /* P(θ) = 0,384 f0 + 0,478 f1 + 0,138 f2 (θ en grados): f0 = 2,61·10⁶ e^(−(θ/0,02)²), f1 = 20,91/(θ+0,02)³,
   * f2 = 72,37/(θ+0,02)². La parte de P a menos de ~1,5 píxeles se deja en la imagen (nitidez); el resto se reparte
   * por octavas de radio en una pirámide de imágenes reducidas (cada nivel ≈ gaussiana de σ ≈ 0,75·2^j píxeles) y se
   * suma: salida = I·(1 − Σw) + Σ w_j·nivel_j, con lo que la energía se conserva y un fondo uniforme no cambia. */
  const PSF = { niveles: [], sube: [], J: 8, w: new Float32Array(8), clave: "" };
  const psfP = t => 0.384 * 2.61e6 * Math.exp(-((t / 0.02) ** 2)) + 0.478 * 20.91 / (t + 0.02) ** 3 + 0.138 * 72.37 / (t + 0.02) ** 2;
  const PSF_TOT = (() => { let e = 0; for (let t = 5e-5; t < 90; t *= 1.01) e += psfP(t) * 2 * Math.PI * t * t * 0.00995; return e; })();
  // a, b: semiancho y semialto de la imagen (grados). Los niveles más gruesos son casi uniformes en el encuadre y,
  // con el borde repetido, devolvían dentro la energía que cae fuera (velo ×1,9 a 20° del Sol): se pondera cada radio
  // por la fracción de la circunferencia que queda dentro de la imagen para una fuente en el centro.
  function pesosPSF(pixGrados, a, b) {
    const clave = pixGrados.toPrecision(3) + "/" + a.toPrecision(3) + "/" + b.toPrecision(3);
    const dentro = t => Math.max(0, Math.asin(Math.min(1, b / t)) - Math.acos(Math.min(1, a / t))) / (Math.PI / 2);
    const tMax = Math.hypot(a, b);
    if (clave === PSF.clave) return PSF.w;
    const w = new Float32Array(PSF.J), r0 = 1.5 * pixGrados;
    for (let t = r0; t < Math.min(90, tMax); t *= 1.01) {
      const e = psfP(t) * 2 * Math.PI * t * t * 0.00995 / PSF_TOT * dentro(t);
      // nivel cuyo radio característico (≈1,2 σ_j) corresponde a t
      const x = Math.log2(t / (1.2 * 0.75 * pixGrados)), j = Math.max(1, Math.min(PSF.J, x)), j0 = Math.floor(j), f = j - j0;
      w[j0 - 1] += e * (j0 < PSF.J ? 1 - f : 1); if (j0 < PSF.J) w[j0] += e * f;
    }
    PSF.w = w; PSF.clave = clave;
    return w;
  }
  const rtPir = Object.assign({}, rtHDR);
  const uniBaja = { tFuente: { value: null }, uTx: { value: new THREE.Vector2(1, 1) } };
  const escenaBaja = new THREE.Scene();
  escenaBaja.add(Object.assign(new THREE.Mesh(triangulo, new THREE.ShaderMaterial({
    uniforms: uniBaja, vertexShader: VS_PANTALLA, depthTest: false, depthWrite: false,
    fragmentShader: `
      uniform sampler2D tFuente; uniform vec2 uTx; varying vec2 vNdc;
      vec3 m(vec2 d) { return texture2D(tFuente, vNdc * 0.5 + 0.5 + d * uTx).rgb; }
      void main(){             // reducción a la mitad con el filtro de 13 muestras (Jimenez 2014)
        vec3 c = m(vec2(0.0)) * 0.125;
        c += (m(vec2(-1.0, -1.0)) + m(vec2(1.0, -1.0)) + m(vec2(-1.0, 1.0)) + m(vec2(1.0, 1.0))) * 0.125;
        c += (m(vec2(-2.0, 0.0)) + m(vec2(2.0, 0.0)) + m(vec2(0.0, -2.0)) + m(vec2(0.0, 2.0))) * 0.0625;
        c += (m(vec2(-2.0, -2.0)) + m(vec2(2.0, -2.0)) + m(vec2(-2.0, 2.0)) + m(vec2(2.0, 2.0))) * 0.03125;
        gl_FragColor = vec4(c, 1.0);
      }` })), { frustumCulled: false }));
  function piramidePSF() {
    let src = hdr, w = hdrW, h = hdrH;
    for (let j = 0; j < PSF.J; j++) {
      w = Math.max(1, w >> 1); h = Math.max(1, h >> 1);
      let rt = PSF.niveles[j];
      if (!rt) rt = PSF.niveles[j] = new THREE.WebGLRenderTarget(w, h, rtPir);
      else if (rt.width !== w || rt.height !== h) rt.setSize(w, h);
      uniBaja.tFuente.value = src.texture; uniBaja.uTx.value.set(1 / src.width, 1 / src.height);
      R.setRenderTarget(rt); R.render(escenaBaja, camOrto);
      src = rt;
    }
  }

  // ---- exposición (pantalla) ----
  const uniPost = { tHDR: { value: null }, uCurva: { value: 1 }, uMes: { value: 0 }, uInvEsc: { value: 1 }, uBal: { value: new THREE.Vector3(1, 1, 1) },
    uPSF: { value: 0 }, uPS: { value: 0 }, tVelo: { value: null }, uTxV: { value: new THREE.Vector2() } };
  // velo de deslumbramiento: suma ponderada de los niveles de la pirámide (común a la pantalla y a la medida)
  // La suma se hace con una cadena de ampliaciones (de lo grueso a lo fino, U_j = w_j·D_j + tienda(U_{j+1})): cada
  // nivel pasa por varias tiendas sucesivas y el halo sale redondo (una sola ampliación bilineal lo dejaba cuadrado).
  const GLSL_TIENDA = `
      vec3 tienda(sampler2D t, vec2 uv, vec2 d) {      // ampliación con filtro de tienda de 9 muestras
        vec3 c = texture2D(t, uv).rgb * 4.0;
        c += (texture2D(t, uv + vec2(d.x, 0.0)).rgb + texture2D(t, uv - vec2(d.x, 0.0)).rgb + texture2D(t, uv + vec2(0.0, d.y)).rgb + texture2D(t, uv - vec2(0.0, d.y)).rgb) * 2.0;
        c += texture2D(t, uv + d).rgb + texture2D(t, uv - d).rgb + texture2D(t, uv + vec2(d.x, -d.y)).rgb + texture2D(t, uv + vec2(-d.x, d.y)).rgb;
        return c / 16.0;
      }`;
  const GLSL_VELO = `
      uniform float uPSF; uniform float uPS; uniform sampler2D tVelo; uniform vec2 uTxV;
      ${GLSL_TIENDA}
      vec3 velo(vec2 uv) { return tienda(tVelo, uv, uTxV); }`;
  const uniSube = { tD: { value: null }, tU: { value: null }, uW: { value: 0 }, uTxU: { value: new THREE.Vector2() }, uHayU: { value: 0 } };
  const escenaSube = new THREE.Scene();
  escenaSube.add(Object.assign(new THREE.Mesh(triangulo, new THREE.ShaderMaterial({
    uniforms: uniSube, vertexShader: VS_PANTALLA, depthTest: false, depthWrite: false,
    fragmentShader: `uniform sampler2D tD; uniform sampler2D tU; uniform float uW; uniform vec2 uTxU; uniform float uHayU; varying vec2 vNdc;
      ${GLSL_TIENDA}
      void main(){ vec2 uv = vNdc * 0.5 + 0.5;
        vec3 c = uW * texture2D(tD, uv).rgb;
        if (uHayU > 0.5) c += tienda(tU, uv, uTxU);
        gl_FragColor = vec4(c, 1.0); }` })), { frustumCulled: false }));
  function subirPSF(w) {                       // U_j = w_j·D_j + tienda(U_{j+1}); devuelve U_0
    let U = null;
    for (let j = PSF.J - 1; j >= 0; j--) {
      const D = PSF.niveles[j];
      let rt = PSF.sube[j];
      if (!rt) rt = PSF.sube[j] = new THREE.WebGLRenderTarget(D.width, D.height, rtPir);
      else if (rt.width !== D.width || rt.height !== D.height) rt.setSize(D.width, D.height);
      uniSube.tD.value = D.texture; uniSube.uW.value = w[j];
      uniSube.uHayU.value = U ? 1 : 0;
      if (U) { uniSube.tU.value = U.texture; uniSube.uTxU.value.set(1 / U.width, 1 / U.height); }
      R.setRenderTarget(rt); R.render(escenaSube, camOrto);
      U = rt;
    }
    return U;
  }
  // Medida del velo en 64×64 para la exposición: el Sol fuera del 1 % más brillante de los píxeles no movía la
  // exposición, pero su halo sí ocupa la imagen; sin esto, con el Sol en el encuadre y cielo negro todo salía blanco.
  const rtVelo = new THREE.WebGLRenderTarget(64, 64, Object.assign({}, rtHDR, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }));
  const bufVelo = HDR32 ? new Float32Array(64 * 64 * 4) : new Uint16Array(64 * 64 * 4);
  let veloMed = null;                         // luminancia del velo (unidades de la imagen HDR / esc), 64×64
  const escenaVelo = new THREE.Scene();
  escenaVelo.add(Object.assign(new THREE.Mesh(triangulo, new THREE.ShaderMaterial({
    uniforms: uniPost, vertexShader: VS_PANTALLA, depthTest: false, depthWrite: false,
    fragmentShader: `varying vec2 vNdc; ${GLSL_VELO}
      void main(){ gl_FragColor = vec4(min(velo(vNdc * 0.5 + 0.5), vec3(${HDR32 ? "1e30" : "6e4"})), 1.0); }` })), { frustumCulled: false }));
  function medirVelo(esc) {
    R.setRenderTarget(rtVelo); R.render(escenaVelo, camOrto);
    R.readRenderTargetPixels(rtVelo, 0, 0, 64, 64, bufVelo);
    const v = veloMed || (veloMed = new Float32Array(64 * 64)), f = HDR32 ? x => x : mediaHalf;
    for (let i = 0; i < 64 * 64; i++) {
      const y = (0.2126 * f(bufVelo[4 * i]) + 0.7152 * f(bufVelo[4 * i + 1]) + 0.0722 * f(bufVelo[4 * i + 2])) / esc;
      v[i] = isFinite(y) ? y : 0;
    }
  }

  escenaPost.add(Object.assign(new THREE.Mesh(triangulo, new THREE.ShaderMaterial({
    uniforms: uniPost, vertexShader: VS_PANTALLA, depthTest: false, depthWrite: false,
    fragmentShader: `
      uniform sampler2D tHDR; uniform int uCurva; uniform float uMes; uniform float uInvEsc; uniform vec3 uBal; varying vec2 vNdc;
      ${GLSL_VELO}
      vec3 srgb(vec3 c){ return mix(12.92 * c, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
      void main(){
        vec2 uv = vNdc * 0.5 + 0.5;
        vec3 c = texture2D(tHDR, uv).rgb;
        if (uPSF > 0.5) {
          c = c * (1.0 - uPS) + velo(uv);
        }
        c *= uBal;                      // adaptación cromática a la estrella (von Kries en RGB; 1 en el Sistema Solar)
        float Y = dot(c, vec3(0.2126, 0.7152, 0.0722));
        if (uMes > 0.5) {               // visión mesópica: pérdida de color de 3 a 0,01 cd/m² (sin desplazamiento de Purkinje)
          float s = clamp(log(max(Y * uInvEsc, 1e-9) / 0.01) / log(300.0), 0.0, 1.0);
          c = mix(Y * vec3(0.87, 0.97, 1.30) / 0.9726, c, s);
        }
        float y = uCurva == 0 ? min(Y, 1.0) : 1.0 - exp(-1.6 * Y);
        c *= y / max(Y, 1e-9);
        float m = max(max(c.r, c.g), c.b);
        if (m > 1.0) c = mix(c / m, vec3(1.0), min(1.0, (m - 1.0) * 0.5));   // saturación hacia el blanco
        gl_FragColor = vec4(srgb(clamp(c, 0.0, 1.0)), 1.0);
      }` })), { frustumCulled: false }));

  // ---- rejilla acimutal (marco local: x = este, y = arriba, z = -norte) ----
  function dirAzAlt(az, alt) { return [Math.sin(az) * Math.cos(alt), Math.sin(alt), -Math.cos(az) * Math.cos(alt)]; }
  {
    const v = [];
    const seg = (a1, h1, a2, h2) => { v.push(...dirAzAlt(a1, h1), ...dirAzAlt(a2, h2)); };
    for (let h = -80; h <= 80; h += 10) for (let a = 0; a < 360; a += 2) seg(a * DEG, h * DEG, (a + 2) * DEG, h * DEG);
    for (let a = 0; a < 360; a += 15) for (let h = -88; h < 88; h += 2) seg(a * DEG, h * DEG, a * DEG, (h + 2) * DEG);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(v), 3));
    const rej = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x5f8fbf, transparent: true, opacity: 0.28, depthTest: false }));
    rej.frustumCulled = false; rej.name = "rejilla";
    escenaSup.add(rej);
    const hz = [];
    for (let a = 0; a < 360; a += 1) hz.push(...dirAzAlt(a * DEG, 0), ...dirAzAlt((a + 1) * DEG, 0));
    const gh = new THREE.BufferGeometry();
    gh.setAttribute("position", new THREE.BufferAttribute(new Float32Array(hz), 3));
    const lh = new THREE.LineSegments(gh, new THREE.LineBasicMaterial({ color: 0x9fbf7f, transparent: true, opacity: 0.45, depthTest: false }));
    lh.frustumCulled = false; lh.name = "horizonte";
    escenaSup.add(lh);
  }

  // ---- etiquetas ----
  function etiqueta(texto, clase) {
    const div = document.createElement("div");
    div.className = "et " + (clase || ""); div.textContent = texto;
    const o = new THREE.CSS2DObject(div);
    escenaSup.add(o);
    return o;
  }
  const etCuerpos = {};
  for (const c of S.lista) etCuerpos[c.id] = etiqueta(c.nombre, esEstrella(c) ? "sol" : "");
  const etEstrellas = nombresEstrellas.map(s => Object.assign(etiqueta(s.nombre, "estrella"), { u: s.u, V: s.V }));
  const etCardinales = [["N", 0], ["E", 90], ["S", 180], ["O", 270]].map(([t, a]) => {
    const o = etiqueta(t, "cardinal"); o.position.set(...dirAzAlt(a * DEG, 0.5 * DEG).map(x => x * 0.9)); return o;
  });

  // ---------------- interfaz ----------------
  const selCuerpo = $("cuerpo"), selMirar = $("mirar");
  for (const c of S.lista) {
    if (c.obs) selCuerpo.add(new Option(c.nombre, c.id));
    selMirar.add(new Option(c.nombre, c.id));
  }
  selMirar.add(new Option("(libre)", 0), 0);
  /* Elección en dos pasos (18-dic): primero el sistema (planeta principal) y después el cuerpo (el planeta o uno de
   * sus satélites). En los cuerpos sin satélites observables basta el sistema y se oculta la segunda lista. */
  const selSis = $("sistema"), raizDe = id => S.cuerpo(id).raiz || S.cuerpo(id).padre || id;
  const miembros = {};
  for (const c of S.lista) if (c.obs) (miembros[raizDe(c.id)] = miembros[raizDe(c.id)] || []).push(c.id);
  for (const r of Object.keys(miembros).sort((a, b) => S.lista.indexOf(S.cuerpo(+a)) - S.lista.indexOf(S.cuerpo(+b))))
    selSis.add(new Option(S.cuerpo(+r).nombre, r));
  function sincronizarSistema() {
    const r = raizDe(+selCuerpo.value);
    selSis.value = r;
    for (const o of selCuerpo.options) o.hidden = raizDe(+o.value) !== r;
    const uno = miembros[r].length < 2;
    $("etCuerpo").style.display = selCuerpo.style.display = uno ? "none" : "";
    opcionesMirar();
  }
  /* «Centrar en» y «Situarse con … a 30°» (19-dic): solo el Sol y el planeta del satélite; Plutón y Caronte, sistema doble */
  const companeroDe = id => +id === 999 ? 901 : +id === 901 ? 999 : (S.cuerpo(+id).padre || 0);
  function opcionesMirar() {
    const id = +selCuerpo.value, comp = companeroDe(id);
    // sistema propio: también las otras estrellas y los satélites del cuerpo
    const mas = MUNDO ? S.lista.filter(c => c.id !== 10 && c.id !== comp && (esEstrella(c) || c.padre === id)).map(c => c.id) : [];
    const vale = v => v === 0 || v === 10 || (comp && v === comp) || mas.includes(v);
    for (const o of selMirar.options) o.hidden = !vale(+o.value);
    if (!vale(+selMirar.value)) { selMirar.value = 0; st.seguir = 0; }
    const sI = $("irA"); if (!sI) return;
    sI.innerHTML = "";
    sI.add(new Option("(elige)", ""));
    sI.add(new Option(MUNDO ? NOM_SOL : "el Sol", 10));
    if (comp) sI.add(new Option(S.cuerpo(comp).nombre, comp));
    for (const v of mas) sI.add(new Option(S.cuerpo(v).nombre, v));
  }
  selSis.addEventListener("change", () => {
    const m = miembros[+selSis.value];
    selCuerpo.value = m.includes(+selSis.value) ? +selSis.value : m[0];
    selCuerpo.dispatchEvent(new Event("change"));
  });
  selCuerpo.addEventListener("change", sincronizarSistema);
  function leerCfg() {
    st.cfg.cuerpo = +selCuerpo.value;
    st.cfg.modo = $("modo").value;
    st.cfg.lat = parseFloat($("lat").value.replace(",", ".")) || 0;
    st.cfg.lon = parseFloat($("lon").value.replace(",", ".")) || 0;
    const h = parseFloat($("altura").value.replace(",", ".")) || 0;
    st.cfg.h = st.cfg.modo === "superficie" ? h / 1000 : h;            // m en superficie, km en altura fija
    $("uAltura").textContent = st.cfg.modo === "superficie" ? "m" : "km";
    const ep = S.estacionariaPosible(st.cfg.cuerpo);
    const aviso = $("avisoObs");
    aviso.textContent = "";
    if (st.cfg.modo === "estacionaria" && !ep.posible) {
      aviso.textContent = "No existe órbita estacionaria: el radio síncrono (" + fmtDist(ep.r) +
        ") supera la mitad del radio de Hill (" + fmtDist(ep.hill) + "). Se usa la superficie.";
      st.cfg.modo = "superficie"; st.cfg.h = 0.0017;
    } else if (st.cfg.modo === "estacionaria") {
      aviso.textContent = "Órbita estacionaria: r = " + fmtDist(ep.r) + " (radio de Hill " + fmtDist(ep.hill) + ").";
    } else if (st.cfg.modo === "altura") {
      aviso.textContent = "Punto fijo respecto a la superficie (no es una órbita libre salvo a la altura estacionaria).";
    }
    const cu = S.cuerpo(st.cfg.cuerpo);
    if (cu.id === 607) aviso.textContent += " Hiperión: rotación caótica integrada con las ecuaciones de Euler y el par de Saturno, " +
      "desde un estado inicial representativo (giro de 72°/día cerca del eje largo); la orientación no reproduce la real.";
    else if (cu.rot.aviso) aviso.textContent += " " + cu.nombre + ": " + cu.rot.aviso + ".";
  }
  ["cuerpo", "modo", "lat", "lon", "altura"].forEach(id => $(id).addEventListener("change", leerCfg));
  // nivel de detalle cercano: cambia el sombreador (#define NIVEL_DET) y lo recompila
  function ponerNivelDet(n) { st.nivelDet = n === 2 ? 3 : n; }
  /* Contraste del detalle (19-dic, a petición suya): exageración de la profundidad de los cráteres pequeños y del
   * tamaño y la cobertura de las rocas. «Realista» = poblaciones medidas; los demás valores no son realistas. */
  st.exDet = 1;
  if ($("exDetalle")) $("exDetalle").addEventListener("change", e => { st.exDet = +e.target.value || 1; });     // el sombreador se adapta en variante()
  /* Variante del sombreador (19-dic). Compilar todo el sombreador cuesta ≈2,5 s en la Intel Iris Xe (9-11 s con
   * detalle medio o alto); sin las partes que no aportan nada al observador actual baja a 0,3-1,2 s. Se incluye:
   * atmósfera delgada o gruesa solo si el observador está dentro de ella; relieve y detalle solo con la casilla;
   * anillos solo si algún sistema de anillos es apreciable: el intervalo radial más brillante del perfil, con la
   * geometría actual (I/F de dispersión simple, Cuzzi et al. 1984), debe superar medio nivel de gris con la
   * exposición actual y el 0,1 % de la radiancia del disco de su planeta (contraste mínimo). Histéresis ×4 para
   * no recompilar por pequeños cambios de exposición. Three.js guarda cada variante compilada. */
  let anillosAprec = [0, 0, 0, 0], tVarAnillos = 0;
  function variante(t, fino) {
    const u = uniRayos, m = mallaRayos.material, d = m.defines;
    const atm = u.uAtm.value | 0, rel = u.uTer.value.x > 0.5 ? 1 : 0;
    let an = d.ANILLOS;
    if (!fino && t - tVarAnillos > 1000) {
      tVarAnillos = t;
      const mx = Math.max(...anillosAprec);
      an = d.ANILLOS ? (mx > 0.25 ? 1 : 0) : (mx > 1 ? 1 : 0);
    }
    const nd = rel ? st.nivelDet : 0;
    if (d.ATM !== atm || d.RELIEVE !== rel || d.ANILLOS !== an || d.NIVEL_DET !== nd) {
      d.ATM = atm; d.RELIEVE = rel; d.ANILLOS = an; d.NIVEL_DET = nd; m.needsUpdate = true;
    }
  }
  if ($("nivelDetalle")) { $("nivelDetalle").value = String(st.nivelDet); $("nivelDetalle").addEventListener("change", () => ponerNivelDet(+$("nivelDetalle").value)); }
  // si la tarjeta gráfica no termina un cuadro a tiempo, Windows la reinicia y el contexto WebGL se pierde
  lienzo.addEventListener("webglcontextlost", ev => {
    ev.preventDefault();
    const a = document.createElement("div"); a.className = "aviso";
    a.style.cssText = "position:absolute;left:12px;right:12px;top:45%;text-align:center;z-index:50";
    a.textContent = "La tarjeta gráfica ha dejado de responder (cuadro demasiado costoso). Recarga la página; si ocurre con el detalle cercano, elige un nivel más bajo.";
    lienzo.parentElement.appendChild(a);
  });
  // Al cambiar de cuerpo, la vista sigue a su planeta (o al Sol, si es un planeta)
  function seguirPorDefecto() {
    const c = S.cuerpo(+selCuerpo.value);
    st.seguir = c.padre || 10; selMirar.value = st.seguir;
  }
  // «Centrar en» empieza en (libre) y no cambia al cambiar de cuerpo (petición de 18-dic); las configuraciones predefinidas sí lo fijan
  $("modo").addEventListener("change", () => {
    $("altura").value = $("modo").value === "superficie" ? "1,7" : "1000";
    $("lat").disabled = $("lon").disabled = $("altura").disabled = $("modo").value === "estacionaria";
    leerCfg();
  });
  selMirar.value = st.seguir;
  selMirar.addEventListener("change", () => { st.seguir = +selMirar.value; });

  function ponerFecha() {
    const f = N.fechaDeJdUTC(st.jdUTC);
    if (MUNDO && $("mundoT")) { const d = N.tdbDeUtc(st.jdUTC) - S.ef.jd0; $("mundoT").textContent = `t = ${fmt(d, 2)} d (${fmt(d / 365.25, 3)} años) desde el inicio, de ${fmt(MUNDO.dias / 365.25, 2)} años integrados`; }
    $("fecha").value = f.toISOString().slice(0, 16);
  }
  $("fecha").addEventListener("change", () => {
    const f = new Date($("fecha").value + "Z");
    if (!isNaN(f)) st.jdUTC = N.jdUTCdeFecha(f);
  });
  const paso = d => () => { st.jdUTC += d; ponerFecha(); };
  $("menosDia").onclick = paso(-1); $("menosHora").onclick = paso(-1 / 24);
  $("masHora").onclick = paso(1 / 24); $("masDia").onclick = paso(1);
  $("ahora").onclick = () => { st.jdUTC = MUNDO ? JD_INI : N.jdUTCdeFecha(new Date()); ponerFecha(); };
  $("jugar").onclick = () => { st.jugando = !st.jugando; $("jugar").textContent = st.jugando ? "⏸" : "▶"; };
  /* Velocidad en fracciones del día solar del cuerpo propio (19-dic): periodo medio de la longitud del Sol en el marco
   * del cuerpo (rotación respecto al Sol; retrógrada en Venus, Urano y Plutón), medido con la orientación de la página
   * (incluye Hiperión) en 40 instantes de 2 h repartidos en la ventana de efemérides. */
  const cacheDia = {};
  function diaSolar(id) {
    if (cacheDia[id]) return cacheDia[id];
    const ef = S.ef, dir = jd => {
      const d = N.sub(ef.bar(10, jd).slice(0, 3), ef.bar(+id, jd).slice(0, 3));
      const u = N.mv(S.orient(+id, jd).M, d); return Math.atan2(u[1], u[0]);
    };
    // rotación síncrona de un planeta con su estrella: no hay día solar; se usa el periodo orbital
    if (MUNDO && S.cuerpo(+id).sincrona && !S.cuerpo(+id).padre) return (cacheDia[id] = S.cuerpo(+id).P);
    let w = 0; const n = 40, h = 1 / 12;
    // (20-dic) Hiperión: rotación caótica sin eje fijo; la proyección del Sol sobre el ecuador del cuerpo no sirve. Se usa
    // el módulo medio de la velocidad angular (ángulo de la rotación M(t+h)·M(t)ᵀ): el cielo gira a ese ritmo.
    if (+id === 607) {
      for (let k = 0; k < n; k++) {
        const jd = ef.jd0 + 1 + (ef.jd1 - ef.jd0 - 2) * k / (n - 1);
        const A = S.orient(607, jd).M, B = S.orient(607, jd + h).M;
        let tr = 0; for (let i = 0; i < 9; i++) tr += B[i] * A[i];     // traza de B·Aᵀ (matrices 3×3 en fila)
        w += Math.acos(Math.max(-1, Math.min(1, (tr - 1) / 2))) / h;
      }
      w /= n;
      return (cacheDia[id] = w > 1e-6 ? 2 * Math.PI / w : 365.25);
    }
    for (let k = 0; k < n; k++) {
      const jd = ef.jd0 + 1 + (ef.jd1 - ef.jd0 - 2) * k / (n - 1);
      let a = dir(jd + h) - dir(jd); a = ((a + 3 * Math.PI) % (2 * Math.PI)) - Math.PI; w += a / h;
    }
    w /= n;                                     // rad/día (negativo: el Sol avanza hacia el este)
    return (cacheDia[id] = Math.abs(w) > 1e-6 ? 2 * Math.PI / Math.abs(w) : 365.25);
  }
  const velReal = () => st.velFr > 0 ? st.velFr * diaSolar(st.cfg.cuerpo) * 86400 : 1;   // s simulados por s
  const fmtT = s => s < 90 ? fmt(s, 0) + " s" : s < 5400 ? fmt(s / 60, 1) + " min" : s < 172800 ? fmt(s / 3600, 1) + " h" : fmt(s / 86400, 1) + " d";
  function notaVel() {
    const c = S.cuerpo(st.cfg.cuerpo); if (!c || !$("velNota")) return;
    const d = diaSolar(c.id);
    $("velNota").textContent = (MUNDO && c.sincrona && !c.padre ? `${c.nombre} presenta siempre la misma cara a su estrella; se toma como día su periodo orbital` : `Día solar de ${c.nombre}`) + `: ${d < 2 ? fmt(d * 24, 2) + " h" : fmt(d, 2) + " d"}` +
      (st.velFr > 0 ? `; ahora ${fmtT(velReal())} por segundo.` : ".");
  }
  $("vel").addEventListener("change", () => { st.velFr = +$("vel").value; notaVel(); });
  $("vel").value = String(st.velFr);
  let cuerpoVel = null;

  $("expModo").addEventListener("change", () => { st.expModo = $("expModo").value; $("ev").disabled = st.expModo !== "fija"; });
  $("ev").addEventListener("input", () => { st.ev = +$("ev").value; });
  $("curva").addEventListener("change", () => { st.curva = $("curva").value; });
  $("oNombres").addEventListener("change", e => { st.nombres = e.target.checked; });
  $("oRejilla").addEventListener("change", e => { st.rejilla = e.target.checked; });
  $("oEstrellas").addEventListener("change", e => { st.estrellas = e.target.checked; });

  // ---- atmósfera (S3) ----
  // ---- atmósferas gruesas (S4): tablas DISORT de datos/atm_gruesas.js ----
  const GR = window.CIELO_GRUESAS || null;
  const decF = b => { const u = Uint8Array.from(atob(b), c => c.charCodeAt(0)); return new Float32Array(u.buffer); };
  if (GR) for (const id in GR.cuerpos) { const c = GR.cuerpos[id]; for (const k of ["L", "F", "tau", "beta0"]) c[k] = decF(c[k]); }
  /* Infrarrojo: datos/atm_gruesas_ir.js guarda la radiancia y el flujo promediados en los 8 subcanales; se
   * replican en las 8 posiciones para usar el mismo código (los pesos del gris son iguales). */
  const GRI = window.CIELO_GRUESAS_IR || null;
  if (GRI) for (const b in GRI.bandas) for (const id in GRI.bandas[b].cuerpos) {
    const c = GRI.bandas[b].cuerpos[id], L1 = decF(c.L), F1 = decF(c.F);
    c.L = new Float32Array(L1.length * 8); for (let i = 0; i < L1.length; i++) c.L.fill(L1[i], 8 * i, 8 * i + 8);
    c.F = new Float32Array(F1.length * 8); for (let i = 0; i < F1.length; i++) c.F.fill(F1[i], 8 * i, 8 * i + 8);
    for (const k of ["tau", "beta0", "tauK"]) c[k] = decF(c[k]);
  }
  const GG = GR || GRI;            // rejillas (μ0, elevación, φ, presión, factor), comunes a ambos ficheros
  // Tablas de la atmósfera gruesa del cuerpo en la banda actual (o null)
  function fuenteG(id) {
    if (esIR()) { const b = GRI && GRI.bandas[N.banda.clave]; return b && b.cuerpos[id] ? b.cuerpos[id] : null; }
    return GR && GR.cuerpos[id] ? GR.cuerpos[id] : null;
  }
  const ATM_GRUESA = { 299: "Venus", 606: "Titán" };
  // Descriptor común para la interfaz: atmósfera delgada (nucleo.js) o gruesa (tablas)
  function atmDe(id) {
    if (N.ATMOSFERAS[id]) return N.ATMOSFERAS[id];
    if (fuenteG(id)) {
      const c = Object.assign({}, GR ? GR.cuerpos[id] : {}, fuenteG(id));
      if (!c.nota) c.nota = c.nombre;
      return { gruesa: true, P: c.P, nombre: c.nota, part: { nombre: id === 299 ? "factor de nubes" : "factor de neblina", tau: 1, max: 1,
        ref: "1 = modelo de referencia; el factor multiplica la profundidad óptica de nubes o neblina" } };
    }
    return null;
  }
  function atmInterfaz() {
    const id = +selCuerpo.value, A = atmDe(id);
    const av = $("avisoAtm");
    $("oAtm").disabled = $("pAtm").disabled = !A;
    if ($("fsAtm")) $("fsAtm").hidden = !A && !ATM_GRUESA[id];      // sección plegable solo en cuerpos con atmósfera (20-dic)
    $("lPart").style.display = A && A.part ? "" : "none";
    if (A && A.part) {
      $("partNombre").textContent = A.part.nombre[0].toUpperCase() + A.part.nombre.slice(1);
      if (st.atm.tauP === null) st.atm.tauP = A.part.tau;
      $("tauP").value = fmt(st.atm.tauP, st.atm.tauP < 0.1 ? 3 : 2);
      $("tauP").title = A.gruesa ? A.part.ref : "Profundidad óptica vertical a 550 nm (0 a " + fmt(A.part.max, A.part.max < 0.1 ? 2 : 0) + "); referencia: " + (A.part.ref || "valor típico");
      $("lPart").firstChild.nextSibling.textContent = A.gruesa ? " (0 a 1) " : ": τ (550 nm) ";
    }
    const Pr = st.Preal !== undefined && N.ATMOSFERAS[id] ? st.Preal : (A ? A.P : 0), P = Pr * st.atm.pct / 100;
    if (A && A.gruesa) $("pAtmTxt").title = "Tablas para 10, 30 y 100 % de la presión real (interpolación logarítmica; por debajo del 10 % se usa el 10 %)";
    $("pAtmTxt").textContent = A ? `${st.atm.pct} % · ${P >= 1000 ? fmt(P / 1000, 1) + " kPa" : fmt(P, P < 10 ? 2 : 0) + " Pa"}` : "";
    av.textContent = A ? (A.gruesa ? "Atmósfera gruesa (DISORT, plano-paralela; solo con el observador en la superficie): " + A.nombre + "." :
      `${A.nombre}${[599, 699, 799, 899].includes(id) ? ", nivel de 1 bar, sin nubes" : ""}.`) :
      ATM_GRUESA[id] ? "Faltan las tablas datos\\" + (esIR() ? "atm_gruesas_ir.js" : "atm_gruesas.js") + ": se dibuja sin atmósfera." :
      "Sin atmósfera apreciable (exosfera de profundidad óptica despreciable).";
  }
  selCuerpo.addEventListener("change", () => { st.atm.tauP = null; atmInterfaz(); });
  $("oAtm").addEventListener("change", e => { st.atm.on = e.target.checked; });
  // el texto se actualiza al arrastrar; la tabla de dispersión múltiple (~0,1 s) se recalcula al soltar
  $("pAtm").addEventListener("input", () => { const k = st.atm.pct; st.atm.pct = +$("pAtm").value; atmInterfaz(); st.atm.pct = k; });
  $("pAtm").addEventListener("change", () => { st.atm.pct = +$("pAtm").value; atmInterfaz(); });
  $("tauP").addEventListener("change", () => {
    const A = atmDe(+selCuerpo.value); if (!A || !A.part) return;
    const v = parseFloat($("tauP").value.replace(",", "."));
    st.atm.tauP = isFinite(v) ? Math.max(0, Math.min(A.part.max, v)) : A.part.tau; atmInterfaz();
  });
  $("oLim").addEventListener("change", e => { st.mlim = e.target.checked; });
  $("oPSF").addEventListener("change", e => { st.psf = e.target.checked; });

  // ---- configuraciones predefinidas (S5): fechas dentro de la ventana de efemerides (dic 2026 - dic 2027) ----
  const PRESETS = [
    ["Saturno desde Titán, de día (visible)", { c: 606, lat: 10, lon: 20, f: "2026-12-31T04:46", mirar: 699, fov: 90, b: "vis" },
      "La neblina deja ver Saturno solo como un resplandor difuso; el Sol, a 15° de altura."],
    ["Saturno desde Titán, de día (2,02 µm)", { c: 606, lat: 10, lon: 20, f: "2026-12-31T21:34", mirar: 699, fov: 30, b: "b202" },
      "En la ventana de 2,02 µm la neblina es unas 10 veces más transparente: se distingue el disco de Saturno."],
    ["Saturno desde Titán, de noche", { c: 606, lat: 10, lon: 20, f: "2027-01-07T19:10", mirar: 699, fov: 60, b: "vis" },
      "Saturno iluminado por el Sol, visto a través de la neblina sin luz solar directa."],
    ["Saturno y sus anillos desde Jápeto", { c: 608, lat: 0, lon: 10, f: "2027-01-30T10:03", mirar: 699, fov: 12, b: "vis" },
      "La órbita de Jápeto está inclinada unos 15° respecto al plano de los anillos: se ven abiertos."],
    ["Saturno desde Mimas", { c: 601, lat: 30, lon: 20, f: "2026-12-30T23:58", mirar: 699, fov: 120, b: "vis" },
      "Saturno ocupa unos 50° del cielo; los anillos se ven casi en su propio plano."],
    ["Júpiter desde Ío", { c: 501, lat: 0, lon: 20, f: "2026-12-30T23:58", mirar: 599, fov: 40, b: "vis" },
      "Júpiter mide unos 19° de diámetro aparente."],
    ["Anillos de Júpiter desde Europa (en la sombra de Júpiter)", { c: 502, lat: 0, lon: 0, f: "2026-12-06T11:38", mirar: 599, fov: 60, b: "vis" },
      "Europa está en la sombra de Júpiter y el Sol queda detrás del planeta: el polvo de los anillos (g ≈ 0,6) dispersa la luz hacia delante y se ven como una línea fina en el plano ecuatorial."],
    ["Júpiter desde Europa, de día", { c: 502, lat: 10, lon: 15, f: "2026-12-31T19:39", mirar: 599, fov: 30, b: "vis" }, ""],
    ["Urano y sus anillos desde Miranda", { c: 705, lat: -20, lon: 15, f: "2026-12-30T23:58", mirar: 799, fov: 40, b: "vis" },
      "Anillos estrechos y oscuros (ϖ0 ≈ 0,03): apenas una línea."],
    ["Neptuno desde Tritón", { c: 801, lat: -30, lon: 20, f: "2026-12-30T23:58", mirar: 899, fov: 20, b: "vis" },
      "Atmósfera de N₂ de 1,4 Pa con neblina tenue."],
    ["Caronte desde Plutón", { c: 999, lat: 10, lon: 10, f: "2026-12-30T23:58", mirar: 901, fov: 20, b: "vis" },
      "Caronte está fijo en el cielo de Plutón (rotación síncrona mutua)."],
    ["La Tierra desde la Luna", { c: 301, lat: 0, lon: 30, f: "2026-12-30T23:58", mirar: 399, fov: 10, b: "vis" },
      "Noche lunar: la Tierra casi llena ilumina el suelo."],
    ["Ocaso en el cráter Gale (Marte)", { c: 499, lat: -5.4, lon: 137.4, f: "2027-01-01T02:22", mirar: 10, fov: 60, b: "vis" },
      "Polvo con fase de dos términos de Henyey-Greenstein, con el lóbulo estrecho más intenso en el azul: halo azulado de unos 10-15° alrededor del Sol (aproximación a la fase de Mie)."],
    ["Marte desde Fobos (cráter Stickney)", { c: 401, lat: 1, lon: -49, f: "2027-01-10T02:00", mirar: 499, fov: 70, b: "vis" },
      "Desde el interior de Stickney (9 km de diámetro). Marte mide unos 42° y no se desplaza en el cielo, porque Fobos gira de forma síncrona; en 7,65 h pasa por todas sus fases. Active «Relieve real del suelo» para ver el cráter."],
    ["Saturno desde Hiperión (rotación caótica)", { c: 607, lat: 20, lon: 30, f: "2027-06-01T00:00", mirar: 699, fov: 40, b: "vis" },
      "Use ▶ con 1 h/s: el cielo gira de forma irregular. Estado inicial representativo, no la orientación real."],
    ["Cielo de Venus en la superficie", { c: 299, lat: 0, lon: 0, f: "2027-01-08T06:42", mirar: 0, alt: 30, az: 95, fov: 100, b: "vis" },
      "92 bar de CO₂ bajo nubes de τ ≈ 28: luz difusa anaranjada."],
    ["Superficie de Venus a 1,28 µm", { c: 299, lat: 0, lon: 0, f: "2027-01-08T06:42", mirar: 0, alt: 10, az: 95, fov: 100, b: "b128" },
      "En la ventana de 1,28 µm se suma la emisión térmica del gas y del suelo a ~730 K."],
  ];
  // (20-dic) ordenadas por sistema, del interior al exterior, y dentro de cada uno el planeta y luego sus satélites
  // de dentro afuera (orden de los códigos NAIF: x99 el planeta, x01, x02… los satélites); el orden relativo se mantiene
  const ordenPre = c => Math.floor(c / 100) * 100 + (c % 100 === 99 ? 0 : c % 100);
  PRESETS.sort((a, b) => ordenPre(a[1].c) - ordenPre(b[1].c));
  const selPre = $("preset");
  selPre.add(new Option("(elija una configuración)", ""));
  const NOM_SIS = { 2: "Venus", 3: "Tierra y Luna", 4: "Marte", 5: "Júpiter", 6: "Saturno", 7: "Urano", 8: "Neptuno", 9: "Plutón y Caronte" };
  let grupoPre = null, sisPre = -1;
  PRESETS.forEach((p, i) => {
    const k = Math.floor(p[1].c / 100);
    if (k !== sisPre) { grupoPre = document.createElement("optgroup"); grupoPre.label = NOM_SIS[k] || ""; selPre.appendChild(grupoPre); sisPre = k; }
    grupoPre.appendChild(new Option(p[0], i));
  });
  let aplicandoPreset = false;
  // al cambiar de cuerpo a mano, la configuración predefinida deja de valer
  selCuerpo.addEventListener("change", () => { if (!aplicandoPreset) { selPre.value = ""; $("avisoPreset").textContent = ""; } });
  selPre.addEventListener("change", () => {
    const P = PRESETS[+selPre.value]; if (!P) { $("avisoPreset").textContent = ""; return; }
    aplicandoPreset = true;
    const q = P[1], pon = (id, v) => { $(id).value = v; $(id).dispatchEvent(new Event("change")); };
    pon("cuerpo", q.c); pon("modo", "superficie");
    pon("lat", String(q.lat).replace(".", ",")); pon("lon", String(q.lon).replace(".", ","));
    pon("fecha", q.f); st.jugando = false; $("jugar").textContent = "▶";
    st.atm.on = true; $("oAtm").checked = true; st.atm.pct = 100; $("pAtm").value = 100; st.atm.tauP = null; atmInterfaz();
    pon("banda", q.b); pon("mirar", q.mirar);
    if (!q.mirar) { st.az = q.az * DEG; st.alt = q.alt * DEG; }
    st.fov = q.fov; $("fov").value = fmt(q.fov, 1);
    $("avisoPreset").textContent = P[2];
    aplicandoPreset = false;
  });

  // mirar con el ratón; rueda = campo de visión
  let arrastre = null;
  lienzo.addEventListener("pointerdown", e => { arrastre = [e.clientX, e.clientY]; lienzo.setPointerCapture(e.pointerId); });
  lienzo.addEventListener("pointerup", () => { arrastre = null; });
  lienzo.addEventListener("pointermove", e => {
    if (!arrastre) return;
    const k = st.fov * DEG / lienzo.clientHeight;
    st.az -= (e.clientX - arrastre[0]) * k; st.alt += (e.clientY - arrastre[1]) * k;
    st.alt = Math.max(-89.9 * DEG, Math.min(89.9 * DEG, st.alt));
    arrastre = [e.clientX, e.clientY];
    if (st.seguir) { st.seguir = 0; selMirar.value = 0; }
  });
  lienzo.addEventListener("wheel", e => {
    e.preventDefault();
    st.fov = Math.max(0.05, Math.min(150, st.fov * Math.pow(1.15, Math.sign(e.deltaY))));
    $("fov").value = fmt(st.fov, st.fov < 1 ? 2 : 1);
  }, { passive: false });
  $("fov").addEventListener("change", () => { st.fov = Math.max(0.05, Math.min(150, parseFloat($("fov").value.replace(",", ".")) || 60)); });
  $("fov").value = fmt(st.fov, 1);

  // ---------------- cálculo de cada fotograma ----------------
  function matrizMundo(ob) {   // ICRF -> mundo (x = este, y = arriba, z = -norte), fila mayor
    const e = ob.este, u = ob.arriba, n = ob.norte;
    return [e[0], e[1], e[2], u[0], u[1], u[2], -n[0], -n[1], -n[2]];
  }
  const diag = (r, M) => [M[0] / r[0], M[1] / r[0], M[2] / r[0], M[3] / r[1], M[4] / r[1], M[5] / r[1], M[6] / r[2], M[7] / r[2], M[8] / r[2]];
  const transp = M => [M[0], M[3], M[6], M[1], M[4], M[7], M[2], M[5], M[8]];
  const bar3 = (id, jd) => S.ef.bar(id, jd).slice(0, 3);
  const angulo = (a, b) => Math.atan2(N.norm(N.cross(a, b)), N.dot(a, b));

  /* Sistemas propios: posibles segundas fuentes de luz de un cuerpo (se usa la más intensa en cada instante): las demás
   * estrellas, su planeta y, si es un planeta, el satélite que más luz refleja (∝ p R²/a²). */
  const cacheFuentes = {};
  function fuentesDe(c) {
    if (cacheFuentes[c.id]) return cacheFuentes[c.id];
    const sat = S.lista.filter(o => o.padre === c.id && !esEstrella(o)).sort((a, b) => b.p * (b.radios[0] / b.a) ** 2 - a.p * (a.radios[0] / a.a) ** 2);
    return (cacheFuentes[c.id] = S.lista.filter(o => o.id !== 10 && esEstrella(o)).map(o => o.id).concat(c.padre || [], sat.length ? sat[0].id : []));
  }
  /* Iluminación de un cuerpo en el instante jd, con su centro en B (baricéntrico) y orientación Mb:
   * dirección del Sol, radio angular del Sol, cuerpos que pueden eclipsarlo (marco del cuerpo) y
   * luz del planeta (o de la Luna, para la Tierra). */
  function iluminacion(c, B, Mb, jd, Pf = B) {
    const S0 = bar3(10, jd), ws = N.sub(S0, B), dS = N.norm(ws), us = N.mul(ws, 1 / dS);
    const rs = Math.asin(S.cuerpo(10).radios[0] / dS);
    const Rb = Math.max(...c.radios);
    const cand = [];
    for (const o of N.sistemaDe(S.lista, c.id)) {
      const w = N.sub(bar3(o.id, jd), B), d = N.norm(w);
      if (d > dS) continue;
      const Ro = S.radioMedio(o.id), rc = Math.asin(Math.min(1, Ro / d));
      const th = angulo(w, us);
      if (th < rs + rc + Math.asin(Math.min(1, Rb / d)) * 1.05) cand.push({ id: o.id, th, c: N.mv(Mb, w), R: Ro });
    }
    cand.sort((a, b) => a.th - b.th);
    const ecl = cand.slice(0, NC);
    // fracción visible del Sol en el centro (para fuentes puntuales y panel)
    const fCentro = S.fraccionSol(B, jd, ecl.map(e => e.id));
    // luz del planeta
    let luz2 = null;
    const fuentes = MUNDO ? fuentesDe(c) : [c.padre ? c.padre : (c.id === 399 ? 301 : 0)];
    for (const idF of fuentes) if (idF) {
      const F = bar3(idF, jd), wf = N.sub(F, B), dF = N.norm(wf);
      if (esEstrella(S.cuerpo(idF))) {          // segunda estrella (sistemas propios), con la fracción visible de su disco en Pf
        const cE = S.cuerpo(idF), E = eEstrella(cE, dF) * (esIR() ? N.colorIRestrella(cE.T) : 1) * S.fraccionSol(Pf, jd, N.sistemaDe(S.lista, c.id).map(o => o.id).concat(10), idF);
        if (!luz2 || E > luz2.E) luz2 = { E, dir: N.mv(Mb, N.mul(wf, 1 / dF)), col: esIR() ? [1, 1, 1] : tinteDe(cE.T), id: idF };
        continue;
      }
      const hsF = N.sub(S0, F), dSF = N.norm(hsF);
      const alfa = angulo(hsF, N.mul(wf, -1));
      const fot = S.fotometria(idF, dF, alfa, dSF);
      if (luz2 && luz2.E > fot.E * fIR(idF)) continue;
      luz2 = { E: fot.E * fIR(idF), dir: N.mv(Mb, N.mul(wf, 1 / dF)), col: colorCuerpo(S.cuerpo(idF).color), id: idF };
    }
    // (20-dic) satélites de Saturno: centro y polo de Saturno en el marco del cuerpo, para la sombra de los anillos
    let anS = null;
    if (c.padre === 699) {
      const M = S.orient(699, jd).M;
      anS = { c: N.mv(Mb, N.sub(bar3(699, jd), B)), z: N.mv(Mb, [M[6], M[7], M[8]]) };
    }
    return { s: N.mv(Mb, us), rs, dS, ecl, fCentro, luz2, anS };
  }
  /* (20-dic) Iluminancia en el observador debida a los anillos de Saturno (suma de I/F × área proyectada por radios;
   * sin descontar la parte tapada por el globo ni la que está en su sombra: unos pocos %) */
  function luzAnillos(ap, s, dS, jd) {
    const M = S.orient(699, jd).M, z = [M[6], M[7], M[8]], v = N.mul(ap.u, -1);
    const bz = N.dot(v, z), sz = N.dot(s, z), mu = Math.abs(bz), mu0 = Math.abs(sz);
    if (mu < 1e-5 || mu0 < 1e-5) return 0;
    const misma = Math.sign(bz) === Math.sign(sz), ca = N.dot(s, v);
    const n = 200, dr = (N.ANILLO_RMAX - N.ANILLO_RMIN) / n;
    let F = 0;
    for (let k = 0; k < n; k++) {
      const r = N.ANILLO_RMIN + (k + 0.5) * dr, a = N.anillo(r);
      if (a.tau > 0) F += N.anilloIF(a.tau, a.w, mu0, mu, misma, ca) * 2 * Math.PI * r * dr;
    }
    return N.eSol(dS) / Math.PI * F * mu / (ap.d * ap.d);
  }
  /* (20-dic) Transmisión de los anillos de Saturno hacia el Sol desde un punto P (baricéntrico, km) */
  function transAnillos(P, jd) {
    const Sat = bar3(699, jd), M = S.orient(699, jd).M, z = [M[6], M[7], M[8]];
    const ws = N.sub(bar3(10, jd), P), u = N.mul(ws, 1 / N.norm(ws)), sz = N.dot(u, z);
    if (Math.abs(sz) < 1e-6) return 1;
    const l = N.dot(N.sub(Sat, P), z) / sz;
    if (l <= 0) return 1;
    const X = N.sub(N.add(P, N.mul(u, l)), Sat), r = N.norm(X);
    const a = N.anillo(r);
    return a.tau > 0 ? Math.exp(-a.tau / Math.abs(sz)) : 1;
  }
  /* (20-dic) Luz de los anillos sobre Saturno: irradiancia relativa (E/E_sol en incidencia normal) en una rejilla de
   * latitud paramétrica (−90…90°, 5°) y hora solar (10°), integrando la radiancia de los anillos (anilloIF: cara iluminada
   * por reflexión, la otra por transmisión difusa) visible sobre el horizonte local; sombra del planeta en los anillos. */
  let cacheRS = { clave: "", tex: null };
  function tablaRS(sz) {
    const clave = String(Math.round(sz * 500));
    if (cacheRS.clave === clave) return cacheRS.tex;
    const Req = S.cuerpo(699).radios[0], fz = S.cuerpo(699).radios[2] / Req;
    const cs = Math.sqrt(Math.max(0, 1 - sz * sz)), sv = [cs, 0, sz], mu0 = Math.abs(sz);
    const NR = 40, NA = 72, r0 = N.ANILLO_RMIN / Req, r1 = N.ANILLO_RMAX / Req, dr = (r1 - r0) / NR, da = 2 * Math.PI / NA;
    const anR = [];
    for (let k = 0; k < NR; k++) { const r = r0 + (k + 0.5) * dr, a = N.anillo(r * Req); anR.push([r, a.tau, a.w]); }
    const Q = [];
    for (const [r, tau, w] of anR) if (tau > 0) for (let j = 0; j < NA; j++) {
      const a = (j + 0.5) * da, q = [r * Math.cos(a), r * Math.sin(a), 0];
      const b = q[0] * sv[0] + q[1] * sv[1], h = b * b - (r * r - 1);
      if (b < 0 && h > 0) continue;                                // en la sombra del planeta
      Q.push([q[0], q[1], tau, w, r * dr * da]);
    }
    const d = new Float32Array(36 * 37 * 4);
    if (mu0 > 1e-4) for (let il = 0; il < 37; il++) {
      const f = (-90 + 5 * il) * DEG;
      for (let io = 0; io < 36; io++) {
        const lo = (io + 0.5) * 10 * DEG;
        const P = [Math.cos(f) * Math.cos(lo), Math.cos(f) * Math.sin(lo), fz * Math.sin(f)];
        let n = [P[0], P[1], P[2] / (fz * fz)]; const nn = Math.hypot(...n); n = n.map(x => x / nn);
        const misma = (P[2] >= 0) === (sz >= 0);
        let E = 0;
        for (const [qx, qy, tau, w, dA] of Q) {
          const dx = qx - P[0], dy = qy - P[1], dz = -P[2], L2 = dx * dx + dy * dy + dz * dz, L = Math.sqrt(L2);
          const cp = (n[0] * dx + n[1] * dy + n[2] * dz) / L; if (cp <= 0) continue;
          const cq = Math.abs(dz) / L; if (cq < 1e-4) continue;
          const ca = -(sv[0] * dx + sv[1] * dy + sv[2] * dz) / L;
          E += N.anilloIF(tau, w, mu0, cq, misma, ca) / Math.PI * cp * cq * dA / L2;
        }
        d[4 * (il * 36 + io)] = E;
      }
    }
    if (cacheRS.tex) cacheRS.tex.dispose();
    const t = new THREE.DataTexture(d, 36, 37, THREE.RGBAFormat, THREE.FloatType);
    t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true;
    cacheRS = { clave, tex: t };
    return t;
  }

  /* Estación del cuerpo propio: Ls, presión real en superficie (Marte y Plutón variables) y suelo local */
  function estacion(propio, jd) {
    const id = propio.id, A = N.ATMOSFERAS[id];
    const Ls = (propio.tipo === "planeta" && !(MUNDO && (propio.sincrona || propio.oblicuidad < 0.5))) || id === 999 || id === 801 ? N.longitudSolar(S, id, jd) / DEG : null;
    const AG = atmDe(id);
    let P = AG ? AG.P : 0, notaP = "";
    if (id === 499 && A) { P = A.P * N.presionMarte(Ls * DEG); notaP = "media global según Ls (Viking Lander 1)"; }
    if (id === 999 && A) {
      const anio = 2000 + (jd - N.J2000) / 365.25, r = N.presionPluton(anio);
      P = r.P; notaP = r.fuera ? "fuera del intervalo medido (1988-2020): valor extremo mantenido" : "interpolada entre ocultaciones";
    }
    const suelo = st.cfg.modo === "superficie" ? N.sueloLocal(id, st.cfg.lat, st.cfg.lon, Ls === null ? 0 : Ls) : null;
    // (20-dic) con relieve, la base de la atmósfera es el suelo del lugar: presión y polvo a la altura h0 sobre la
    // referencia (caldera del Olympus, 21 km: ≈90 Pa en vez de 610). Atmósferas gruesas: las tablas DISORT se
    // interpolan en el factor de presión (0,1-1), lo que equivale a quitar las capas bajas (aproximación).
    st.fAltP = 1; st.fAltA = 1;
    const h0 = st.cfg.modo === "superficie" && st.hBase ? st.hBase : 0;
    const gruesa = !!(AG && AG.gruesa);
    if ((A || gruesa) && h0) {
      const Rm = S.radioMedio(id), g = propio.gm / (Rm * Rm) * 1e3;
      // escala de altura del gas junto al suelo; Venus y Titán (sin entrada en ATMOSFERAS): 15,9 y 20 km
      const Hg = A ? 8.314462 * A.T / (A.mu * 1e-3 * g) / 1000 : id === 299 ? 15.9 : 20;
      st.fAltP = Math.exp(-h0 / Hg); st.fAltA = A && A.part ? Math.exp(-h0 / A.part.H) : 1;
      P *= st.fAltP;
      const Pojo = P * Math.exp(-(st.hExtra || 0) / Hg);
      notaP = (notaP ? notaP + "; " : "") + "en la base (suelo exterior al relieve) a " + h0.toFixed(1).replace(".", ",") + " km sobre la referencia" +
        (st.hExtra > 0.05 ? "; en el observador ≈ " + fmt(Pojo, Pojo < 10 ? 2 : 0) + " Pa" : "");
    }
    st.Preal = P;
    return { Ls, P, notaP, suelo, gruesa: !!(AG && AG.gruesa) };
  }

  function calcular(jd, pix) {
    const ob = S.observador(st.hExtra && st.cfg.modo === "superficie" ? Object.assign({}, st.cfg, { h: (st.cfg.h || 0) + st.hExtra }) : st.cfg, jd);
    const Q = matrizMundo(ob);
    const QT = transp(Q);
    const propio = S.cuerpo(st.cfg.cuerpo);
    const items = [];
    for (const c of S.lista) {
      if (c.id === propio.id) continue;
      const ap = S.aparente(c.id, ob);
      const Rmax = Math.max(...c.radios);
      const it = { c, ap, d: ap.d, uW: N.mv(Q, ap.u), rhoAng: Math.asin(Math.min(1, Rmax / ap.d)), ...S.acimutAltura(ap.u, ob) };
      if (esEstrella(c)) {
        it.E = eEstrella(c, ap.d); it.alfa = 0; it.frac = 1;
        if (c.id !== 10 && esIR()) it.E *= N.colorIRestrella(c.T);
      } else {
        const hs = S.haciaSol(ap), dS = N.norm(hs), s = N.mul(hs, 1 / dS);
        it.sol = s; it.dS = dS;
        it.alfa = Math.acos(Math.max(-1, Math.min(1, -N.dot(s, ap.u))));
        it.frac = (1 + Math.cos(it.alfa)) / 2;
        const fot = S.fotometria(c.id, ap.d, it.alfa, dS);
        it.E = fot.E; it.fcal = fot.f;
        if (c.id === 699) it.E += luzAnillos(ap, s, dS, jd);      // (20-dic) magnitud de Saturno con anillos
        const th = termica(c, dS);
        it.Eth = th ? eTermica(S.radioMedio(c.id), ap.d, it.alfa, th) : 0;
      }
      it.mag = N.magnitudDeE(it.E);
      items.push(it);
    }
    items.sort((a, b) => a.d - b.d);
    const sobre = it => it.alt > -ob.dip - it.rhoAng;
    for (let i = 0; i < items.length; i++) {
      const a = items[i];
      a.oculto = !sobre(a);
      for (let j = 0; j < i && !a.oculto; j++) {
        const b = items[j];
        if (angulo(a.ap.u, b.ap.u) + a.rhoAng < b.rhoAng * 0.999) a.oculto = true;
      }
    }
    // iluminación del propio cuerpo y del observador
    const Bp = bar3(propio.id, jd);
    const ilP = iluminacion(propio, Bp, ob.O.M, jd, ob.pos);
    const ecObs = N.sistemaDe(S.lista, propio.id).map(o => o.id);
    let fSolObs = S.fraccionSol(ob.pos, jd, ecObs);
    if (propio.padre === 699 || propio.id === 699) fSolObs *= transAnillos(ob.pos, jd);    // (20-dic) sombra de los anillos
    const est = estacion(propio, jd);
    return { ob, Q, QT, propio, items, pix, ilP, fSolObs, est };
  }

  /* Emisión térmica en la banda (infrarrojo): cuerpos sin atmósfera apreciable, equilibrio instantáneo con
   * T = T_ss μ0^¼ (ε = 0,9, albedo de Bond ≈ 0,6 p). Devuelve [prefactor en unidades internas, c2/λ, T_ss, 1]. */
  function termica(c, dS) {
    if (!esIR() || esEstrella(c) || N.ATMOSFERAS[c.id] || atmDe(c.id) || c.id === 399) return null;
    const B = N.banda, l = B.lc / 1000;
    return [0.9 * 1.191042e8 / Math.pow(l, 5) / B.kB, 14387.77 / l, N.T_SUBSOLAR(Math.min(0.9, 0.6 * c.p), dS), 1];
  }
  // Irradiancia térmica de un cuerpo no resuelto (unidades internas), integración sobre el disco
  function eTermica(Rk, d, alfa, th, M = 24) {
    const s = [Math.sin(alfa), 0, Math.cos(alfa)]; let suma = 0;
    for (let i = 0; i < M; i++) for (let j = 0; j < M; j++) {
      const x = -1 + (2 * i + 1) / M, y = -1 + (2 * j + 1) / M, rr = x * x + y * y;
      if (rr >= 1) continue;
      const mu0 = x * s[0] + Math.sqrt(1 - rr) * s[2]; if (mu0 <= 0) continue;
      const T = th[2] * Math.sqrt(Math.sqrt(mu0)); if (T < 30) continue;
      suma += th[0] / (Math.exp(Math.min(80, th[1] / T)) - 1);
    }
    return suma * 4 / (M * M) * (Rk / d) * (Rk / d);
  }

  function cargaCuerpo(e, c, il, fcal, propio) {
    const su = propio || null;
    const p = su ? su.p : c.p, kM = su ? su.k : c.k;
    let fb = fIR(c.id);
    if (su && esIR()) { const fs = N.factorSueloIR(su); if (fs !== null) fb = fs; }
    const A = N.minnaertA(p, kM), col = colorCuerpo(su ? su.color : c.color), colS = colorPropio(su ? su.color : c.color);
    e.tipo = 1; e.sb = il.s; e.k = kM; e.rs = il.rs; e.ecl = il.ecl; e.anS = il.anS || null;
    e.col = N.mul(col, N.eSol(il.dS) / Math.PI * A * fcal * fb);
    e.lumDia = N.eSol(il.dS) / Math.PI * A * fb * (0.2126 * col[0] + 0.7152 * col[1] + 0.0722 * col[2]);   // sin fcal
    e.th = termica(c, il.dS, su);
    if (il.luz2) {
      e.s2 = il.luz2.dir;
      // sin fcal: la corrección de la curva de fase (Mallama y Hilton) se refiere a la luz solar; con α grande
      // se disparaba y multiplicaba la luz de la Luna sobre la cara nocturna de la Tierra
      e.col2 = [0, 1, 2].map(j => colS[j] * il.luz2.col[j] * il.luz2.E / Math.PI * A * fb);
    }
    if (N.SISTEMAS_ANILLOS[c.id]) e.anillo = c.id;
  }

  // ---- atmósfera del cuerpo propio ----
  const L_NATURAL = { 399: 1.7e-4 };          // fondo natural (cd/m²): luz zodiacal, estelar integrada y, en la Tierra, luminiscencia
  const L_NAT_DEF = 7e-5;
  const sphLoc = (alt, az) => [Math.cos(alt) * Math.sin(az), Math.cos(alt) * Math.cos(az), Math.sin(alt)];
  let cacheAtm = { clave: "", at: null }, cacheDif = { t: -1e9, v: null };
  function ponerPesos() {
    const PESOS_N = ["r", "g", "b"].map((c, k) => N.PESOS_RGB[c].map(w => w / N.BLANCO_SOL[k]));
    [uniRayos.uWr, uniRayos.uWg, uniRayos.uWb].forEach((u, k) => { u.value[0].set(...PESOS_N[k].slice(0, 4)); u.value[1].set(...PESOS_N[k].slice(4)); });
    uniRayos.uWy.value[0].set(...N.PESOS_RGB.y.slice(0, 4)); uniRayos.uWy.value[1].set(...N.PESOS_RGB.y.slice(4));
  }
  ponerPesos();
  // Cambio de banda espectral (visible o infrarrojo cercano)
  function ponerBanda(clave) {
    N.ponerBanda(clave);
    COLOR_SOL = esIR() ? [1, 1, 1] : COLOR_SOL_VIS;
    ponerPesos(); estrellasBanda();
    cacheAtm.clave = ""; cacheG.clave = "";
    $("avisoBanda").textContent = esIR() ? "Imagen monocroma en radiancia espectral (W m⁻² sr⁻¹ µm⁻¹); el ojo no ve en esta banda: sin magnitud límite. " +
      "Albedos y absorciones aproximados (±20-30 %); estrellas por cuerpo negro a partir de B−V." : "";
    atmInterfaz();
  }
  $("banda").addEventListener("change", () => ponerBanda($("banda").value));
  const pon2 = (u, a) => { u.value[0].set(a[0], a[1], a[2], a[3]); u.value[1].set(a[4], a[5], a[6], a[7]); };
  /* Atmósfera gruesa: interpola las tablas en presión (logarítmica) y factor de nubes/neblina */
  let cacheG = { clave: "", G: null };
  function gruesaActual(id, pf, ff) {
    const clave = id + "|" + pf + "|" + ff + "|" + N.banda.clave;
    if (cacheG.clave === clave) return cacheG.G;
    const C = Object.assign({}, GR ? GR.cuerpos[id] : {}, fuenteG(id)), NP = GG.pres.length, NF = GG.fact.length, nL = 10 * 16 * 13 * 8;
    const ubica = (g, x) => { x = Math.max(g[0], Math.min(g[g.length - 1], x));
      for (let i = 1; i < g.length; i++) if (x <= g[i]) return [i - 1, (x - g[i - 1]) / (g[i] - g[i - 1])]; return [g.length - 2, 1]; };
    const [ip, fp] = ubica(GG.pres.map(Math.log), Math.log(Math.max(pf, 1e-6)));
    const [ik, fk] = ubica(GG.fact, ff);
    const mezcla = (A, n) => { const o = new Float32Array(n);
      for (const [a, wa] of [[ip, 1 - fp], [ip + 1, fp]]) for (const [b, wb] of [[ik, 1 - fk], [ik + 1, fk]]) {
        const w = wa * wb, off = (a * NF + b) * n; if (w === 0) continue;
        for (let j = 0; j < n; j++) o[j] += w * A[off + j]; }
      return o; };
    const L = mezcla(C.L, nL), F = mezcla(C.F, 80), tau = Array.from(mezcla(C.tau, 8)), beta0 = Array.from(mezcla(C.beta0, 8));
    const tauK = C.tauK ? Array.from(mezcla(C.tauK, 8)) : null;
    // atlas: x = μ0·13 + φ, y = elevación; dos texturas de 4 λ
    const d0 = new Float32Array(130 * 16 * 4), d1 = new Float32Array(130 * 16 * 4);
    for (let m = 0; m < 10; m++) for (let e = 0; e < 16; e++) for (let q = 0; q < 13; q++) {
      const src = ((m * 16 + e) * 13 + q) * 8, dst = (e * 130 + m * 13 + q) * 4;
      for (let j = 0; j < 4; j++) { d0[dst + j] = L[src + j]; d1[dst + j] = L[src + 4 + j]; }
    }
    for (const [k, d] of [["tG0", d0], ["tG1", d1]]) {
      if (uniRayos[k].value) uniRayos[k].value.dispose();
      const t = new THREE.DataTexture(d, 130, 16, THREE.RGBAFormat, THREE.FloatType);
      t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true; uniRayos[k].value = t;
    }
    const G = { gruesa: true, id, L, F, tau, beta0, tauK, Pfrac: pf, fact: ff, nombre: C.nombre, nota: C.nota || C.nombre };
    cacheG = { clave, G };
    return G;
  }
  // Radiancia de la tabla (sr⁻¹, 8 λ) para μ0 de la fuente, elevación (grados) y acimut relativo (grados)
  function tablaG(G, mu0, el, ph) {
    const M = GG.mu0; mu0 = Math.max(0.02, Math.min(1, mu0));
    let fi = 8.999; for (let k = 0; k < 9; k++) if (mu0 <= M[k] && mu0 >= M[k + 1]) { fi = k + (M[k] - mu0) / (M[k] - M[k + 1]); break; }
    const ei = Math.max(0, Math.min(14.999, (el - 0.5) / (89.5 / 15))), pi = Math.max(0, Math.min(11.999, ph / 15));
    const m = Math.floor(fi), e = Math.floor(ei), q = Math.floor(pi), out = new Array(8).fill(0);
    for (const dm of [0, 1]) for (const de of [0, 1]) for (const dq of [0, 1]) {
      const w = (dm ? fi - m : 1 - fi + m) * (de ? ei - e : 1 - ei + e) * (dq ? pi - q : 1 - pi + q);
      const o = ((Math.min(m + dm, 9) * 16 + e + de) * 13 + q + dq) * 8;
      for (let j = 0; j < 8; j++) out[j] += w * G.L[o + j];
    }
    return out;
  }
  function flujoG(G, mu0) {
    const M = GG.mu0; mu0 = Math.max(0.02, Math.min(1, mu0));
    let fi = 8.999; for (let k = 0; k < 9; k++) if (mu0 <= M[k] && mu0 >= M[k + 1]) { fi = k + (M[k] - mu0) / (M[k] - M[k + 1]); break; }
    const m = Math.floor(fi), f = fi - m;
    return Array.from({ length: 8 }, (_, j) => (1 - f) * G.F[m * 8 + j] + f * G.F[Math.min(m + 1, 9) * 8 + j]);
  }
  const fundidoG = mu0 => Math.max(0, Math.min(1, (mu0 + 0.1) / 0.12));
  let cacheDD = { clave: "", v: [0.5, 0.5, 0, 0] };
  function difDireccional(G, mu0) {
    const clave = cacheG.clave + "|" + Math.round(Math.max(0.02, mu0) * 200);
    if (cacheDD.clave === clave) return cacheDD.v;
    const t = 60 * DEG, nT = [Math.sin(t), Math.cos(t)];   // normal inclinada en el plano vertical del Sol: (horizontal, vertical)
    let Eh = 0, Et = 0, Ea = 0;
    for (let ie = 0; ie < 18; ie++) {
      const el = (ie + 0.5) * 5 * DEG, ce = Math.cos(el), se = Math.sin(el), dO = 5 * DEG * 10 * DEG * ce;
      for (let ia = 0; ia < 36; ia++) {
        const az = (ia + 0.5) * 10 * DEG, ph = Math.abs(((az / DEG) + 540) % 360 - 180);
        const L = N.lumRel(tablaG(G, mu0, el / DEG, ph)) * dO, hx = ce * Math.cos(az);   // hx: componente hacia el Sol
        Eh += L * se;
        Et += L * Math.max(0, nT[0] * hx + nT[1] * se);
        Ea += L * Math.max(0, -nT[0] * hx + nT[1] * se);
      }
    }
    if (!(Eh > 0)) return cacheDD.v;
    const rt = Et / Eh, ra = Ea / Eh, B = 2 * (1 - (rt + ra) / 2), C = (rt - ra) / (2 * Math.sin(t));
    cacheDD = { clave, v: [1 - B, B, C, 0] };
    return cacheDD.v;
  }

  function atmActual(propio, est) {
    const A = N.ATMOSFERAS[propio.id];
    if (!A || !st.atm.on || st.atm.pct <= 0) return null;
    const tauP = A.part ? (st.atm.tauP === null ? A.part.tau : st.atm.tauP) * (st.fAltA || 1) : 0;
    const Preal = est ? est.P : A.P, su = est && est.suelo;
    // la tabla de dispersión múltiple se rehace si la presión real cambia más de un 1 % o cambia el suelo
    const clave = N.banda.clave + "|" + propio.id + "|" + st.atm.pct + "|" + tauP + "|" + st.cfg.modo + "|" + Math.round(Math.log(Preal) * 100) + "|" + (su ? su.nota : "");
    if (cacheAtm.clave !== clave) {
      const Rm = S.radioMedio(propio.id), g = propio.gm / (Rm * Rm) * 1e3;
      const at = N.atmosfera(propio.id, g, Preal * st.atm.pct / 100, tauP);
      at.Rm = Rm; at.ms = N.factorMultiple(at); at.Pfrac = st.atm.pct / 100;
      const Ag = su ? N.minnaertA(su.p, su.k) : N.minnaertA(propio.p, propio.k);
      at.tabMS = N.tablaMultiple(at, Rm, Math.min(1, Ag));
      const d0 = new Float32Array(N.MS_NH * N.MS_NM * 4), d1 = new Float32Array(N.MS_NH * N.MS_NM * 4);
      for (let i = 0; i < N.MS_NH * N.MS_NM; i++) for (let j = 0; j < 4; j++) { d0[4 * i + j] = at.tabMS[8 * i + j]; d1[4 * i + j] = at.tabMS[8 * i + 4 + j]; }
      for (const [k, d] of [["tMS0", d0], ["tMS1", d1]]) {
        if (uniRayos[k].value) uniRayos[k].value.dispose();
        const t = new THREE.DataTexture(d, N.MS_NM, N.MS_NH, THREE.RGBAFormat, THREE.FloatType);
        t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true;
        uniRayos[k].value = t;
      }
      uniRayos.uTop.value = at.top;
      cacheAtm = { clave, at }; cacheDif.t = -1e9;
    }
    return cacheAtm.at;
  }
  // Transmitancia espectral de la visual desde el observador con coseno cenital cz
  function transVisual(at, h, cz) {
    if (at.gruesa) return at.tau.map(t => cz > 0 ? Math.exp(-t / Math.max(cz, 0.03)) : 0);
    const R = at.Rm, eg = Math.exp(-h / at.Hg), ea = Math.exp(-h / at.Ha);
    const fg = at.Hg * eg * N.chapman((R + h) / at.Hg, cz), fa = at.Ha * ea * N.chapman((R + h) / at.Ha, cz);
    return at.bR.map((b, j) => Math.exp(-((b + at.bK[j]) * fg + at.bA[j] * fa)));
  }
  /* Irradiancia difusa del cielo sobre el suelo (RGB relativo a la irradiancia solar fuera de la atmósfera),
   * integrada en el hemisferio (8 × 16 direcciones), Sol y planeta como fuentes. */
  function difusaSuelo(at, h, sLoc, s2Loc, f1, f2rgb) {
    const out = [0, 0, 0];
    const nA = 8, nZ = 16, dA = Math.PI / 2 / nA, dZ = 2 * Math.PI / nZ;
    for (let i = 0; i < nA; i++) {
      const alt = (i + 0.5) * dA, w = Math.sin(alt) * Math.cos(alt) * dA * dZ;
      for (let k = 0; k < nZ; k++) {
        const v = sphLoc(alt, (k + 0.5) * dZ);
        if (f1 > 0) { const c = N.aRel(N.brilloCielo(at, at.Rm, h, v, sLoc, 24).L); for (let q = 0; q < 3; q++) out[q] += w * f1 * c[q]; }
        if (s2Loc) { const c = N.aRel(N.brilloCielo(at, at.Rm, h, v, s2Loc, 24).L); for (let q = 0; q < 3; q++) out[q] += w * f2rgb[q] * c[q]; }
      }
    }
    return out;
  }
  function prepGruesa(fr) {
    const { ob, items, propio, ilP, fSolObs } = fr, u = uniRayos;
    const ff = st.atm.tauP === null ? 1 : st.atm.tauP;
    const fAlt = st.cfg.modo === "superficie" ? st.fAltP || 1 : 1;
    const G = gruesaActual(propio.id, st.atm.pct / 100 * fAlt, ff);
    fr.at = G;
    for (const it of items) it.ext = -2.5 * Math.log10(Math.max(1e-30, N.lumRel(transVisual(G, 0, Math.sin(it.alt)))));
    u.uAtm.value = 2;
    pon2(u.uTauG, G.tau);
    pon2(u.uBetaG, G.beta0);          // ya a la presión de la base (factor de presión por la altura del lugar)
    /* Venus en el infrarrojo: el gas a ~720 K cerca del suelo emite B(T)(1 − e^(−τ_abs/μ)) y el suelo (735 K,
     * ε = 0,9) emite como cuerpo negro gris; en 1,59 y 2,02 µm el entorno es casi una cavidad isoterma. */
    fr.thVenus = null;
    if (esIR() && propio.id === 299 && G.tauK) {
      const B = N.banda, l = B.lc / 1000, pre = 1.191042e8 / Math.pow(l, 5) / B.kB, c2 = 14387.77 / l;
      u.uThAtm.value = pre / (Math.exp(c2 / 720) - 1); pon2(u.uTauK, G.tauK);
      fr.thVenus = [0.9 * pre, c2, 735, 2];
    } else u.uThAtm.value = 0;
    const sol = items.find(i => i.c.id === 10), Esol = N.eSol(ilP.dS), f1 = fSolObs;
    const mu0 = sol ? Math.sin(sol.alt) : -1, fs = fundidoG(mu0) * f1;
    u.uSolW.value.set(...(sol ? sol.uW : [0, -1, 0]));
    u.uSolAtm.value.set(COLOR_SOL[0] * Esol * f1, COLOR_SOL[1] * Esol * f1, COLOR_SOL[2] * Esol * f1);
    const Td = transVisual(G, 0, mu0), tdc = N.aRel(Td);
    u.uTdirG.value.set(tdc[0], tdc[1], tdc[2]);
    let dif = N.aRel(flujoG(G, mu0)).map(x => x * fs);
    let it2 = null, f2rgb = [0, 0, 0];
    if (ilP.luz2) {
      it2 = items.find(i => i.c.id === ilP.luz2.id);
      f2rgb = ilP.luz2.col.map(c => c * ilP.luz2.E);
      if (it2) {
        u.uL2W.value.set(...it2.uW); u.uL2Atm.value.set(f2rgb[0], f2rgb[1], f2rgb[2], 1);
        const fd = N.aRel(flujoG(G, Math.sin(it2.alt))), k2 = fundidoG(Math.sin(it2.alt)) / Esol;
        dif = dif.map((x, q) => x + fd[q] * f2rgb[q] * k2);
      } else u.uL2Atm.value.set(0, 0, 0, 0);
    } else u.uL2Atm.value.set(0, 0, 0, 0);
    u.uDifSuelo.value.set(dif[0], dif[1], dif[2], 0);
    // (20-dic) difusa sobre superficies inclinadas: el cielo de Venus y Titán no es isótropo (más brillante hacia el Sol
    // y el cénit). E(n)/E_horizontal ≈ A + B·n_y + C·(n·ŝ_h), ajustado integrando la radiancia de las tablas sobre el
    // hemisferio para superficies inclinadas 60° hacia el Sol y en sentido contrario (cielo isótropo: A = B = ½, C = 0).
    u.uDifDir.value.set(...difDireccional(G, mu0));
    if (sol) { const h = Math.hypot(sol.uW[0], sol.uW[2]) || 1; u.uSolH.value.set(sol.uW[0] / h, 0, sol.uW[2] / h); }
    // valores para el panel
    const Y = S8 => N.lumRel(S8);
    fr.Tsol = Td;
    fr.Edif = Esol * (0.2126 * dif[0] + 0.7152 * dif[1] + 0.0722 * dif[2]);
    const brillo = (el, az) => {
      let L = 0;
      if (sol) { const ph = Math.abs(((az - sol.az) / DEG + 540) % 360 - 180); L += Esol * fs * Y(tablaG(G, mu0, el, ph)); }
      if (it2) { const ph = Math.abs(((az - it2.az) / DEG + 540) % 360 - 180);
        L += (0.2126 * f2rgb[0] + 0.7152 * f2rgb[1] + 0.0722 * f2rgb[2]) * fundidoG(Math.sin(it2.alt)) * Y(tablaG(G, Math.sin(it2.alt), el, ph)); }
      return L;
    };
    const Lnat = L_NAT_DEF;
    const term = el => { if (!fr.thVenus) return 0; const m = Math.max(Math.sin(el * DEG), 0.03);
      return u.uThAtm.value * (1 - G.tauK.reduce((a, t) => a + Math.exp(-t / m), 0) / 8); };
    fr.Lzen = brillo(90, 0) + term(90);
    fr.Lcen = brillo(Math.max(0.5, st.alt / DEG), st.az) + term(Math.max(0.5, st.alt / DEG));
    fr.mlim = N.magnitudLimite(fr.Lcen + Lnat); fr.mlimZen = N.magnitudLimite(fr.Lzen + Lnat);
    let tg = 0; for (let j = 0; j < 8; j++) tg += N.PESOS_RGB.y[j] * G.tau[j];
    const Emin = N.EdeMagnitud(fr.mlim);
    if (estrellas) { estrellas.material.uniforms.uLim.value.set(Emin, tg, 0, mlimOn() ? 1 : 0); estrellas.material.uniforms.uChX.value.set(1e6, 1e6); }
    puntosCuerpos.material.uniforms.uLim.value.set(Emin, 0, 0, mlimOn() ? 1 : 0);
  }

  function prepAtm(fr) {
    const { ob, items, propio, ilP, fSolObs } = fr;
    if (fr.est.gruesa && fuenteG(propio.id) && st.atm.on && st.atm.pct > 0 && st.cfg.modo === "superficie") { prepGruesa(fr); return; }
    const at = atmActual(propio, fr.est);
    fr.at = at;
    if (at) for (const it of items) it.ext = -2.5 * Math.log10(Math.max(1e-30, N.lumRel(transVisual(at, ob.hKm, Math.sin(it.alt)))));
    const PU = [estrellas && estrellas.material, puntosCuerpos.material].filter(Boolean);
    const Lnat = L_NATURAL[propio.id] || L_NAT_DEF;
    if (!at) {
      uniRayos.uAtm.value = 0; uniRayos.uThAtm.value = 0;
      fr.mlim = N.magnitudLimite(Lnat); fr.Lcen = 0; fr.Lzen = 0;
      for (const m of PU) { m.uniforms.uLim.value.set(N.EdeMagnitud(fr.mlim), 0, 0, mlimOn() ? 1 : 0); }
      return;
    }
    const u = uniRayos;
    u.uAtm.value = 1;
    pon2(u.uBR, at.bR); pon2(u.uBK, at.bK); pon2(u.uBA, at.bA); pon2(u.uWA, at.wA); pon2(u.uMS, at.ms);
    u.uAtmH.value.set(at.Hg, at.Ha, at.g, at.top / at.Rm);
    if (at.fase2) { u.uFase2.value.set(at.fase2.g1, at.fase2.g2, 1); pon2(u.uFaseF, at.fase2.f); } else u.uFase2.value.set(0, 0, 0);
    const sol = items.find(i => i.c.id === 10);
    const Esol = N.eSol(ilP.dS), f1 = fSolObs;
    const fs = sol && sol.alt < -20 * DEG ? 0 : f1;          // con el Sol a más de 20° bajo el horizonte no se calcula
    u.uSolAtm.value.set(COLOR_SOL[0] * Esol * fs, COLOR_SOL[1] * Esol * fs, COLOR_SOL[2] * Esol * fs);
    let s2Loc = null, f2rgb = [0, 0, 0];
    if (ilP.luz2) {
      const it2 = items.find(i => i.c.id === ilP.luz2.id);
      f2rgb = ilP.luz2.col.map(c => c * ilP.luz2.E);
      // la luz del planeta solo se calcula si no es despreciable frente a la del Sol en el cielo
      const solCuenta = sol && sol.alt > -20 * DEG;
      const util = !solCuenta || ilP.luz2.E > 1e-3 * Esol * f1;
      u.uL2Atm.value.set(f2rgb[0], f2rgb[1], f2rgb[2], util ? 1 : 0);
      if (it2) s2Loc = sphLoc(it2.alt, it2.az);
    } else u.uL2Atm.value.set(0, 0, 0, 0);
    u.uThAtm.value = 0;
    const h = ob.hKm, sLoc = sol ? sphLoc(sol.alt, sol.az) : [0, 0, 1];
    // luz difusa en el suelo
    if (h < at.Hg) {
      const ahora = performance.now();
      if (ahora - cacheDif.t > 250 || cacheDif.clave !== cacheAtm.clave) {
        const d = difusaSuelo(at, h, sLoc, s2Loc, f1 * Esol, f2rgb);
        cacheDif = { t: ahora, clave: cacheAtm.clave, v: d };
      }
      const d = cacheDif.v;
      u.uDifSuelo.value.set(d[0] / Esol, d[1] / Esol, d[2] / Esol, 0);
      fr.Edif = 0.2126 * d[0] + 0.7152 * d[1] + 0.0722 * d[2];
    } else {
      const D = N.aRel(N.luzEnSuelo(at, at.Rm, 0, 1).D);
      u.uDifSuelo.value.set(D[0], D[1], D[2], 1);
      fr.Edif = null;
    }
    // transmitancia hacia el Sol y luminancia del cielo (cénit y centro de la vista)
    fr.Tsol = sol ? transVisual(at, h, Math.sin(sol.alt)) : null;
    const brillo = v => {
      let L = Esol * f1 * N.lumRel(N.brilloCielo(at, at.Rm, h, v, sLoc, 48).L);
      if (s2Loc) { const Y2 = 0.2126 * f2rgb[0] + 0.7152 * f2rgb[1] + 0.0722 * f2rgb[2]; L += Y2 * N.lumRel(N.brilloCielo(at, at.Rm, h, v, s2Loc, 48).L); }
      return L;
    };
    fr.Lzen = brillo([0, 0, 1]);
    fr.Lcen = st.alt > -ob.dip ? brillo(sphLoc(st.alt, st.az)) : fr.Lzen;
    fr.mlim = N.magnitudLimite(fr.Lcen + Lnat);
    fr.mlimZen = N.magnitudLimite(fr.Lzen + Lnat);
    // corte de estrellas por la magnitud límite (con la extinción de cada estrella en el sombreador)
    const ty = j => N.PESOS_RGB.y[j];
    let tg = 0, ta = 0;
    for (let j = 0; j < 8; j++) { tg += ty(j) * (at.bR[j] + at.bK[j]) * at.Hg * Math.exp(-h / at.Hg); ta += ty(j) * at.bA[j] * at.Ha * Math.exp(-h / at.Ha); }
    const Emin = N.EdeMagnitud(fr.mlim);
    if (estrellas) {
      estrellas.material.uniforms.uLim.value.set(Emin, tg, ta, mlimOn() ? 1 : 0);
      estrellas.material.uniforms.uChX.value.set((at.Rm + h) / at.Hg, (at.Rm + h) / at.Ha);
    }
    puntosCuerpos.material.uniforms.uLim.value.set(Emin, 0, 0, mlimOn() ? 1 : 0);   // ya atenuados en la CPU
  }

  // ---- texturas de los cuerpos (datos/texturas.js: imágenes en base64, porque Chrome no deja usar en WebGL
  // imágenes leídas de file://). Cada textura se normaliza por su media lineal ponderada por el área (cos φ):
  // la textura solo reparte el albedo calibrado (V de Mallama y Hilton) entre zonas claras y oscuras. ----
  const TEX = {};                       // id → { t: THREE.Texture, im: [1/r̄, 1/ḡ, 1/b̄], il: 1/Ȳ, l2: log2(H/π) }
  let ranurasTx = 0;
  const lin = x => { x /= 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
  const LIN = Float32Array.from({ length: 256 }, (_, i) => lin(i));
  function cargarImagen(url) {
    return new Promise((ok, mal) => { const im = new Image(); im.onload = () => ok(im); im.onerror = mal; im.src = url; });
  }
  async function prepararTextura(id, d) {
    const im = await cargarImagen(d.url);
    const W = im.naturalWidth, H = im.naturalHeight;
    const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
    const cx = cv.getContext("2d", { willReadFrequently: true });
    cx.drawImage(im, 0, 0);
    if (d.nubes) {                      // Tierra: superficie + nubes (albedo de las nubes ≈ 0,8 del blanco de la imagen)
      const nb = await cargarImagen(d.nubes);
      const c2 = document.createElement("canvas"); c2.width = W; c2.height = H;
      const x2 = c2.getContext("2d"); x2.drawImage(nb, 0, 0, W, H);
      const a = cx.getImageData(0, 0, W, H), b = x2.getImageData(0, 0, W, H).data;
      const z = a.data;
      for (let k = 0; k < z.length; k += 4) {
        const f = LIN[b[k]];
        for (let j = 0; j < 3; j++) {
          const v = LIN[z[k + j]] * (1 - f) + 0.8 * f;
          z[k + j] = Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
        }
      }
      cx.putImageData(a, 0, 0);
    }
    let noche = null;
    if (d.noche) {                      // Tierra: luces nocturnas, atenuadas bajo las nubes (transmisión 1 − 0,9·f)
      const nm = await cargarImagen(d.noche);
      const c3 = document.createElement("canvas"); c3.width = W; c3.height = H;
      const x3 = c3.getContext("2d", { willReadFrequently: true }); x3.drawImage(nm, 0, 0, W, H);
      const a3 = x3.getImageData(0, 0, W, H), z3 = a3.data;
      let fb = null;
      if (d.nubes) {
        const nb = await cargarImagen(d.nubes);
        const c4 = document.createElement("canvas"); c4.width = W; c4.height = H;
        const x4 = c4.getContext("2d", { willReadFrequently: true }); x4.drawImage(nb, 0, 0, W, H);
        fb = x4.getImageData(0, 0, W, H).data;
      }
      // fondo del mapa (tono oscuro uniforme de la imagen, no es luz): se resta la mediana de cada canal
      const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
      for (let k = 0; k < z3.length; k += 4) for (let j = 0; j < 3; j++) hist[j][z3[k + j]]++;
      const fondo = hist.map(hh => { let acc = 0, v = 0; while (v < 255 && (acc += hh[v]) < z3.length / 8) v++; return LIN[v]; });
      for (let k = 0; k < z3.length; k += 4) {
        const tr = fb ? 1 - 0.9 * LIN[fb[k]] : 1;
        for (let j = 0; j < 3; j++) {
          const v = Math.max(LIN[z3[k + j]] - fondo[j], 0) * tr;
          z3[k + j] = Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
        }
      }
      x3.putImageData(a3, 0, 0);
      noche = new THREE.CanvasTexture(c3);
      noche.wrapS = THREE.RepeatWrapping; noche.wrapT = THREE.ClampToEdgeWrapping;
      noche.minFilter = THREE.LinearMipmapLinearFilter; noche.magFilter = THREE.LinearFilter;
      noche.generateMipmaps = true; noche.needsUpdate = true;
    }
    // media lineal ponderada por el área, sobre una copia reducida
    const w = 256, h = 128, cr = document.createElement("canvas"); cr.width = w; cr.height = h;
    const xr = cr.getContext("2d", { willReadFrequently: true }); xr.drawImage(cv, 0, 0, w, h);
    const z = xr.getImageData(0, 0, w, h).data, m = [0, 0, 0];
    let sw = 0;
    for (let y = 0; y < h; y++) {
      const cw = Math.cos(((y + 0.5) / h - 0.5) * Math.PI);
      for (let x = 0; x < w; x++) { const k = 4 * (y * w + x); for (let j = 0; j < 3; j++) m[j] += cw * LIN[z[k + j]]; sw += cw; }
    }
    for (let j = 0; j < 3; j++) m[j] = Math.max(m[j] / sw, 1e-4);
    const Y = 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2];
    const t = new THREE.CanvasTexture(cv);
    t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping;
    t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
    t.anisotropy = 1; t.generateMipmaps = true; t.needsUpdate = true;
    TEX[id] = { t, noche, im: m.map(x => 1 / x), il: 1 / Y, l2: Math.log2(H / Math.PI), fuente: d.fuente || "" };
  }
  const texturasListas = (async () => {
    const T = window.CIELO_TEXTURAS;
    if (!T || !T.cuerpos) return;
    for (const [id, d] of Object.entries(T.cuerpos)) {
      try { await prepararTextura(+id, d); } catch (err) { console.warn("Textura", id, err); }
    }
    st.texturasCargadas = Object.keys(TEX).length;
  })();
  function ponerTextura(i, id) {
    const x = id !== undefined && $("texturas") && !$("texturas").checked ? null : TEX[id];
    if (!x || ranurasTx >= 8) { uniRayos.uTx.value[i].set(-1, 1, 1, 1); return; }
    const k = ranurasTx++;
    uniRayos["tX" + k].value = x.t;
    const g = esIR();
    if (g) uniRayos.uTx.value[i].set(k, x.il, x.il, x.il); else uniRayos.uTx.value[i].set(k, x.im[0], x.im[1], x.im[2]);
    uniRayos.uTxB.value[i].set(x.l2, g ? 1 : 0, -1, 0);
    // Luces nocturnas de la Tierra (solo en el visible). Blanco del mapa ≈ 100 nW cm⁻² sr⁻¹ (núcleos urbanos en
    // VIIRS DNB) frente a ≈ 5·10⁶ nW cm⁻² sr⁻¹ de la superficie media iluminada con μ0 = 1: cociente 2·10⁻⁵ (factor 2-3).
    if (x.noche && !g && ranurasTx < 8) {
      const k2 = ranurasTx++;
      uniRayos["tX" + k2].value = x.noche;
      uniRayos.uTxB.value[i].set(x.l2, 0, k2, LUCES_NOCHE);
    }
  }
  const LUCES_NOCHE = 2e-5;

  /* ---- S7: suelo por cuerpo ----
   * HAPKE: [w, b, c, θ̄ (°), B0, h] representativos de ajustes publicados (Luna: Helfenstein y Veverka 1987, Sato et al. 2014;
   * Mercurio: Domingue et al. 2016; Marte: Johnson et al. 2006, Fernando et al. 2013; satélites helados y Plutón: Verbiscer y
   * Veverka, Buratti; valores medios con incertidumbres del 20-30 % y variaciones regionales no modeladas).
   * DETALLE: [densidad relativa de cráteres pequeños respecto al equilibrio lunar, exponente de degradación (mayor = más
   * degradados), ν a 1 m (m), H de Hurst, contraste de albedo, cobertura de rocas]. Venus, Titán e Ío: sin cráteres pequeños (atmósfera o
   * renovación de la superficie). */
  const HAPKE = {
    301: [0.25, 0.25, 0.40, 23, 1.0, 0.06], 199: [0.25, 0.20, 0.60, 20, 1.5, 0.07], 499: [0.60, 0.25, 0.40, 20, 1.0, 0.05],
    999: [0.85, 0.35, 0.40, 20, 0.8, 0.04], 901: [0.70, 0.30, 0.40, 20, 0.8, 0.04],
    299: [0.30, 0.25, 0.40, 20, 0.5, 0.06], 606: [0.50, 0.30, 0.40, 15, 0.5, 0.05],
  };
  const HAPKE_ROCOSO = [0.25, 0.25, 0.40, 22, 1.0, 0.06], HAPKE_HIELO = [0.90, 0.35, 0.40, 15, 0.6, 0.03];
  const DETALLE = {
    301: [1.0, 2.0, 0.05, 0.85, 0.10, 0.004], 199: [1.0, 2.0, 0.05, 0.85, 0.10, 0.004], 499: [0.35, 4.0, 0.08, 0.80, 0.15, 0.07],
    999: [0.25, 2.5, 0.06, 0.80, 0.12, 0.005], 901: [0.6, 2.0, 0.06, 0.80, 0.10, 0.005], 401: [1.0, 1.5, 0.12, 0.85, 0.10, 0.005],
    299: [0, 1, 0.08, 0.70, 0.10, 0.02], 606: [0, 1, 0.05, 0.75, 0.08, 0.03],
    // Ío: sin cráteres de impacto (superficie renovada por el vulcanismo), llanuras lisas con pocas rocas
    501: [0, 1, 0.05, 0.80, 0.12, 0.0005],
    // lunas heladas: [..., grietas (0-1), oscurecimiento de las lineae]
    502: [0.05, 1, 0.05, 0.80, 0.10, 0.002, 0.4, 0.35],      // Europa: hielo joven cruzado de dobles crestas (altura reducida: ≈50 m)
    503: [0.6, 2.0, 0.08, 0.85, 0.12, 0.003, 0.35, 0.10],    // Ganímedes: terreno estriado en las zonas claras
    602: [0.4, 2.0, 0.06, 0.85, 0.08, 0.002, 0.5, 0.05],     // Encélado: fracturas (franjas de tigre en el polo S)
    801: [0.1, 1.5, 0.05, 0.80, 0.08, 0.002, 0.3, 0.05],     // Tritón: terreno «de piel de melón» con crestas
  };
  const DETALLE_DEF = [0.8, 2.0, 0.08, 0.85, 0.10, 0.005];
  function ponerSuelo(id, R, res) {
    const u = uniRayos, c = S.cuerpo(id);
    const h = HAPKE[id] || ((c.p || 0.2) > 0.4 ? HAPKE_HIELO : HAPKE_ROCOSO);
    u.uHap.value.set(h[0], h[1], h[2], h[3] * DEG); u.uHapB.value.set(h[4], h[5]);
    const d = DETALLE[id] || DETALLE_DEF;
    u.uDet.value.set(st.nivelDet > 0 ? 1 : 0, d[0], d[1], d[2]); u.uDet2.value.set(d[3], d[4], res, d[5]);
    u.uDet3.value.set(d[6] || 0, d[7] || 0);
    u.uDetX.value.set(st.exDet || 1, st.exDet || 1);
    if (detTex.ok && st.nivelDet > 0) hornearDetalle();
  }

  // ---- relieve real del cuerpo propio (js/relieve.js) ----
  function ponerRelieve(fr) {
    const u = uniRayos, T = window.CIELO_RELIEVE && st.cfg.modo === "superficie" ? window.CIELO_RELIEVE.estado(st.cfg, fr.propio.id, S.radioMedio(fr.propio.id), st.nivelDet > 0, S.por[fr.propio.id].radios) : null;
    fr.relieve = T;
    // (20-dic) el elipsoide del cuerpo propio se pone a la altura del suelo exterior al relieve (T.hB): el observador
    // queda a hOb = hObs − hB sobre él (≥ altura pedida). La atmósfera tiene su base en ese suelo: st.hBase es su altura
    // sobre la referencia del cuerpo; uTerB, su altura respecto a la referencia del lugar (para la luz en el terreno).
    const hPed = st.cfg.h || 0;
    if (!T || T.modo === "procedimental" || T.hB === undefined) { st.hExtra = 0; st.hBase = T ? T.h0 || 0 : 0; u.uTerB.value = T ? T.hObs - hPed : 0; }
    else {
      st.hExtra = Math.max(0, T.hObs - T.hB - hPed);
      const hOb = hPed + st.hExtra;
      st.hBase = (T.h0 || 0) + T.hObs - hOb; u.uTerB.value = T.hObs - hOb;
    }
    if (!T) { u.uTer.value.x = 0; return; }
    u.tTer.value = T.tex;
    u.uTer.value.set(1, T.R, T.hmax + 0.01, T.hObs);
    u.uTerL0.value = T.L[0]; u.uTerL.value.set(T.L[1], T.L[2], T.L[3], T.L[4]);
    // ¿el relieve abarca todo el suelo visible? horizonte geométrico desde el ojo + el del relieve más alto, con margen;
    // en cuerpos pequeños los anillos dan la vuelta al cuerpo (más allá de 1,2 R el suelo se hunde)
    // altura del ojo sobre la referencia del cuerpo (T.h0: altura del lugar sobre la esfera o el areoide, km)
    const hRef = Math.max(0, (T.h0 || 0) + T.hObs);
    const dHor = Math.sqrt(2 * T.R * hRef + hRef * hRef) + Math.sqrt(2 * T.R * Math.max(T.hmax + T.hObs, 0));
    u.uTerTodo.value = (T.L[4] > 1.2 * T.R || dHor < 0.9 * T.L[4]) ? 1 : 0;
    u.uTerO.value.set(T.off[0], T.off[1]);
    ponerSuelo(fr.propio.id, T.R, T.modo === "lugar" ? T.L[0] / 256 : T.modo === "procedimental" ? 1e4 : 2 * Math.PI * T.R / (T.ancho || 1024));
    const sol = fr.items.find(i => i.c.id === 10);
    u.uTerS.value.set(...(sol ? sol.uW : [0, -1, 0]), fr.fSolObs === undefined ? 1 : fr.fSolObs);
    u.uSolRad.value = sol ? sol.rhoAng : 0.00465;          // radio angular del Sol (penumbra de las sombras)
    // segunda fuente (planeta o Luna) en el marco local: dirección del cuerpo padre
    const p = fr.items.find(i => fr.ilP && fr.ilP.luz2 && i.c.id === fr.ilP.luz2.id);
    u.uTerS2.value.set(...(p ? p.uW : [0, -1, 0]));
  }

  function cargarRayos(fr) {
    const { ob, QT, propio, items, pix, ilP } = fr;
    prepAtm(fr);
    const lista = [];
    {
      const Mb = ob.O.M, r = propio.radios;
      const SM = diag(r, N.mm(Mb, QT));
      const Sp = [ob.pb[0] / r[0], ob.pb[1] / r[1], ob.pb[2] / r[2]];
      const Sn = [ob.nb[0] / r[0], ob.nb[1] / r[1], ob.nb[2] / r[2]];
      const Ss = [ob.superficie[0] / r[0], ob.superficie[1] / r[1], ob.superficie[2] / r[2]];
      const h = ob.hKm;
      const q2m1 = 2 * h * N.dot(Ss, Sn) + h * h * N.dot(Sn, Sn);      // |S·pb|² − 1, sin cancelación
      const q2 = 1 + q2m1, q = Math.sqrt(q2);
      const e = { SM, ph: N.mul(Sp, -1 / q), q, kk: q2m1 / q2, rho2: 1 / q2, rad: r };
      cargaCuerpo(e, propio, ilP, 1, fr.est.suelo);
      if (fr.thVenus) e.th = fr.thVenus;
      if (h > 100) e.tx = propio.id;                 // textura del cuerpo propio solo vista desde altura
      lista.push(e);
    }
    const puntos = [];
    const otros = [];
    for (const it of items) {
      const SA = N.SISTEMAS_ANILLOS[it.c.id];
      if (it.oculto && !SA) continue;
      const c = it.c;
      const conAnillo = !!SA && Math.asin(Math.min(1, SA.rmax / it.d)) >= 1.5 * pix;
      if (it.rhoAng < 1.5 * pix && !conAnillo) {
        if (!it.oculto) {
          if (!esEstrella(c)) {
            const B = bar3(c.id, it.ap.jdE);
            const il = iluminacion(c, B, S.orient(c.id, it.ap.jdE).M, it.ap.jdE);
            it.E *= il.fCentro; it.mag = N.magnitudDeE(it.E); it.fSol = il.fCentro;
          }
          puntos.push(it);
        }
        continue;
      }
      if (otros.length >= NB - 1) continue;
      const r = c.radios;
      const Mb = S.orient(c.id, it.ap.jdE).M;
      const SM = diag(r, N.mm(Mb, QT));
      const P = N.mv(diag(r, Mb), N.mul(it.ap.u, it.d));
      const p2 = N.dot(P, P), pn = Math.sqrt(p2);
      const e = { SM, ph: N.mul(P, 1 / pn), q: pn, kk: (p2 - 1) / p2, rho2: 1 / p2, rad: r };
      if (esEstrella(c)) {
        const Lm = eEstrella(c, N.UA) * (c.id !== 10 && esIR() ? N.colorIRestrella(c.T) : 1) / (Math.PI * (c.radios[0] / N.UA) ** 2);
        Object.assign(e, { tipo: 0, sb: [0, 0, 1], k: 1, rs: 0, ecl: [], col: N.mul(colorEstrella(c), Lm / (1 - LIMBO_SOL / 3)), limbo: LIMBO_SOL });
      } else {
        const B = bar3(c.id, it.ap.jdE);
        const il = iluminacion(c, B, Mb, it.ap.jdE);
        it.fSol = il.fCentro;
        it.E *= il.fCentro; it.mag = N.magnitudDeE(it.E);
        cargaCuerpo(e, c, il, it.fcal || 1);
        e.tx = c.id;
      }
      otros.push(e);
    }
    lista.push(...otros);           // ya en orden de distancia creciente
    uniRayos.uN.value = lista.length;
    ranurasTx = 0;
    ponerRelieve(fr);
    uniRayos.uAnI.value.set(-1, -1, -1, -1);
    uniRayos.uRS.value.w = -1;
    anillosAprec = [0, 0, 0, 0];
    uniRayos.uPix.value = pix;
    lista.forEach((e, i) => {
      uniRayos.uSM.value[i].set(...e.SM);
      uniRayos.uP.value[i].set(e.ph[0], e.ph[1], e.ph[2], e.q);
      uniRayos.uK.value[i].set(e.kk, e.rho2, e.tipo, e.ecl.length);
      uniRayos.uR.value[i].set(e.rad[0], e.rad[1], e.rad[2], e.rs);
      uniRayos.uS.value[i].set(e.sb[0], e.sb[1], e.sb[2], e.k);
      uniRayos.uC.value[i].set(e.col[0], e.col[1], e.col[2], e.limbo || 0);
      if (e.th) uniRayos.uTh.value[i].set(...e.th); else uniRayos.uTh.value[i].set(0, 0, 0, 0);
      ponerTextura(i, e.tx);
      if (uniRayos.uTxB.value[i].z > -0.5) uniRayos.uTxB.value[i].w = LUCES_NOCHE * (e.lumDia || 0);   // radiancia absoluta
      if (e.s2) {
        uniRayos.uS2.value[i].set(e.s2[0], e.s2[1], e.s2[2], 1);
        // cuerpo propio con atmósfera: la luz del planeta (Saturno en Titán, Luna en la Tierra) llega atenuada
        // por la transmisión directa a su altura, igual que el Sol (antes llegaba sin atenuar)
        let c2 = e.col2;
        if (i === 0 && fr.at && fr.ilP && fr.ilP.luz2) {
          const it2 = fr.items.find(x => x.c.id === fr.ilP.luz2.id);
          const t2 = it2 ? N.aRel(transVisual(fr.at, fr.ob.hKm || 0, Math.sin(it2.alt))) : [0, 0, 0];
          c2 = c2.map((x, q) => x * t2[q]);
        }
        uniRayos.uC2.value[i].set(c2[0], c2[1], c2[2], 0);
      } else uniRayos.uS2.value[i].set(0, 0, 0, 0);
      e.ecl.forEach((x, k) => uniRayos.uE.value[i * NC + k].set(x.c[0], x.c[1], x.c[2], x.R));
      if (e.anS) { uniRayos.uAnS.value[i].set(e.anS.c[0], e.anS.c[1], e.anS.c[2], 0); uniRayos.uAnZ.value[i].set(e.anS.z[0], e.anS.z[1], e.anS.z[2], ID_ANILLOS.indexOf(699)); }
      else uniRayos.uAnZ.value[i].set(0, 0, 1, -1);
      if (e.anillo) {
        const k = ID_ANILLOS.indexOf(e.anillo);
        uniRayos.uAnI.value.setComponent(k, i);
        const f = N.eSol(N.norm(N.sub(S.ef.bar(10, fr.ob.jd).slice(0, 3), S.ef.bar(e.anillo, fr.ob.jd).slice(0, 3)))) / Math.PI;
        const cn = colorCuerpo(N.SISTEMAS_ANILLOS[e.anillo].color).map(x => x * N.factorIR(N.ANILLOS_IR, e.anillo));
        uniRayos.uAnC.value[k].set(cn[0] * f, cn[1] * f, cn[2] * f, 0);
        if (e.anillo === 699) {            // (20-dic) luz de los anillos sobre el globo de Saturno
          uniRayos.tRS.value = tablaRS(e.sb[2]);
          const m = Math.max(...cn) || 1; uniRayos.uRS.value.set(cn[0] / m, cn[1] / m, cn[2] / m, i);
        }
        // ¿apreciable? (véase variante()): z es el polo del planeta; el observador está en −q·ph
        const ln = Math.hypot(...e.ph) || 1, mu = Math.max(Math.abs(e.ph[2]) / ln, 1e-3);
        const mu0 = Math.abs(e.sb[2]), cosA = -(e.sb[0] * e.ph[0] + e.sb[1] * e.ph[1] + e.sb[2] * e.ph[2]) / ln;
        const cara = Math.sign(e.sb[2]) === Math.sign(-e.ph[2]);
        let IF = 0;          // el anillo más brillante de la tabla con esta geometría (cara iluminada o no)
        for (const x of N.SISTEMAS_ANILLOS[e.anillo].anillos) IF = Math.max(IF, N.anilloIF(x[2], x[3], mu0, mu, cara, cosA, N.SISTEMAS_ANILLOS[e.anillo].g));
        const lumA = IF * (0.2126 * cn[0] + 0.7152 * cn[1] + 0.0722 * cn[2]) * f;
        const lumP = i === 0 ? 0 : 0.2126 * e.col[0] + 0.7152 * e.col[1] + 0.0722 * e.col[2];   // desde el propio planeta, sin disco
        const fot = lumA / Math.max(0.5 / 255 / Math.max(uniRayos.uEsc.value, 1e-30), 1e-3 * lumP, 1e-30);
        // y geométricamente: los anillos deben sobresalir del disco del planeta al menos un píxel
        const itP = fr.items.find(x => x.c.id === e.anillo);
        const geo = i === 0 ? 1e9 : itP ? (N.SISTEMAS_ANILLOS[e.anillo].rmax - S.radioMedio(e.anillo)) / itP.d / pix : 1e9;
        anillosAprec[k] = Math.min(fot, geo);
      }
    });
    const pa = gPC.attributes.position.array, ea = gPC.attributes.aE.array, ca = gPC.attributes.aCol.array;
    let n = 0;
    for (const it of puntos) {
      if (n >= MAXP) break;
      let col = esEstrella(it.c) ? colorEstrella(it.c) : colorCuerpo(it.c.color), E = it.E;
      if (esIR() && !esEstrella(it.c)) E = it.E * fIR(it.c.id) + (it.Eth || 0);
      if (fr.at) {
        const T = transVisual(fr.at, ob.hKm, Math.sin(it.alt)), tc = N.aRel(T), Ty = N.lumRel(T);
        it.ext = -2.5 * Math.log10(Math.max(Ty, 1e-30));
        E *= Ty; col = normLum(col.map((c, q) => c * tc[q]));
      }
      pa.set(it.uW, 3 * n); ea[n] = E;
      ca.set(col, 3 * n); n++;
    }
    gPC.setDrawRange(0, n);
    gPC.attributes.position.needsUpdate = gPC.attributes.aE.needsUpdate = gPC.attributes.aCol.needsUpdate = true;
  }

  // ---------------- exposición automática ----------------
  const bufMed = new Uint16Array(64 * 64 * 4);
  function mediaHalf(h) {
    const s = (h & 0x8000) ? -1 : 1, e = (h >> 10) & 0x1f, f = h & 0x3ff;
    if (e === 0) return s * Math.pow(2, -14) * (f / 1024);
    if (e === 31) return f ? NaN : s * Infinity;
    return s * Math.pow(2, e - 15) * (1 + f / 1024);
  }
  let cuadro = 0;
  const EV_OJO = 12, K_OJO = 0.7;
  function medirExposicion(esc, tasa = 0.35) {
    uniRayos.uTopeHDR.value = 6e4;           // rtMed es semiflotante
    R.setRenderTarget(rtMed); R.clear(); R.render(escenaHDR, cam);
    uniRayos.uTopeHDR.value = HDR32 ? 1e30 : 6e4;
    R.readRenderTargetPixels(rtMed, 0, 0, 64, 64, bufMed);
    const L = [], veloOn = !!veloMed && st.psf && !esIR();
    for (let i = 0; i < 64 * 64; i++) {
      const r = mediaHalf(bufMed[4 * i]), g = mediaHalf(bufMed[4 * i + 1]), b = mediaHalf(bufMed[4 * i + 2]);
      const y = (0.2126 * r + 0.7152 * g + 0.0722 * b) / esc;
      // (20-dic) con el deslumbramiento activado se mide lo que se ve: imagen·(1 − Σw) + velo (del cuadro anterior)
      const yv = veloOn ? y * (1 - uniPost.uPS.value) + veloMed[i] : y;
      if (isFinite(yv)) L.push(yv);            // (20-dic) un NaN o ∞ de la tarjeta (semiflotante) no debe envenenar la exposición
    }
    if (L.length < 64) return;
    L.sort((a, b) => a - b);
    // percentil 99, sin dejar que un objeto pequeño y brillante (creciente fino que ocupa < 1 % de la imagen)
    // quede más de 4 veces por encima de la saturación (percentil 99,9)
    const p99 = Math.max(L[Math.floor(0.99 * L.length)], L[Math.floor(0.999 * L.length)] / 4);
    // (20-dic) escenas de poco contraste (suelo a pleno Sol): la mediana de lo iluminado (sin cielo negro) no pasa de
    // 0,35, para que no quede en el tramo comprimido de la curva y parezca saturada; manda la que pida menos exposición
    const Lv = L.filter(x => x > 1e-3 * p99), p50 = Lv.length > 200 ? Lv[Math.floor(0.5 * Lv.length)] : 0;
    const ref = Math.max(p99 / 0.9, p50 / 0.35);
    let objetivo = ref > 1e-6 ? Math.log2(ref / 1.2) : -6;
    // Adaptación del ojo: compensa solo parte del cambio de luminancia respecto a una escena diurna (EV 12), de modo
    // que la noche (luz de la Tierra en la Luna, de Saturno en Titán) se ve más oscura que el día. Pendiente 0,7:
    // aproximación al intervalo de adaptación de Kirk y O'Brien (2011), no un modelo de visión.
    // (20-dic) Solo por debajo de EV 12: por encima, la adaptación fotópica compensa del todo y el suelo a pleno Sol
    // ya no se satura.
    if (st.expModo === "ojo" && objetivo < EV_OJO) objetivo = EV_OJO + K_OJO * (objetivo - EV_OJO);
    if (!isFinite(st.evAuto)) st.evAuto = 0;
    if (isFinite(objetivo)) st.evAuto += (Math.max(-6, Math.min(33, objetivo)) - st.evAuto) * tasa;
  }

  // ---------------- panel ----------------
  // Apertura de los anillos: latitud saturnocéntrica del observador (B) y del Sol (B′)
  function aperturaAnillos(P, jd) {
    const M = S.orient(699, jd).M, C = bar3(699, jd);
    const u = N.unit(N.mv(M, N.sub(P, C))), us = N.unit(N.mv(M, N.sub(bar3(10, jd), C)));
    return { B: Math.asin(u[2]), Bs: Math.asin(us[2]) };
  }
  function cieloTxt(fr) {
    if (esIR()) {
      const k = N.banda.kB, f = x => x === 0 ? "0" : (x * k).toExponential(2).replace(".", ",").replace("e", "·10^");
      return `<div>Cielo: radiancia espectral en el cénit ${f(fr.Lzen)} W m⁻² sr⁻¹ µm⁻¹, en el centro de la vista ${f(fr.Lcen)}</div>`;
    }
    const fL = L => fmt(L, L < 0.01 ? 5 : L < 10 ? 3 : 0);
    return `<div>Cielo: luminancia en el cénit ${fL(fr.Lzen)} cd/m², en el centro de la vista ${fL(fr.Lcen)} cd/m²; ` +
      `magnitud límite a simple vista ${fmt(fr.mlimZen, 1)} (cénit), ${fmt(fr.mlim, 1)} (centro de la vista)</div>`;
  }
  function panel(fr, jd) {
    const { ob, items, propio, ilP, fSolObs } = fr;
    const sol = items.find(i => i.c.id === 10);
    const lineas = [];
    const f = N.fechaDeJdUTC(st.jdUTC);
    lineas.push(`<div>${f.toISOString().slice(0, 19).replace("T", " ")} UTC · JD(TDB) ${fmt(jd, 5)}</div>`);
    const hSu = ob.hKm - (st.cfg.modo === "superficie" ? st.hExtra || 0 : 0);
    lineas.push(`<div>Observador: ${propio.nombre}, lat. ${fmt(st.cfg.lat, 2)}°, long. E ${fmt(st.cfg.lon, 2)}°, ` +
      `h = ${hSu < 1 ? fmt(hSu * 1000, 1) + " m" : fmtDist(hSu)}${st.hExtra ? " sobre el suelo" : ""}; depresión del horizonte ${st.hExtra ? "geométrico (suelo exterior al relieve) " : ""}${fmtAng(ob.dip)}</div>`);
    const at = fr.at, ir = esIR(), kB = N.banda.kB;
    // en el infrarrojo, unidades internas (equivalentes a lux) → W m⁻² µm⁻¹
    const uE = ir ? " W m⁻² µm⁻¹" : " lx", uL = ir ? " W m⁻² sr⁻¹ µm⁻¹" : " cd/m²", kU = ir ? kB : 1;
    const fSci = x => x === 0 ? "0" : Math.abs(x) >= 0.01 && Math.abs(x) < 1e5 ? fmt(x, x < 1 ? 3 : x < 100 ? 2 : 0) : x.toExponential(2).replace(".", ",").replace("e", "·10^");
    if (ir) lineas.push(`<div><b>Banda ${N.banda.nombre}</b> (${fmt(N.banda.l0, 0)}-${fmt(N.banda.l1, 0)} nm, 8 subcanales): ` +
      `irradiancia ${MUNDO ? "de " + NOM_SOL : "solar"} a 1 ua ${fmt(N.banda.Esol, 0)} W m⁻² µm⁻¹ (cuerpo negro de ${MUNDO ? fmt(MUNDO.T, 0) : "5772"} K)</div>`);
    if (sol) {
      const E = sol.E * fSolObs, Ty = at && fr.Tsol ? N.lumRel(fr.Tsol) : 1, Eh = sol.alt > 0 ? E * Ty * Math.sin(sol.alt) : 0;
      const fE = x => ir ? fSci(x * kB) : fmt(x, x < 1 ? 3 : 0);
      lineas.push(`<div>${NOM_SOL}: altura ${fmt(sol.alt / DEG, 2)}°, acimut ${fmt(sol.az / DEG, 2)}°` + (ir ? "" : `, V = ${fmt(N.magnitudDeE(E), 2)}`) + `, ` +
        `diámetro ${fmtAng(2 * sol.rhoAng)}, ${ir ? "irradiancia espectral" : "iluminancia"} normal ${fE(E)}${uE}` +
        (at && sol.alt > -ob.dip ? ` (${fE(E * Ty)}${uE} tras la atmósfera, extinción ${fmt(-2.5 * Math.log10(Math.max(Ty, 1e-30)), 2)} mag)` : "") +
        `, directa sobre el suelo ${fE(Eh)}${uE}` + (at && fr.Edif !== null ? `, difusa del cielo ${fE(fr.Edif)}${uE}` : "") +
        (fSolObs < 0.9999 ? ` · <b>eclipse: disco ${MUNDO ? "de la estrella " : "solar "}visible ${fmt(100 * fSolObs, 1)} %</b>` : "") + `</div>`);
    }
    const est = fr.est;
    if (est && est.Ls !== null) {
      const EST = ["primavera", "verano", "otoño", "invierno"], e = Math.floor(est.Ls / 90) % 4;
      lineas.push(`<div>Estación: Ls = ${fmt(est.Ls, 1)}° (${EST[e]} del hemisferio norte, ${EST[(e + 2) % 4]} del sur)` +
        (est.notaP && N.ATMOSFERAS[propio.id] ? `; presión real en superficie ${fmt(est.P, est.P < 10 ? 2 : 0)} Pa, ${est.notaP}` : "") +
        (est.suelo ? `; suelo: ${est.suelo.nota} (albedo geométrico ${fmt(est.suelo.p, 2)})` : "") + `</div>`);
    }
    if (at && at.gruesa) {
      const j550 = t => Math.sqrt(t[3] * t[4]);
      lineas.push(`<div>Atmósfera gruesa de ${at.nombre} (tablas DISORT): ${at.nota}. Presión ${fmt(100 * at.Pfrac, 0)} % de la real, ` +
        `factor de ${propio.id === 299 ? "nubes" : "neblina"} ${fmt(at.fact, 2)}; ` + (ir ?
        `τ vertical total en los subcanales: ${at.tau.map(x => fmt(x, x < 10 ? 2 : 0)).join(" / ")}` +
        (at.tauK ? `; de ella, absorción del gas ${at.tauK.map(x => fmt(x, x < 10 ? 2 : 0)).join(" / ")}` : "") :
        `τ vertical total a 450 / 550 / 650 nm: ${fmt(at.tau[1], 2)} / ${fmt(j550(at.tau), 2)} / ${fmt(at.tau[6], 2)}`) + `</div>`);
      lineas.push(cieloTxt(fr));
    } else if (at) {
      const A = N.ATMOSFERAS[propio.id], j550 = t => Math.sqrt(t[3] * t[4]);
      const tri = t => ir ? `${fmt(Math.min(...t), 3)}-${fmt(Math.max(...t), 3)}` : `${fmt(t[1], 3)} / ${fmt(j550(t), 3)} / ${fmt(t[6], 3)}`;
      lineas.push(`<div>Atmósfera (${A.nombre}): P = ${at.P >= 1000 ? fmt(at.P / 1000, 2) + " kPa" : fmt(at.P, at.P < 10 ? 2 : 0) + " Pa"} ` +
        `(${fmt(100 * at.Pfrac, 0)} % de la real), altura de escala ${fmt(at.Hg, 1)} km. τ vertical ${ir ? "(mínimo-máximo de los subcanales)" : "a 450 / 550 / 650 nm"}: ` +
        `Rayleigh ${tri(at.tauR)}` + (A.mezcla.CH4 || (ir && at.tauK.some(x => x > 0)) ? `, ${ir ? "absorción del gas" : "CH₄"} ${tri(at.tauK)}` : "") + (A.part ? `, ${A.part.nombre} ${tri(at.tauA)}` : "") + `</div>`);
      lineas.push(cieloTxt(fr));
    } else {
      lineas.push(ir ? `<div>Sin atmósfera</div>` : `<div>Sin atmósfera: magnitud límite a simple vista ${fmt(fr.mlim, 1)} (solo fondo natural)</div>`);
    }
    if (ilP.luz2) {
      const it = items.find(i => i.c.id === ilP.luz2.id);
      const sobreH = it && !it.oculto && it.alt > 0;
      const T2 = sobreH && fr.at ? N.lumRel(transVisual(fr.at, ob.hKm || 0, Math.sin(it.alt))) : 1;
      const Eh = sobreH ? ilP.luz2.E * T2 * Math.sin(it.alt) : 0;
      const f2 = x => ir ? fSci(x * kB) : fmt(x, x < 1 ? 3 : 1);
      lineas.push(`<div>Luz de ${S.cuerpo(ilP.luz2.id).nombre}: ${f2(ilP.luz2.E)}${uE} en incidencia normal, ` +
        `${fr.at && sobreH ? "directa " : ""}sobre el suelo ${f2(Eh)}${uE}</div>`);
    }
    const sat = items.find(i => i.c.id === 699);
    if ((sat && !sat.oculto) || propio.id === 699 || propio.padre === 699) {
      const a = aperturaAnillos(ob.pos, jd);
      lineas.push(`<div>Anillos de Saturno: apertura B = ${fmt(a.B / DEG, 2)}° (observador), B′ = ${fmt(a.Bs / DEG, 2)}° (Sol); ` +
        `${a.B * a.Bs > 0 ? "se ve la cara iluminada" : "se ve la cara no iluminada"}</div>`);
    }
    const ev = st.expModo !== "fija" ? st.evAuto : st.ev;
    lineas.push(ir ? `<div>Exposición: radiancia de saturación ${fSci(1.2 * Math.pow(2, ev) * kB)}${uL} (EV equivalente ${fmt(ev, 1)})</div>` :
      `<div>Exposición: EV₁₀₀ = ${fmt(ev, 1)} (luminancia de saturación ${fmt(1.2 * Math.pow(2, ev), ev < 3 ? 3 : 0)} cd/m²)` +
      (escRes < 0.999 ? ` · resolución de cálculo ${fmt(100 * escRes, 0)} % (cuadro de ${fmt(tMedio, 0)} ms)` : "") + `</div>`);
    const vis = items.filter(i => !i.oculto && i.c.id !== 10).sort((a, b) => a.mag - b.mag);
    let t = '<table><tr><th>Cuerpo</th><th>Altura</th><th>Acimut</th><th>Distancia</th><th>Diámetro</th><th>Fase α</th><th>Iluminado</th><th>Sol visible</th>' + (ir ? '<th>E (W m⁻² µm⁻¹)</th>' : '<th>V</th>') +
      (at ? '<th>Extinción</th>' : '') + '</tr>';
    for (const i of vis) {
      const ext = at ? -2.5 * Math.log10(Math.max(1e-30, N.lumRel(transVisual(at, ob.hKm, Math.sin(i.alt))))) : null;
      t += `<tr><td>${i.c.nombre}</td><td>${fmt(i.alt / DEG, 2)}°</td><td>${fmt(i.az / DEG, 2)}°</td><td>${fmtDist(i.d)}</td>` +
        `<td>${fmtAng(2 * i.rhoAng)}</td><td>${fmt(i.alfa / DEG, 1)}°</td><td>${fmt(100 * i.frac, 0)} %</td>` +
        `<td>${i.fSol === undefined || i.fSol > 0.9999 ? "" : fmt(100 * i.fSol, 1) + " %"}</td><td>${ir ? fSci((i.E * fIR(i.c.id) + (i.Eth || 0)) * kB) : fmt(i.mag, 2)}</td>` +
        (at ? `<td>${ext > 20 ? "—" : fmt(ext, 2)}</td>` : "") + `</tr>`;
    }
    t += "</table>" + (ir ? "<div class='nota'>E: irradiancia espectral fuera de la atmósfera = la de V × albedo relativo de la banda (aproximado) " +
      "+ emisión térmica de los cuerpos sin atmósfera (T = T_ss μ0^¼). Solo Mercurio emite de forma apreciable (en 2,02 µm y, cerca del perihelio, algo en 1,59 µm); en la Luna es menos del 1 %.</div>" : "") +
      (MUNDO ? "<div class='nota'>V: albedo geométrico supuesto y ley de Minnaert; satélites con efecto de oposición genérico (Hapke)." : "<div class='nota'>V: planetas con las curvas de fase de Mallama y Hilton (2018); Luna, Allen (1976); " +
      "satélites, albedo geométrico y ley de Minnaert con efecto de oposición genérico (Hapke, pico de ≈0,3-0,4 mag). Saturno, globo y anillos (I/F de los anillos por radios; desde la Tierra con B = 13°, a 0,03 mag de Mallama y Hilton 2018)." ) +
      (at ? " V es fuera de la atmósfera; la extinción (mag) se suma." : "") + "</div>" +
      (at && at.gruesa ? "<div class='nota'>Atmósfera gruesa: transferencia radiativa DISORT plano-paralela (32 corrientes) precalculada; " +
        "el Sol y los cuerpos se atenúan con exp(−τ/μ); el suelo lejano se funde con el cielo del horizonte según la extinción en superficie; " +
        "sin crepúsculo real (el cielo se apaga entre 1° sobre y 6° bajo el horizonte). Perfiles aproximados.</div>" : "") +
      (at && !at.gruesa ? "<div class='nota'>Atmósfera: dispersión simple de Rayleigh y de partículas (Henyey-Greenstein) en 8 longitudes de onda, " +
        "dispersión múltiple con la tabla de Hillaire (2020); transmitancia con la función de Chapman; sin refracción. " +
        "Magnitud límite: umbral de Hecht con las constantes de Schaefer (1990), con fondo natural añadido.</div>" : "");
    mostrarDatos(lineas.join("") + t);
  }


  // ---------------- validación frente a Horizons (index.html#validar) ----------------
  function validar() {
    const V = window.CIELO_VALID; if (!V) return "No hay datos\\validacion.js (exportador con --partes validacion).";
    let t = "<b>Validación frente a Horizons (acimut y altura aparentes, sin refracción)</b><table><tr><th>Observador</th><th>Objetivo</th><th>n</th><th>máx |Δaz·cos h|</th><th>máx |Δh|</th></tr>";
    let peor = 0;
    for (const c of V.casos) {
      let mA = 0, mH = 0;
      for (const [jd, az, alt] of c.filas) {
        const ob = S.observador({ cuerpo: c.obs, modo: "superficie", lat: c.lat, lon: c.lon, h: c.h / 1000 }, N.tdbDeUtc(jd));
        const r = S.acimutAltura(S.aparente(c.obj, ob).u, ob);
        let da = r.az / DEG - az; da = ((da + 540) % 360) - 180;
        mA = Math.max(mA, Math.abs(da * Math.cos(alt * DEG))); mH = Math.max(mH, Math.abs(r.alt / DEG - alt));
      }
      peor = Math.max(peor, mA, mH);
      t += `<tr><td>${S.cuerpo(c.obs).nombre}</td><td>${S.cuerpo(c.obj).nombre}</td><td>${c.filas.length}</td><td>${fmt(mA * 3600, 1)}″</td><td>${fmt(mH * 3600, 1)}″</td></tr>`;
    }
    console.log("validación: peor diferencia " + (peor * 3600).toFixed(1) + " arcsec");
    return t + "</table><div>Peor diferencia: " + fmt(peor * 3600, 1) + "″ (criterio: < 36″ = 0,01°)</div>" +
      "<div>Nota: en los cuerpos triaxiales (Ío, Mimas…) Horizons toma como vertical la normal de un esferoide (a, a, c); " +
      "aquí se usa la normal del elipsoide triaxial (a, b, c). Fuera del ecuador y del meridiano del eje a la vertical " +
      "difiere hasta ~0,3° en Ío; no es un error de las efemérides.</div>";
  }
  const modoValidar = location.hash === "#validar";
  /* Datos numéricos: ocultos (por defecto), en una ventana aparte o sobre la imagen. La elección se recuerda. */
  let vDatos = null;
  const ESTILO_DATOS = "body{margin:0;padding:8px 10px;background:#0c1020;color:#e8ebf5;font:13px Inter,system-ui,sans-serif}" +
    "table{border-collapse:collapse;margin-top:4px}td,th{padding:0 6px;text-align:right}td:first-child,th:first-child{text-align:left}" +
    "th{color:#9aa3c0;font-weight:600}.nota{color:#9aa3c0}";
  function ponerModoDatos(m) {
    st.datosModo = m; $("datosModo").value = m; $("avisoDatos").textContent = "";
    try { localStorage.setItem("cielo_datosModo", m); } catch (e) { /* file:// sin almacenamiento */ }
    $("datos").hidden = m !== "imagen";
    if (m === "ventana") {
      if (!vDatos || vDatos.closed) {
        vDatos = window.open("", "cielo_datos", "width=1000,height=560");
        if (!vDatos) { $("avisoDatos").textContent = "El navegador ha bloqueado la ventana emergente: permítala para este fichero."; return; }
        vDatos.document.title = "Datos · El cielo visto desde otros cuerpos";
        vDatos.document.head.innerHTML = "<meta charset='utf-8'><style>" + ESTILO_DATOS + "</style>";
      }
    } else if (vDatos && !vDatos.closed) vDatos.close();
  }
  function mostrarDatos(html) {
    if (st.datosModo === "imagen") $("datos").innerHTML = html;
    else if (st.datosModo === "ventana") {
      if (!vDatos || vDatos.closed) { ponerModoDatos("no"); return; }     // el usuario cerró la ventana
      vDatos.document.body.innerHTML = html;
    }
  }
  $("datosModo").addEventListener("change", () => ponerModoDatos($("datosModo").value));
  window.addEventListener("beforeunload", () => { if (vDatos && !vDatos.closed) vDatos.close(); });
  let modoIni = "no"; try { modoIni = localStorage.getItem("cielo_datosModo") || "no"; } catch (e) { /* sin almacenamiento */ }
  ponerModoDatos(modoIni === "ventana" ? "no" : modoIni);   // la ventana emergente solo se abre con una acción del usuario
  // botón: evita tener que escribir #validar en la dirección (con rutas file:// con acentos el navegador puede fallar)
  $("validarBtn").textContent = modoValidar ? "Volver a la vista normal" : "Validación frente a Horizons";
  $("validarBtn").onclick = () => { location.hash = modoValidar ? "" : "validar"; location.reload(); };
  let textoValid = null;

  // ---------------- sistema propio (21-dic) ----------------
  function abrirSistema(D, extra) {
    const q = new URLSearchParams(); q.set("sistema", window.CieloMundo.codificar(D));
    for (const k in extra || {}) if (extra[k]) q.set(k, extra[k]);
    location.hash = q.toString();                       // «hashchange» recarga la página
  }
  window.addEventListener("hashchange", e => { if (/[#&]sistema=/.test(e.oldURL) || /[#&]sistema=/.test(e.newURL)) location.reload(); });
  (function interfazMundo() {
    const err = window.CIELO_MUNDO_ERROR;
    if (err) $("mundoAviso").textContent = "No se ha podido abrir el sistema: " + err + " Se muestra el Sistema Solar.";
    $("mundoCargar").onclick = () => $("mundoFich").click();
    $("mundoFich").addEventListener("change", async e => {
      const f = e.target.files[0]; e.target.value = ""; if (!f) return;
      try { const D = JSON.parse(await f.text()); window.CieloMundo.construir(D, { anios: 0.05 }); abrirSistema(D); }
      catch (x) { $("mundoAviso").textContent = x instanceof SyntaxError ? "El fichero no es un JSON válido." : x.message; }
    });
    if (!MUNDO) return;
    document.title = MUNDO.titulo + " · cielo";
    $("mundoVolver").hidden = $("mundoMas").hidden = false;
    $("mundoVolver").onclick = () => { location.hash = ""; };
    $("mundoTit").textContent = MUNDO.titulo;
    $("mundoAnios").value = fmt(MUNDO.dias / 365.25, 2);
    $("mundoAnios").addEventListener("change", e => {
      const a = parseFloat(e.target.value.replace(",", ".")); if (!(a > 0)) return;
      abrirSistema(MUNDO.sistema, { anios: a, desde: S.cuerpo(st.cfg.cuerpo).nombre });
    });
    const av = MUNDO.avisos.slice(); if (MUNDO.recortado) av.push("Intervalo recortado por el tiempo de cálculo: el satélite más rápido fija el paso.");
    $("mundoAviso").innerHTML = ""; for (const t of av) { const d = document.createElement("div"); d.textContent = t; $("mundoAviso").appendChild(d); }
    const bal = () => {                                 // cámara equilibrada para la luz solar u observador adaptado a la estrella
      const T = tinteDe(MUNDO.T), on = $("mundoBal").value === "estrella";
      uniPost.uBal.value.set(...(on ? normLum(T.map(v => 1 / Math.max(v, 0.02))) : [1, 1, 1]));
      if (on) { const f = 1 / (0.2126 * T[0] * uniPost.uBal.value.x + 0.7152 * T[1] * uniPost.uBal.value.y + 0.0722 * T[2] * uniPost.uBal.value.z); uniPost.uBal.value.multiplyScalar(f); }
    };
    $("mundoBal").addEventListener("change", bal); bal();
    // lo que solo vale para el Sistema Solar
    for (const id of ["selPreset", "preset", "avisoPreset", "filtroBuscar", "validarBtn", "plegGlobo", "filaTexturas"]) if ($(id)) $(id).hidden = true;
    for (const id of ["lugarRelieve"]) if ($(id)) { $(id).hidden = true; document.querySelector(`label[for="${id}"]`).hidden = true; }
    $("etFecha").textContent = "Fecha convencional"; $("ahora").textContent = "Inicio";
  })();

  // ---------------- bucle ----------------
  let tPrev = performance.now(), tPanel = 0;
  selCuerpo.value = st.cfg.cuerpo;
  sincronizarSistema();
  selMirar.value = 0;
  atmInterfaz();
  leerCfg(); ponerFecha();
  if (MUNDO) irAltura(companeroDe(st.cfg.cuerpo) || 10, 30 * DEG);     // vista inicial: el planeta (o la estrella) a 30° de altura
  /* Resolución de cálculo adaptativa: si un cuadro tarda más de 45 ms (relieve con sombras, atmósfera), la imagen
   * HDR se calcula con menos píxeles (hasta el 50 % por lado) y se amplía al mostrarla; vuelve al 100 % cuando sobra
   * tiempo. El ángulo por píxel (pix) sigue a la resolución real, de modo que la fotometría no cambia. */
  let escRes = 1, tMedio = 16, tCambioRes = 0, hdrW = 0, hdrH = 0;
  function ajustarResolucion(dtMs, t) {
    tMedio += (Math.min(dtMs, 250) - tMedio) * 0.1;
    if (t - tCambioRes < 600) return;
    let e = escRes;
    if (tMedio > 45 && e > 0.35) e = Math.max(0.35, e * 0.85);
    else if (tMedio < 22 && e < 1) e = Math.min(1, e / 0.85);
    if (e !== escRes) { escRes = e; tCambioRes = t; }
  }
  function redimensionar() {
    const w = lienzo.clientWidth, h = lienzo.clientHeight;
    if (lienzo.width !== Math.floor(w * R.getPixelRatio()) || lienzo.height !== Math.floor(h * R.getPixelRatio())) {
      R.setSize(w, h, false);
      etiquetas.setSize(w, h);
      cam.aspect = w / h;
    }
    const W = Math.max(4, Math.floor(w * R.getPixelRatio() * escRes)), H = Math.max(4, Math.floor(h * R.getPixelRatio() * escRes));
    if (W !== hdrW || H !== hdrH) { hdr.setSize(W, H); hdrW = W; hdrH = H; }
  }
  /* Dibujo bajo demanda (19-dic): con la imagen quieta no se recalcula nada. Tras un cambio se dibuja a resolución
   * reducida mientras dura la interacción y la exposición se asienta; después se calcula una imagen final a
   * resolución completa por franjas horizontales, una por cuadro, para que ninguna orden a la tarjeta gráfica dure
   * lo bastante como para que Windows la reinicie (TDR, 2 s). Así también los niveles altos de detalle dan imágenes. */
  let fase = "interactivo", ultCambio = performance.now(), tSonda = 0, firmaPrev = "", franja = 0, nFranjas = 1,
    escResInt = 1, pedirPNG = false, firmaFino = "";
  const marcarCambio = () => { if (fase === "captura") return; ultCambio = performance.now(); if (fase !== "interactivo") { if (fase === "fino") escRes = escResInt; fase = "interactivo"; lienzo.style.cursor = ""; } };
  for (const ev of ["input", "change", "click", "keydown"]) document.addEventListener(ev, marcarCambio, true);
  lienzo.addEventListener("pointermove", e => { if (e.buttons) marcarCambio(); });
  lienzo.addEventListener("wheel", marcarCambio, { passive: true });
  window.addEventListener("resize", marcarCambio);
  function firma() {
    const u = uniRayos, tx = u.tTer.value;
    return [st.jdUTC, st.az, st.alt, st.fov, lienzo.clientWidth, lienzo.clientHeight, u.uTer.value.x, u.uTer.value.w,
      u.uTerO.value.x, u.uTerO.value.y, tx ? tx.uuid + tx.version : "", st.exDet, detTex.n, st.evAuto.toFixed(2)].join("|");
  }
  function preparar(jd, fino = false) {
    cam.fov = st.fov; cam.updateProjectionMatrix();
    const pix = st.fov * DEG / Math.max(1, hdrH);
    const fr = calcular(jd, pix);
    if (st.seguir) {
      const it = fr.items.find(i => i.c.id === st.seguir);
      if (it) { st.az = it.az; st.alt = Math.max(-89.9 * DEG, Math.min(89.9 * DEG, it.alt)); }
    }
    cam.position.set(0, 0, 0);
    cam.up.set(0, 1, 0);
    cam.lookAt(...dirAzAlt(st.az, st.alt));
    cam.updateMatrixWorld();
    // matrices
    const Q = fr.Q;
    if (estrellas) {
      estrellas.matrix.set(Q[0], Q[1], Q[2], 0, Q[3], Q[4], Q[5], 0, Q[6], Q[7], Q[8], 0, 0, 0, 0, 1);
      estrellas.matrixWorldNeedsUpdate = true; estrellas.visible = st.estrellas;
    }
    uniRayos.uInvPV.value.copy(cam.matrixWorld).multiply(cam.projectionMatrixInverse);
    cargarRayos(fr);
    variante(performance.now(), fino);
    const ev = st.expModo !== "fija" ? st.evAuto : st.ev;
    const esc = 1 / (1.2 * Math.pow(2, ev));
    const omega = pix * pix;
    for (const m of [estrellas && estrellas.material, puntosCuerpos.material]) {
      if (!m) continue; m.uniforms.uEsc.value = esc; m.uniforms.uOmega.value = omega;
    }
    // estrellas tapadas por los discos de los cuerpos (también el propio, que oculta lo que queda bajo el horizonte)
    if (estrellas) {
      const D = fr.items.filter(i => !i.oculto && i.rhoAng > pix).sort((a, b) => b.rhoAng - a.rhoAng).slice(0, 8);
      const u = estrellas.material.uniforms;
      D.forEach((i, k) => u.uOcl.value[k].set(i.uW[0], i.uW[1], i.uW[2], Math.cos(i.rhoAng)));
      u.uNOcl.value = D.length;
    }
    uniRayos.uEsc.value = esc;
    return { fr, jd, pix, esc, omega };
  }
  function medir(p, tasa) {
    const o = p.omega;
    for (const m of [estrellas && estrellas.material, puntosCuerpos.material]) if (m) m.uniforms.uOmega.value = o * (hdrW / 64) ** 2;
    medirExposicion(p.esc, tasa);
    for (const m of [estrellas && estrellas.material, puntosCuerpos.material]) if (m) m.uniforms.uOmega.value = o;
  }
  function dibujarHDR(p, y0, y1) {
    const franjas = y1 !== undefined;
    hdr.scissorTest = franjas;
    if (franjas) hdr.scissor.set(0, y0, hdrW, y1 - y0);
    R.setRenderTarget(hdr); R.setClearColor(0x000000, 1); R.clear(); R.render(escenaHDR, cam);
    hdr.scissorTest = false;
  }

  /* ---------------- esquema orbital (19-dic) ----------------
   * Dibujo sin escala, en un recuadro, del movimiento del cuerpo del observador: desde un satélite, su órbita en
   * torno al planeta; desde un planeta, su órbita en torno al Sol. Las direcciones son reales (efemérides y modelos
   * de rotación de la IAU): plano de la órbita, dirección del Sol (siempre a la derecha), eje de rotación del planeta
   * y del cuerpo propio, ecuador del planeta, posición del observador y dirección en que mira. Proyección oblicua,
   * vista desde 25° sobre el plano de la órbita. */
  const esq = $("esquema"), esqCtx = esq ? esq.getContext("2d") : null;
  let esqVisible = true;
  const btnEsq = $("cerrarEsquema");
  if ($("oEsquema")) { esqVisible = $("oEsquema").checked; $("oEsquema").addEventListener("change", () => { esqVisible = $("oEsquema").checked; esq.hidden = !esqVisible; if (btnEsq) btnEsq.hidden = !esqVisible; }); }
  if (esq) esq.hidden = !esqVisible;
  if (btnEsq) { btnEsq.hidden = !esqVisible; btnEsq.addEventListener("click", () => { const c = $("oEsquema"); c.checked = false; c.dispatchEvent(new Event("change")); }); }
  function dibujarEsquema(jd) {
    if (!esqCtx || !esqVisible) return;
    const c = S.cuerpo(st.cfg.cuerpo); if (!c) return;
    const sat = !!c.padre, idC = sat ? c.padre : 10;
    const b3 = (id, t) => S.ef.bar(id, t).slice(0, 3);
    const C0 = b3(idC, jd), Pp = b3(c.id, jd);
    const r = N.sub(Pp, C0);
    const per = MUNDO ? c.P / 1000 : sat ? 0.01 : 1;
    const v = N.sub(b3(c.id, jd + per), b3(c.id, jd - per)), vC = sat ? N.sub(b3(idC, jd + per), b3(idC, jd - per)) : [0, 0, 0];
    const vr = N.sub(v, vC);
    const n = N.unit(N.cross(r, vr));
    const solDir = N.unit(N.sub(b3(10, jd), C0));
    let xh = sat ? N.sub(solDir, N.mul(n, N.dot(solDir, n))) : N.unit(r);
    xh = N.unit(xh); const yh = N.cross(n, xh);
    const e = 25 * DEG, ce = Math.cos(e), se = Math.sin(e);
    const W = esq.width, H = esq.height, cx = W * 0.47, cy = H * 0.52, Ro = W * 0.34;
    const pr = (w, esc = 1) => { const a = N.dot(w, xh), b = N.dot(w, yh), z = N.dot(w, n); return [cx + esc * a, cy - esc * (z * ce + b * se), b]; };
    const g = esqCtx; g.clearRect(0, 0, W, H);
    g.fillStyle = "rgba(12,16,32,0.86)"; g.fillRect(0, 0, W, H);
    g.strokeStyle = "#3a4570"; g.lineWidth = 1; g.strokeRect(0.5, 0.5, W - 1, H - 1);
    g.font = "11px Inter, system-ui, sans-serif"; g.textBaseline = "top";
    // órbita: mitad trasera, cuerpo central, mitad delantera
    const ru = N.unit(N.sub(r, N.mul(n, N.dot(r, n))));
    const orbita = (delante) => {
      g.beginPath(); let prim = true;
      for (let k = 0; k <= 96; k++) {
        const t = 2 * Math.PI * k / 96;
        const q = [Math.cos(t), Math.sin(t)], pnt = [xh[0] * q[0] + yh[0] * q[1], xh[1] * q[0] + yh[1] * q[1], xh[2] * q[0] + yh[2] * q[1]];
        const [X, Y, b] = pr(pnt, Ro);
        if ((b < 0) !== delante) { prim = true; continue; }
        if (prim) g.moveTo(X, Y); else g.lineTo(X, Y); prim = false;
      }
      g.strokeStyle = delante ? "#9aa3c0" : "#4a5378"; g.stroke();
    };
    orbita(false);
    // cuerpo central (planeta o Sol)
    const Rc = sat ? W * 0.085 : W * 0.06;
    if (sat) {
      g.fillStyle = "#2a3150"; g.beginPath(); g.arc(cx, cy, Rc, 0, 2 * Math.PI); g.fill();
      const [sx, sy] = pr(solDir, 1); const ang = Math.atan2(sy - cy, sx - cx);
      g.fillStyle = "#c9b48a"; g.beginPath(); g.arc(cx, cy, Rc, ang - Math.PI / 2, ang + Math.PI / 2); g.fill();
      // ecuador y eje del planeta
      const pP = S.orient(idC, jd).M.slice(6, 9);
      const u1 = N.unit(N.cross(pP, Math.abs(pP[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0])), u2 = N.cross(pP, u1);
      g.beginPath();
      for (let k = 0; k <= 64; k++) {
        const t = 2 * Math.PI * k / 64, w = [u1[0] * Math.cos(t) + u2[0] * Math.sin(t), u1[1] * Math.cos(t) + u2[1] * Math.sin(t), u1[2] * Math.cos(t) + u2[2] * Math.sin(t)];
        const [X, Y] = pr(w, Rc * 1.35); if (k === 0) g.moveTo(X, Y); else g.lineTo(X, Y);
      }
      g.strokeStyle = "rgba(232,192,138,0.55)"; g.setLineDash([3, 3]); g.stroke(); g.setLineDash([]);
      const [ax, ay] = pr(pP, Rc * 1.9), [bx, by] = pr(N.mul(pP, -1), Rc * 1.9);
      g.strokeStyle = "#e8c08a"; g.beginPath(); g.moveTo(bx, by); g.lineTo(ax, ay); g.stroke();
      g.fillStyle = "#e8c08a"; g.fillText("N", ax + 3, ay - 6);
      g.fillStyle = "#9aa3c0"; g.fillText(c.nombre ? S.cuerpo(idC).nombre : "", cx - Rc, cy + Rc + 3);
    } else {
      g.fillStyle = "#ffcf6b"; g.beginPath(); g.arc(cx, cy, Rc, 0, 2 * Math.PI); g.fill();
      g.fillStyle = "#9aa3c0"; g.fillText(NOM_SOL, cx - (MUNDO ? Rc : 8), cy + Rc + 3);
    }
    orbita(true);
    // cuerpo propio
    const [px, py, pb] = pr(ru, Ro), rc = W * 0.045;
    if (sat) {
      // flecha hacia el Sol
      g.fillStyle = "#ffcf6b"; g.fillText(MUNDO ? "estrella →" : "Sol →", W - (MUNDO ? 96 : 40), 6);
    }
    const sD = N.unit(N.sub(b3(10, jd), Pp));
    const [qx, qy] = pr(sD, 1); const angS = Math.atan2(qy - cy, qx - cx);
    g.fillStyle = "#2a3150"; g.beginPath(); g.arc(px, py, rc, 0, 2 * Math.PI); g.fill();
    g.fillStyle = "#d8dbe6"; g.beginPath(); g.arc(px, py, rc, angS - Math.PI / 2, angS + Math.PI / 2); g.fill();
    const O = S.orient(c.id, jd), pC = O.M.slice(6, 9);
    const [ex, ey] = pr(pC, rc * 2.2), [fx, fy] = pr(N.mul(pC, -1), rc * 2.2);
    g.strokeStyle = "#ffcf6b"; g.beginPath(); g.moveTo(px + fx - cx, py + fy - cy); g.lineTo(px + ex - cx, py + ey - cy); g.stroke();
    g.fillStyle = "#ffcf6b"; g.fillText("N", px + ex - cx + 3, py + ey - cy - 6);
    // observador en la superficie y dirección de la mirada
    if (st.cfg.modo !== "estacionaria" && isFinite(st.cfg.lat) && isFinite(st.cfg.lon)) {
      const la = st.cfg.lat * DEG, lo = st.cfg.lon * DEG;
      const up = N.unit(N.mtv(O.M, [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)]));
      const este = N.unit(N.cross(pC, up)), norte = N.cross(up, este);
      const d = dirAzAlt(st.az, st.alt);
      const mir = N.unit([0, 1, 2].map(k => d[0] * este[k] + d[1] * up[k] - d[2] * norte[k]));
      const [ox, oy, ob] = pr(up, rc);
      const X0 = px + ox - cx, Y0 = py + oy - cy;
      g.fillStyle = ob < 0 ? "#ef7a6a" : "rgba(239,122,106,0.45)";
      g.beginPath(); g.arc(X0, Y0, 2.6, 0, 2 * Math.PI); g.fill();
      const [mx, my] = pr(mir, rc * 2.6);
      g.strokeStyle = "#ef7a6a"; g.beginPath(); g.moveTo(X0, Y0); g.lineTo(X0 + mx - cx, Y0 + my - cy); g.stroke();
    }
    void pb;
    g.fillStyle = "#e8ebf5"; g.fillText(c.nombre || "", px + rc + 3, py - 4);
    // ángulos
    const ang = (a, b) => Math.acos(Math.max(-1, Math.min(1, N.dot(N.unit(a), N.unit(b))))) / DEG;
    const lin = [];
    if (sat) {
      const pP = S.orient(idC, jd).M.slice(6, 9);
      lin.push(`Órbita respecto al ecuador de ${S.cuerpo(idC).nombre}: ${fmt(ang(n, pP), 1)}°`);
    }
    lin.push(`Eje de ${c.nombre} respecto a su órbita: ${fmt(ang(pC, n), 1)}°`);
    g.fillStyle = "#9aa3c0";
    lin.forEach((t, k) => g.fillText(t, 6, H - 14 * (lin.length - k) - 4));
    g.fillText("Esquema sin escala", 6, 6);
  }
  function presentar(p, t) {
    dibujarEsquema(p.jd);
    const { fr, jd, pix } = p;
    // halo del ojo (PSF): pirámide de la imagen HDR y pesos por octava según el tamaño angular del píxel
    const conPSF = st.psf && !esIR();
    uniPost.uPSF.value = conPSF ? 1 : 0;
    if (conPSF) {
      piramidePSF();
      const w = pesosPSF(pix * 180 / Math.PI, hdrW / 2 * pix * 180 / Math.PI, hdrH / 2 * pix * 180 / Math.PI);
      const U = subirPSF(w);
      uniPost.tVelo.value = U.texture; uniPost.uTxV.value.set(1 / U.width, 1 / U.height);
      uniPost.uPS.value = w.reduce((a, b) => a + b, 0);
      medirVelo(p.esc);
    } else veloMed = null;
    // pantalla
    R.setRenderTarget(null); R.clear();
    uniPost.tHDR.value = hdr.texture; uniPost.uCurva.value = st.curva === "lineal" ? 0 : 1;
    uniPost.uMes.value = st.expModo === "ojo" && !esIR() ? 1 : 0; uniPost.uInvEsc.value = 1.2 * Math.pow(2, st.evAuto);
    R.render(escenaPost, camOrto);
    escenaSup.getObjectByName("rejilla").visible = st.rejilla;
    escenaSup.getObjectByName("horizonte").visible = st.rejilla;
    // etiquetas
    const Qm = fr.Q;
    // discos que tapan: sin etiqueta para lo que queda detrás de un cuerpo más próximo (19-dic)
    const discos = fr.items.filter(i => !i.oculto && i.rhoAng > 1e-4).map(i => ({ u: i.uW, d: i.d, c: Math.cos(i.rhoAng), id: i.c.id }));
    const tapado = (u, d) => discos.some(q => q.d < d && u[0] * q.u[0] + u[1] * q.u[1] + u[2] * q.u[2] > q.c);
    // (20-dic) relieve: sin etiqueta para lo que queda bajo el horizonte del terreno
    const Hz = fr.relieve && window.CIELO_RELIEVE && window.CIELO_RELIEVE.horizonte;
    const bajoSuelo = (az, alt, r) => !!Hz && alt + r < Hz(az);
    // (20-dic) satélites de otros sistemas: solo se rotula su planeta (los satélites se superponen al planeta)
    const raiz = c => c.raiz || (c.padre && c.padre !== 10 ? c.padre : c.id), miSis = raiz(fr.propio);
    // magnitud límite para rotular: la del ojo si está activada; si no, la del catálogo de estrellas (V ≤ 7,5)
    const mRot = mlimOn() ? fr.mlim : 7.5;
    for (const it of fr.items) {
      const o = etCuerpos[it.c.id];
      o.visible = st.nombres && !it.oculto && !(!esEstrella(it.c) && !esIR() && it.mag + (it.ext || 0) > mRot) &&
        !(esIR() && st.mlim && (it.ext || 0) > 8) &&        // infrarrojo: sin etiqueta si la extinción supera 8 mag
        !(raiz(it.c) !== it.c.id && raiz(it.c) !== miSis) &&
        !tapado(it.uW, it.d) && !bajoSuelo(it.az, it.alt, it.rhoAng);
      o.position.set(it.uW[0] * 0.9, it.uW[1] * 0.9, it.uW[2] * 0.9);
      o.element.style.marginTop = Math.min(60, it.rhoAng / pix / R.getPixelRatio()) + 8 + "px";
    }
    etCuerpos[fr.propio.id].visible = false;
    for (const o of etEstrellas) {
      const w = N.mv(Qm, o.u);
      const altE = Math.asin(Math.max(-1, Math.min(1, w[1])));
      let ve = st.nombres && st.estrellas && altE > -fr.ob.dip && !tapado(w, Infinity) && !bajoSuelo(Math.atan2(w[0], -w[2]), altE, 0);
      if (ve && esIR() && st.mlim && fr.at) ve = -2.5 * Math.log10(Math.max(1e-30, N.lumRel(transVisual(fr.at, fr.ob.hKm, w[1])))) <= 8;
      if (ve && mlimOn()) ve = o.V + (fr.at ? -2.5 * Math.log10(Math.max(1e-30, N.lumRel(transVisual(fr.at, fr.ob.hKm, w[1])))) : 0) <= fr.mlim;
      o.visible = ve;
      o.position.set(w[0] * 0.9, w[1] * 0.9, w[2] * 0.9);
    }
    for (const o of etCardinales) o.visible = st.rejilla;
    R.render(escenaSup, cam);
    etiquetas.render(escenaSup, cam);
    if (modoValidar) { if (!textoValid) { textoValid = validar(); $("datos").hidden = false; $("datos").innerHTML = textoValid; } }
    else if (st.datosModo !== "no" && t - tPanel > 250) { panel(fr, jd); tPanel = t; }
  }
  function guardarPNG() {
    pedirPNG = false;
    const c = S.cuerpo(st.cfg.cuerpo), f = N.fechaDeJdUTC(st.jdUTC).toISOString().slice(0, 16).replace(":", "h");
    lienzo.toBlob(b => {
      if (!b) return;
      const a = document.createElement("a"); a.href = URL.createObjectURL(b);
      a.download = "cielo_" + ((c && c.nombre) || st.cfg.cuerpo) + "_" + f + ".png"; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }, "image/png");
  }
  /* ---------------- captura de imagen y de vídeo (19-dic) ----------------
   * Menú de parámetros; durante el cálculo una capa cubre la página (no se puede tocar nada) con el progreso.
   * Cada fotograma se calcula a la resolución pedida por franjas horizontales, sincronizando con la tarjeta gráfica
   * después de cada una (lectura de 1 píxel) y ajustando su número para que ninguna dure más de ≈150 ms (el TDR de
   * Windows reinicia la tarjeta a los 2 s). Vídeo: WebCodecs (H.264, o VP9 si no hay H.264) y mp4-muxer (MIT). */
  const RESOL = { ventana: null, "720": [1280, 720], "1080": [1920, 1080], "1440": [2560, 1440], "2160": [3840, 2160] };
  const jdAIso = jd => new Date(Math.round(N.fechaDeJdUTC(jd).getTime() / 60000) * 60000).toISOString().slice(0, 16);
  const isoAJd = v => Date.parse(v + ":00Z") / 86400000 + 2440587.5;
  let capCancelar = false;
  async function abrirCaptura(tipo) {
    // la capa de progreso está fuera de la zona a pantalla completa (.stage) y quedaría oculta: se sale antes
    if (document.fullscreenElement) { try { await document.exitFullscreen(); } catch (e) { void e; } await esperar(200); }
    const dlg = $("dlgCaptura");
    dlg.dataset.tipo = tipo;
    $("capTitulo").textContent = tipo === "video" ? "Grabar vídeo" : "Guardar imagen";
    for (const el of dlg.querySelectorAll(".soloVideo")) el.hidden = tipo !== "video";
    const rel = uniRayos.uTer.value.x > 0.5;
    $("capNivel").value = String(st.nivelDet); $("capNivel").disabled = !rel;
    $("capNotaNivel").textContent = rel ? "" : "El nivel de detalle solo actúa con «Relieve real del suelo» activado.";
    $("capRejilla").checked = st.rejilla;
    if (tipo === "video" && !$("capIni").value) { $("capIni").value = jdAIso(st.jdUTC); $("capFin").value = jdAIso(st.jdUTC + 1 / 24); }
    if (tipo === "video") ponerDias();
    $("capAviso").textContent = tipo === "video" && !("VideoEncoder" in window) ? "Este navegador no dispone de WebCodecs: use Chrome o Edge actualizados." : "";
    actualizarResumen();
    dlg.showModal();
  }
  /* Duración en días solares del cuerpo (19-dic): inicio = fecha actual de la simulación, final = inicio + n días
   * solares medios del cuerpo (diaSolar). Si se edita el inicio o el final a mano, el campo se vacía. */
  const nDias = () => parseFloat(($("capDias").value || "").replace(",", "."));
  function ponerDias() {
    const n = nDias(); if (!(n > 0)) return;
    $("capIni").value = jdAIso(st.jdUTC);
    $("capFin").value = jdAIso(st.jdUTC + n * diaSolar(st.cfg.cuerpo));
  }
  $("capDias").addEventListener("input", () => { ponerDias(); actualizarResumen(); });
  for (const id of ["capIni", "capFin"]) $(id).addEventListener("input", () => { $("capDias").value = ""; });
  function actualizarResumen() {
    const dlg = $("dlgCaptura"), r = RESOL[$("capRes").value];
    const W = r ? r[0] : lienzo.width, H = r ? r[1] : lienzo.height;
    let t = `${W} × ${H} píxeles`;
    if (dlg.dataset.tipo === "video") {
      const n = Math.round((+$("capDur").value || 0) * (+$("capFps").value || 30));
      const dj = isoAJd($("capFin").value) - isoAJd($("capIni").value);
      t += ` · ${n} fotogramas · ${fmt(dj * 24, 2)} h simuladas = ${fmt(dj / diaSolar(st.cfg.cuerpo), 2)} días solares del cuerpo (1 día = ${fmtT(diaSolar(st.cfg.cuerpo) * 86400)})`;
      t += ` · ${fmt(dj * 86400 / Math.max(n, 1), 1)} s por fotograma`;
      t += ` · ≈${fmt(W * H * (+$("capFps").value || 30) * 0.15 * (+$("capDur").value || 0) / 8e6, 0)} MB`;
    }
    $("capResumen").textContent = t + ". Antes de calcular se mide el coste y se pide confirmación.";
  }
  for (const id of ["capRes", "capDur", "capFps", "capIni", "capFin"]) if ($(id)) $(id).addEventListener("input", actualizarResumen);
  // (21-dic) versión web (GitHub Pages): sin imagen ni vídeo; solo al abrirla desde el equipo (servidor local o fichero)
  const LOCAL = location.protocol === "file:" || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  window.CIELO_LOCAL = LOCAL;
  if (!LOCAL && $("instantanea")) $("instantanea").parentNode.hidden = true;
  if ($("instantanea")) $("instantanea").addEventListener("click", () => abrirCaptura("png"));
  if ($("grabarVideo")) $("grabarVideo").addEventListener("click", () => abrirCaptura("video"));
  if ($("capCerrar")) $("capCerrar").addEventListener("click", () => $("dlgCaptura").close());
  if ($("capCancelar")) $("capCancelar").addEventListener("click", () => { capCancelar = true; $("capEstado").textContent = "Cancelando…"; });
  if ($("capEmpezar")) $("capEmpezar").addEventListener("click", () => {
    const dlg = $("dlgCaptura"), tipo = dlg.dataset.tipo, r = RESOL[$("capRes").value];
    const o = { tipo, W: r ? r[0] : lienzo.width, H: r ? r[1] : lienzo.height, nivel: +$("capNivel").value, rejilla: $("capRejilla").checked };
    o.W -= o.W % 2; o.H -= o.H % 2;
    if (tipo === "video") {
      o.fps = +$("capFps").value || 30; o.n = Math.max(1, Math.round((+$("capDur").value || 1) * o.fps));
      o.jd0 = isoAJd($("capIni").value); o.jd1 = isoAJd($("capFin").value);
      if (!(o.jd1 > o.jd0)) { $("capAviso").textContent = "El final debe ser posterior al inicio."; return; }
      if (!("VideoEncoder" in window)) return;
    }
    dlg.close();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    capturar(o).catch(e => { console.error(e); alertaCaptura("Error durante el cálculo: " + e.message); });
  });
  function alertaCaptura(t) { $("capEstado").textContent = t; }
  const esperar = ms => new Promise(r => setTimeout(r, ms));
  const buf1 = new Uint16Array(4);
  /* Las etiquetas de la página son elementos HTML (CSS2DRenderer) sobre el lienzo y no forman parte de su imagen:
   * para la imagen y el vídeo se compone el lienzo con los nombres visibles dibujados en un lienzo 2D. */
  const lienzoComp = document.createElement("canvas");
  const COLOR_ET = { "": "#dfe4f5", estrella: "#7d86a6", cardinal: "#e8ebf5", sol: "#ffcf6b" };
  function componerEtiquetas(W, H) {
    if (lienzoComp.width !== W || lienzoComp.height !== H) { lienzoComp.width = W; lienzoComp.height = H; }
    const g = lienzoComp.getContext("2d");
    g.drawImage(lienzo, 0, 0, W, H);
    const k = H / Math.max(1, lienzo.clientHeight);
    const fam = getComputedStyle(document.body).fontFamily || "Inter, system-ui, sans-serif";
    g.textAlign = "center"; g.textBaseline = "middle"; g.shadowColor = "#000";
    const v = new THREE.Vector3();
    for (const o of [...Object.values(etCuerpos), ...etEstrellas, ...etCardinales]) {
      if (!o.visible) continue;
      v.copy(o.position).project(cam);
      if (v.z > 1 || Math.abs(v.x) > 1.05 || Math.abs(v.y) > 1.05) continue;
      const cl = o.element.classList.contains("estrella") ? "estrella" : o.element.classList.contains("cardinal") ? "cardinal" : o.element.classList.contains("sol") ? "sol" : "";
      const tam = cl === "estrella" ? 11 : cl === "cardinal" ? 13 : 12;
      g.font = (cl === "cardinal" || cl === "sol" ? "600 " : "") + (tam * k).toFixed(1) + "px " + fam;
      g.fillStyle = COLOR_ET[cl];
      const x = (v.x + 1) / 2 * W, y = (1 - v.y) / 2 * H + (parseFloat(o.element.style.marginTop) || 0) * k;
      g.shadowBlur = 6 * k; g.fillText(o.element.textContent, x, y);
      g.shadowBlur = 3 * k; g.fillText(o.element.textContent, x, y);
    }
    g.shadowBlur = 0;
    return lienzoComp;
  }
  async function capturar(o) {
    const capa = $("capaCaptura"), barra = $("capBarra");
    capCancelar = false; capa.hidden = false; barra.style.width = "0%";
    $("capMensaje").textContent = (o.tipo === "video" ? "Calculando el vídeo" : "Calculando la imagen") +
      ". No cierres, minimices ni ocultes esta ventana, ni cambies de pestaña, hasta que termine: el navegador frenaría el cálculo.";
    $("capEstado").textContent = "Preparando (la primera vez puede tardar unos segundos en compilar el sombreador)…";
    const fasePrev = fase; fase = "captura";
    const guard = { rej: st.rejilla, jd: st.jdUTC, nd: st.nivelDet, jug: st.jugando, pr: R.getPixelRatio() };
    st.jugando = false; st.rejilla = o.rejilla; st.nivelDet = o.nivel;
    R.setPixelRatio(1); R.setSize(o.W, o.H, false);
    hdr.setSize(o.W, o.H); hdrW = o.W; hdrH = o.H;
    cam.aspect = o.W / o.H;
    await esperar(30);
    let enc = null, mux = null, nFr = 12, tIni = performance.now();
    const nTot = o.tipo === "video" ? o.n : 1;
    try {
      if (o.tipo === "video") {
        const base = { width: o.W, height: o.H, bitrate: Math.round(o.W * o.H * o.fps * 0.15), framerate: o.fps };
        let cfg = null, tipoMux = "avc";
        for (const c of ["avc1.640033", "avc1.4d0033", "avc1.42003e"]) {
          const q = await VideoEncoder.isConfigSupported({ ...base, codec: c, avc: { format: "avc" } });
          if (q.supported) { cfg = q.config; break; }
        }
        if (!cfg) { const q = await VideoEncoder.isConfigSupported({ ...base, codec: "vp09.00.51.08" }); if (q.supported) { cfg = q.config; tipoMux = "vp9"; } }
        if (!cfg) throw new Error("el navegador no puede codificar vídeo a " + o.W + " × " + o.H);
        mux = new Mp4Muxer.Muxer({ target: new Mp4Muxer.ArrayBufferTarget(), video: { codec: tipoMux, width: o.W, height: o.H, frameRate: o.fps }, fastStart: "in-memory" });
        let errEnc = null;
        enc = new VideoEncoder({ output: (ch, meta) => mux.addVideoChunk(ch, meta), error: e => { errEnc = e; } });
        enc.configure(cfg);
        o.errEnc = () => errEnc;
      }
      /* (20-dic) Estimación previa y confirmación: se mide el coste a media resolución por lado (un cuarto de los
       * píxeles) en el instante de la imagen, o en 3 instantes del vídeo (1/6, 1/2 y 5/6 del intervalo: el coste cambia
       * mucho con la iluminación), después de compilar el sombreador. */
      {
        const ins = o.tipo === "video" ? [1 / 6, 0.5, 5 / 6].map(f => o.jd0 + (o.jd1 - o.jd0) * f) : [guard.jd];
        const W2 = Math.max(16, Math.round(o.W / 2)), H2 = Math.max(16, Math.round(o.H / 2));
        hdr.setSize(W2, H2); hdrW = W2; hdrH = H2;
        $("capEstado").textContent = "Midiendo el coste (" + ins.length + (ins.length > 1 ? " muestras" : " muestra") + " a media resolución)…";
        st.jdUTC = ins[0];
        const jdC = N.tdbDeUtc(ins[0]); preparar(jdC);
        dibujarHDR(preparar(jdC, true), 0, 1); R.readRenderTargetPixels(hdr, 0, 0, 1, 1, buf1);     // compilación
        let tSum = 0; const nF = 8;
        for (const j of ins) {
          if (capCancelar) break;
          st.jdUTC = j; const jd = N.tdbDeUtc(j); preparar(jd); const p = preparar(jd, true);
          for (let f = 0; f < nF; f++) {
            const y0 = Math.floor(f * H2 / nF), y1 = Math.floor((f + 1) * H2 / nF), t0 = performance.now();
            dibujarHDR(p, y0, y1); R.readRenderTargetPixels(hdr, 0, y0, 1, 1, buf1);
            if (R.getContext().isContextLost())
              throw new Error("la tarjeta gráfica ha dejado de responder al medir el coste. Recarga la página y prueba con menos resolución o menos detalle.");
            tSum += performance.now() - t0; await esperar(0);
          }
        }
        hdr.setSize(o.W, o.H); hdrW = o.W; hdrH = o.H; st.jdUTC = guard.jd;
        if (!capCancelar) {
          const tFot = 4 * tSum / ins.length / 1000 * 1.1, tTot = tFot * nTot;    // +10 %: exposición, etiquetas y codificación
          $("capEstado").textContent = `Tiempo estimado: ≈${fmtDur(tTot)}` +
            (o.tipo === "video" ? ` (${nTot} fotogramas de ≈${fmtDur(tFot)}; varía con la iluminación)` : "") + ". ¿Continuar?";
          const sg = $("capSeguir"); sg.hidden = false;
          const ok = await new Promise(res => { sg.onclick = () => res(true); $("capCancelar").onclick = () => res(false); });
          sg.hidden = true; sg.onclick = null; $("capCancelar").onclick = null;
          if (ok) { $("capEstado").textContent = "Calculando…"; tIni = performance.now(); }
        }
      }
      for (let i = 0; i < nTot; i++) {
        if (capCancelar) break;
        if (o.tipo === "video") st.jdUTC = o.jd0 + (o.jd1 - o.jd0) * (nTot > 1 ? i / (nTot - 1) : 0);
        const jd = N.tdbDeUtc(st.jdUTC);
        preparar(jd, i > 0);                    // primer fotograma: decide la variante (anillos incluidos)
        if (st.expModo !== "fija") {            // exposición: equilibrio en el primero; seguimiento suave después
          if (i === 0) for (let k = 0; k < 3; k++) medir(preparar(jd, true), 1);
          else medir(preparar(jd, true), 0.5);
        }
        const p = preparar(jd, true);
        // franjas con sincronización y número adaptativo
        let tMax = 0;
        for (let f = 0; f < nFr; f++) {
          if (capCancelar) break;
          const y0 = Math.floor(f * o.H / nFr), y1 = Math.floor((f + 1) * o.H / nFr);
          const t0 = performance.now();
          dibujarHDR(p, y0, y1);
          R.readRenderTargetPixels(hdr, 0, y0, 1, 1, buf1);
          if (R.getContext().isContextLost())
            throw new Error("la tarjeta gráfica ha dejado de responder (franja demasiado costosa). Recarga la página y prueba con menos resolución o menos detalle.");
          tMax = Math.max(tMax, performance.now() - t0);
          await esperar(0);
        }
        if (capCancelar) break;
        nFr = Math.max(1, Math.min(512, Math.ceil(nFr * tMax / 150)));
        presentar(p, performance.now());
        const img = componerEtiquetas(o.W, o.H);
        if (o.tipo === "video") {
          const fr = new VideoFrame(img, { timestamp: Math.round(i * 1e6 / o.fps), duration: Math.round(1e6 / o.fps) });
          enc.encode(fr, { keyFrame: i % (2 * o.fps) === 0 }); fr.close();
          if (o.errEnc()) throw o.errEnc();
          while (enc.encodeQueueSize > 4) await esperar(5);
        } else {
          const b = await new Promise(res => img.toBlob(res, "image/png"));
          descargar(b, nombreCaptura("png"));
        }
        const tr = (performance.now() - tIni) / 1000, rest = tr / (i + 1) * (nTot - i - 1);
        barra.style.width = (100 * (i + 1) / nTot).toFixed(1) + "%";
        $("capEstado").textContent = o.tipo === "video"
          ? `Fotograma ${i + 1} de ${nTot} · ${fmtDur(tr)} transcurridos · quedan ≈${fmtDur(rest)} · ${nFr} franjas por fotograma`
          : `Imagen calculada en ${fmtDur(tr)}.`;
        await esperar(0);
      }
      if (o.tipo === "video") {
        if (capCancelar) { enc.close(); $("capEstado").textContent = "Grabación cancelada."; }
        else {
          $("capEstado").textContent = "Terminando el fichero…";
          await enc.flush(); mux.finalize();
          descargar(new Blob([mux.target.buffer], { type: "video/mp4" }), nombreCaptura("mp4", o));
          $("capEstado").textContent = `Vídeo terminado en ${fmtDur((performance.now() - tIni) / 1000)}: se ha descargado.`;
        }
      } else if (capCancelar) $("capEstado").textContent = "Cancelado.";
    } catch (e) {
      // el error se muestra en la capa (antes se perdía al cerrarla)
      console.error(e);
      try { if (enc && enc.state !== "closed") enc.close(); } catch (e2) { void e2; }
      $("capEstado").textContent = "Error durante el cálculo: " + ((e && e.message) || e);
    } finally {
      st.rejilla = guard.rej; st.jdUTC = guard.jd; st.nivelDet = guard.nd; st.jugando = guard.jug;
      R.setPixelRatio(guard.pr); hdrW = hdrH = 0; redimensionar();
      cam.aspect = lienzo.clientWidth / Math.max(1, lienzo.clientHeight);
      $("capCancelar").textContent = "Cerrar";
      await new Promise(res => { $("capCancelar").onclick = () => res(); if (capCancelar) res(); });
      $("capCancelar").onclick = null; $("capCancelar").textContent = "Cancelar";
      capa.hidden = true; fase = "interactivo"; marcarCambio(); ponerFecha();
      void fasePrev;
    }
  }
  const fmtDur = s => s < 10 ? fmt(s, 1) + " s" : s < 60 ? fmt(s, 0) + " s" : s < 3600 ? Math.floor(s / 60) + " min " + Math.round(s % 60) + " s" : Math.floor(s / 3600) + " h " + Math.round(s % 3600 / 60) + " min";
  function nombreCaptura(ext, o) {
    const c = S.cuerpo(st.cfg.cuerpo), nom = (c && c.nombre) || st.cfg.cuerpo;
    const f = jd => N.fechaDeJdUTC(jd).toISOString().slice(0, 16).replace(":", "h");
    return "cielo_" + nom + "_" + (o ? f(o.jd0) + "_a_" + f(o.jd1) : f(st.jdUTC)) + "." + ext;
  }
  function descargar(b, nombre) {
    if (!b) return;
    const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = nombre; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
  /* Zonas de visibilidad para el globo de «Globo y lugares preparados» (19-dic): en una rejilla de 2° del cuerpo
   * propio, si un acompañante (el Sol, o el planeta del satélite; Caronte para Plutón) está siempre, nunca o a veces
   * por encima del horizonte (al menos parte del disco) durante la ventana de efemérides. Superficie esférica
   * (vertical radial), sin relieve ni refracción; 1500 instantes repartidos en la ventana. */
  const cacheZonas = {};
  window.CIELO_ZONAS = (id, que) => {
    const c = S.cuerpo(id); if (!c) return null;
    const comp = que === "sol" ? 10 : (c.padre || (+id === 999 ? 901 : 0));
    if (!comp || comp === +id) return null;
    const clave = id + ":" + comp;
    if (cacheZonas[clave]) return cacheZonas[clave];
    const ef = S.ef, nT = 1500, Rc = S.radioMedio(comp);
    const U = new Float64Array(nT * 4);
    for (let k = 0; k < nT; k++) {
      const jd = ef.jd0 + (ef.jd1 - ef.jd0) * (k + 0.5) / nT;
      const d = N.sub(ef.bar(comp, jd).slice(0, 3), ef.bar(+id, jd).slice(0, 3)), dist = N.norm(d);
      const u = N.mv(S.orient(+id, jd).M, N.mul(d, 1 / dist));
      U[4 * k] = u[0]; U[4 * k + 1] = u[1]; U[4 * k + 2] = u[2]; U[4 * k + 3] = Math.min(1, Rc / dist);   // sen del radio angular
    }
    const nLa = 90, nLo = 180, cod = new Uint8Array(nLa * nLo);
    for (let i = 0; i < nLa; i++) {
      const f = (90 - (i + 0.5) * 2) * DEG, cf = Math.cos(f), sf = Math.sin(f);
      for (let j = 0; j < nLo; j++) {
        const l = (-180 + (j + 0.5) * 2) * DEG, x = cf * Math.cos(l), y = cf * Math.sin(l);
        let mn = 9, mx = -9;
        for (let k = 0; k < nT; k++) {
          const v = x * U[4 * k] + y * U[4 * k + 1] + sf * U[4 * k + 2] + U[4 * k + 3];
          if (v < mn) mn = v; if (v > mx) mx = v;
        }
        cod[i * nLo + j] = mn > 0 ? 1 : mx < 0 ? 2 : 0;
      }
    }
    return (cacheZonas[clave] = { cod, nLa, nLo, comp: S.cuerpo(comp).nombre, jd0: ef.jd0, jd1: ef.jd1 });
  };
  /* Sitúa al observador en la superficie, sobre el círculo máximo que pasa por el punto subobjeto y por la posición
   * actual, donde el centro del objeto queda a hObj de altura en el instante actual (cuerpo esférico de radio medio,
   * con paralaje; vertical radial, sin refracción). Con el movimiento del objeto la altura cambia después. */
  function irAltura(comp, hObj) {
    const id = st.cfg.cuerpo; if (!comp || comp === id) return;
    const jd = N.tdbDeUtc(st.jdUTC), ef = S.ef;
    const d = N.sub(ef.bar(comp, jd).slice(0, 3), ef.bar(id, jd).slice(0, 3)), D = N.norm(d);
    const u = N.mv(S.orient(id, jd).M, N.mul(d, 1 / D)), R = S.radioMedio(id);
    const elev = th => Math.atan2(D * Math.cos(th) - R, D * Math.sin(th));
    let a = 0, b = Math.PI;
    for (let k = 0; k < 60; k++) { const m = 0.5 * (a + b); if (elev(m) > hObj) a = m; else b = m; }
    const th = 0.5 * (a + b);
    const f = st.cfg.lat * DEG, l = st.cfg.lon * DEG;
    const p = [Math.cos(f) * Math.cos(l), Math.cos(f) * Math.sin(l), Math.sin(f)];
    const pu = p[0] * u[0] + p[1] * u[1] + p[2] * u[2];
    let w = [p[0] - pu * u[0], p[1] - pu * u[1], p[2] - pu * u[2]];
    if (N.norm(w) < 1e-6) w = Math.abs(u[2]) < 0.9 ? [-u[1], u[0], 0] : [0, -u[2], u[1]];
    w = N.mul(w, 1 / N.norm(w));
    const n = [0, 1, 2].map(i => Math.cos(th) * u[i] + Math.sin(th) * w[i]);
    const lat = Math.asin(Math.max(-1, Math.min(1, n[2]))) / DEG;
    let lon = Math.atan2(n[1], n[0]) / DEG; if (lon < 0) lon += 360;
    const m = $("modo");
    if (m.value !== "superficie") { m.value = "superficie"; m.dispatchEvent(new Event("change")); }
    $("lat").value = String(+lat.toFixed(2)).replace(".", ",");
    $("lon").value = String(+lon.toFixed(2)).replace(".", ",");
    $("lat").dispatchEvent(new Event("change")); $("lon").dispatchEvent(new Event("change"));
    selMirar.value = comp; st.seguir = comp;
  }
  if ($("irA")) $("irA").addEventListener("change", e => {
    const v = +e.target.value; e.target.value = "";
    if (v) irAltura(v, 30 * DEG);
  });
  window.CIELO_FASE = () => ({ fase, franja, nFranjas, escRes, tMedio, def: Object.assign({}, mallaRayos.material.defines), anillos: anillosAprec.slice(), det: [detTex.ok, detTex.n], difDir: cacheDD.v });
  function cuadroAnim(t) {
    requestAnimationFrame(cuadroAnim);
    if (fase === "captura") { tPrev = t; return; }
    const dtMs = t - tPrev;
    const dt = Math.min(0.25, (t - tPrev) / 1000); tPrev = t;
    if (st.cfg.cuerpo !== cuerpoVel) { cuerpoVel = st.cfg.cuerpo; notaVel(); }
    if (st.jugando) { st.jdUTC += dt * velReal() / 86400; }
    let jd = N.tdbDeUtc(st.jdUTC);
    const aviso = $("avisoT");
    if (jd < S.ef.jd0 || jd > S.ef.jd1) {
      jd = Math.max(S.ef.jd0, Math.min(S.ef.jd1, jd));
      st.jdUTC = jd - N.DELTA_TT_UTC / 86400; st.jugando = false; $("jugar").textContent = "▶";
      aviso.textContent = MUNDO ? "Extremo del intervalo integrado (" + fmt(MUNDO.dias / 365.25, 2) + " años). Se puede ampliar en «Sistema propio»." : "Fecha fuera de la ventana de efemérides (" + N.fechaDeJdUTC(S.ef.jd0).toISOString().slice(0, 10) +
        " a " + N.fechaDeJdUTC(S.ef.jd1).toISOString().slice(0, 10) + "). Para otras fechas, reexporte con --inicio.";
    } else aviso.textContent = "";
    if (st.jugando && t - tPanel > 250) ponerFecha();
    if (st.jugando) ultCambio = t;
    const asentar = 250;
    if (fase === "quieto") {
      if (t - tSonda < 250) return;
      tSonda = t;
      preparar(jd);                                   // solo CPU: detecta cambios hechos por código (relieve cargado, seguimiento)
      if (firma() === firmaPrev) return;
      marcarCambio();
    }
    if (fase === "interactivo") {
      ajustarResolucion(dtMs, t);
      redimensionar();
      const p = preparar(jd), f = firma();
      if (f !== firmaPrev && !(st.expModo !== "fija" && f.split("|").slice(0, 11).join() === firmaPrev.split("|").slice(0, 11).join())) ultCambio = t;
      firmaPrev = f;
      dibujarHDR(p);
    if (st.expModo !== "fija" && (cuadro++ % 6 === 0)) medir(p, 0.35);
      presentar(p, t);
      if (!st.jugando && t - ultCambio > asentar) { fase = "fino"; franja = 0; }
      return;
    }
    // fase "fino": imagen final a resolución completa, por franjas
    if (franja === 0) {
      escResInt = escRes; escRes = 1; redimensionar();
      nFranjas = Math.max(1, Math.min(64, Math.ceil(tMedio / (escResInt * escResInt) / 30)));
      lienzo.style.cursor = "progress";
      // exposición automática: se lleva a su valor de equilibrio con tres medidas (imagen de 64 × 64, barata)
      if (st.expModo !== "fija") for (let i = 0; i < 3; i++) medir(preparar(jd, true), 1);
    }
    const p = preparar(jd, true);
    if (franja === 0) firmaFino = firma();
    const y0 = Math.floor(franja * hdrH / nFranjas), y1 = Math.floor((franja + 1) * hdrH / nFranjas);
    dibujarHDR(p, y0, y1);
    if (++franja < nFranjas) return;
    // (20-dic) si algo cambió entre franjas (p. ej. terminó de cargarse el relieve), las primeras quedarían con el
    // estado anterior: se repite la imagen entera
    if (firma() !== firmaFino) { franja = 0; return; }
    presentar(p, t);
    if (pedirPNG) guardarPNG();
    escRes = escResInt; fase = "quieto"; firmaPrev = firma(); lienzo.style.cursor = "";
  }
  requestAnimationFrame(cuadroAnim);
})();
