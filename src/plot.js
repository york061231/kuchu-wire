// 見本の区画（?plot=1。11-20e）: 全ステージへ広げる前に、景観 1 区画（浮島 1 つ・地面の岩・広葉樹・草と土の地面）を作り込んで比べる。
//   ?plot=1（&art=new が既定）: Blender で作った素材（assets/*.glb・assets/tex/*.png。制作元は art-src/）。ローカル HTTP で開く（serve.cmd）。
//                               file:// では素材を読めないので、区画は今の作り方で置く（画面の左上に出す）
//   ?plot=1&art=old          : 同じ場所・同じ大きさに、今の作り方（scenery.js）の浮島・岩塊・木を置く（変更前との比較用）
// 操作・戦闘・敵数・報酬・ステージの広さは変えない。区画の中に乱数で置かれる浮遊物と地面の木だけを外す（両方の版で同じ）。
// 区画の中だけ: 太陽の影の地図（浮島・岩・木が地面と互いに落とす影）、接地の暗さと土の分布（根元・岩の際・樹冠の下）、草の群れ
window.Plot = (function () {
  'use strict';
  const params = new URLSearchParams(location.search);
  const on = params.get('plot') === '1';
  const P = window.CFG.scenery.plot;
  const status = { on, mode: params.get('art') === 'old' ? 'old' : 'new', loaded: false, error: null, stats: {} };
  let assets = null;

  // 区画の中か（浮遊物は区画の上 150m まで、地面の木は区画の中を外す）
  function blocks(x, y, z) {
    return on && Math.hypot(x - P.area[0], z - P.area[1]) < P.area[2] + 25 && y < 150;
  }

  // ---- 読み込み（game.js より先に。素材がそろってから game.js を始める）----
  function script(url) {
    return new Promise((res, rej) => { const s = document.createElement('script'); s.src = url; s.onload = res; s.onerror = () => rej(new Error('読めない: ' + url)); document.head.appendChild(s); });
  }
  function image(url) {
    return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('読めない: ' + url)); i.src = url; });
  }
  async function load() {
    await script('https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/loaders/GLTFLoader.js'); // three と同じ r128 の読み込み部品
    const gl = new THREE.GLTFLoader();
    const glb = (u) => new Promise((res, rej) => gl.load(u, res, undefined, () => rej(new Error('読めない: ' + u))));
    const r = await Promise.all([glb('assets/plot_rock.glb'), glb('assets/plot_outcrop.glb'), glb('assets/plot_tree.glb'),
      fetch('assets/plot_assets.json').then((x) => { if (!x.ok) throw new Error('読めない: plot_assets.json'); return x.json(); }),
      image('assets/tex/rock.png'), image('assets/tex/dirt.png'), image('assets/tex/bark.png'), image('assets/tex/leaf.png')]);
    return { rock: r[0], outcrop: r[1], tree: r[2], meta: r[3], img: { rock: r[4], dirt: r[5], bark: r[6], leaf: r[7] } };
  }
  function notice(text) {
    const d = document.createElement('div');
    d.textContent = text;
    d.style.cssText = 'position:fixed;left:8px;top:8px;z-index:50;background:rgba(0,0,0,.6);color:#fff;font:13px sans-serif;padding:6px 10px;border-radius:4px;pointer-events:none';
    document.body.appendChild(d);
  }
  function boot(src) {
    const go = () => { const s = document.createElement('script'); s.src = src; document.body.appendChild(s); };
    if (!on || status.mode === 'old') return go();
    if (location.protocol === 'file:') {
      status.error = 'file://'; status.mode = 'old';
      notice('見本の区画の素材は、ファイルを直接開くと読めません。wire/serve.cmd で開いてください（今は今の作り方で表示）');
      return go();
    }
    load().then((a) => { assets = a; status.loaded = true; },
      (e) => { status.error = String(e && e.message || e); status.mode = 'old'; notice('見本の区画の素材を読めませんでした: ' + status.error); }).then(go);
  }

  // ---- 素材画像 ----
  function tex(im, aniso) {
    const t = new THREE.Texture(im);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso; t.format = THREE.RGBFormat;
    t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
    return t;
  }
  // 葉の房: 縮小版（ミップマップ）を自前で作る。縮めると形（B）が薄まり、閾値 0.5 で切ると遠くの木がまばらになるので、
  // 段ごとに「0.5 を超える面積」が元の絵と同じになるよう形の値に倍率を掛ける。色は形の重みで平均（縁が黒ずまない）
  function leafTex(im) {
    const cv = document.createElement('canvas'); cv.width = im.width; cv.height = im.height;
    const g = cv.getContext('2d'); g.drawImage(im, 0, 0);
    let w = im.width, h = im.height, d = g.getImageData(0, 0, w, h).data;
    const cover = (a, s) => { let n = 0; for (let i = 2; i < a.length; i += 4) if (a[i] * s >= 128) n++; return n / (a.length / 4); };
    const base = cover(d, 1), mips = [{ data: new Uint8Array(d), width: w, height: h }], scales = [];
    while (w > 1 && h > 1) {
      const nw = w >> 1, nh = h >> 1, o = new Uint8Array(nw * nh * 4);
      for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
        let r = 0, gg = 0, b = 0, wt = 0;
        for (let k = 0; k < 4; k++) {
          const i = ((y * 2 + (k >> 1)) * w + x * 2 + (k & 1)) * 4, a = d[i + 2] / 255 + 0.02;
          r += d[i] * a; gg += d[i + 1] * a; b += d[i + 2]; wt += a;
        }
        const j = (y * nw + x) * 4; o[j] = r / wt; o[j + 1] = gg / wt; o[j + 2] = b / 4; o[j + 3] = 255;
      }
      let lo = 1, hi = 4;
      for (let it = 0; it < 14; it++) { const m = (lo + hi) / 2; if (cover(o, m) < base) lo = m; else hi = m; }
      const sc = (lo + hi) / 2; scales.push(+sc.toFixed(2));
      for (let i = 2; i < o.length; i += 4) o[i] = Math.min(255, Math.round(o[i] * sc));
      mips.push({ data: o, width: nw, height: nh }); d = o; w = nw; h = nh;
    }
    status.stats.leafMipScale = scales.slice(0, 6);
    const t = new THREE.DataTexture(mips[0].data, mips[0].width, mips[0].height, THREE.RGBAFormat);
    t.mipmaps = mips; t.generateMipmaps = false; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
    return t;
  }

  // ---- 材質（scenery.js の COMMON の陰影・霧・影をそのまま使う。色は「書いた値をそのまま画面に出す」作りに合わせ、画像はデータとして読む）----
  const VS = [
    'attribute vec4 aVC; varying vec3 vW, vN; varying vec4 vVC; varying vec2 vUv;',
    'void main() {',
    '  vec4 w = modelMatrix * vec4(position, 1.0);',
    '#ifdef LEAF',
    // 風: 高い所ほど大きく幹ごと揺れ、房の外側の葉は細かく震える（揺れは見た目だけ。影の地図は止まった形）
    '  float sc = length(modelMatrix[0].xyz), ph = modelMatrix[3].x * 0.031 + modelMatrix[3].z * 0.027, hh = max(0.0, position.y - 3.0);',
    '  w.xz += uWind * (sin(uTime * 1.3 + ph) * 0.6 + 0.5) * hh * hh * 0.003 * sc;',
    '  w.xyz += vec3(0.05, 0.03, 0.05) * sin(uTime * 3.7 + aVC.g * 40.0 + ph * 5.0 + position.x * 0.7) * aVC.b * sc;',
    '#endif',
    '  vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); vVC = aVC; vUv = uv;',
    '  gl_Position = projectionMatrix * viewMatrix * w;',
    '}'].join('\n');
  // 岩: 3 方向から貼る岩肌（2 つの大きさを重ねて繰り返しを隠す）。頂点色 R＝くぼみの暗さ G＝苔 B＝土の汚れ
  const ROCK_FS = [
    'uniform sampler2D uRockTex; uniform vec3 uRockA, uRockB; varying vec3 vW, vN; varying vec4 vVC; varying vec2 vUv;',
    'vec3 tri(vec3 p, vec3 w, float s) { return texture2D(uRockTex, p.zy * s).rgb * w.x + texture2D(uRockTex, p.xz * s).rgb * w.y + texture2D(uRockTex, p.xy * s).rgb * w.z; }',
    'void main() {',
    '  vec3 N = normalize(vN); vec3 V = normalize(uCamPos - vW);',
    '  vec3 w = pow(abs(N), vec3(4.0)); w /= dot(w, vec3(1.0));',
    // 割れ目の模様は 1 回目に「ひびの入った漆喰」に見えたので、大きく（6→10m 周期）・薄く。色の幅は大きなまだらと雨の筋で出す
    '  vec3 t = tri(vW, w, 1.0 / 10.0), t2 = tri(vW + 17.3, w, 1.0 / 31.0);',
    '  float lum = t.r * 0.55 + t2.r * 0.45;',
    '  float streak = texture2D(uNoise, vec2((vW.x + vW.z) * 0.07, vW.y * 0.004)).g;',
    '  vec3 rc = mix(uRockB, uRockA, smoothstep(0.2, 0.8, t2.b * 0.5 + vVC.r * 0.5)) * (0.62 + 0.45 * lum) * (0.86 + 0.24 * streak);',
    '  rc *= mix(vec3(0.93, 0.96, 1.04), vec3(1.04, 1.01, 0.95), N.y * 0.5 + 0.5);', // 上向きは乾いた暖かい色、下向きは冷たい色
    '  rc *= mix(1.0, 0.74, vVC.a); rc *= mix(vec3(1.0), vec3(0.9, 0.95, 1.08), vVC.a);', // 下ほど暗く青く（頂点色 A＝上からの深さ）
    '  float dn = texture2D(uNoise, vec2((vW.x + vW.z) / 3.0, vW.y / 25.0)).g;',
    '  rc = mix(rc, uDirtCol * (0.55 + 0.4 * lum), clamp(vVC.b * (0.5 + 0.9 * dn), 0.0, 1.0) * 0.85);', // 上の縁から垂れる土
    '  float e = texture2D(uNoise, vW.xz / 5.0 + vW.y / 40.0).g;',
    '  float moss = smoothstep(0.45, 0.8, vVC.g + (e - 0.5) * 0.5) * smoothstep(0.25, 0.75, N.y);',
    '  rc = mix(rc, meadow(vW.xz) * 0.7 * (0.85 + 0.3 * t.r), moss * 0.9);',
    '  float ao = mix(0.3, 1.0, vVC.r) * (1.0 - 0.2 * t.g);',
    '  rc *= mix(0.62, 1.0, ao);', // くぼみは日なたでも暗く（空の光だけに掛けると昼の光で消えた）
    '  gl_FragColor = vec4(fogged(toonAO(rc, N, V, sunShade(vW), vW.y, ao), vW), 1.0);',
    '}'].join('\n');
  // 草と土の層: 上は草原と同じ色（上に草の葉が生える）、縁から下は土と根の筋
  const TURF_FS = [
    'varying vec3 vW, vN; varying vec4 vVC; varying vec2 vUv;',
    'void main() {',
    '  vec3 N = normalize(vN); vec3 V = normalize(uCamPos - vW);',
    // 草は上面から縁の丸みまで。縁から下へは縦の筋でぎざぎざに垂れる（1 回目は茶色の帯が太く均一で、蓋に見えた）
    '  float e = texture2D(uNoise, vW.xz / 4.0).g, drip = texture2D(uNoise, vec2((vW.x + vW.z) / 2.2, 0.37)).b;',
    '  float grass = smoothstep(0.35, 0.55, vVC.g + (e - 0.5) * 0.25 + (drip - 0.5) * 0.9 * (1.0 - vVC.g));',
    '  vec3 gc = meadow(vW.xz) * 0.82 * mix(0.8, 1.0, smoothstep(30.0, 90.0, distance(vW, uCamPos)));',
    '  vec3 d = texture2D(uDirtTex, vec2(vW.x + vW.z, vW.y * 2.5) / 2.6).rgb;',
    '  vec3 dc = uDirtCol * (0.5 + 0.55 * d.r);',
    '  float root = smoothstep(0.55, 0.8, texture2D(uNoise, vec2((vW.x - vW.z) / 1.7, vW.y / 9.0)).b);',
    '  dc = mix(dc, dc * 0.5, root * 0.6);',
    '  vec3 c = mix(dc, gc, grass);',
    '  gl_FragColor = vec4(fogged(toonAO(c, N, V, sunShade(vW), vW.y, mix(0.35, 1.0, vVC.r)), vW), 1.0);',
    '}'].join('\n');
  // 幹と枝: 縦に流れる樹皮の筋（3 方向から貼る）。頂点色 R＝くぼみの暗さ G＝苔
  const TRUNK_FS = [
    'uniform sampler2D uBarkTex; uniform vec3 uBark; varying vec3 vW, vN; varying vec4 vVC; varying vec2 vUv;',
    'void main() {',
    '  vec3 N = normalize(vN), V = normalize(uCamPos - vW);',
    '  vec3 w = pow(abs(N), vec3(3.0)); w /= dot(w, vec3(1.0));',
    '  vec3 b = texture2D(uBarkTex, vec2(vW.z, vW.y * 0.35) / 1.1).rgb * w.x + texture2D(uBarkTex, vW.xz / 1.1).rgb * w.y + texture2D(uBarkTex, vec2(vW.x, vW.y * 0.35) / 1.1).rgb * w.z;',
    '  vec3 alb = uBark * (0.55 + 0.6 * b.r);',
    '  alb = mix(alb, meadow(vW.xz) * 0.6, smoothstep(0.35, 0.7, vVC.g * (0.6 + 0.8 * b.b)) * 0.7);',
    '  gl_FragColor = vec4(fogged(toonAO(alb, N, V, sunShade(vW), vW.y, mix(0.35, 1.0, vVC.r) * (1.0 - 0.4 * b.g)), vW), 1.0);',
    '}'].join('\n');
  // 葉: 形（B）を画面の 1 画素の幅で鋭くして、MSAA の被覆（alpha to coverage）で縁をなめらかに（板の縁のちらつきを抑える）。
  // 法線は Blender で「房の中心から外＋樹冠の中心から外」に揃えてあるので、板の向きではなく房と樹冠の丸みで光る。影の地図で樹冠の中も暗くなる
  const LEAF_FS = [
    'uniform sampler2D uLeafTex; uniform vec3 uLeafA, uLeafB; uniform float uA2C; varying vec3 vW, vN; varying vec4 vVC; varying vec2 vUv;',
    'void main() {',
    '  vec4 t = texture2D(uLeafTex, vUv);',
    // 真横から見た板は細い線（すじ）に見えたので、板の面（画面の微分で出す本当の向き）がカメラと成す角が浅いほど形を細らせて消す
    '  vec3 Nf = normalize(cross(dFdx(vW), dFdy(vW)));',
    '  float edge = abs(dot(Nf, normalize(uCamPos - vW)));',
    '  t.b *= smoothstep(0.06, 0.32, edge);',
    '  float a = (t.b - 0.5) / max(fwidth(t.b), 0.0001) + 0.5;',
    '  if (uA2C < 0.5) { if (t.b < 0.5) discard; a = 1.0; } else if (a < 0.02) discard;',
    '  vec3 N = normalize(vN), V = normalize(uCamPos - vW);',
    '  vec3 alb = mix(uLeafA, uLeafB, vVC.g) * (0.6 + 0.52 * t.r) * mix(1.06, 0.9, t.g);',
    '  float sh = sunShade(vW + uSunDir * 0.35);',
    '  vec3 c = toonAO(alb, N, V, sh, vW.y, vVC.r);',
    '  c += alb * uSunCol * pow(max(dot(-V, uSunDir), 0.0), 4.0) * 0.55 * sh * vVC.r;', // 逆光で透ける
    '  gl_FragColor = vec4(fogged(c, vW), clamp(a, 0.0, 1.0));',
    '}'].join('\n');
  // 影の地図に書く深さ（葉は形で切り抜く）
  const DEPTH_VS = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0); }';
  const DEPTH_FS = [
    'uniform sampler2D uLeafTex; uniform float uLeaf; varying vec2 vUv;',
    'vec4 pPack(float v) { vec4 r = vec4(fract(v * vec3(16777216.0, 65536.0, 256.0)), v); r.yzw -= r.xyz * (1.0 / 256.0); return r * (256.0 / 255.0); }',
    'void main() { if (uLeaf > 0.5 && texture2D(uLeafTex, vUv).b < 0.5) discard; gl_FragColor = pPack(gl_FragCoord.z); }'].join('\n');

  function materials(A, T, renderer) {
    const C = (h) => new THREE.Color(h);
    A.U.uDirtTex.value = T.dirt; A.U.uDirtCol.value.set(P.dirt);
    const isWebGL2 = renderer.capabilities.isWebGL2;
    return {
      rock: A.mat({ uRockTex: { value: T.rock }, uRockA: { value: C(P.rock[0]) }, uRockB: { value: C(P.rock[1]) } }, VS, ROCK_FS),
      turf: A.mat({}, VS, TURF_FS),
      trunk: A.mat({ uBarkTex: { value: T.bark }, uBark: { value: C(P.bark) } }, VS, TRUNK_FS),
      leaves: (function () {
        const m = A.mat({ uLeafTex: { value: T.leaf }, uLeafA: { value: C(P.leaf[0]) }, uLeafB: { value: C(P.leaf[1]) }, uA2C: { value: isWebGL2 ? 1 : 0 } },
          '#define LEAF\n' + VS, LEAF_FS, { side: THREE.DoubleSide, extensions: { derivatives: true } });
        m.alphaToCoverage = isWebGL2; // 後処理の描き先が MSAA のとき（WebGL2）だけ効く
        return m;
      })(),
      depth: new THREE.ShaderMaterial({ uniforms: { uLeafTex: { value: T.leaf }, uLeaf: { value: 0 } }, vertexShader: DEPTH_VS, fragmentShader: DEPTH_FS, side: THREE.DoubleSide }),
      depthLeaf: new THREE.ShaderMaterial({ uniforms: { uLeafTex: { value: T.leaf }, uLeaf: { value: 1 } }, vertexShader: DEPTH_VS, fragmentShader: DEPTH_FS, side: THREE.DoubleSide }),
    };
  }

  // GLB の中身を置く（同じ形は共有）。頂点色は aVC という名前に移す（three の vertexColors の決まりに乗らないように）
  function instance(gltf, pos, yaw, scale, M, scene) {
    const root = gltf.scene.clone(true), meshes = [];
    root.traverse((o) => {
      if (!o.isMesh) return;
      const g = o.geometry;
      if (g.attributes.color && !g.attributes.aVC) g.setAttribute('aVC', g.attributes.color);
      if (!g.attributes.aVC) g.setAttribute('aVC', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 4).fill(1), 4));
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      const kind = o.name.replace(/[._]\d+$/, '');
      o.material = M[kind] || M.rock; o.userData.kind = kind;
      meshes.push(o);
    });
    root.position.set(pos[0], pos[1], pos[2]); root.rotation.y = yaw; root.scale.setScalar(scale);
    scene.add(root); root.updateMatrixWorld(true);
    return { root, meshes };
  }

  // 頂点（ワールド座標）
  function worldVerts(mesh) {
    const p = mesh.geometry.attributes.position, m = mesh.matrixWorld, v = new THREE.Vector3(), out = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(m); out[i * 3] = v.x; out[i * 3 + 1] = v.y; out[i * 3 + 2] = v.z; }
    return out;
  }
  function maxEdge(mesh) {
    const v = worldVerts(mesh), ix = mesh.geometry.index.array; let mx = 0;
    const d = (a, b) => Math.hypot(v[a * 3] - v[b * 3], v[a * 3 + 1] - v[b * 3 + 1], v[a * 3 + 2] - v[b * 3 + 2]);
    for (let t = 0; t < ix.length; t += 3) mx = Math.max(mx, d(ix[t], ix[t + 1]), d(ix[t + 1], ix[t + 2]), d(ix[t + 2], ix[t]));
    return mx;
  }
  // 当たり判定の箱: 高さ band ごとに分け、その段（上下に band の半分ずつ広げた範囲）の頂点を囲む。
  // 三角形は頂点の内側にあるので、段の境をまたぐ三角形も含め見た目はかならず箱の内側（11-20c と同じ考え方）
  // 高さだけで分けると、くさび形・縦の柱・尖りのある岩では箱と岩の面の隙間が大きかった（ワイヤーが宙に刺さる。中央値 3.3m・90% 点 9.8m）
  // → 横も cell m の升目で分ける。升目ごとの箱は「升目の中の頂点から margin 以内の頂点」を囲むので、升目の境をまたぐ三角形も
  // （三角形の大きさが margin 以下なら）どれかの箱の内側に入る
  function boxesOf(meshes, band, cell, margin) {
    const vs = meshes.map(worldVerts);
    let y0 = Infinity, y1 = -Infinity, x0 = Infinity, z0 = Infinity;
    for (const a of vs) for (let i = 0; i < a.length; i += 3) { x0 = Math.min(x0, a[i]); y0 = Math.min(y0, a[i + 1]); y1 = Math.max(y1, a[i + 1]); z0 = Math.min(z0, a[i + 2]); }
    const out = [];
    for (let lo = y0; lo < y1 - 1e-6; lo += band) {
      const hi = Math.min(y1, lo + band), cells = new Map();
      for (const a of vs) for (let i = 0; i < a.length; i += 3) {
        const y = a[i + 1];
        if (y < lo - margin || y > hi + margin) continue;
        // この頂点を、margin 以内に入る升目すべてに入れる
        const cx0 = Math.floor((a[i] - margin - x0) / cell), cx1 = Math.floor((a[i] + margin - x0) / cell);
        const cz0 = Math.floor((a[i + 2] - margin - z0) / cell), cz1 = Math.floor((a[i + 2] + margin - z0) / cell);
        const own = Math.floor((a[i] - x0) / cell) + ',' + Math.floor((a[i + 2] - z0) / cell);
        for (let cx = cx0; cx <= cx1; cx++) for (let cz = cz0; cz <= cz1; cz++) {
          const k = cx + ',' + cz;
          let bb = cells.get(k);
          if (!bb) { bb = [Infinity, lo, Infinity, -Infinity, hi, -Infinity, 0]; cells.set(k, bb); }
          bb[0] = Math.min(bb[0], a[i]); bb[2] = Math.min(bb[2], a[i + 2]); bb[3] = Math.max(bb[3], a[i]); bb[5] = Math.max(bb[5], a[i + 2]);
          if (k === own && y >= lo && y <= hi) bb[6] = 1; // 升目の中（この段）に頂点がある
        }
      }
      for (const bb of cells.values()) if (bb[6]) out.push(bb.slice(0, 6));
    }
    return out;
  }

  // 太陽の影の地図（区画の浮島・岩・木だけ。動かないので最初に 1 回だけ描く）
  function shadowMap(A, M, renderer, meshes) {
    const S = P.shadow, rt = new THREE.WebGLRenderTarget(S.res, S.res, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    const half = S.size / 2, sun = A.U.uSunDir.value, ctr = new THREE.Vector3(P.area[0], 18, P.area[1]);
    const cam = new THREE.OrthographicCamera(-half, half, half, -half, 1, 520);
    cam.position.copy(ctr).addScaledVector(sun, 260); cam.lookAt(ctr); cam.updateMatrixWorld(true);
    const sc = new THREE.Scene();
    for (const m of meshes) {
      const c = new THREE.Mesh(m.geometry, m.userData.kind === 'leaves' ? M.depthLeaf : M.depth);
      c.matrixAutoUpdate = false; c.matrix.copy(m.matrixWorld); sc.add(c);
    }
    const prevColor = renderer.getClearColor(new THREE.Color()), prevAlpha = renderer.getClearAlpha();
    renderer.setClearColor(0xffffff, 1); renderer.setRenderTarget(rt); renderer.clear(); renderer.render(sc, cam);
    renderer.setRenderTarget(null); renderer.setClearColor(prevColor, prevAlpha);
    A.U.uPShadow.value = rt.texture; A.U.uPShadowM.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    A.U.uPShadowTexel.value.set(1 / S.res, 1 / S.res); A.U.uPShadowOn.value = 1;
  }

  // 接地の暗さと土の分布（上から見た格子に、地面の近くの三角形と樹冠を塗ってぼかす）
  function aoMap(A, meshes) {
    const N = P.ao.res, size = P.ao.size, x0 = P.area[0] - size / 2, z0 = P.area[1] - size / 2, cell = size / N;
    const low = new Float32Array(N * N), high = new Float32Array(N * N);
    const tri = (arr, ax, az, bx, bz, cx, cz, w) => {
      const minx = Math.max(0, Math.floor((Math.min(ax, bx, cx) - x0) / cell)), maxx = Math.min(N - 1, Math.floor((Math.max(ax, bx, cx) - x0) / cell));
      const minz = Math.max(0, Math.floor((Math.min(az, bz, cz) - z0) / cell)), maxz = Math.min(N - 1, Math.floor((Math.max(az, bz, cz) - z0) / cell));
      const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(d) < 1e-9) return;
      for (let j = minz; j <= maxz; j++) for (let i = minx; i <= maxx; i++) {
        const px = x0 + (i + 0.5) * cell, pz = z0 + (j + 0.5) * cell;
        const l1 = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / d, l2 = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / d;
        if (l1 < -0.02 || l2 < -0.02 || l1 + l2 > 1.02) continue;
        const k = j * N + i; if (arr[k] < w) arr[k] = w;
      }
    };
    for (const m of meshes) {
      const v = worldVerts(m), idx = m.geometry.index ? m.geometry.index.array : null, n = idx ? idx.length : v.length / 3;
      const leaf = m.userData.kind === 'leaves';
      for (let t = 0; t < n; t += 3) {
        const a = (idx ? idx[t] : t) * 3, b = (idx ? idx[t + 1] : t + 1) * 3, c = (idx ? idx[t + 2] : t + 2) * 3;
        const y = Math.min(v[a + 1], v[b + 1], v[c + 1]);
        if (!leaf && y < 1.2) tri(low, v[a], v[a + 2], v[b], v[b + 2], v[c], v[c + 2], 1 - Math.max(0, y) / 1.2);      // 根元・岩の際
        else if (y < 30) tri(high, v[a], v[a + 2], v[b], v[b + 2], v[c], v[c + 2], (leaf ? 0.75 : 0.5) * Math.exp(-y / 14)); // 樹冠・低い岩の下
      }
    }
    const blur = (src, r) => { // 横・縦の箱ぼかしを 2 回（ほぼガウス）
      let a = src.slice(), b = new Float32Array(N * N);
      for (let pass = 0; pass < 2; pass++) {
        for (let j = 0; j < N; j++) { let s = 0; for (let i = -r; i <= r; i++) s += a[j * N + Math.min(N - 1, Math.max(0, i))];
          for (let i = 0; i < N; i++) { b[j * N + i] = s / (2 * r + 1); s += a[j * N + Math.min(N - 1, i + r + 1)] - a[j * N + Math.max(0, i - r)]; } }
        for (let i = 0; i < N; i++) { let s = 0; for (let j = -r; j <= r; j++) s += b[Math.min(N - 1, Math.max(0, j)) * N + i];
          for (let j = 0; j < N; j++) { a[j * N + i] = s / (2 * r + 1); s += b[Math.min(N - 1, j + r + 1) * N + i] - b[Math.max(0, j - r) * N + i]; } }
      }
      return a;
    };
    const near = blur(low, Math.round(0.5 / cell)), wide = blur(low, Math.round(1.4 / cell)), can = blur(high, Math.round(2.5 / cell));
    const data = new Uint8Array(N * N * 4);
    for (let k = 0; k < N * N; k++) {
      const ao = Math.min(1, near[k] * 0.55 + wide[k] * 0.5 + can[k] * 0.6);
      const base = Math.min(1, Math.max(low[k], wide[k] * 1.7));
      data[k * 4] = ao * 255; data[k * 4 + 1] = base * 255; data[k * 4 + 3] = 255;
    }
    const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
    A.U.uPAO.value = t; A.U.uPAOBox.value.set(x0, z0, size, 0);
  }

  // 浮島の上面（上の草の置き場）: 輪郭を角度ごとの半径に直し、高さは草の層の面を引く
  function islandTop(A, isl, meta) {
    const yaw = P.island.yaw, ca = Math.cos(yaw), sa = Math.sin(yaw), p = P.island.pos;
    const pts = meta.island.outline.map((q) => [p[0] + q[0] * ca + q[1] * sa, p[2] - q[0] * sa + q[1] * ca]); // three の rotation.y と同じ回し方
    const cx = pts.reduce((s, q) => s + q[0], 0) / pts.length, cz = pts.reduce((s, q) => s + q[1], 0) / pts.length;
    const NR = 48, rad = new Float32Array(NR);
    for (let j = 0; j < NR; j++) {
      const a = j / NR * Math.PI * 2, dx = Math.cos(a), dz = Math.sin(a);
      let best = 0;
      for (let i = 0; i < pts.length; i++) { // 中心からの半直線と輪郭の辺の交点
        const q0 = pts[i], q1 = pts[(i + 1) % pts.length], ex = q1[0] - q0[0], ez = q1[1] - q0[1];
        const den = dx * ez - dz * ex; if (Math.abs(den) < 1e-9) continue;
        const t = ((q0[0] - cx) * ez - (q0[1] - cz) * ex) / den, u = ((q0[0] - cx) * dz - (q0[1] - cz) * dx) / den;
        if (t > 0 && u >= 0 && u <= 1) best = Math.max(best, t);
      }
      rad[j] = best;
    }
    const mx = Math.max(...rad), out = Array.from(rad, (r) => r / mx);
    // 高さ: 草の層の上面を 40×40 の格子で下向きに引いておく
    const turf = isl.meshes.find((m) => m.userData.kind === 'turf'), ray = new THREE.Raycaster(), G = 40, hs = new Float32Array(G * G);
    const topY = p[1] + meta.island.topY;
    for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
      const x = cx - mx + (i + 0.5) / G * 2 * mx, z = cz - mx + (j + 0.5) / G * 2 * mx;
      ray.set(new THREE.Vector3(x, topY + 20, z), new THREE.Vector3(0, -1, 0));
      const hit = ray.intersectObject(turf, false)[0];
      hs[j * G + i] = hit ? hit.point.y - 0.05 : topY;
    }
    const hAt = (x, z) => {
      const u = Math.min(G - 1.001, Math.max(0, (x - cx + mx) / (2 * mx) * G - 0.5)), v = Math.min(G - 1.001, Math.max(0, (z - cz + mx) / (2 * mx) * G - 0.5));
      const i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
      const h00 = hs[j * G + i], h10 = hs[j * G + i + 1], h01 = hs[(j + 1) * G + i], h11 = hs[(j + 1) * G + i + 1];
      return (h00 * (1 - fu) + h10 * fu) * (1 - fv) + (h01 * (1 - fu) + h11 * fu) * fv;
    };
    A.addTop({ cx, cz, y: topY, rx: mx * 0.97, rz: mx * 0.97, rot: 0, out, nr: NR, hAt });
  }

  // ---- 置く（game.js の buildWorld が、乱数の地形を置き終えて art.finish() の前に呼ぶ）----
  function place(ctx) {
    if (!on) return;
    if (status.mode === 'old' || !assets) placeOld(ctx); else placeNew(ctx);
  }
  // 変更前: 今の作り方で同じ場所・同じ大きさ（浮島 幅 34m・奥行き 26m、岩塊、木は同じ位置・同じ高さ）
  function placeOld(ctx) {
    const A = ctx.art.plotApi, I = P.island, O = P.outcrop, TH = 14.5 / A.TR.size; // 新しい木の高さ 14.5m に合わせる
    ctx.addRock('island', I.pos[0], I.pos[1] + 0.6 - 2, I.pos[2], 34, 4, 26);
    ctx.addRock('boulder', O.pos[0], 1.0, O.pos[2], 8.5 * O.scale, 5.5 * O.scale, 6.5 * O.scale);
    for (const t of P.trees) A.addTree(t[0], 0, t[1], t[2] * TH, false);
    const ca = Math.cos(I.yaw), sa = Math.sin(I.yaw), local = [[-5.5, -2.0], [6.0, 3.5]];
    local.forEach((q, i) => A.addTree(I.pos[0] + q[0] * ca + q[1] * sa, I.pos[1] + 0.6 - 0.3, I.pos[2] - q[0] * sa + q[1] * ca, P.islandTrees[i] * TH, false));
    status.stats.placed = 'old';
  }
  function placeNew(ctx) {
    const A = ctx.art.plotApi, R = ctx.renderer, M0 = assets.meta, scene = ctx.scene;
    const aniso = Math.min(8, R.capabilities.getMaxAnisotropy());
    const T = { rock: tex(assets.img.rock, aniso), dirt: tex(assets.img.dirt, aniso), bark: tex(assets.img.bark, aniso), leaf: leafTex(assets.img.leaf) };
    const M = materials(A, T, R), all = [];
    const I = P.island, O = P.outcrop;
    const isl = instance(assets.rock, I.pos, I.yaw, 1, M, scene); all.push(...isl.meshes);
    const oc = instance(assets.outcrop, O.pos, O.yaw, O.scale, M, scene); all.push(...oc.meshes);
    const trees = [];
    for (const t of P.trees) trees.push(instance(assets.tree, [t[0], 0, t[1]], t[3], t[2], M, scene));
    const ca = Math.cos(I.yaw), sa = Math.sin(I.yaw);
    M0.island.trees.forEach((q, i) => trees.push(instance(assets.tree, [I.pos[0] + q[0] * ca + q[2] * sa, I.pos[1] + q[1] - 0.25, I.pos[2] - q[0] * sa + q[2] * ca], 1.3 + i * 2.1, P.islandTrees[i], M, scene)));
    trees.forEach((t) => all.push(...t.meshes));
    // 当たり判定の箱（木は今と同じく見た目だけ）
    let nb = 0;
    // 重なり（margin）はメッシュごとのいちばん長い辺（それより大きい三角形が升目の境をまたぐと、箱の外にはみ出すため）
    const parts = isl.meshes.map((m) => boxesOf([m], P.boxBand, P.boxCell, maxEdge(m) + 0.05)).concat(oc.meshes.map((m) => boxesOf([m], 1.5, 4, maxEdge(m) + 0.05)));
    for (const b of [].concat(...parts)) { ctx.pushBox(b); nb++; }
    islandTop(A, isl, M0);
    shadowMap(A, M, R, all);
    aoMap(A, all);
    A.U.uPlotOn.value = 1; A.U.uPlotArea.value.set(P.area[0], P.area[1], P.area[2], 0);
    status.stats.placed = 'new';
    status.stats.boxes = nb;
    status.stats.tris = all.reduce((s, m) => s + (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3, 0);
    status.stats.drawCalls = all.length;
    status.meshes = all;
    status.rockMeshes = isl.meshes.concat(oc.meshes);
  }

  // ワイヤーの刺す点を見た目の岩へ寄せる: 箱に当たった点（距離 boxDist）から先 25m 以内で、同じ光線が区画の岩・草の層に当たればその点。
  // 当たらなければ（箱の角の空いた所を通った）箱の点のまま
  const snapRay = new THREE.Raycaster();
  function snap(origin, dir, boxDist, point) {
    if (!status.rockMeshes) return point;
    snapRay.set(origin, dir); snapRay.near = Math.max(0, boxDist - 0.05); snapRay.far = boxDist + 25;
    const h = snapRay.intersectObjects(status.rockMeshes, false)[0];
    status.stats.snaps = (status.stats.snaps || 0) + 1;
    return h ? h.point.clone() : point;
  }

  return { boot, place, blocks, snap, status, get on() { return on; }, get mode() { return status.mode; } };
})();
