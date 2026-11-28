// 空中機動シューター 画づくり（11-20b）。草原・青空・雲・雲海・浮遊岩・木・遠景の山・雲の中の霧。three.js r128（グローバル THREE）
// 人間の指示（11-20）: ゼルダ（ティアーズ オブ ザ キングダム）に近づける。草原・青空・雲を重視。空中の足場は浮遊する岩。
//   地面から飛び立ち、高空に雲、一番上からは雲海を見下ろす位置関係。戦闘中は漂う雲の間や中を飛び回る。
// game.js が Scenery.create(scene, camera, CFG) で作る。岩の当たり判定の箱は rock() が返し、game.js の boxes に入る。
// 岩の当たり判定の箱は、出来た岩の輪を高さで何段かに分けて頂点を囲む（見た目はかならず箱の内側。11-20c）
window.Scenery = (function () {
  'use strict';
  const V3 = THREE.Vector3;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const lerp = (a, b, t) => a + (b - a) * t;
  const between = (r, ab) => ab[0] + r() * (ab[1] - ab[0]);

  function makeRng(seed) {
    let s = Math.floor(seed) % 2147483647; if (s <= 0) s += 2147483646;
    return () => (s = (s * 16807) % 2147483647) / 2147483647;
  }
  function hash3(x, y, z) {
    let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(z | 0, 1440662683)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }
  const fade = (t) => t * t * (3 - 2 * t);
  function vnoise3(x, y, z) {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const u = fade(x - xi), v = fade(y - yi), w = fade(z - zi);
    const a = lerp(lerp(hash3(xi, yi, zi), hash3(xi + 1, yi, zi), u), lerp(hash3(xi, yi + 1, zi), hash3(xi + 1, yi + 1, zi), u), v);
    const b = lerp(lerp(hash3(xi, yi, zi + 1), hash3(xi + 1, yi, zi + 1), u), lerp(hash3(xi, yi + 1, zi + 1), hash3(xi + 1, yi + 1, zi + 1), u), v);
    return lerp(a, b, w);
  }
  function fbm3(x, y, z, oct) {
    let s = 0, a = 0.5, t = 0;
    for (let i = 0; i < oct; i++) { s += a * vnoise3(x, y, z); t += a; x *= 2.03; y *= 2.03; z *= 2.03; a *= 0.5; }
    return s / t;
  }
  // 周期的な 2 次元の値ノイズ（size×size、端がつながる）。cells は最初の格子の数。0〜1 に伸ばして返す
  function periodicNoise(size, cells, octaves, seed) {
    const out = new Float32Array(size * size);
    let amp = 1;
    for (let o = 0; o < octaves; o++) {
      const n = cells << o, lat = new Float32Array(n * n), r = makeRng(seed * 31 + o * 101 + 7);
      for (let i = 0; i < n * n; i++) lat[i] = r();
      for (let y = 0; y < size; y++) {
        const fy = y / size * n, y0 = Math.floor(fy), sy = fade(fy - y0), r0 = (y0 % n) * n, r1 = ((y0 + 1) % n) * n;
        for (let x = 0; x < size; x++) {
          const fx = x / size * n, x0 = Math.floor(fx), sx = fade(fx - x0), c0 = x0 % n, c1 = (x0 + 1) % n;
          const a = lat[r0 + c0], b = lat[r0 + c1], c = lat[r1 + c0], d = lat[r1 + c1];
          out[y * size + x] += amp * (a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy);
        }
      }
      amp *= 0.5;
    }
    let lo = Infinity, hi = -Infinity;
    for (const v of out) { if (v < lo) lo = v; if (v > hi) hi = v; }
    for (let i = 0; i < out.length; i++) out[i] = (out[i] - lo) / (hi - lo);
    return out;
  }

  // ---- シェーダの共通部分（光・影・霧・草原の色・雲海の濃さ）----
  const COMMON = [
    'uniform float uTime, uFogNear, uFogScale, uFogMax, uSeaScale, uSeaBase, uSeaTop, uShadowRange;',
    'uniform vec3 uSunDir, uSunCol, uSkyAmb, uGndAmb, uFogCol, uCamPos, uMeadowA, uMeadowB, uMeadowC;',
    'uniform vec2 uSeaOff, uSeaTh, uWind;',
    'uniform sampler2D uNoise, uShadowTex;',
    // 見本の区画（?plot=1、src/plot.js。11-20e）: 太陽の影の地図・接地の暗さと土の分布。uPlotOn が 0 なら何もしない
    'uniform float uPlotOn, uPShadowOn; uniform vec4 uPlotArea, uPAOBox; uniform mat4 uPShadowM; uniform vec2 uPShadowTexel;',
    'uniform sampler2D uPShadow, uPAO, uDirtTex; uniform vec3 uDirtCol;',
    'float pUnpack(vec4 v) { return dot(v, vec4(255.0 / 256.0) / vec4(16777216.0, 65536.0, 256.0, 1.0)); }',
    'float plotShadow(vec3 wp) {',
    '  if (uPShadowOn < 0.5) return 1.0;',
    '  vec4 s = uPShadowM * vec4(wp + uSunDir * 0.12, 1.0); vec3 q = s.xyz / s.w * 0.5 + 0.5;',
    '  if (q.x < 0.003 || q.x > 0.997 || q.y < 0.003 || q.y > 0.997 || q.z > 1.0) return 1.0;',
    '  vec2 t = uPShadowTexel; float b = 0.0004, sum = step(q.z - b, pUnpack(texture2D(uPShadow, q.xy)));',
    '  sum += step(q.z - b, pUnpack(texture2D(uPShadow, q.xy + vec2(1.4, 0.5) * t)));',
    '  sum += step(q.z - b, pUnpack(texture2D(uPShadow, q.xy + vec2(-0.5, 1.4) * t)));',
    '  sum += step(q.z - b, pUnpack(texture2D(uPShadow, q.xy + vec2(-1.4, -0.5) * t)));',
    '  sum += step(q.z - b, pUnpack(texture2D(uPShadow, q.xy + vec2(0.5, -1.4) * t)));',
    '  return sum / 5.0;',
    '}',
    'float plotIn(vec2 p) { return uPlotOn * (1.0 - smoothstep(uPlotArea.z * 0.72, uPlotArea.z, distance(p, uPlotArea.xy))); }',
    // 土の斑は区画の内側（半径の 0.45〜0.8 で消える）。1 回目は区画の縁まで斑があり、遠くから茶色の水玉の円に見えた
    'float plotCore(vec2 p) { return uPlotOn * (1.0 - smoothstep(uPlotArea.z * 0.45, uPlotArea.z * 0.8, distance(p, uPlotArea.xy))); }',
    // R＝接地の暗さ（根元・岩の際・樹冠の下）、G＝根元・岩の際（土が出る所）
    'vec2 plotAO(vec2 p) { if (uPlotOn < 0.5) return vec2(0.0); vec2 u = (p - uPAOBox.xy) / uPAOBox.z;',
    '  if (u.x < 0.0 || u.y < 0.0 || u.x > 1.0 || u.y > 1.0) return vec2(0.0); return texture2D(uPAO, u).rg; }',
    // 土の出る所: 低い周波数の斑（地面が見える場所）＋根元・岩の際。区画の外へはなめらかに消える
    'float plotDirt(vec2 p) {',
    '  float k = plotIn(p); if (k <= 0.0) return 0.0;',
    '  float n = texture2D(uNoise, p / 17.0 + vec2(0.13, 0.41)).g * 0.72 + texture2D(uNoise, p / 5.0 + vec2(0.7, 0.2)).b * 0.28;',
    '  return max(smoothstep(0.72, 0.8, n) * plotCore(p), smoothstep(0.15, 0.6, plotAO(p).g) * k);',
    '}',
    'float seaNoise(vec2 xz) {',
    '  vec2 uv = xz / uSeaScale + uSeaOff;',
    '  return 0.62 * texture2D(uNoise, uv).r + 0.28 * texture2D(uNoise, uv * 2.3 + vec2(0.37, 0.11)).g + 0.10 * texture2D(uNoise, uv * 5.1 + vec2(0.71, 0.29)).b'
    + ' + 0.3 * (texture2D(uNoise, xz / (uSeaScale * 4.7) + uSeaOff * 0.3 + vec2(0.13, 0.57)).g - 0.5);',
    '}',
    // 草原の色: 大きなまだら（濃い緑と黄緑）＋明るい若草の斑＋細かな濃淡
    'vec3 meadow(vec2 p) {',
    '  float n1 = texture2D(uNoise, p / 1300.0).r;',
    '  float n2 = texture2D(uNoise, p / 210.0 + vec2(0.31, 0.77)).g;',
    '  float n3 = texture2D(uNoise, p / 37.0 + vec2(0.5, 0.1)).b;',
    '  vec3 c = mix(uMeadowA, uMeadowB, smoothstep(0.3, 0.75, n1));',
    '  c = mix(c, uMeadowC, smoothstep(0.58, 0.85, n2) * 0.55);',
    '  return c * (0.9 + 0.2 * n3);',
    '}',
    // 風の帯（草原を風下へ流れていく明るい波）
    'float gustAt(vec2 p) {',
    '  float a = dot(p, uWind) * 0.02 - uTime * 0.25;',
    '  float b = dot(p, vec2(-uWind.y, uWind.x)) * 0.013;',
    '  return smoothstep(0.35, 1.0, sin(a + sin(b) * 1.8) * 0.5 + 0.5) * (0.3 + 1.3 * texture2D(uNoise, p / 230.0 + vec2(0.4, 0.2)).g);',
    '}',
    // 地面の色: 草原のまだら＋風の帯。草の密な自機の周りは根元の色に暗く、草の外も少し落として草の見た目の平均に合わせる（11-20c）
    'vec3 groundTone(vec2 p) {',
    '  return meadow(p) * (1.0 + 0.16 * gustAt(p)) * mix(0.8, 0.89, smoothstep(8.0, 24.0, distance(p, uCamPos.xz)));',
    '}',
    // 日なた 1・影で下がる。雲海の影（風で動く）と、浮遊岩・木の影（地面の近くだけ）
    'float sunShade(vec3 wp) {',
    '  float s = 1.0;',
    '  if (wp.y < uSeaBase) {',
    '    float t = ((uSeaBase + uSeaTop) * 0.5 - wp.y) / max(uSunDir.y, 0.2);',
    '    float n = seaNoise(wp.xz + uSunDir.xz * t);',
    '    float th = mix(uSeaTh.x, uSeaTh.y, 0.3);',
    '    s *= 1.0 - 0.55 * smoothstep(th - 0.05, th + 0.12, n);',
    '  }',
    '  vec2 su = wp.xz / (2.0 * uShadowRange) + 0.5;',
    '  if (wp.y < 80.0 && su.x > 0.0 && su.x < 1.0 && su.y > 0.0 && su.y < 1.0) s *= 1.0 - texture2D(uShadowTex, su).r * (1.0 - smoothstep(0.0, 80.0, wp.y));',
    '  return s * plotShadow(wp);',
    '}',
    // アニメ調の陰影: 日なたと日陰を柔らかい 2 段で分け、日陰は空の青、下向きは草の照り返し。縁に空の光
    'vec3 toon(vec3 alb, vec3 N, vec3 V, float shade, float y) {',
    '  float ndl = dot(N, uSunDir);',
    '  float l = (smoothstep(-0.05, 0.22, ndl) * 0.72 + smoothstep(0.3, 0.9, ndl) * 0.28) * shade;',
    '  vec3 gnd = mix(uGndAmb, vec3(0.74, 0.78, 0.86), smoothstep(uSeaBase - 80.0, uSeaTop + 20.0, y));',
    '  vec3 amb = mix(gnd, uSkyAmb, N.y * 0.5 + 0.5);',
    '  vec3 c = alb * (amb + uSunCol * l);',
    '  float rim = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 4.0) * (0.35 + 0.65 * l);',
    '  return c + rim * 0.2 * uSkyAmb;',
    '}',
    // 同じ陰影で、くぼみの暗さ ao（1＝開けている）を空の光にだけ強く掛ける（区画の素材用。11-20e）
    'vec3 toonAO(vec3 alb, vec3 N, vec3 V, float shade, float y, float ao) {',
    '  float ndl = dot(N, uSunDir);',
    '  float l = (smoothstep(-0.05, 0.22, ndl) * 0.72 + smoothstep(0.3, 0.9, ndl) * 0.28) * shade;',
    '  vec3 gnd = mix(uGndAmb, vec3(0.74, 0.78, 0.86), smoothstep(uSeaBase - 80.0, uSeaTop + 20.0, y));',
    '  vec3 amb = mix(gnd, uSkyAmb, N.y * 0.5 + 0.5) * ao;',
    '  vec3 c = alb * (amb + uSunCol * l * mix(1.0, ao, 0.35));',
    '  float rim = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 4.0) * (0.35 + 0.65 * l) * ao;',
    '  return c + rim * 0.2 * uSkyAmb;',
    '}',
    // 空気遠近: 遠いほど空の色へ（最大 uFogMax）。5km 先はかならず空に溶かす
    'float fogF(vec3 wp) {',
    '  float d = distance(wp, uCamPos);',
    '  float f = uFogMax * (1.0 - exp(-max(d - uFogNear, 0.0) / uFogScale));',
    '  return mix(f, 1.0, smoothstep(4400.0, 5600.0, d));',
    '}',
    'vec3 fogged(vec3 c, vec3 wp) { return mix(c, uFogCol, fogF(wp)); }',
  ].join('\n');

  const VS_WORLD = [
    'varying vec3 vW; varying vec3 vN;',
    'void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * w; }',
  ].join('\n');

  function deepMerge(a, b) {
    const o = Array.isArray(a) ? a.slice() : Object.assign({}, a);
    for (const k in b) o[k] = (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && a[k]) ? deepMerge(a[k], b[k]) : b[k];
    return o;
  }
  function create(scene, camera, C) {
    // ?q=low: 軽い描画（config の scenery.low の値で上書き。内蔵 GPU の機械向け）
    const low = new URLSearchParams(location.search).get('q') === 'low';
    const S = low ? deepMerge(C.scenery, C.scenery.low) : C.scenery, W = C.world;
    const sun = new V3(S.sun[0], S.sun[1], S.sun[2]).normalize();
    let time = 0;

    // ---- ノイズの画像（R・G・B に別の模様）。GPU と CPU（雲の中の判定）で同じものを使う ----
    const NS = 256;
    const nR = periodicNoise(NS, 4, 6, 11), nG = periodicNoise(NS, 6, 5, 23), nB = periodicNoise(NS, 12, 4, 37);
    const nData = new Uint8Array(NS * NS * 4);
    for (let i = 0; i < NS * NS; i++) { nData[i * 4] = nR[i] * 255; nData[i * 4 + 1] = nG[i] * 255; nData[i * 4 + 2] = nB[i] * 255; nData[i * 4 + 3] = 255; }
    const noiseTex = new THREE.DataTexture(nData, NS, NS, THREE.RGBAFormat);
    noiseTex.wrapS = noiseTex.wrapT = THREE.RepeatWrapping;
    noiseTex.magFilter = THREE.LinearFilter; noiseTex.minFilter = THREE.LinearMipmapLinearFilter; noiseTex.generateMipmaps = true;
    noiseTex.needsUpdate = true;
    const samp = (a, u, v) => {
      const x = u * NS - 0.5, y = v * NS - 0.5, x0 = Math.floor(x), y0 = Math.floor(y), tx = x - x0, ty = y - y0;
      const m = (i) => ((i % NS) + NS) % NS;
      const p = a[m(y0) * NS + m(x0)], q = a[m(y0) * NS + m(x0 + 1)], r = a[m(y0 + 1) * NS + m(x0)], s = a[m(y0 + 1) * NS + m(x0 + 1)];
      return p + (q - p) * tx + (r - p) * ty + (p - q - r + s) * tx * ty;
    };
    const SEA = S.sea, seaOff = [0, 0];
    function seaNoise(x, z) {
      const u = x / SEA.scale + seaOff[0], v = z / SEA.scale + seaOff[1];
      return 0.62 * samp(nR, u, v) + 0.28 * samp(nG, u * 2.3 + 0.37, v * 2.3 + 0.11) + 0.10 * samp(nB, u * 5.1 + 0.71, v * 5.1 + 0.29)
        + 0.3 * (samp(nG, x / (SEA.scale * 4.7) + seaOff[0] * 0.3 + 0.13, z / (SEA.scale * 4.7) + seaOff[1] * 0.3 + 0.57) - 0.5);
    }
    const seaTh = (h) => lerp(SEA.th[0], SEA.th[1], clamp(h, 0, 1));

    // ---- 共有の uniform（霧・光・時間）。全部の画づくりの材質が同じ物を参照する ----
    const L = S.light;
    const fogBase = new THREE.Color(S.fog.color), mistCol = new THREE.Color(S.mist.color);
    const U = {
      uTime: { value: 0 }, uSunDir: { value: sun }, uSunCol: { value: new THREE.Color(L.sun) },
      uSkyAmb: { value: new THREE.Color(L.sky) }, uGndAmb: { value: new THREE.Color(L.ground) },
      uFogCol: { value: fogBase.clone() }, uFogNear: { value: S.fog.near }, uFogScale: { value: S.fog.scale }, uFogMax: { value: S.fog.max },
      uCamPos: { value: new V3() }, uNoise: { value: noiseTex },
      uSeaScale: { value: SEA.scale }, uSeaOff: { value: new THREE.Vector2() }, uSeaBase: { value: SEA.base }, uSeaTop: { value: SEA.top },
      uSeaTh: { value: new THREE.Vector2(SEA.th[0], SEA.th[1]) },
      uShadowTex: { value: null }, uShadowRange: { value: S.shadowRange },
      uMeadowA: { value: new THREE.Color(S.meadow[0]) }, uMeadowB: { value: new THREE.Color(S.meadow[1]) }, uMeadowC: { value: new THREE.Color(S.meadow[2]) },
      uWind: { value: new THREE.Vector2(S.clouds.wind[0], S.clouds.wind[2]).normalize() },
      // 見本の区画（src/plot.js が値を入れる。11-20e）
      uPlotOn: { value: 0 }, uPlotArea: { value: new THREE.Vector4(0, 0, 1, 0) }, uPShadowOn: { value: 0 }, uPShadowM: { value: new THREE.Matrix4() },
      uPShadowTexel: { value: new THREE.Vector2(1, 1) }, uPShadow: { value: noiseTex }, uPAO: { value: noiseTex }, uPAOBox: { value: new THREE.Vector4(0, 0, 1, 0) },
      uDirtTex: { value: noiseTex }, uDirtCol: { value: new THREE.Color(0x8a6e4e) },
    };
    const mat = (own, vs, fs, opts) => new THREE.ShaderMaterial(Object.assign({
      uniforms: Object.assign({}, U, own), vertexShader: COMMON + '\n' + vs, fragmentShader: COMMON + '\n' + fs }, opts || {}));

    scene.background = fogBase.clone();
    scene.fog = new THREE.Fog(fogBase.clone(), S.fog.builtinNear, S.fog.builtinFar);

    // ---- 空（グラデーション・太陽・高い巻雲）。カメラに付いて回る ----
    const sky = new THREE.Mesh(new THREE.SphereGeometry(6000, 48, 24), mat(
      { uZenith: { value: new THREE.Color(S.sky.zenith) }, uHorizon: { value: new THREE.Color(S.sky.horizon) }, uMist: { value: 0 } },
      'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0); }',
      [
        'uniform vec3 uZenith, uHorizon; uniform float uMist; varying vec3 vDir;',
        'void main() {',
        '  vec3 d = normalize(vDir); float y = d.y; float s = max(dot(d, uSunDir), 0.0);',
        '  vec3 c = mix(uHorizon, uZenith, pow(clamp(y, 0.0, 1.0), 0.45));',
        '  c += vec3(1.0, 0.92, 0.78) * pow(s, 5.0) * 0.14 * (1.0 - clamp(y * 1.5, 0.0, 1.0));',
        '  vec2 cuv = d.xz / max(y, 0.06) * 0.05 + uSeaOff * 0.25;',
        '  float ci = texture2D(uNoise, vec2(cuv.x * 0.5, cuv.y * 2.2)).g * 0.7 + texture2D(uNoise, cuv * 3.0).b * 0.3;',
        '  c = mix(c, vec3(1.0), smoothstep(0.58, 0.9, ci) * smoothstep(0.04, 0.3, y) * 0.45);',
        '  c += uSunCol * (smoothstep(0.99935, 0.9997, s) * 1.6 + pow(s, 300.0) * 0.5 + pow(s, 24.0) * 0.15);',
        '  c = mix(c, uFogCol, smoothstep(0.02, -0.05, y));',
        '  c = mix(c, uFogCol, uMist);',
        '  gl_FragColor = vec4(c, 1.0);',
        '}'].join('\n'),
      { side: THREE.BackSide, depthWrite: false, depthTest: false }));
    sky.renderOrder = -100; sky.frustumCulled = false; scene.add(sky);

    // ---- 浮遊岩・岩の柱（全部で 1 つのメッシュ）----
    // 11-20c に作り直し（人間の指摘「岩の形が似通う」）: 輪を上から下へ重ねた 1 つの岩を、型（円錐・台地・複数の尖り・丸底・薄い棚・
    // 柱・刃・岩塊）・輪郭の凹凸・縦のひだ・地層の溝・傾き・色の組で変える。当たり判定の箱は、出来た岩の輪を高さで何段かに分けて
    // それぞれの頂点を囲む（三角形は頂点の内側にあるので、見た目はかならず箱の内側）
    const rk = { pos: [], col: [], col2: [], top: [], dep: [], ao: [], idx: [] };
    const casters = []; // 地面へ落とす影 [x, z, 半径, 高さ]
    const treeSpots = []; // 浮島・岩の柱の上の木 [x, y, z, 大きさ, 針葉樹なら 1]
    const vines = []; // 浮島の縁から垂れる蔦 [x, y, z, 外向き x, 外向き z, 長さ]
    const tops = []; // 草の生える上面 { cx, cz, y, rx, rz, rot, out, nr }
    const R = S.rock, pals = R.palettes.map((p) => [new THREE.Color(p[0]), new THREE.Color(p[1])]);
    const TAU = Math.PI * 2;
    // 輪郭: 角度ごとの半径の倍率（最大 1）。amp が大きいほどいびつ。square で角の丸い四角に寄せる
    function outline(n, rnd, amp, square) {
      const o = new Float32Array(n), p1 = rnd() * 60, p2 = rnd() * 60, p3 = rnd() * 60, fr = 1.1 + rnd() * 1.3;
      let mx = 0;
      for (let j = 0; j < n; j++) {
        const a = j / n * TAU, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
        const sq = square ? lerp(1, Math.pow(Math.pow(c, 4) + Math.pow(s, 4), -0.25), square) : 1;
        o[j] = sq * (1 + amp * 2 * (fbm3(Math.cos(a) * fr + p1, Math.sin(a) * fr + p2, p3, 3) - 0.5));
        mx = Math.max(mx, o[j]);
      }
      for (let j = 0; j < n; j++) o[j] /= mx;
      return o;
    }
    // 輪を重ねた岩。P.rings: [{ y, s（輪郭に掛ける倍率）, ox, oz（中心のずれ）, top（草 0〜1）, t（下側の暗さ 0〜1）, dk（凹凸の効き） }]（上から下へ）
    // cap: 上を平らな面で閉じる / tipTop・tipBottom: [突き出す長さ, ずれ x, ずれ z] で点に閉じる。slices: 当たり判定の箱を区切る輪の番号
    function ringRock(P) {
      const NR = P.nr, base = rk.pos.length / 3, rings = P.rings, last = rings.length - 1;
      const f1 = 1 / P.lump, f2 = 1 / P.rib, pts = [];
      const push = (x, y, z, top, dep, ao, tv) => {
        rk.pos.push(x, y, z);
        rk.col.push(P.pal[0].r * tv, P.pal[0].g * tv, P.pal[0].b * tv);
        rk.col2.push(P.pal[1].r * tv, P.pal[1].g * tv, P.pal[1].b * tv);
        rk.top.push(top); rk.dep.push(dep); rk.ao.push(ao);
        return rk.pos.length / 3 - 1;
      };
      rings.forEach((g, i) => {
        const row = [];
        for (let j = 0; j < NR; j++) {
          const a = j / NR * TAU + P.rot, ca = Math.cos(a), sa = Math.sin(a);
          let x = ca * P.out[j] * g.s * P.rx, z = sa * P.out[j] * g.s * P.rz;
          const wx = P.cx + g.ox + x, wz = P.cz + g.oz + z;
          const lump = fbm3(wx * f1, g.y * f1, wz * f1, 3) - 0.5;            // 大きなうねり
          const rib = fbm3(wx * f2, g.y * f2 * 0.2, wz * f2, 2) - 0.5;       // 縦のひだ（上下に長い凹凸）
          const strata = P.strata ? P.strata * Math.max(0, Math.sin(g.y * P.strataF + P.rot * 5)) : 0; // 地層の溝
          const dsp = (P.dispL * lump + P.dispR * rib - strata) * (g.dk === undefined ? 1 : g.dk);
          x *= 1 + dsp; z *= 1 + dsp;
          const p = [P.cx + g.ox + x, g.y, P.cz + g.oz + z];
          push(p[0], p[1], p[2], g.top || 0, g.t || 0, clamp(-dsp * 3.2, 0, 1), 0.93 + 0.14 * hash3(i, j, base));
          row.push(p);
        }
        pts.push(row);
      });
      for (let r = 0; r < last; r++) for (let j = 0; j < NR; j++) {
        const a = base + r * NR + j, b = base + r * NR + (j + 1) % NR, c = a + NR, d = b + NR;
        rk.idx.push(a, b, c, b, d, c);
      }
      let topPt = null, botPt = null;
      if (P.cap || P.tipTop) {
        const g = rings[0];
        topPt = P.cap ? [P.cx + g.ox, g.y, P.cz + g.oz] : [P.cx + g.ox + P.tipTop[1], g.y + P.tipTop[0], P.cz + g.oz + P.tipTop[2]];
        const t = push(topPt[0], topPt[1], topPt[2], P.cap ? g.top || 0 : 0, 0, 0, 1);
        for (let j = 0; j < NR; j++) rk.idx.push(t, base + (j + 1) % NR, base + j);
      }
      if (P.tipBottom) {
        const g = rings[last];
        botPt = [P.cx + g.ox + P.tipBottom[1], g.y - P.tipBottom[0], P.cz + g.oz + P.tipBottom[2]];
        const t = push(botPt[0], botPt[1], botPt[2], 0, 1, 0.2, 0.9), r0 = base + last * NR;
        for (let j = 0; j < NR; j++) rk.idx.push(r0 + j, r0 + (j + 1) % NR, t);
      }
      const out = [];
      for (let s = 0; s < P.slices.length - 1; s++) {
        const i0 = P.slices[s], i1 = P.slices[s + 1], bb = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
        const inc = (p) => { for (let k = 0; k < 3; k++) { if (p[k] < bb[k]) bb[k] = p[k]; if (p[k] > bb[k + 3]) bb[k + 3] = p[k]; } };
        for (let i = i0; i <= i1; i++) pts[i].forEach(inc);
        if (i0 === 0 && topPt) inc(topPt);
        if (i1 === last && botPt) inc(botPt);
        out.push(bb);
      }
      return { boxes: out, pts };
    }
    // 箱の区切り: 先頭の first 番目までの輪（上面）を 1 段にし、残りを高さ maxH ごとに
    function sliceAt(rings, first, maxH) {
      const sl = [0]; let i = 0;
      if (first) { sl.push(first); i = first; }
      while (i < rings.length - 1) {
        let j = i + 1;
        while (j < rings.length - 1 && rings[i].y - rings[j + 1].y <= maxH) j++;
        sl.push(j); i = j;
      }
      return sl;
    }
    const pickPal = (rnd) => pals[Math.floor(rnd() * pals.length)];
    // 上面の輪郭の内側か（m は輪郭に掛ける余裕）
    function insideTop(t, x, z, m) {
      const u = (x - t.cx) / t.rx, v = (z - t.cz) / t.rz, rr = Math.hypot(u, v);
      let a = Math.atan2(v, u) - t.rot; a = ((a % TAU) + TAU) % TAU;
      const f = a / TAU * t.nr, j = Math.floor(f) % t.nr, k = (j + 1) % t.nr;
      return rr < lerp(t.out[j], t.out[k], f - Math.floor(f)) * m;
    }
    function topSpot(t, rnd, m) {
      for (let k = 0; k < 30; k++) { const x = t.cx + (rnd() * 2 - 1) * t.rx, z = t.cz + (rnd() * 2 - 1) * t.rz; if (insideTop(t, x, z, m)) return [x, z]; }
      return [t.cx, t.cz];
    }
    // 浮島の下の岩の型。t は上の段の下（0）から一番下（1）。s は輪の大きさ
    const ISLAND_TYPES = {
      cone: { depth: [0.55, 0.95], s: (t, k) => Math.pow(1 - t, k.p) * (1 + 0.08 * Math.sin(t * 3.1)), strata: 0.012 },       // 円錐（尖った底）
      mesa: { depth: [0.42, 0.62], s: (t, k) => (t < k.c ? 1 - 0.07 * t / k.c : 0.93 * Math.pow((1 - t) / (1 - k.c), 0.75)), strata: 0.04 }, // 台地（切り立つ崖のあと尖る）
      bulb: { depth: [0.3, 0.5], s: (t) => Math.pow(Math.max(0, 1 - t * t), 0.55), strata: 0.015 },                                  // 丸底
      multi: { depth: [0.3, 0.42], s: (t) => Math.pow(Math.max(0, 1 - t * t), 0.6), strata: 0.02, spikes: [2, 4] },                    // 下に尖りが何本も
      shelf: { depth: [0.17, 0.26], s: (t) => Math.pow(Math.max(0, 1 - t), 0.45), strata: 0.01 },                                    // 薄い棚
    };
    const pickType = (big, rnd) => {
      const w = big ? [['mesa', 3], ['multi', 3], ['bulb', 2], ['cone', 1.5]] : [['cone', 3], ['mesa', 2], ['multi', 2.5], ['bulb', 1.5], ['shelf', 1.2]];
      let x = rnd() * w.reduce((a, b) => a + b[1], 0);
      for (const [n, v] of w) { x -= v; if (x <= 0) return n; }
      return w[0][0];
    };
    function island(x, y, z, w, h, d, rnd, out) {
      const big = w >= R.bigWidth, pal = pickPal(rnd), type = pickType(big, rnd), T = ISLAND_TYPES[type];
      const k = { p: 0.8 + rnd() * 0.7, c: 0.3 + rnd() * 0.25 };
      const D = w * between(rnd, T.depth), NR = w < 16 ? 20 : big ? 44 : 32;
      const rx = w / 2, rz = d / 2, rot = rnd() * TAU, ol = outline(NR, rnd, big ? 0.36 : 0.3, 0);
      const lean = [(rnd() - 0.5) * w * 0.35, (rnd() - 0.5) * d * 0.35];
      const yt = y + h / 2;
      const rings = [
        { y: yt, s: 0.955, top: 1, dk: 0.25, ox: 0, oz: 0 },           // 草の面の縁（丸める）
        { y: yt - 0.5, s: 1, top: 1, dk: 0.35, ox: 0, oz: 0 },         // 草のはみ出し
        { y: yt - h * 0.5, s: 0.985, top: 0.55, dk: 0.6, ox: 0, oz: 0 }, // 土の層（草が垂れる）
        { y: yt - h, s: 0.965, top: 0.12, ox: 0, oz: 0 },
      ];
      const nb = clamp(Math.round(D / 3.2), 5, 16);
      for (let i = 1; i < nb; i++) {
        const t = i / nb, ld = Math.pow(t, 1.5);
        rings.push({ y: yt - h - D * t, s: Math.max(0.03, 0.965 * T.s(t, k)), top: 0, t: Math.pow(t, 0.8), ox: lean[0] * ld, oz: lean[1] * ld });
      }
      const res = ringRock({ cx: x, cz: z, rx, rz, rot, out: ol, nr: NR, rings, pal, lump: Math.max(9, w * 0.33), rib: 5.5, dispL: 0.16, dispR: 0.12,
        strata: T.strata, strataF: TAU / (4 + rnd() * 3), tipBottom: [D / nb * 1.1, lean[0] * 0.05, lean[1] * 0.05], cap: true,
        slices: sliceAt(rings, 3, Math.max(5, D / 4)) });
      out.push(...res.boxes);
      // 下に尖りを何本も（本体の下半分の中から生やす）
      if (T.spikes) {
        const n = Math.round(between(rnd, T.spikes));
        // 1 本目は真ん中近くで太く長く、ほかは外寄りで短い（同じ長さの尖りが並ぶと歯のように見えたため）
        for (let s = 0; s < n; s++) {
          const a = s / n * TAU + rnd() * 0.8, rr = s ? 0.22 + rnd() * 0.2 : rnd() * 0.12, sp = Math.pow(0.3, 1.5);
          const sx = x + lean[0] * sp + Math.cos(a) * rx * rr, sz = z + lean[1] * sp + Math.sin(a) * rz * rr;
          const r0 = (s ? 0.17 + rnd() * 0.1 : 0.28 + rnd() * 0.08) * w, L = w * (s ? 0.18 + rnd() * 0.3 : 0.5 + rnd() * 0.35), y0 = yt - h - D * 0.3;
          const nr = clamp(Math.round(L / 3), 4, 14), sr = [], sl = [(rnd() - 0.5) * r0 * 1.4, (rnd() - 0.5) * r0 * 1.4], pw = 0.7 + rnd() * 0.5;
          for (let i = 0; i < nr; i++) { const t = i / nr; sr.push({ y: y0 - L * t, s: Math.pow(1 - t, pw), top: 0, t: 0.3 + 0.7 * t, ox: sl[0] * t, oz: sl[1] * t }); }
          const sres = ringRock({ cx: sx, cz: sz, rx: r0, rz: r0 * (0.75 + rnd() * 0.25), rot: rnd() * TAU, out: outline(22, rnd, 0.4, 0), nr: 22, rings: sr, pal,
            lump: Math.max(6, r0 * 0.8), rib: 4.5, dispL: 0.2, dispR: 0.12, cap: true, tipBottom: [L / nr, sl[0] * 0.1, sl[1] * 0.1], slices: sliceAt(sr, 0, Math.max(5, L / 3)) });
          out.push(...sres.boxes);
        }
      }
      const top = { cx: x, cz: z, y: yt, rx: rx * 0.955, rz: rz * 0.955, rot, out: ol, nr: NR };
      tops.push(top);
      casters.push([x, z, Math.max(w, d) * 0.42, y]);
      // 木: 大きな浮島は何本も、中くらいの浮島はときどき 1〜2 本
      const nt = big ? Math.round(between(rnd, R.treesOnBig)) : (w > 34 && rnd() < 0.4 ? 1 + Math.floor(rnd() * 2) : 0);
      for (let i = 0; i < nt; i++) { const p = topSpot(top, rnd, 0.7); treeSpots.push([p[0], yt - 0.3, p[1], big ? 0.7 + rnd() * 0.5 : 0.5 + rnd() * 0.3, rnd() < 0.25 ? 1 : 0]); }
      // 蔦: 縁の土の層から垂らす
      const nv = Math.round(w / 9 * (0.3 + rnd() * 0.9));
      for (let i = 0; i < nv; i++) {
        const j = Math.floor(rnd() * NR), p = res.pts[2][j], ox = p[0] - x, oz = p[2] - z, l = Math.hypot(ox, oz) || 1;
        vines.push([p[0] - ox / l * 0.4, p[1], p[2] - oz / l * 0.4, ox / l, oz / l, 3 + rnd() * (4 + w * 0.18)]);
      }
    }
    // 草原から立つ岩の柱（裾が広がり・胴がくびれ・頂は草。傾き・地層の溝）
    function spire(x, z, w, h, rnd, out) {
      const pal = pickPal(rnd), NR = 56, rot = rnd() * TAU, rx = w / 2, rz = w / 2 * (0.7 + rnd() * 0.3), ol = outline(NR, rnd, 0.5, 0);
      const lean = [(rnd() - 0.5) * w * 0.3, (rnd() - 0.5) * w * 0.3], waist = 0.05 + rnd() * 0.1, flare = 0.12 + rnd() * 0.15;
      const rings = [
        { y: h, s: 0.93, top: 1, dk: 0.25, ox: lean[0], oz: lean[1] },
        { y: h - 0.5, s: 0.97, top: 1, dk: 0.35, ox: lean[0], oz: lean[1] },
        { y: h - 2.2, s: 0.955, top: 0.5, dk: 0.7, ox: lean[0], oz: lean[1] },
      ];
      // 層ごとに太さを段で変える（上の層ほど引っ込む所・張り出す所ができ、段の上に苔が乗る）
      const nb = clamp(Math.round((h + 4) / 2.5), 8, 32), layers = [];
      for (let yy = h; yy > -10; yy -= 6 + rnd() * 7) layers.push([yy, 0.9 + rnd() * 0.16]);
      const layerK = (yy) => { let k = 1; for (const l of layers) if (yy < l[0]) k = l[1]; return k; };
      for (let i = 1; i <= nb; i++) {
        const u = i / nb, off = Math.pow(1 - u, 1.3), yy = lerp(h - 2.2, -4, u);
        rings.push({ y: yy, s: (0.95 - waist * Math.sin(Math.PI * u) + flare * Math.pow(u, 3)) * layerK(yy), top: 0, t: 0, ox: lean[0] * off, oz: lean[1] * off });
      }
      const res = ringRock({ cx: x, cz: z, rx, rz, rot, out: ol, nr: NR, rings, pal, lump: Math.max(10, w * 0.4), rib: 6, dispL: 0.2, dispR: 0.2,
        strata: 0.05, strataF: TAU / (3.5 + rnd() * 3), cap: true, slices: sliceAt(rings, 2, Math.max(6, h / 4)) });
      out.push(...res.boxes);
      const top = { cx: x + lean[0], cz: z + lean[1], y: h, rx: rx * 0.93, rz: rz * 0.93, rot, out: ol, nr: NR };
      tops.push(top);
      casters.push([x, z, w * 0.5, 0]);
      if (w > 14 && rnd() < 0.5) { const n = 1 + Math.floor(rnd() * 2); for (let i = 0; i < n; i++) { const p = topSpot(top, rnd, 0.6); treeSpots.push([p[0], h - 0.3, p[1], 0.5 + rnd() * 0.35, rnd() < 0.4 ? 1 : 0]); } }
    }
    // 浮かぶ岩の壁: 半分は刃（上下が尖る）、半分は角の丸い板。傾ける
    function slab(x, y, z, w, h, d, rnd, out) {
      const pal = pickPal(rnd), NR = 28, shard = rnd() < 0.55, ol = outline(NR, rnd, 0.28, shard ? 0 : 0.7);
      const nr = clamp(Math.round(h / 3), 6, 14), rings = [], tilt = [(rnd() - 0.5) * w * 0.5, (rnd() - 0.5) * d * 0.5];
      for (let i = 0; i <= nr; i++) {
        const t = i / nr, tt = 0.04 + 0.92 * t;
        const s = shard ? Math.pow(Math.sin(Math.PI * tt), 0.55) : Math.pow(Math.max(0.02, 1 - Math.pow(Math.abs(2 * tt - 1), 3)), 0.4);
        rings.push({ y: y + h / 2 - h * t, s: Math.max(0.05, s), top: 0, t: t * 0.6, ox: tilt[0] * (t - 0.5), oz: tilt[1] * (t - 0.5) });
      }
      const res = ringRock({ cx: x, cz: z, rx: w / 2, rz: d / 2, rot: shard ? rnd() * TAU : 0, out: ol, nr: NR, rings, pal, lump: Math.max(6, Math.max(w, d) * 0.3), rib: 4,
        dispL: 0.16, dispR: 0.1, strata: 0.015, strataF: TAU / 4, tipTop: [h * (shard ? 0.1 : 0.04), 0, 0], tipBottom: [h * (shard ? 0.16 : 0.06), 0, 0],
        slices: sliceAt(rings, 0, Math.max(4, h / 3.5)) });
      out.push(...res.boxes);
      casters.push([x, z, Math.max(w, d) * 0.35, y]);
    }
    // 浮かぶ岩塊（いびつな丸み。ときどき角張る）
    function boulder(x, y, z, w, h, d, rnd, out) {
      const pal = pickPal(rnd), NR = 22, ol = outline(NR, rnd, 0.42, rnd() < 0.4 ? 0.5 : 0), nr = 9, rings = [], ex = 0.5 + rnd() * 0.35;
      const wob = [(rnd() - 0.5) * w * 0.2, (rnd() - 0.5) * d * 0.2];
      for (let i = 0; i <= nr; i++) {
        const t = i / nr, tt = 0.06 + 0.88 * t;
        rings.push({ y: y + h / 2 - h * t, s: Math.max(0.06, Math.pow(Math.sin(Math.PI * tt), ex)), top: 0, t: t * 0.5, ox: wob[0] * Math.sin(Math.PI * t), oz: wob[1] * Math.sin(Math.PI * t) });
      }
      const res = ringRock({ cx: x, cz: z, rx: w / 2, rz: d / 2, rot: rnd() * TAU, out: ol, nr: NR, rings, pal, lump: Math.max(5, w * 0.45), rib: 3.5, dispL: 0.24, dispR: 0.1,
        tipTop: [h * 0.05, 0, 0], tipBottom: [h * 0.08, 0, 0], slices: sliceAt(rings, 0, Math.max(4, h / 2.2)) });
      out.push(...res.boxes);
      casters.push([x, z, Math.max(w, d) * 0.4, y]);
    }
    // kind: 'island'（上に草・下は型ごとの岩）, 'slab'（岩の壁）, 'boulder'（岩塊）, 'spire'（地面から立つ岩の柱。y は無視。ときどき 2 本並ぶ）
    // 返り値は当たり判定の箱 [minx, miny, minz, maxx, maxy, maxz] の配列（見た目はこの箱の内側）
    function rock(kind, x, y, z, w, h, d, rnd) {
      const out = [];
      if (kind === 'island') island(x, y, z, w, h, d, rnd, out);
      else if (kind === 'slab') slab(x, y, z, w, h, d, rnd, out);
      else if (kind === 'boulder') boulder(x, y, z, w, h, d, rnd, out);
      else {
        spire(x, z, w, h, rnd, out);
        if (w > 20 && rnd() < 0.35) { const a = rnd() * TAU, w2 = w * (0.45 + rnd() * 0.15); spire(x + Math.cos(a) * w * 0.62, z + Math.sin(a) * w * 0.62, w2, h * (0.45 + rnd() * 0.3), rnd, out); }
      }
      return out;
    }

    // ---- 木（11-20c に作り直し。人間の指摘「木々の質が非常に低い」）----
    // 葉の房の絵を貼った板を 1 本に数百枚重ね、板はいつもカメラを向く。光は樹冠の球の向きで当てるので、近くでは葉の縁がぎざぎざ・
    // 全体はふんわり丸い樹冠に見える。中ほどに暗い大きな板を入れて隙間を埋める。広葉樹 3 種・針葉樹 2 種を、1 種ずつまとめて描く
    const TR = S.trees, groundTrees = [];
    {
      const r = makeRng(515);
      for (let i = 0; groundTrees.length < TR.ground && i < TR.ground * 20; i++) {
        // 木立: 何本かずつ固まって生える。遠くの丘には針葉樹が多い
        const a = r() * TAU, rr = TR.clearRadius + Math.sqrt(r()) * (TR.radius - TR.clearRadius);
        const gx = Math.cos(a) * rr, gz = Math.sin(a) * rr, n = 1 + Math.floor(r() * 7), con = r() < (rr > 900 ? 0.55 : 0.2), sp = 12 + n * 5;
        for (let k = 0; k < n && groundTrees.length < TR.ground; k++) {
          const t = [gx + (r() - 0.5) * sp * 2, 0, gz + (r() - 0.5) * sp * 2, 0.8 + r() * 0.7, (con !== (r() < 0.12)) ? 1 : 0];
          if (!(window.Plot && Plot.blocks(t[0], 0, t[2]))) groundTrees.push(t); // 見本の区画（?plot=1）の中には生やさない
        }
      }
    }
    // 葉の房の絵 4 種（2×2）。R＝葉ごとの明るさ、A＝形（地の色は明るい灰にして、縮めたときに縁が黒ずまないように）
    function leafTex() {
      const T = 128, cv = document.createElement('canvas'); cv.width = cv.height = T * 2;
      const g = cv.getContext('2d'), r = makeRng(77);
      for (let tile = 0; tile < 4; tile++) {
        const ox = (tile % 2) * T + T / 2, oy = Math.floor(tile / 2) * T + T / 2;
        for (let i = 0; i < 70; i++) {
          const a = r() * TAU, rr = Math.pow(r(), 0.6) * T * 0.35;
          const len = T * (0.09 + r() * 0.06), wid = len * (0.42 + r() * 0.16), v = Math.floor(165 + r() * 90);
          g.save(); g.translate(ox + Math.cos(a) * rr, oy + Math.sin(a) * rr); g.rotate(a + (r() - 0.5) * 1.4);
          g.fillStyle = 'rgb(' + v + ',' + v + ',' + v + ')';
          g.beginPath(); g.moveTo(-len / 2, 0); g.quadraticCurveTo(0, -wid, len / 2, 0); g.quadraticCurveTo(0, wid, -len / 2, 0); g.fill();
          g.restore();
        }
      }
      const src = g.getImageData(0, 0, T * 2, T * 2).data, data = new Uint8Array(src.length);
      for (let i = 0; i < src.length; i += 4) { const v = src[i + 3] ? src[i] : 210; data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = src[i + 3]; }
      const t = new THREE.DataTexture(data, T * 2, T * 2, THREE.RGBAFormat);
      t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
      return t;
    }
    // 1 種類の木の形（高さ 1 の単位）。幹・枝は筒、葉は房の板（位置＝板の中心、aCorner で角へ広げる）
    function treeVariant(conifer, seed, density) {
      const r = makeRng(seed), pos = [], nor = [], cor = [], inf = [], rot = [], sw = [], idx = [];
      const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
      const vert = (p, n, c, info, ro) => { pos.push(p[0], p[1], p[2]); nor.push(n[0], n[1], n[2]); cor.push(c[0], c[1]); inf.push(info[0], info[1], info[2], info[3]); rot.push(ro); sw.push(Math.max(0, p[1]) * Math.max(0, p[1]) * 0.03); };
      function bark(p0, p1, r0, r1, sides) {
        const ax = new V3(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]).normalize();
        const u = new V3(0, 0, 1).cross(ax); if (u.lengthSq() < 1e-4) u.set(1, 0, 0); u.normalize();
        const v = ax.clone().cross(u).normalize(), b = pos.length / 3;
        for (let k = 0; k < 2; k++) for (let j = 0; j < sides; j++) {
          const a = j / sides * TAU, dx = u.x * Math.cos(a) + v.x * Math.sin(a), dy = u.y * Math.cos(a) + v.y * Math.sin(a), dz = u.z * Math.cos(a) + v.z * Math.sin(a);
          const p = k ? p1 : p0, rr = k ? r1 : r0;
          vert([p[0] + dx * rr, p[1] + dy * rr, p[2] + dz * rr], [dx, dy, dz], [0, 0], [k ? 0.95 : 0.7, 0, 0, 0], 0);
        }
        for (let j = 0; j < sides; j++) { const a = b + j, c = b + (j + 1) % sides; idx.push(a, c, a + sides, c, c + sides, a + sides); }
      }
      function card(c, size, n, ao) {
        const b = pos.length / 3, ro = r() * TAU, tile = Math.floor(r() * 4);
        [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach((k) => vert(c, n, k, [ao, 1, tile, size], ro));
        idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
      }
      if (!conifer) {
        const tt = 0.4 + r() * 0.1, bx = (r() - 0.5) * 0.06, bz = (r() - 0.5) * 0.06;
        const cc = [bx, tt + 0.22 + r() * 0.05, bz], CR = 0.27 + r() * 0.06, CY = CR * (0.72 + r() * 0.12);
        bark([0, -0.1, 0], [bx * 0.6, tt * 0.55, bz * 0.6], 0.055, 0.045, 7);
        bark([bx * 0.6, tt * 0.55, bz * 0.6], [bx, tt, bz], 0.045, 0.033, 7);
        const cl = [[cc[0], cc[1] + CY * 0.5, cc[2], 0.17 + r() * 0.03]], n = 4 + Math.floor(r() * 3);
        for (let i = 0; i < n; i++) {
          const a = i / n * TAU + r() * 0.7, e = (r() - 0.55) * 0.9;
          cl.push([cc[0] + Math.cos(a) * CR * 0.62, cc[1] + e * CY * 0.7, cc[2] + Math.sin(a) * CR * 0.62, 0.13 + r() * 0.06]);
        }
        cl.forEach((q, i) => {
          if (i) bark([bx, tt - 0.04, bz], [lerp(bx, q[0], 0.75), lerp(tt, q[1], 0.75), lerp(bz, q[2], 0.75)], 0.026, 0.01, 5);
          for (let k = 0; k < 3; k++) card([q[0], q[1] - q[3] * 0.1, q[2]], q[3] * 1.7, norm([q[0] - cc[0], q[1] - cc[1] + 0.05, q[2] - cc[2]]), 0.5); // 芯
          const m = Math.round(34 * Math.pow(q[3] / 0.16, 2) * density);
          for (let k = 0; k < m; k++) {
            const d = norm([r() * 2 - 1, r() * 2 - 0.7, r() * 2 - 1]), rr = q[3] * (0.35 + 0.65 * Math.sqrt(r()));
            const p = [q[0] + d[0] * rr, q[1] + d[1] * rr * 0.85, q[2] + d[2] * rr];
            const sph = norm([p[0] - cc[0], (p[1] - cc[1]) / 0.85, p[2] - cc[2]]);
            const nn = norm([sph[0] * 0.65 + d[0] * 0.35, sph[1] * 0.65 + d[1] * 0.35, sph[2] * 0.65 + d[2] * 0.35]);
            card(p, q[3] * (0.95 + r() * 0.45), nn, clamp(0.58 + 0.32 * (rr / q[3]) + 0.3 * (p[1] - cc[1]) / CY, 0.42, 1.05));
          }
        });
      } else {
        bark([0, -0.1, 0], [0, 0.97, 0], 0.04, 0.008, 6);
        // 針葉樹: 垂れ下がる笠を段に重ねる。板は笠の面（中心が高く外ほど低い）に密に置き、笠ごとに下ほど暗く
        const nT = 6 + Math.floor(r() * 3);
        for (let i = 0; i < nT; i++) {
          const u = i / (nT - 1), y = 0.24 + u * 0.7, rad = 0.24 * Math.pow(1 - u, 0.85) + 0.05;
          card([0, y - rad * 0.45, 0], rad * 1.5, [0, 0.3, 0], 0.4); // 芯
          const m = Math.round((14 + 40 * (1 - u)) * density);
          for (let k = 0; k < m; k++) {
            const a = r() * TAU, f = 0.25 + 0.75 * Math.pow(r(), 0.45), rr = rad * f;
            const p = [Math.cos(a) * rr, y - rr * 0.7 + (r() - 0.5) * 0.025, Math.sin(a) * rr];
            card(p, 0.06 + rad * 0.5, norm([Math.cos(a) * (0.5 + f), 0.85, Math.sin(a) * (0.5 + f)]), clamp(0.42 + 0.45 * f + 0.2 * u, 0.38, 1.05));
          }
        }
        for (let k = 0; k < 5; k++) card([(r() - 0.5) * 0.03, 0.96 + r() * 0.05, (r() - 0.5) * 0.03], 0.09, [0, 1, 0], 1);
      }
      return cardGeo(pos, nor, cor, inf, rot, sw, idx);
    }
    function cardGeo(pos, nor, cor, inf, rot, sw, idx) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      g.setAttribute('aCorner', new THREE.Float32BufferAttribute(cor, 2));
      g.setAttribute('aInfo', new THREE.Float32BufferAttribute(inf, 4));
      g.setAttribute('aRot', new THREE.Float32BufferAttribute(rot, 1));
      g.setAttribute('aSway', new THREE.Float32BufferAttribute(sw, 1));
      g.setIndex(idx);
      return g;
    }
    const TREE_VS = [
      'attribute vec2 aCorner; attribute vec4 aInfo; attribute float aRot, aSway; uniform vec3 uLeafDefault;',
      'varying vec3 vW, vN, vC; varying vec2 vUv; varying float vAO, vLeaf;',
      'void main() {',
      '  #ifdef USE_INSTANCING', '  mat4 m = modelMatrix * instanceMatrix;', '  #else', '  mat4 m = modelMatrix;', '  #endif',
      '  #ifdef USE_INSTANCING_COLOR', '  vC = instanceColor;', '  #else', '  vC = uLeafDefault;', '  #endif',
      '  float sc = length(m[0].xyz);',
      '  vec4 w = m * vec4(position, 1.0);',
      '  float ph = m[3].x * 0.031 + m[3].z * 0.027;',
      '  w.xz += uWind * (sin(uTime * 1.3 + ph + w.y * 0.02) * 0.6 + 0.5) * aSway * sc;', // 風で揺れる（高い所ほど大きく）
      '  vN = normalize(mat3(m) * normal); vAO = aInfo.x; vLeaf = aInfo.y;',
      '  if (aInfo.y > 0.5) {',
      '    float an = aRot + sin(uTime * 2.3 + ph * 7.0 + aRot * 3.0) * 0.07;',
      '    float c = cos(an), s = sin(an);',
      '    vec2 k = vec2(c * aCorner.x - s * aCorner.y, s * aCorner.x + c * aCorner.y) * aInfo.w * 0.5 * sc;',
      '    vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);',
      '    w.xyz += right * k.x + up * k.y;',
      '    vUv = (aCorner * 0.5 + 0.5) * 0.5 + vec2(mod(aInfo.z, 2.0), floor(aInfo.z / 2.0)) * 0.5;',
      '  } else vUv = vec2(0.0);',
      '  vW = w.xyz;',
      '  gl_Position = projectionMatrix * viewMatrix * w;',
      '}'].join('\n');
    const TREE_FS = [
      'uniform sampler2D uLeaf; uniform vec3 uBark;',
      'varying vec3 vW, vN, vC; varying vec2 vUv; varying float vAO, vLeaf;',
      'void main() {',
      '  vec3 V = normalize(uCamPos - vW); float dist = distance(uCamPos, vW);',
      '  vec3 N = normalize(vN); vec3 alb;',
      '  if (vLeaf > 0.5) {',
      '    vec4 t = texture2D(uLeaf, vUv);',
      '    if (t.a < mix(0.5, 0.2, smoothstep(40.0, 600.0, dist))) discard;', // 遠くは縮めた絵が薄くなるので閾値を下げる
      '    alb = vC * (0.7 + 0.36 * t.r) * vAO;',
      '  } else {',
      '    alb = uBark * (0.75 + 0.35 * texture2D(uNoise, vec2((vW.x + vW.z) * 0.9, vW.y * 0.06)).b) * vAO;',
      '  }',
      '  vec3 c = toon(alb, N, V, sunShade(vW + vec3(0.0, 100.0, 0.0)), vW.y);',
      '  if (vLeaf > 0.5) c += vC * uSunCol * pow(max(dot(-V, uSunDir), 0.0), 5.0) * 0.4 * vAO;', // 逆光で葉が透ける
      '  gl_FragColor = vec4(fogged(c, vW), 1.0);',
      '}'].join('\n');
    function treeMat(leaf, bark) {
      return mat({ uLeaf: { value: leaf }, uBark: { value: new THREE.Color(bark) }, uLeafDefault: { value: new THREE.Color(TR.vine) } }, TREE_VS, TREE_FS, { side: THREE.DoubleSide });
    }

    // ---- 仕上げ（岩をまとめる・木・蔦・地面の影）。game.js が地形を並べ終えたら呼ぶ ----
    function finish() {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(rk.pos, 3));
      g.setAttribute('aCol', new THREE.Float32BufferAttribute(rk.col, 3));
      g.setAttribute('aCol2', new THREE.Float32BufferAttribute(rk.col2, 3));
      g.setAttribute('aTop', new THREE.Float32BufferAttribute(rk.top, 1));
      g.setAttribute('aDep', new THREE.Float32BufferAttribute(rk.dep, 1));
      g.setAttribute('aAO', new THREE.Float32BufferAttribute(rk.ao, 1));
      g.setIndex(rk.idx); g.computeVertexNormals();
      const rocks = new THREE.Mesh(g, rockMat()); rocks.frustumCulled = false; scene.add(rocks);
      buildTrees();
      buildShadowTex();
      stats.rockTris = rk.idx.length / 3; stats.rockVerts = rk.pos.length / 3; stats.tops = tops.length; stats.vines = vines.length;
    }
    function rockMat() {
      return mat({}, [
        'attribute vec3 aCol, aCol2; attribute float aTop, aDep, aAO; varying vec3 vW, vN, vC, vC2; varying float vTop, vDep, vAO;',
        'void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); vC = aCol; vC2 = aCol2; vTop = aTop; vDep = aDep; vAO = aAO; gl_Position = projectionMatrix * viewMatrix * w; }',
      ].join('\n'), [
        'varying vec3 vW, vN, vC, vC2; varying float vTop, vDep, vAO;',
        'void main() {',
        // 滑らかな法線に面の向き（画面の微分）を少し混ぜて、削った岩の面を出す
        '  vec3 Ns = normalize(vN); vec3 Nf = normalize(cross(dFdx(vW), dFdy(vW)));',
        '  if (dot(Nf, Ns) < 0.0) Nf = -Nf;',
        '  vec3 N = normalize(mix(Ns, Nf, 0.18)); vec3 V = normalize(uCamPos - vW);',
        // 地層の帯（ほぼ水平の横じま 2 種）・まだら・縦の筋（うねる帯や細い割れ目は木目に見えたので 11-20c にやめた）
        '  float warp = texture2D(uNoise, vW.xz / 420.0).r * 0.9;',
        '  float band = texture2D(uNoise, vec2(vW.y / 14.0 + warp, 0.37)).g;',
        '  float band2 = texture2D(uNoise, vec2(vW.y / 3.3 + warp * 1.7, 0.71)).b;',
        '  vec3 rc = mix(vC2, vC, smoothstep(0.32, 0.68, band)) * (0.9 + 0.16 * band2);',
        '  rc *= 0.84 + 0.3 * texture2D(uNoise, (vW.xz + vec2(vW.y * 0.7)) / 26.0).b;',
        '  rc *= 0.92 + 0.14 * texture2D(uNoise, (vW.zy + vec2(vW.x * 0.6)) / 7.0).r;',
        '  rc *= 1.0 - 0.42 * vAO;',                                                       // くぼみは暗く
        '  rc *= mix(1.0, 0.72, vDep); rc *= mix(vec3(1.0), vec3(0.9, 0.95, 1.08), vDep);', // 下ほど暗く青く
        // 上の草（崖の上の端から垂れる）・上を向いた所の苔
        '  float e = texture2D(uNoise, vW.xz / 6.0).g;',
        '  float drip = texture2D(uNoise, vec2((vW.x + vW.z) / 2.3, vW.y / 30.0)).g;',
        '  float g = smoothstep(0.5, 0.7, vTop + (drip - 0.5) * 0.9);',
        '  g = max(g, smoothstep(0.55, 0.8, N.y + (e - 0.5) * 0.5) * step(0.5, vTop));',
        '  float moss = smoothstep(0.5, 0.85, N.y + (e - 0.5) * 0.6) * (1.0 - vDep) * 0.8;',
        '  vec3 gc = meadow(vW.xz) * 0.82 * mix(0.8, 1.0, smoothstep(30.0, 90.0, distance(vW, uCamPos)));',
        '  vec3 c = mix(rc, mix(rc, gc * 0.85, 0.85), moss);',
        '  c = mix(c, gc, g);',
        '  gl_FragColor = vec4(fogged(toon(c, N, V, sunShade(vW), vW.y), vW), 1.0);',
        '}'].join('\n'), { extensions: { derivatives: true } });
    }
    function buildTrees() {
      const all = groundTrees.concat(treeSpots), leaf = leafTex(), vars = [];
      for (let v = 0; v < 3; v++) vars.push({ geo: treeVariant(false, 101 + v * 37, TR.cards), con: false, list: [] });
      for (let v = 0; v < 2; v++) vars.push({ geo: treeVariant(true, 211 + v * 53, TR.cards), con: true, list: [] });
      const r = makeRng(808);
      all.forEach((t) => { const c = vars.filter((v) => v.con === !!t[4]); c[Math.floor(r() * c.length)].list.push(t); });
      const broad = TR.leaf.map((h) => new THREE.Color(h)), needle = TR.needle.map((h) => new THREE.Color(h));
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new V3(), p = new V3(), up = new V3(0, 1, 0);
      let cards = 0;
      vars.forEach((v) => {
        if (!v.list.length) return;
        const m = new THREE.InstancedMesh(v.geo, treeMat(leaf, v.con ? TR.trunk2 : TR.trunk), v.list.length);
        const pal = v.con ? needle : broad;
        v.list.forEach((t, i) => {
          const s = t[3] * TR.size * (v.con ? 1.25 : 1);
          m4.compose(p.set(t[0], t[1], t[2]), q.setFromAxisAngle(up, r() * TAU), sc.set(s, s * (0.9 + r() * 0.2), s)); m.setMatrixAt(i, m4);
          m.setColorAt(i, pal[Math.floor(r() * pal.length)].clone().multiplyScalar(0.92 + r() * 0.16));
          casters.push([t[0], t[2], s * 0.3, t[1]]);
        });
        m.frustumCulled = false; scene.add(m);
        cards += v.list.length * v.geo.index.count / 6;
      });
      // 蔦（浮島の縁から垂れる葉の房の列。木と同じ描き方）
      if (vines.length) {
        const vr = makeRng(616), pos = [], nor = [], cor = [], inf = [], rot = [], sw = [], idx = [];
        for (const v of vines) {
          const n = Math.max(3, Math.round(v[5] / 0.8)); let px = v[0], pz = v[2];
          for (let k = 0; k < n; k++) {
            const t = k / n, py = v[1] - v[5] * t, b = pos.length / 3, ro = vr() * TAU, tile = Math.floor(vr() * 4), size = (1.6 - 0.8 * t) * (0.8 + vr() * 0.4);
            px += v[3] * 0.06 + (vr() - 0.5) * 0.3; pz += v[4] * 0.06 + (vr() - 0.5) * 0.3;
            [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach((c) => { pos.push(px, py, pz); nor.push(v[3] * 0.8, 0.35, v[4] * 0.8); cor.push(c[0], c[1]); inf.push(0.9 - 0.35 * t, 1, tile, size); rot.push(ro); sw.push(v[5] * t * 0.04); });
            idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
          }
        }
        const vm = new THREE.Mesh(cardGeo(pos, nor, cor, inf, rot, sw, idx), treeMat(leaf, TR.trunk)); vm.frustumCulled = false; scene.add(vm);
        cards += idx.length / 6;
      }
      stats.trees = all.length; stats.treeCards = Math.round(cards);
    }
    // 地面へ落ちる浮遊岩・木の影（太陽の向きに沿って地面へ写した、ぼけた円）
    function buildShadowTex() {
      const N = 512, RG = S.shadowRange, a = new Float32Array(N * N);
      for (const c of casters) {
        const gx = c[0] - sun.x / sun.y * c[3], gz = c[1] - sun.z / sun.y * c[3];
        const rad = c[2] + c[3] * 0.025, k = S.shadowStrength * (1 - 0.55 * smooth(0, 1100, c[3]));
        const px = (gx / (2 * RG) + 0.5) * N, pz = (gz / (2 * RG) + 0.5) * N, pr = rad / (2 * RG) * N + 1.5;
        for (let y = Math.max(0, Math.floor(pz - pr)); y <= Math.min(N - 1, Math.ceil(pz + pr)); y++) {
          for (let x = Math.max(0, Math.floor(px - pr)); x <= Math.min(N - 1, Math.ceil(px + pr)); x++) {
            const d = Math.hypot(x + 0.5 - px, y + 0.5 - pz) / pr;
            if (d < 1) a[y * N + x] = Math.max(a[y * N + x], k * (1 - smooth(0.45, 1, d)));
          }
        }
      }
      const data = new Uint8Array(N * N * 4);
      for (let i = 0; i < N * N; i++) { data[i * 4] = a[i] * 255; data[i * 4 + 3] = 255; }
      const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
      t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
      U.uShadowTex.value = t;
    }

    // ---- 地面（草原。アリーナの外はなだらかな丘へ）----
    {
      const geo = new THREE.PlaneGeometry(12000, 12000, 220, 220).rotateX(-Math.PI / 2);
      const p = geo.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), z = p.getZ(i), r = Math.hypot(x, z);
        const hill = smooth(W.arenaRadius + 120, 1900, r) * (fbm3(x / 900, 3.7, z / 900, 4) - 0.32) * 2 * S.hills + smooth(2600, 5200, r) * S.hills * 1.3;
        p.setY(i, Math.max(-8, hill));
      }
      geo.computeVertexNormals();
      const ground = new THREE.Mesh(geo, mat({}, VS_WORLD, [
        'varying vec3 vW; varying vec3 vN;',
        'void main() {',
        '  vec3 N = normalize(vN); vec3 c = groundTone(vW.xz);',
        '  c = mix(c, vec3(0.47, 0.44, 0.40) * (0.8 + 0.4 * texture2D(uNoise, vW.xz / 60.0).b), 1.0 - smoothstep(0.62, 0.84, N.y));',
        // 区画: 土の斑（土の絵。草の根元に近い色から乾いた土へ）と接地の暗さ（11-20e）
        '  float ao = 1.0;',
        '  if (uPlotOn > 0.5) {',
        '    float dm = plotDirt(vW.xz);',
        '    vec3 dt = texture2D(uDirtTex, vW.xz / 2.6).rgb, dt2 = texture2D(uDirtTex, vW.xz / 11.0 + 0.31).rgb;',
        '    vec3 dc = uDirtCol * (0.62 + 0.55 * dt.r) * mix(1.0, 0.8, dt2.b) + vec3(0.06, 0.05, 0.03) * dt.g;',
        '    c = mix(c, mix(c * 0.85, dc, smoothstep(0.15, 0.75, dm) * 0.85), smoothstep(0.0, 0.25, dm));',
        '    ao = 1.0 - 0.6 * plotAO(vW.xz).r;',
        '  }',
        '  gl_FragColor = vec4(fogged(toonAO(c, N, normalize(uCamPos - vW), sunShade(vW), vW.y, ao), vW), 1.0);',
        '}'].join('\n')));
      ground.frustumCulled = false; scene.add(ground);
    }

    // ---- 草と花（11-20c に作り直し。人間の指摘「草原のエフェクトの質が非常に低い」）----
    // 葉は根元を暗く・先を明るく、1 本ずつ黄ばみ・青みをずらし、逆光で透ける。花は群れで咲く（白・黄・薄紫・水色）。
    // 地上は自機の周りの格子を回し込む（どこへ行っても周りに生えている）。浮島と岩の柱の上は 0.5 秒ごとに近い上面へ置き直す
    const G = S.grass, FL = S.flowers, TG = S.topGrass;
    const fieldU = { uCenter: { value: new THREE.Vector2() }, uPlayer: { value: new V3() }, uRange: { value: TG.range } };
    const FIELD_VS = [
      '#ifdef WRAP', 'attribute vec2 iOff; uniform vec2 uCenter; uniform float uHalf;', '#else', 'attribute vec3 iPos; uniform float uRange;', '#endif',
      '#ifdef FLOWER', 'attribute float aKind; varying vec2 vUv; varying float vKind;', '#endif',
      'attribute vec3 iData; uniform vec3 uPlayer;',
      'varying float vH, vTint, vGust, vKeep, vPin; varying vec3 vW; varying vec2 vRoot;',
      'void main() {',
      '#ifdef WRAP',
      '  vec2 rel = mod(iOff - uCenter + uHalf, 2.0 * uHalf) - uHalf; vec2 wp = uCenter + rel; float by = 0.0;',
      '  float keep = 1.0 - smoothstep(uHalf * 0.55, uHalf, length(rel));',
      '#else',
      '  vec2 wp = iPos.xz; float by = iPos.y;',
      '  float keep = 1.0 - smoothstep(uRange * 0.55, uRange, distance(iPos, uCamPos));',
      '#endif',
      '  keep *= smoothstep(1.2, 4.5, distance(vec3(wp.x, by, wp.y), uCamPos));',
      // 区画（11-20e）: 土の斑と根元では生えない（縁は 1 本ずつの閾値でぎざぎざに）。群れごとに高さ・倒れる向きが揃う
      '  float pin = by < 1.0 ? plotIn(wp) : 0.0, hk = 1.0; vec2 lean = vec2(0.0); vPin = pin;',
      '  if (pin > 0.0) {',
      '    float dm = plotDirt(wp);',
      '    keep *= 1.0 - smoothstep(0.15 + iData.z * 0.45, 0.4 + iData.z * 0.45, dm);',
      '    float cl = texture2D(uNoise, wp / 9.0 + vec2(0.3, 0.9)).r, cl2 = texture2D(uNoise, wp / 3.1 + vec2(0.6, 0.2)).g;',
      '    hk = mix(1.0, (0.5 + 1.0 * smoothstep(0.25, 0.75, cl)) * (0.8 + 0.4 * cl2) * (1.0 - 0.5 * smoothstep(0.0, 0.5, dm)), pin);',
      '    lean = (vec2(texture2D(uNoise, wp / 13.0).g, texture2D(uNoise, wp / 13.0 + 0.5).b) - 0.5) * 0.9 * pin;',
      '  }',
      '#ifdef FLOWER',
      '  keep *= smoothstep(0.55, 0.66, texture2D(uNoise, wp / 71.0 + vec2(0.23, 0.61)).b);', // 群れで咲く
      '  vUv = uv; vKind = aKind;',
      '#endif',
      '  float h = position.y, c = cos(iData.x), s = sin(iData.x);',
      '  vec3 p = vec3(c * position.x - s * position.z, position.y, s * position.x + c * position.z) * iData.y * keep;',
      '  p.y *= hk;',
      '  float gust = gustAt(wp);',
      '  vec2 bend = uWind * (sin(uTime * 2.1 + wp.x * 0.21 + wp.y * 0.17) * 0.12 + gust * 0.6) + lean;',
      '  vec2 toP = wp - uPlayer.xz; float dp = length(toP);',
      '  bend += toP / max(dp, 0.001) * (1.0 - smoothstep(0.5, 6.0, dp)) * (1.0 - smoothstep(1.0, 6.0, abs(uPlayer.y - by)));', // 自機の周りは押し倒す
      '  float hb = min(h, 1.0);',
      '  p.xz += bend * hb * hb * iData.y; p.y *= 1.0 - 0.3 * min(length(bend), 1.0) * hb;',
      '  vW = vec3(wp.x, by, wp.y) + p; vRoot = wp;',
      '  gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);',
      '  vH = h; vTint = iData.z; vGust = gust; vKeep = keep;',
      '}'].join('\n');
    const GRASS_FS = [
      'varying float vH, vTint, vGust, vKeep, vPin; varying vec3 vW; varying vec2 vRoot;',
      'void main() {',
      '  vec3 base = meadow(vRoot);',
      // 区画（11-20e）: 群れごとに色をずらす（乾いた黄緑の群れ・濃い緑の群れ）
      '  if (vPin > 0.0) { float g = texture2D(uNoise, vRoot / 17.0 + vec2(0.8, 0.4)).r;',
      '    base = mix(base, base * mix(vec3(0.82, 0.95, 0.8), vec3(1.16, 1.1, 0.72), smoothstep(0.3, 0.7, g)), vPin * 0.75); }',
      '  base = mix(base, base * vec3(1.2, 1.12, 0.55), smoothstep(0.78, 1.0, vTint) * 0.7);', // 黄ばんだ葉
      '  base = mix(base, base * vec3(0.78, 0.92, 1.0), smoothstep(0.22, 0.0, vTint) * 0.6);', // 青みの葉
      '  vec3 c = base * mix(0.5, 1.1, pow(vH, 0.85)) * (0.94 + 0.12 * vTint);',           // 根元は暗く、先は明るく
      '  c += vec3(0.05, 0.06, 0.0) * smoothstep(0.7, 1.0, vH);',
      '  c *= 1.0 + vGust * 0.28 * vH;',
      '#ifdef WRAP',
      '  c = mix(groundTone(vRoot), c, smoothstep(0.05, 0.7, vKeep));', // 縮んでいく草は地面の色へ
      '#endif',
      '  vec3 V = normalize(uCamPos - vW);',
      '  float ao = vPin > 0.0 ? 1.0 - 0.6 * plotAO(vRoot).r * (1.0 - 0.5 * vH) : 1.0;',
      '  vec3 col = toonAO(c, vec3(0.0, 1.0, 0.0), V, sunShade(vW), vW.y, ao);',
      '  col += uSunCol * base * pow(max(dot(-V, uSunDir), 0.0), 3.0) * 0.4 * vH;',           // 逆光で透ける
      '  gl_FragColor = vec4(fogged(col, vW), 1.0);',
      '}'].join('\n');
    const FLOWER_FS = [
      'varying float vH, vTint, vGust, vKeep; varying vec3 vW; varying vec2 vRoot; varying vec2 vUv; varying float vKind;',
      'void main() {',
      '  vec3 V = normalize(uCamPos - vW); vec3 c;',
      '  if (vKind > 0.5) {',
      '    vec2 q = vUv * 2.0 - 1.0; float r = length(q), an = atan(q.y, q.x);',
      '    if (r > 0.6 + 0.4 * abs(cos(an * 2.5 + vTint * 6.0))) discard;', // 花びら 5 枚
      '    float k = texture2D(uNoise, vRoot / 71.0 + vec2(0.71, 0.13)).r;',
      '    vec3 fc = k < 0.4 ? vec3(0.97, 0.96, 0.92) : k < 0.52 ? vec3(0.98, 0.84, 0.3) : k < 0.64 ? vec3(0.76, 0.64, 0.96) : vec3(0.62, 0.76, 1.0);',
      '    if (vTint > 0.86) fc = vec3(0.97, 0.96, 0.92);',
      '    c = mix(fc * (0.82 + 0.28 * (1.0 - r)), vec3(1.0, 0.8, 0.26), smoothstep(0.3, 0.16, r));',
      '  } else c = meadow(vRoot) * 0.8;',
      '  vec3 col = toon(c, vec3(0.0, 1.0, 0.0), V, sunShade(vW), vW.y);',
      '  gl_FragColor = vec4(fogged(col, vW), 1.0);',
      '}'].join('\n');
    function bladeGeo() {
      const w = G.width;
      return { pos: [-w, 0, 0, w, 0, 0, -w * 0.82, 0.38, 0.03, w * 0.82, 0.38, 0.03, -w * 0.5, 0.72, 0.09, w * 0.5, 0.72, 0.09, 0, 1, 0.16],
        idx: [0, 1, 2, 2, 1, 3, 2, 3, 4, 4, 3, 5, 4, 5, 6] };
    }
    // 花: 茎（細い板）と、十字＋水平の 3 枚の板に描いた花
    function flowerGeo() {
      const pos = [], uv = [], kind = [], idx = [], sw = 0.025, hs = 0.22;
      const quad = (a, b, c, d, k) => { const s = pos.length / 3; pos.push(...a, ...b, ...c, ...d); uv.push(0, 0, 1, 0, 1, 1, 0, 1); kind.push(k, k, k, k); idx.push(s, s + 1, s + 2, s, s + 2, s + 3); };
      quad([-sw, 0, 0], [sw, 0, 0], [sw, 1, 0], [-sw, 1, 0], 0);
      quad([-hs, 1 - hs, 0], [hs, 1 - hs, 0], [hs, 1 + hs, 0], [-hs, 1 + hs, 0], 1);
      quad([0, 1 - hs, -hs], [0, 1 - hs, hs], [0, 1 + hs, hs], [0, 1 + hs, -hs], 1);
      quad([-hs, 1, -hs], [hs, 1, -hs], [hs, 1, hs], [-hs, 1, hs], 1);
      return { pos, uv, kind, idx };
    }
    function field(flower, wrap, count, half, heightR, seed) {
      const gd = flower ? flowerGeo() : bladeGeo(), g = new THREE.InstancedBufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(gd.pos, 3)); g.setIndex(gd.idx);
      if (flower) { g.setAttribute('uv', new THREE.Float32BufferAttribute(gd.uv, 2)); g.setAttribute('aKind', new THREE.Float32BufferAttribute(gd.kind, 1)); }
      const r = makeRng(seed), D = new Float32Array(count * 3);
      if (wrap) {
        const P = new Float32Array(count * 2);
        for (let i = 0; i < count; i++) { P[i * 2] = (r() * 2 - 1) * half; P[i * 2 + 1] = (r() * 2 - 1) * half; }
        g.setAttribute('iOff', new THREE.InstancedBufferAttribute(P, 2));
      } else {
        const a = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute('iPos', a);
      }
      for (let i = 0; i < count; i++) { D[i * 3] = r() * TAU; D[i * 3 + 1] = between(r, heightR); D[i * 3 + 2] = r(); }
      const dA = new THREE.InstancedBufferAttribute(D, 3); if (!wrap) dA.setUsage(THREE.DynamicDrawUsage); g.setAttribute('iData', dA);
      g.instanceCount = wrap ? count : 0;
      const defs = (wrap ? '#define WRAP\n' : '') + (flower ? '#define FLOWER\n' : '');
      const m = new THREE.Mesh(g, mat(Object.assign({ uHalf: { value: half } }, fieldU), defs + FIELD_VS, defs + (flower ? FLOWER_FS : GRASS_FS), { side: THREE.DoubleSide }));
      m.frustumCulled = false; scene.add(m);
      m.userData.heightR = heightR;
      return m;
    }
    const grass = field(false, true, G.count, G.half, G.height, 99);
    const flowers = field(true, true, FL.count, FL.half, FL.height, 131);
    const topGrass = field(false, false, TG.count, 0, G.height, 0);
    const topFlowers = field(true, false, FL.topCount, 0, FL.height, 0);
    // 近い上面に草と花を置く。上面ごとに同じ乱数列を使うので、置き直しても同じ場所に生える（近いと密に、遠いと疎に＝列の先頭だけ使う）
    function fillTops(mesh, max, near, dens, farDens, seed) {
      const P = mesh.geometry.attributes.iPos.array, D = mesh.geometry.attributes.iData.array, hr = mesh.userData.heightR;
      let n = 0;
      for (const [d, i] of near) {
        const t = tops[i], r = makeRng(seed + i * 7), cnt = Math.round(Math.PI * t.rx * t.rz * 0.8 * (d < TG.nearDist ? dens : farDens));
        for (let k = 0, tries = 0; k < cnt && n < max && tries < cnt * 3; tries++) {
          const x = t.cx + (r() * 2 - 1) * t.rx, z = t.cz + (r() * 2 - 1) * t.rz, a = r() * TAU, hh = between(r, hr), tn = r();
          if (!insideTop(t, x, z, 0.9)) continue;
          // hAt: 上面が平らでない（区画の浮島の草の層。11-20e）
          P[n * 3] = x; P[n * 3 + 1] = t.hAt ? t.hAt(x, z) : t.y; P[n * 3 + 2] = z; D[n * 3] = a; D[n * 3 + 1] = hh * 0.9; D[n * 3 + 2] = tn; n++; k++;
        }
        if (n >= max) break;
      }
      mesh.geometry.instanceCount = n;
      mesh.geometry.attributes.iPos.needsUpdate = true; mesh.geometry.attributes.iData.needsUpdate = true;
      return n;
    }
    let topT = 0;
    function placeTopGrass(cam) {
      const near = [];
      for (let i = 0; i < tops.length; i++) {
        const t = tops[i], d = Math.max(0, Math.hypot(t.cx - cam.x, t.y - cam.y, t.cz - cam.z) - Math.max(t.rx, t.rz));
        if (d < TG.range) near.push([d, i]);
      }
      near.sort((a, b) => a[0] - b[0]);
      stats.topGrass = fillTops(topGrass, TG.count, near, TG.density, TG.farDensity, 1000);
      stats.topFlowers = fillTops(topFlowers, FL.topCount, near, FL.topDensity, FL.topDensity, 5000);
    }

    // ---- 遠景の山（アリーナのずっと外。かすんだ青い稜線・頂に雪）----
    {
      const M = S.mountains, r = makeRng(3131), pos = [], col = [], col2 = [], top = [], idx = [];
      const rockC = new THREE.Color(M.rock), snowC = new THREE.Color(M.snow);
      for (let i = 0; i < M.count; i++) {
        const a = i / M.count * Math.PI * 2 + r() * 0.25, dist = between(r, M.dist), hgt = between(r, M.height), rad = hgt * (1.3 + r() * 0.9);
        const cx = Math.cos(a) * dist, cz = Math.sin(a) * dist;
        const cone = new THREE.ConeGeometry(rad, hgt, 18, 8);
        const p = cone.attributes.position, base = pos.length / 3;
        for (let k = 0; k < p.count; k++) {
          const lx = p.getX(k), ly = p.getY(k) + hgt / 2, lz = p.getZ(k), t = ly / hgt;
          const n = fbm3((cx + lx) / 260, ly / 260, (cz + lz) / 260, 4);
          const k2 = 0.75 + 0.6 * n, x = cx + lx * k2, z = cz + lz * k2, y = ly * (0.85 + 0.3 * n) - 10;
          pos.push(x, y, z);
          const snow = smooth(0.62, 0.7, t + (n - 0.5) * 0.25) * (hgt > M.snowAbove ? 1 : 0);
          const c = rockC.clone().lerp(snowC, snow); col.push(c.r, c.g, c.b); col2.push(c.r * 0.88, c.g * 0.88, c.b * 0.88);
          top.push(t < 0.45 ? 1 : 0);
        }
        for (let k = 0; k < cone.index.count; k++) idx.push(base + cone.index.getX(k));
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('aCol', new THREE.Float32BufferAttribute(col, 3));
      g.setAttribute('aTop', new THREE.Float32BufferAttribute(top, 1));
      g.setAttribute('aCol2', new THREE.Float32BufferAttribute(col2, 3));
      g.setAttribute('aDep', new THREE.Float32BufferAttribute(new Float32Array(top.length), 1));
      g.setAttribute('aAO', new THREE.Float32BufferAttribute(new Float32Array(top.length), 1));
      g.setIndex(idx); g.computeVertexNormals();
      const m = new THREE.Mesh(g, rockMat()); m.frustumCulled = false; scene.add(m);
    }

    // ---- 雲海（高空の厚い雲の層。薄い板を重ねて、上は盛り上がり・下は平らに見せる）----
    const seaNear = { value: 0 };
    const seaGeo = new THREE.PlaneGeometry(12000, 12000, 1, 1).rotateX(-Math.PI / 2);
    const slices = [];
    for (let i = 0; i < SEA.slices; i++) {
      const h = i / (SEA.slices - 1);
      const m = new THREE.Mesh(seaGeo, mat({ uH: { value: h }, uSliceA: { value: SEA.alpha }, uNearLayer: seaNear,
        uTopCol: { value: new THREE.Color(S.cloudLit) }, uBotCol: { value: new THREE.Color(S.cloudShade) } },
      'varying vec3 vW; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      [
        'uniform float uH, uSliceA, uNearLayer; uniform vec3 uTopCol, uBotCol; varying vec3 vW;',
        'void main() {',
        '  float n = seaNoise(vW.xz); float th = mix(uSeaTh.x, uSeaTh.y, uH);',
        '  float a = smoothstep(th - 0.02, th + 0.08, n);',
        '  if (a < 0.01) discard;',
        '  float nx = seaNoise(vW.xz + vec2(16.0, 0.0)) - n, nz = seaNoise(vW.xz + vec2(0.0, 16.0)) - n;',
        '  vec3 SN = normalize(vec3(-nx * 14.0, 1.0, -nz * 14.0));',
        '  float sunSide = clamp(dot(SN, uSunDir) * 0.9 + 0.2, 0.0, 1.0);',
        '  float lit = clamp(uH * 0.42 + 0.04 + sunSide * 0.62 + (n - th) * 0.7, 0.0, 1.0);',
        '  vec3 c = mix(uBotCol, uTopCol, lit);',
        '  vec3 vd = normalize(vW - uCamPos);',
        '  float graze = mix(1.0, smoothstep(0.04, 0.3, abs(vd.y)), uNearLayer);',
        '  float alpha = a * uSliceA * graze * (1.0 - smoothstep(4600.0, 5800.0, distance(vW, uCamPos)));',
        '  gl_FragColor = vec4(mix(c, uFogCol, fogF(vW) * 0.65), alpha);',
        '}'].join('\n'), { transparent: true, depthWrite: false, side: THREE.DoubleSide }));
      m.position.y = SEA.base + h * (SEA.top - SEA.base); m.frustumCulled = false; scene.add(m); slices.push(m);
    }

    // ---- 漂う雲（積雲の塊。板の絵を重ねる。近づくと薄れ、中に入ると霧になる）----
    const CL = S.clouds, D = CL.domain, wind = new V3(CL.wind[0], CL.wind[1], CL.wind[2]);
    const clusters = [], puffs = [];
    {
      const r = makeRng(4242);
      const addCluster = (x, y, z, far, onSea) => {
        const k = far ? CL.farScale : 1, SP = onSea ? CL.sea : CL;
        const sxz = between(r, SP.spreadXZ) * k, sy = between(r, SP.spreadY) * k, np = Math.round(between(r, SP.puffs) * (far ? 0.8 : 1));
        const c = { x, y, z, far, onSea, vis: 1, rx: sxz + CL.size[1] * 0.3 * k, ry: sy + CL.size[1] * 0.25 * k, rz: sxz * 0.8 + CL.size[1] * 0.3 * k, ang: Math.atan2(z, x), rad: Math.hypot(x, z), fade: 1, occ: 1 };
        clusters.push(c);
        for (let i = 0; i < np; i++) {
          const up = r(), a = r() * Math.PI * 2, rr = Math.sqrt(r()) * (1 - up * 0.55);
          puffs.push({ c, ox: Math.cos(a) * rr * sxz, oy: (up * 2 - 1) * sy, oz: Math.sin(a) * rr * sxz * 0.8,
            size: between(r, SP.size) * k * (1.1 - up * 0.35), rot: r() * 6.283, shade: up, tile: Math.floor(r() * 4), alpha: 0.85 + r() * 0.15, d: 0 });
        }
      };
      for (let i = 0; i < CL.count; i++) addCluster((r() * 2 - 1) * D, CL.yRange[0] + Math.pow(r(), 0.7) * (CL.yRange[1] - CL.yRange[0]), (r() * 2 - 1) * D, false);
      for (let i = 0; i < CL.high; i++) addCluster((r() * 2 - 1) * D, between(r, CL.highY), (r() * 2 - 1) * D, false);
      for (let i = 0; i < CL.sea.count; i++) addCluster((r() * 2 - 1) * D, SEA.top - 8, (r() * 2 - 1) * D, false, true);
      for (let i = 0; i < CL.far; i++) { const a = r() * Math.PI * 2, rr = between(r, CL.farDist); addCluster(Math.cos(a) * rr, between(r, CL.farY), Math.sin(a) * rr, true); }
    }
    const NP = puffs.length, order = puffs.map((p, i) => i);
    const pPos = new Float32Array(NP * 3), pData = new Float32Array(NP * 4), pTile = new Float32Array(NP);
    const puffGeo = new THREE.InstancedBufferGeometry();
    puffGeo.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    puffGeo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    puffGeo.setIndex([0, 1, 2, 0, 2, 3]);
    const aPos = new THREE.InstancedBufferAttribute(pPos, 3), aData = new THREE.InstancedBufferAttribute(pData, 4), aTile = new THREE.InstancedBufferAttribute(pTile, 1);
    for (const at of [aPos, aData, aTile]) at.setUsage(THREE.DynamicDrawUsage);
    puffGeo.setAttribute('iPos', aPos); puffGeo.setAttribute('iData', aData); puffGeo.setAttribute('iTile', aTile);
    puffGeo.instanceCount = NP;
    const puffMesh = new THREE.Mesh(puffGeo, mat({ uPuff: { value: makePuffAtlas() }, uLit: { value: new THREE.Color(S.cloudLit) }, uShade: { value: new THREE.Color(S.cloudShade) } }, [
      'attribute vec3 iPos; attribute vec4 iData; attribute float iTile;',
      'varying vec2 vUv; varying float vShade, vAlpha; varying vec3 vW;',
      'void main() {',
      '  vec4 mv = viewMatrix * vec4(iPos, 1.0);',
      '  float c = cos(iData.y), s = sin(iData.y);',
      '  mv.xy += vec2(c * position.x - s * position.y, s * position.x + c * position.y) * iData.x;',
      '  gl_Position = projectionMatrix * mv;',
      '  vUv = uv * 0.5 + vec2(mod(iTile, 2.0), floor(iTile / 2.0)) * 0.5;',
      '  float dc = length((viewMatrix * vec4(iPos, 1.0)).xyz);',
      '  vAlpha = iData.w * smoothstep(iData.x * 0.12, iData.x * 0.6, dc);',
      '  vShade = iData.z; vW = iPos;',
      '}'].join('\n'), [
      'uniform sampler2D uPuff; uniform vec3 uLit, uShade; varying vec2 vUv; varying float vShade, vAlpha; varying vec3 vW;',
      'void main() {',
      '  vec4 t = texture2D(uPuff, vUv);',
      '  float a = t.a * vAlpha;',
      '  if (a < 0.004) discard;',
      '  float l = clamp(t.r * 0.62 + vShade * 0.55 - 0.08, 0.0, 1.0);',
      '  vec3 c = mix(uShade, uLit, l);',
      '  gl_FragColor = vec4(fogged(c, vW), a);',
      '}'].join('\n'), { transparent: true, depthWrite: false }));
    puffMesh.frustumCulled = false; puffMesh.renderOrder = -1; scene.add(puffMesh);

    // 雲のひとかたまりの絵 4 種（256 四方を 2×2 に並べた 1 枚）。縁がふわっと消える丸い塊で、R＝明るさ（上ほど明るく下ほど陰る）、A＝濃さ。
    // 多数を重ねると積雲になる（1 枚ずつに凹凸を描き込むと泡のように見えたため、11-20b に単純な塊へ）
    function makePuffAtlas() {
      const T = 256, Wd = T * 2, data = new Uint8Array(Wd * Wd * 4);
      for (let tile = 0; tile < 4; tile++) {
        const ox = (tile % 2) * T, oy = Math.floor(tile / 2) * T;
        for (let py = 0; py < T; py++) for (let px = 0; px < T; px++) {
          const x = (px + 0.5) / T * 2 - 1, y = (py + 0.5) / T * 2 - 1;
          const nn = fbm3(x * 3.2 + tile * 7.3, y * 3.2, tile * 3.1, 4), fine = fbm3(x * 9 + tile, y * 9, tile * 5.7, 3);
          const r = Math.hypot(x, y * 1.08) + (nn - 0.5) * 0.45 + (fine - 0.5) * 0.12;
          const a = Math.pow(1 - smooth(0.3, 0.9, r), 0.85) * (1 - smooth(0.9, 1.0, Math.hypot(x, y)));
          const light = clamp(0.5 + y * 0.42 + (nn - 0.5) * 0.35 - (1 - r) * 0.08, 0, 1);
          const o = ((oy + py) * Wd + ox + px) * 4;
          data[o] = light * 255; data[o + 1] = light * 255; data[o + 2] = light * 255; data[o + 3] = a * 255;
        }
      }
      const t = new THREE.DataTexture(data, Wd, Wd, THREE.RGBAFormat);
      t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
      return t;
    }

    // ---- アリーナの縁（近づいたときだけ見える、上へ流れる風の壁）----
    const wallU = { uWall: { value: 0 } };
    {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(W.arenaRadius, W.arenaRadius, W.ceiling + 40, 96, 1, true), mat(wallU,
        'varying vec3 vW; varying vec2 vUv; void main() { vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
        [
          'uniform float uWall; varying vec3 vW; varying vec2 vUv;',
          'void main() {',
          '  float s = texture2D(uNoise, vec2(vUv.x * 30.0, vW.y / 260.0 - uTime * 0.06)).g;',
          '  float a = uWall * smoothstep(0.5, 0.85, s) * 0.32 * (1.0 - smoothstep(50.0, 170.0, distance(vW, uCamPos)));',
          '  if (a < 0.004) discard;',
          '  gl_FragColor = vec4(vec3(1.0), a);',
          '}'].join('\n'), { transparent: true, depthWrite: false, side: THREE.DoubleSide }));
      m.position.y = (W.ceiling + 40) / 2 - 20; m.renderOrder = 2; m.frustumCulled = false; scene.add(m);
    }

    // ---- 毎フレーム ----
    let mist = 0;
    const stats = { mist: 0 };
    function mistAt(p) {
      let k = 0;
      // 雲海の中
      if (p.y > SEA.base - 4 && p.y < SEA.top + 4) {
        const h = (p.y - SEA.base) / (SEA.top - SEA.base), th = seaTh(h), n = seaNoise(p.x, p.z);
        k = smooth(th - 0.04, th + 0.05, n) * (1 - smooth(0, 4, Math.max(SEA.base - p.y, p.y - SEA.top, 0)));
      }
      // 漂う雲の塊の中
      for (const c of clusters) {
        if (c.far) continue;
        const dx = (p.x - c.x) / c.rx, dy = (p.y - c.y) / c.ry, dz = (p.z - c.z) / c.rz;
        const dd = dx * dx + dy * dy + dz * dz;
        if (dd < 1) k = Math.max(k, (1 - smooth(0.3, 1, Math.sqrt(dd))) * c.vis);
      }
      return k;
    }
    function update(dt, player) {
      time += dt; U.uTime.value = time;
      const cam = camera.position;
      U.uCamPos.value.copy(cam);
      seaOff[0] = SEA.wind[0] * time; seaOff[1] = SEA.wind[1] * time; U.uSeaOff.value.set(seaOff[0], seaOff[1]);
      sky.position.copy(cam);
      // 雲海の板: カメラの真上・真下に置き、遠い側から描く
      const above = cam.y > (SEA.base + SEA.top) / 2;
      slices.forEach((m, i) => { m.position.x = cam.x; m.position.z = cam.z; m.renderOrder = -30 + (above ? i : SEA.slices - 1 - i) * 0.01; });
      seaNear.value = 1 - smooth(60, 300, Math.max(SEA.base - cam.y, cam.y - SEA.top, 0));
      // 雲の塊を風で流す（端で消えて反対側から現れる）
      const midY = (SEA.base + SEA.top) / 2, thMid = seaTh(0.4);
      for (const c of clusters) {
        if (c.far) { c.ang += dt * 0.0015; c.x = Math.cos(c.ang) * c.rad; c.z = Math.sin(c.ang) * c.rad; }
        else {
          c.x += wind.x * dt; c.z += wind.z * dt;
          if (c.x > D) c.x -= 2 * D; else if (c.x < -D) c.x += 2 * D;
          if (c.z > D) c.z -= 2 * D; else if (c.z < -D) c.z += 2 * D;
          c.fade = 1 - smooth(0.75 * D, D, Math.max(Math.abs(c.x), Math.abs(c.z)));
        }
        // 雲海の上の積雲: 雲海の濃い所にだけ出す。雲海の下からは隠す
        c.vis = c.fade;
        if (c.onSea) {
          const dens = smooth(seaTh(0.8) - 0.08, seaTh(0.8) + 0.02, seaNoise(c.x, c.z));
          c.vis *= dens; c.occ = cam.y < SEA.base ? 1 - 0.97 * dens : 1;
          continue;
        }
        // 雲海の向こう側の雲は、雲海の濃い所で隠す
        c.occ = 1;
        if ((cam.y > SEA.top && c.y < SEA.base) || (cam.y < SEA.base && c.y > SEA.top)) {
          const t = (midY - cam.y) / (c.y - cam.y);
          c.occ = 1 - 0.95 * smooth(thMid - 0.03, thMid + 0.1, seaNoise(cam.x + (c.x - cam.x) * t, cam.z + (c.z - cam.z) * t));
        }
      }
      for (const p of puffs) { const dx = p.c.x + p.ox - cam.x, dy = p.c.y + p.oy - cam.y, dz = p.c.z + p.oz - cam.z; p.d = dx * dx + dy * dy + dz * dz; }
      order.sort((a, b) => puffs[b].d - puffs[a].d);
      for (let i = 0; i < NP; i++) {
        const p = puffs[order[i]], c = p.c;
        pPos[i * 3] = c.x + p.ox; pPos[i * 3 + 1] = c.y + p.oy; pPos[i * 3 + 2] = c.z + p.oz;
        pData[i * 4] = p.size; pData[i * 4 + 1] = p.rot; pData[i * 4 + 2] = p.shade; pData[i * 4 + 3] = p.alpha * c.vis * c.occ;
        pTile[i] = p.tile;
      }
      aPos.needsUpdate = true; aData.needsUpdate = true; aTile.needsUpdate = true;
      // 雲の中は白い霧（見通しが短くなる）
      const k = mistAt(cam);
      mist += (k - mist) * Math.min(1, S.mist.rate * dt);
      const m = mist;
      U.uFogNear.value = S.fog.near * (1 - m);
      U.uFogScale.value = Math.exp(lerp(Math.log(S.fog.scale), Math.log(S.mist.scale), m));
      U.uFogMax.value = lerp(S.fog.max, 1, m);
      U.uFogCol.value.copy(fogBase).lerp(mistCol, m);
      sky.material.uniforms.uMist.value = m;
      scene.fog.color.copy(U.uFogCol.value);
      scene.fog.near = S.fog.builtinNear * (1 - m);
      scene.fog.far = Math.exp(lerp(Math.log(S.fog.builtinFar), Math.log(S.mist.scale * 3), m));
      scene.background.copy(U.uFogCol.value);
      stats.mist = m;
      // 草: 自機の周りへ。高い所では描かない
      fieldU.uCenter.value.set(cam.x, cam.z);
      fieldU.uPlayer.value.copy(player);
      grass.visible = flowers.visible = cam.y < G.hideAbove;
      topT -= dt; if (topT <= 0) { topT = 0.5; placeTopGrass(cam); }
      wallU.uWall.value = smooth(W.arenaRadius - 90, W.arenaRadius - 5, Math.hypot(player.x, player.z));
    }

    // 見本の区画（src/plot.js）用: 材質の作り方・共有の uniform・木と上面の追加（11-20e）
    const plotApi = {
      mat, U, VS_WORLD, pals, TR, S,
      addTree: (x, y, z, s, conifer) => groundTrees.push([x, y, z, s, conifer ? 1 : 0]),
      addTop: (t) => tops.push(t),
    };
    return { sun, rock, finish, update, stats, seaNoise, mistAt, clusters, noiseTex, low, plotApi, debug: { groundTrees, treeSpots, tops, place: () => placeTopGrass(camera.position) } };
  }
  return { create };
})();
