// 空中機動シューター 試作。three.js (r128, グローバル THREE) / CFG / Logic を使う。
// 節: 0 初期化 / 1 入力 / 2 ワールド / 3 プレイヤー / 4 武器 / 5 敵 / 6 弾 / 7 結晶 / 8 ステージ / 9 演出 / 10 HUD / 11 ループ
(function () {
  'use strict';
  const C = window.CFG, L = window.Logic;
  const V3 = THREE.Vector3;
  const arr = (v) => [v.x, v.y, v.z];
  const params = new URLSearchParams(location.search);
  const stats = { shots: 0, kills: 0, dashes: 0, warps: 0, nearMiss: 0, hits: 0, crystals: 0 };

  // ---------- 0 初期化 ----------
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(params.get('q') === 'low' ? 1 : Math.min(2, window.devicePixelRatio)); // ?q=low は画素の倍率 1（11-20b）
  renderer.setSize(innerWidth, innerHeight);
  document.getElementById('app').appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  // 描画距離 2500→8000m（11-20b。遠景の山と雲海の地平まで見せる）
  const camera = new THREE.PerspectiveCamera(C.camera.fov, innerWidth / innerHeight, 0.1, 8000);
  camera.rotation.order = 'YXZ';
  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });
  // 画づくり（空・雲・雲海・草原・浮遊岩・遠景・霧）は src/scenery.js（11-20b）。霧と背景の色もそちらで毎フレーム決める
  const art = Scenery.create(scene, camera, C);
  scene.add(new THREE.HemisphereLight(0xc4d8f0, 0x5d6e44, 0.75));
  const sun = new THREE.DirectionalLight(0xfff0d8, 0.85); sun.position.copy(art.sun).multiplyScalar(200); scene.add(sun);

  // ---------- 1 入力 ----------
  const keys = {}, pressed = {};
  let mouseLeft = false, wireHeld = false, wireWasHeld = false, locked = false, started = false;
  addEventListener('keydown', (e) => {
    if (!keys[e.code]) pressed[e.code] = true;
    keys[e.code] = true;
    if (e.code === 'Space' || e.code === 'Tab') e.preventDefault();
  });
  addEventListener('keyup', (e) => { keys[e.code] = false; });
  const canvas = renderer.domElement;
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('mousedown', (e) => {
    Sfx.init(); // 音はユーザー操作の中でしか始められない
    if (ui.open) return;
    if (!locked) {
      if (!started && e.target.closest && e.target.closest('.pick')) return; // 開始画面の装備選択の枠の中では開始しない
      lockPointer(); return;
    }
    if (e.button === 0) mouseLeft = true;
    if (e.button === 2) wireHeld = true;
  });
  // マウスを画面に固定する。生の動き（unadjustedMovement）を頼み、使えなければ普通に固定する（11-29）
  function lockPointer() {
    const plain = () => { try { const q = canvas.requestPointerLock(); if (q && q.catch) q.catch(() => {}); } catch (e) { /* 固定できなくても続ける */ } };
    if (!C.camera.rawMouse) return plain();
    let p = null;
    try { p = canvas.requestPointerLock({ unadjustedMovement: true }); } catch (e) { return plain(); }
    if (p && p.catch) p.catch(() => plain());
  }
  const look = { skip: 0, last: 0, lastT: 0, dropped: 0 }; // マウスの飛び値を捨てる係の状態（L.mouseLookAccept）
  document.addEventListener('mouseup', (e) => { if (e.button === 0) mouseLeft = false; if (e.button === 2) wireHeld = false; });
  document.addEventListener('pointerlockchange', () => {
    locked = document.pointerLockElement === canvas;
    if (locked) { started = true; look.skip = C.camera.mouseSpike.skip; look.last = 0; } // 固定した直後の 1 回は、固定前の位置からの差が混じるので捨てる
    if (!locked) { mouseLeft = false; wireHeld = false; }
    hud.pause.style.display = (!locked && started && !ui.open) ? 'flex' : 'none';
    hud.start.style.display = (started || ui.open) ? 'none' : 'flex';
  });
  document.addEventListener('mousemove', (e) => {
    if (!locked) return;
    if (!L.mouseLookAccept(e.movementX, e.movementY, performance.now(), look, C.camera.mouseSpike)) return; // 飛び値は捨てる（11-29）
    const sens = C.camera.sensitivity * (1 - weapon.zoom() * (1 - C.weapons.rifle.zoomSens));
    player.yaw -= e.movementX * sens;
    player.pitch -= e.movementY * sens;
    player.pitch = Math.max(-1.45, Math.min(1.45, player.pitch));
  });
  const consume = (code) => { const p = pressed[code]; pressed[code] = false; return p; };

  // ---------- 2 ワールド ----------
  // 当たり判定の箱 { mesh: { position＝箱の中心 }, box: THREE.Box3 }。見た目は scenery.js の浮遊岩（全部で 1 つのメッシュ）で、箱は岩の外側を囲む（11-20b）
  const boxes = [];
  (function buildWorld() {
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    // 地形は 2 種類: 'float'（浮遊岩の空間）か 'forest'（柱の森）。URL の ?world= で切替
    const layout = params.get('world') || C.world.layout;
    if (layout === 'float') buildFloat(); else buildForest();
    // 見本の区画（?plot=1。src/plot.js。11-20e）: 乱数の地形を置き終えたあとに区画の浮島・岩・木を置く
    if (window.Plot) Plot.place({ art, addRock, scene, renderer, pushBox: (b) => { const box = new THREE.Box3(new V3(b[0], b[1], b[2]), new V3(b[3], b[4], b[5])); boxes.push({ mesh: { position: box.getCenter(new V3()) }, box, plot: true }); } });
    art.finish();
    // 浮遊空間: 草原から立つ岩の柱を先に立て、浮島・大きな浮島・岩の壁・岩塊を互いに spacing 以上離して浮かべる
    function buildFloat() {
      const F = C.world.float, placed = [], R = C.world.arenaRadius - 12;
      const P = C.world.spires, cols = [];
      for (let tries = 0; cols.length < P.count && tries < P.count * 40; tries++) {
        const r = P.clearRadius + Math.sqrt(rnd()) * (R - P.clearRadius), a = rnd() * Math.PI * 2, x = Math.cos(a) * r, z = Math.sin(a) * r;
        if (cols.some((q) => Math.hypot(q[0] - x, q[1] - z) < P.spacing)) continue;
        if (window.Plot && Plot.blocks(x, 0, z)) continue; // 見本の区画の中は空ける（?plot=1 のときだけ）
        const w = P.wMin + rnd() * (P.wMax - P.wMin), h = P.hMin + rnd() * (P.hMax - P.hMin);
        cols.push([x, z, w, h]);
        addRock('spire', x, 0, z, w, h, 0);
      }
      const kinds = [];
      for (let i = 0; i < F.bigIslands; i++) kinds.push('big');
      for (let i = 0; i < F.islands; i++) kinds.push('island');
      for (let i = 0; i < F.slabs; i++) kinds.push('slab');
      for (let i = 0; i < F.boulders; i++) kinds.push('boulder');
      for (const kind of kinds) {
        const sp = kind === 'big' ? F.spacing * 2.2 : F.spacing;
        for (let tries = 0; tries < 60; tries++) {
          const r = Math.sqrt(rnd()) * R, a = rnd() * Math.PI * 2;
          const x = Math.cos(a) * r, z = Math.sin(a) * r, y = F.yMin + rnd() * (F.yMax - F.yMin);
          if (Math.hypot(x, z) < F.clearRadius && y < F.clearHeight) continue; // 開始地点の周りは空ける
          if (window.Plot && Plot.blocks(x, y, z)) continue; // 見本の区画の中は空ける（?plot=1 のときだけ）
          if (placed.some((q) => Math.hypot(q[0] - x, q[1] - y, q[2] - z) < Math.max(sp, q[3]))) continue;
          if (cols.some((q) => Math.hypot(q[0] - x, q[1] - z) < q[2] / 2 + sp * 0.6 && y < q[3] + 40)) continue; // 岩の柱にめり込ませない
          placed.push([x, y, z, sp]);
          if (kind === 'big' || kind === 'island') {
            const I = kind === 'big' ? F.bigIsland : F.island, w = I.wMin + rnd() * (I.wMax - I.wMin);
            addRock('island', x, y, z, w, I.tMin + rnd() * (I.tMax - I.tMin), w * (0.6 + rnd() * 0.4));
          } else if (kind === 'slab') {
            const S = F.slab, len = S.wMin + rnd() * (S.wMax - S.wMin), hgt = S.wMin + rnd() * (S.wMax - S.wMin) * 0.7, th = S.tMin + rnd() * (S.tMax - S.tMin);
            if (rnd() < 0.5) addRock('slab', x, y, z, th, hgt, len); else addRock('slab', x, y, z, len, hgt, th);
          } else {
            const s = F.boulder.sMin + rnd() * (F.boulder.sMax - F.boulder.sMin);
            addRock('boulder', x, y, z, s * (0.9 + rnd() * 0.3), s * (0.75 + rnd() * 0.3), s * (0.9 + rnd() * 0.3));
          }
          break;
        }
      }
    }
    function buildForest() {
      // 巨大な柱の森（ワイヤーの支点）。中央は空けて、柱同士は spacing 以上離す
      // 本数はステージの広さに合わせて増やす（半径 200m で count 本。11-20）
      const F = C.world.forest, placed = [], area = (C.world.arenaRadius / 200) ** 2, count = Math.round(F.count * area);
      for (let tries = 0; placed.length < count && tries < count * 40; tries++) {
        const r = F.clearRadius + Math.sqrt(rnd()) * (C.world.arenaRadius - F.clearRadius - 8), a = rnd() * Math.PI * 2;
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        if (placed.some((q) => Math.hypot(q[0] - x, q[1] - z) < F.spacing)) continue;
        placed.push([x, z]);
        addRock('spire', x, 0, z, F.wMin + rnd() * (F.wMax - F.wMin), F.hMin + rnd() * (F.hMax - F.hMin), 0);
      }
      // 浮遊足場
      for (let i = 0; i < Math.round(F.platforms * area); i++) {
        const r = rnd() * (C.world.arenaRadius - 10), a = rnd() * Math.PI * 2, w = 6 + rnd() * 8;
        addRock('island', Math.cos(a) * r, 20 + rnd() * 110, Math.sin(a) * r, w, 2 + rnd() * 2, w * (0.7 + rnd() * 0.3));
      }
    }
    function addRock(kind, x, y, z, w, h, d) {
      for (const b of art.rock(kind, x, y, z, w, h, d, rnd)) {
        const box = new THREE.Box3(new V3(b[0], b[1], b[2]), new V3(b[3], b[4], b[5]));
        boxes.push({ mesh: { position: box.getCenter(new V3()) }, box });
      }
    }
  })();
  // 当たり判定の格子（一辺 BOX_CELL m）。箱が約 1700 あるので、点のある升の箱だけを調べる。boxes の数が変わったら作り直す（検証の grab が一時的に外す）
  const BOX_CELL = 48, BOX_PAD = 4, NO_BOXES = [], boxGrid = { n: -1, map: new Map() };
  const cellKey = (ix, iy, iz) => (ix + 512) * 1048576 + (iy + 512) * 1024 + (iz + 512);
  function boxesNear(p) {
    if (boxGrid.n !== boxes.length) {
      boxGrid.map.clear(); boxGrid.n = boxes.length;
      for (const b of boxes) {
        const mn = b.box.min, mx = b.box.max, c0 = (v) => Math.floor((v - BOX_PAD) / BOX_CELL), c1 = (v) => Math.floor((v + BOX_PAD) / BOX_CELL);
        for (let ix = c0(mn.x); ix <= c1(mx.x); ix++) for (let iy = c0(mn.y); iy <= c1(mx.y); iy++) for (let iz = c0(mn.z); iz <= c1(mx.z); iz++) {
          const k = cellKey(ix, iy, iz); let l = boxGrid.map.get(k);
          if (!l) boxGrid.map.set(k, l = []);
          l.push(b);
        }
      }
    }
    return boxGrid.map.get(cellKey(Math.floor(p.x / BOX_CELL), Math.floor(p.y / BOX_CELL), Math.floor(p.z / BOX_CELL))) || NO_BOXES;
  }
  // margin は BOX_PAD（4m）まで
  function insideAnyBox(p, margin) {
    for (const b of boxesNear(p)) {
      const bx = b.box;
      if (p.x > bx.min.x - margin && p.x < bx.max.x + margin && p.y > bx.min.y - margin && p.y < bx.max.y + margin
        && p.z > bx.min.z - margin && p.z < bx.max.z + margin) return true;
    }
    return false;
  }

  // ---------- 3 プレイヤー ----------
  const player = {
    pos: new V3(0, 20, 30), vel: new V3(), yaw: 0, pitch: 0, hp: C.player.maxHp, maxHp: C.player.maxHp, gasGainMul: 1,
    dash: C.dash.charges, gasT: 0, wire: null, dashInvulnT: 0, dashDir: new V3(), invulnT: 0, onGround: false, airChain: 0,
    fireCd: 0, dead: false, clock: 0, wireOffT: 99, chainReady: false, // clock: ゲーム内の経過秒。wireOffT・chainReady はオーグメント「乗り継ぎ」用
  };
  const playerMesh = new THREE.Group();
  {
    const body = new THREE.Mesh(new THREE.ConeGeometry(0.4, 1.4, 12),
      new THREE.MeshLambertMaterial({ color: 0xaab4c4, emissive: 0x0a0f18 })); // 昼の光で白く飛ばないよう 11-20b に 0xe8f0ff→0xaab4c4
    body.rotation.x = -Math.PI / 2; playerMesh.add(body);
    const edge = new THREE.Mesh(body.geometry, new THREE.MeshBasicMaterial({ color: 0x15171d, side: THREE.BackSide })); edge.scale.setScalar(1.1); body.add(edge); // 縁取り
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.3, 12, 8), new THREE.MeshBasicMaterial({ color: 0x60e0ff }));
    core.position.z = 0.5; playerMesh.add(core);
    const wing = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.06, 0.4), new THREE.MeshLambertMaterial({ color: 0x9fb4e0 }));
    wing.position.z = 0.3; playerMesh.add(wing);
  }
  scene.add(playerMesh);
  const forward = () => new V3(-Math.sin(player.yaw) * Math.cos(player.pitch), Math.sin(player.pitch),
    -Math.cos(player.yaw) * Math.cos(player.pitch));
  const flatForward = () => new V3(-Math.sin(player.yaw), 0, -Math.cos(player.yaw));
  const rightVec = () => new V3(Math.cos(player.yaw), 0, -Math.sin(player.yaw));
  const isInvuln = () => player.invulnT > 0 || player.dashInvulnT > 0;
  // オーグメント（11-20）: 持っているものと、効き目の途中の値。効き目の処理は 10c 節（aug で始まる関数）
  const AUG = C.augments.list;
  const aug = { owned: new Set(), crystalCharges: 0, crystalCd: 0, chainN: 0, lastWall: null, lastWallT: -99,
    has(id) { return this.owned.has(id); } };

  function resetPlayer(keepHp) {
    if (player.wire && player.wire.spentMesh) scene.remove(player.wire.spentMesh);
    Object.assign(player, { hp: keepHp ? player.hp : player.maxHp, dash: C.dash.charges, gasT: 0, wire: null, dashInvulnT: 0, invulnT: 1.5,
      dead: false, yaw: 0, pitch: 0, airChain: 0 });
    player.pos.set(0, 30, 30); player.vel.set(0, 0, 0);
  }
  // 空中ジャンプのガス: 今から k 回先（0 が次）の 1 回ぶん。airChain は着地かワイヤーを刺し続けると 0 に戻る
  const airJumpCost = (k) => L.chainCost(C.player.airJumpGas, player.airChain + k);
  const airJumpsLeft = () => L.jumpsAffordable(player.dash, C.player.airJumpGas, player.airChain);
  // ガスの回復はすべてここを通す（報酬「ガス」の倍率をかける）。時間では戻らない（11-19）
  function addGas(v, src) {
    if (!(v > 0)) return 0;
    const before = player.dash;
    player.dash = Math.min(C.dash.charges, player.dash + v * player.gasGainMul);
    stats.gasGained = (stats.gasGained || 0) + (player.dash - before);
    if (src) stats['gas_' + src] = (stats['gas_' + src] || 0) + (player.dash - before); // 出どころ別（検証用）
    return player.dash - before;
  }
  // スイングの最高速でガスを戻す。ワイヤー 1 本につき 1 回、最高速が高いほど多い（config の gasGain.peak）
  function payPeak(w) {
    if (w.paid) return; w.paid = true;
    const G = C.gasGain;
    if (w.t < G.peakMinHold) return;
    const gain = L.tierValue(w.peak, G.peak);
    if (!gain) return;
    const got = addGas(gain, 'peak');
    stats.peaks = (stats.peaks || 0) + 1;
    hud.popup('最高速 ' + Math.round(w.peak) + 'm/s  ' + (got > 0 ? 'ガス +' + (+got.toFixed(2)) : '（ガス満タン）'));
    fx.burst(player.pos, 0x9fe8ff, 8, 0.4);
  }

  // ワイヤー: { kind: 'surface'|'debris'|'crystal'|'enemy', ref, point: V3, len, follow, spentMesh }
  // 刺し先が何でも動きは同じ（11-17）: 刺した時の距離から巻き取り、minLen で止まって振り子。離すまで外れない。
  // 違うのは、敵に刺すと支点が敵について動くこと（follow）と、結晶は巻き取り切ると回収できることだけ
  const anchorPoint = (w) => w.follow || w.point;
  // 巻き取りが止まる長さ。剣を持って生きている敵に刺したときだけ、剣の届く距離（weapon.orbitMin）まで（11-18 の剣の例外）
  const wireMinLen = (w) => (w.follow && weapon.orbitMin()) || C.wire.minLen;

  function attachWire(t) {
    // 乗り継ぎ: 離してから window 秒以内に刺すと、その瞬間に速度を mul 倍（続けるほど上がる）
    if (aug.has('chain') && player.chainReady && player.wireOffT <= AUG.chain.window) {
      aug.chainN++; player.vel.multiplyScalar(AUG.chain.mul); hud.popup('乗り継ぎ ×' + aug.chainN);
      fx.burst(player.pos, 0x9ff0ff, 10, 0.5); stats.aug_chain = (stats.aug_chain || 0) + 1; stats.aug_chainMax = Math.max(stats.aug_chainMax || 0, aug.chainN);
    } else aug.chainN = 0;
    player.chainReady = false;
    const len = t.point.distanceTo(player.pos);
    player.wire = { kind: t.kind, ref: t.ref, point: t.point.clone(), len, follow: t.kind === 'enemy' ? t.ref.mesh.position : null, spentMesh: null,
      t: 0, peak: 0, paid: false }; // t・peak・paid はスイングの最高速でガスを戻すための記録（payPeak）
    if (t.kind === 'crystal') t.ref.locked = true;
    stats.wires = (stats.wires || 0) + 1; stats['wire_' + t.kind] = (stats['wire_' + t.kind] || 0) + 1;
    fx.burst(t.point, t.kind === 'enemy' ? 0xff8080 : 0x9ff0ff, 10, 0.4); Sfx.wireFire();
  }
  function detachWire() {
    if (!player.wire) return;
    const w = player.wire;
    payPeak(w); // まだ伸びている途中で離したら、離した瞬間までの最高速で数える
    if (w.kind === 'enemy' && w.follow && aug.has('throw') && enemies.includes(w.ref) && w.ref.type !== 'boss') augThrow(w.ref); // 投げ
    player.wireOffT = 0; player.chainReady = true;
    if (w.kind === 'crystal' && !w.spentMesh) w.ref.locked = false;
    if (w.spentMesh) scene.remove(w.spentMesh);
    player.wire = null; Sfx.wireRelease();
  }
  // 結晶を巻き取り切ったら回収する。ワイヤーはそのまま（離すまで振り子が続く）。抜け殻を支点に残し、離したら消す
  function collectCrystal(w) {
    const c = w.ref;
    addGas(C.warp.dashRefill, 'crystal');
    if (aug.has('crystalShot')) aug.crystalCharges += AUG.crystalShot.perCrystal; // 結晶の弾: 次に撃つ回数ぶん追尾弾が付く
    const i = crystals.indexOf(c); if (i >= 0) crystals.splice(i, 1);
    c.mesh.material.opacity = 0.3; c.mesh.scale.setScalar(0.6); w.spentMesh = c.mesh; stats.warps++;
    fx.burst(w.point, 0x60ffff, 24); fx.flash('warp'); Sfx.warpArrive();
  }

  function updatePlayer(dt) {
    const P = C.player, W = C.wire;
    player.invulnT = Math.max(0, player.invulnT - dt);
    player.clock += dt; if (!player.wire) player.wireOffT += dt;
    player.dashInvulnT = Math.max(0, player.dashInvulnT - dt);
    player.gasT = Math.max(0, player.gasT - dt);
    const ix = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0), iz = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0);

    // ワイヤー: 右クリックを押した瞬間に刺し、離したら外す
    if (wireHeld && !wireWasHeld && !player.wire && wireTarget) attachWire(wireTarget);
    if (!wireHeld && player.wire) detachWire();
    wireWasHeld = wireHeld;
    // 刺した敵が倒れたら、ワイヤーは外さず倒れた位置に残す（壁に刺したときと同じく、離すまで外れない）
    if (player.wire && player.wire.follow && !enemies.includes(player.wire.ref)) {
      player.wire.point.copy(player.wire.follow); player.wire.follow = null;
    }

    // ガス噴射（Shift）: 入力方向（無入力なら視線の方向）へ速度を足す。追尾を切り、出始めは無敵
    if (consume('ShiftLeft') || consume('ShiftRight')) {
      const redirect = aug.has('redirect'), cost = redirect ? AUG.redirect.gas : 1; // 切り返し: 速さを保って向きだけ変える
      if (player.dash >= cost - 1e-9) {
        player.dash = Math.max(0, player.dash - cost); player.dashInvulnT = C.dash.invulnTime; player.gasT = 0.15; stats.dashes++;
        const d = L.dashDirection(ix, iz, player.yaw, player.pitch);
        player.dashDir.set(d[0], d[1], d[2]);
        if (redirect) { player.vel.copy(player.dashDir).multiplyScalar(Math.max(player.vel.length(), C.gas.impulse)); stats.aug_redirect = (stats.aug_redirect || 0) + 1; }
        else player.vel.addScaledVector(player.dashDir, C.gas.impulse);
        // ワイヤー中は巻き取りも一気に縮める（弧が鋭くなる）。縮めるのは下の巻き取りで reelBoostTime 秒かけて（11-20d: 一瞬で縮めると自機が支点へ瞬間移動した）
        if (player.wire) player.wire.boostLeft = (player.wire.boostLeft || 0) + C.gas.reelBoost;
        fx.burst(player.pos, 0xffffff, 10); speedFx.onDash(player.dashDir); feel.shock(player.pos, player.dashDir); Sfx.dash(); mech.onDash();
      }
    }

    // 空中移動: 最高速度以下では普通に加減速。超えた勢いは空中ではほとんど削らない（ワイヤーで稼いだ速度を保つ）
    const wish = flatForward().multiplyScalar(iz).add(rightVec().multiplyScalar(ix));
    const hv = new V3(player.vel.x, 0, player.vel.z);
    const prevHs = hv.length();
    const accel = player.wire ? W.airAccel : P.accel;
    if (wish.lengthSq() > 0) hv.addScaledVector(wish.normalize(), accel * dt);
    else if (!player.wire && prevHs <= P.maxSpeed) hv.multiplyScalar(Math.exp(-P.drag * dt));
    const decay = player.onGround ? P.groundExcessDecay : P.airExcessDecay;
    const cap = Math.max(P.maxSpeed, prevHs - decay * dt);
    const hs = hv.length();
    if (hs > cap) hv.multiplyScalar(cap / hs);
    player.vel.x = hv.x; player.vel.z = hv.z;
    player.vel.y -= C.world.gravity * dt;
    const fs = weapon.fallSlow();
    if (fs > 0 && !player.onGround) {
      const F = C.weapons.rifle.upgrades.A1;
      player.vel.y += C.world.gravity * dt * fs * (1 - F.gravityMul);
      if (player.vel.y < -F.maxFall) player.vel.y += (-F.maxFall - player.vel.y) * Math.min(1, F.brake * dt) * fs;
    }
    if (consume('Space')) {
      if (aug.has('extend') && player.wire) { /* 繰り出し: ワイヤー中の Space はロープを伸ばす（下の巻き取りで） */ }
      else if (player.onGround) player.vel.y = Math.max(player.vel.y, P.jumpImpulse);
      else if (player.dash >= airJumpCost(0) - 1e-9) { // 空中ジャンプはガスを使う。続けるほど高い（11-19）
        player.dash = Math.max(0, player.dash - airJumpCost(0)); player.airChain++; player.vel.y = Math.max(player.vel.y, P.jumpImpulse);
        fx.burst(player.pos, 0x9fd0ff, 6); stats.airJumps = (stats.airJumps || 0) + 1; augAirJump();
      } else { fx.burst(player.pos, 0x707070, 3, 0.3); stats.airJumpFails = (stats.airJumpFails || 0) + 1; } // ガス切れ: 跳ばない
    }
    if (keys.KeyC) player.vel.y -= P.fastFallAccel * dt;
    pressed.Space = false;

    // ワイヤーの巻き取り（刺し先によらず同じ）
    if (player.wire) {
      const w = player.wire, a = anchorPoint(w);
      const toA = a.clone().sub(player.pos), dist = toA.length();
      // 剣の例外（11-18）: 剣を持って生きている敵に刺したときだけ、剣の届く距離まで巻き取る。強化していればまっすぐ近づく
      const minLen = wireMinLen(w), pull = w.follow ? weapon.straightPull() : null;
      if (w.boostLeft > 0) { // ガス噴射の巻き取り（上の噴射で足した長さを、reelBoostTime 秒かけて縮める）
        const s = Math.min(w.boostLeft, C.gas.reelBoost / C.gas.reelBoostTime * dt);
        w.boostLeft -= s; w.len = Math.max(minLen, w.len - s);
      }
      if (pull && dist > minLen + pull.arrive) {
        // 剣の強化: 敵へまっすぐ近づく（敵へ向かう速度へ、加速度でなめらかに合わせる）。届く距離＋arrive まで来たら振り子に戻る
        const n = toA.clone().divideScalar(Math.max(1e-6, dist));
        const diff = n.multiplyScalar(pull.speed).sub(player.vel), dl = diff.length();
        if (dl > 1e-6) player.vel.addScaledVector(diff, Math.min(1, pull.accel * dt / dl));
        w.len = Math.max(minLen, dist);
        stats.straightPullT = (stats.straightPullT || 0) + dt;
      } else if (aug.has('extend') && keys.Space) {
        // 繰り出し: Space を押している間はロープを伸ばす（巻き取りは止まる）。最長はワイヤーの射程
        w.len = Math.min(W.range, Math.max(w.len, dist) + AUG.extend.rate * dt); stats.aug_extendT = (stats.aug_extendT || 0) + dt;
      } else {
        w.len = Math.max(minLen, w.len - W.reel * dt);
        // 巻き取り中は、支点へ向かう速度を巻き取りの速さへ加速度で近づける。縮み切ったら引かない＝振り抜ける
        if (w.len > minLen && dist > 1e-3) {
          const n = toA.clone().divideScalar(dist), inward = player.vel.dot(n);
          if (inward < W.reel) player.vel.addScaledVector(n, Math.min(W.reel - inward, (window.__instantReel ? 1e9 : W.reelAccel) * dt));
        }
      }
      // ロープは支点までの距離より maxGap 以上短くしない（11-20d）。岩に引っかかって近づけない間に縮み続けると、
      // 下のロープの拘束が自機を一度に何 m も引き、当たり判定の押し出しと取り合って岩の向こう側へ飛び出していた
      w.len = Math.max(w.len, dist - W.maxGap);
      if (w.kind === 'crystal' && !w.spentMesh && w.len <= W.minLen && dist <= W.crystalCollectDist) collectCrystal(w);
    }
    // 速度の上限
    const sp = player.vel.length();
    if (sp > P.speedCap) player.vel.multiplyScalar(P.speedCap / sp);
    stats.maxSpeed = Math.max(stats.maxSpeed || 0, Math.round(player.vel.length()));

    movePlayer(player.vel.clone().multiplyScalar(dt));
    // スイングの最高速（表示の速度）: 伸びなくなった瞬間にガスを戻す
    if (player.onGround || (player.wire && player.wire.t >= C.gasGain.peakMinHold)) player.airChain = 0; // 空中ジャンプのガスを最初の値に戻す
    if (player.wire) player.wire.t += dt;
    if (player.wire && !player.wire.paid) {
      const w = player.wire, ds = player.vel.length() * C.timeScale;
      if (ds > w.peak) w.peak = ds;
      else if (w.t >= C.gasGain.peakMinHold && ds < w.peak - C.gasGain.peakDrop) payPeak(w);
    }
  }
  // 高速時に薄い足場をすり抜けないよう、1 回 0.8m 以下に分けて動かす。ワイヤー中は毎回ロープの長さに拘束する。
  // ロープが自機より短くなっている分（gap）の引き寄せも 0.8m 以下ずつに分ける（11-20d: 一度に 2m 引くと岩に深く食い込み、
  // 当たり判定が押し出す向きを取り違えて、上下に重ねた岩の箱の継ぎ目に閉じ込められた）
  function movePlayer(delta) {
    const w0 = player.wire, gap = w0 ? Math.max(0, anchorPoint(w0).distanceTo(player.pos) - w0.len) : 0, len0 = w0 ? w0.len + gap : 0;
    const n = Math.max(1, Math.ceil(Math.max(delta.length(), gap) / 0.8));
    for (let i = 0; i < n; i++) {
      const prev = player.pos.clone(); // 動く前の位置（当たり判定がどの面から入ったかを見る）
      player.pos.addScaledVector(delta, 1 / n);
      if (player.wire) {
        const len = player.wire === w0 ? len0 + (w0.len - len0) * (i + 1) / n : player.wire.len; // 最後の 1 回で本来の長さになる
        const r = L.ropeConstrain(arr(player.pos), arr(player.vel), arr(anchorPoint(player.wire)), len);
        player.pos.set(r.pos[0], r.pos[1], r.pos[2]); player.vel.set(r.vel[0], r.vel[1], r.vel[2]);
      }
      collidePlayer(prev);
    }
  }

  function collidePlayer(prev) {
    const r = C.player.radius, p = player.pos;
    player.onGround = false;
    if (p.y < C.world.floorY + r) { p.y = C.world.floorY + r; if (player.vel.y < 0) player.vel.y = 0; player.onGround = true; }
    if (p.y > C.world.ceiling) { p.y = C.world.ceiling; if (player.vel.y > 0) player.vel.y = 0; }
    const hr = Math.hypot(p.x, p.z);
    if (hr > C.world.arenaRadius) { const k = C.world.arenaRadius / hr; p.x *= k; p.z *= k; player.vel.x *= 0.3; player.vel.z *= 0.3; }
    for (const b of boxesNear(p)) {
      const bx = b.box;
      if (p.x < bx.min.x - r || p.x > bx.max.x + r || p.y < bx.min.y - r || p.y > bx.max.y + r
        || p.z < bx.min.z - r || p.z > bx.max.z + r) continue;
      // 押し出す向き: 動く前（prev）にその面の外側にいた面のうち、いちばん浅い面へ（＝入ってきた面から戻す）。
      // そういう面が無い（動く前から中にいた）ときだけ、全部の面でいちばん浅い面へ（11-20d。以前はいつも全部の面で選んでいて、
      // 上下に重ねた岩の箱の継ぎ目に横から深く入ると、下の箱が上へ・上の箱が下へ押し合い、自機が岩の中に閉じ込められた）
      const e = 1e-4, all = [
        [p.x - (bx.min.x - r), 'x', -1, prev && prev.x <= bx.min.x - r + e], [(bx.max.x + r) - p.x, 'x', 1, prev && prev.x >= bx.max.x + r - e],
        [p.y - (bx.min.y - r), 'y', -1, prev && prev.y <= bx.min.y - r + e], [(bx.max.y + r) - p.y, 'y', 1, prev && prev.y >= bx.max.y + r - e],
        [p.z - (bx.min.z - r), 'z', -1, prev && prev.z <= bx.min.z - r + e], [(bx.max.z + r) - p.z, 'z', 1, prev && prev.z >= bx.max.z + r - e],
      ];
      const pool = prev ? all.filter((c) => c[3]) : [];
      const pen = (pool.length ? pool : all).sort((a, b2) => a[0] - b2[0])[0];
      p[pen[1]] += pen[0] * pen[2];
      if (pen[1] !== 'y' && aug.has('wallkick') && !player.onGround && augWallKick(b, pen)) continue; // 壁蹴り: 側面に当たった瞬間に跳ね返る
      if (player.vel[pen[1]] * pen[2] < 0) player.vel[pen[1]] = 0;
      if (pen[1] === 'y' && pen[2] === 1) player.onGround = true;
    }
  }

  function damagePlayer(amount) {
    if (isInvuln() || player.dead) return;
    stats.hits++; Sfx.hurt(); player.hp -= amount; player.invulnT = C.player.hitInvuln;
    fx.flash('hit'); fx.shake = 0.35;
    if (player.hp <= 0) { player.hp = 0; player.dead = true; fx.burst(player.pos, 0xffffff, 40); stage.onDeath(); }
  }

  // ---------- 4 武器（通常攻撃） ----------
  // 種類は WEAPONS に並べる（gun / gatling / rifle / missile / sword）。URL の ?weapon= か CFG.weapons.type で選ぶ。
  // 将来のオーグメントは weapon.type を差し替える（武器の取り替え）か、weapon.mods の倍率を書き換える。
  const ray = new THREE.Ray(), tmpV = new V3();
  const tracers = []; // 自弾の光弾 { mesh, dir, left }
  const B = C.gun.bolt;
  const boltGeo = new THREE.CylinderGeometry(B.radius, B.radius, B.length, 8).rotateX(Math.PI / 2);
  const boltGlowGeo = new THREE.CylinderGeometry(B.radius * B.glow, B.radius * B.glow, B.length * 1.1, 8).rotateX(Math.PI / 2);
  const boltMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const boltGlowMat = new THREE.MeshBasicMaterial({ color: B.color, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false });

  // ダメージの入口はここ 1 か所（どの武器・ウルトも通る。「命中時」「撃破時」の強化はここに足す）
  function damageEnemy(e, dmg, src) {
    if (!enemies.includes(e)) return;
    e.hp -= dmg; e.flash = 0.08; hud.hitMarker(); e.lastDmg = dmg;
    stats.dmg = (stats.dmg || 0) + dmg; stats['dmg_' + src] = (stats['dmg_' + src] || 0) + dmg;
    if (e.hp <= 0) killEnemy(e);
  }
  // 照準の視線（カメラから）の向き。spread は度
  function aimDir(spreadDeg, base) {
    const sp = spreadDeg * Math.PI / 180;
    const yaw = base ? Math.atan2(-base.x, -base.z) : player.yaw, pitch = base ? Math.asin(Math.max(-1, Math.min(1, base.y))) : player.pitch;
    return new V3(0, 0, -1).applyEuler(new THREE.Euler(pitch + (Math.random() - 0.5) * sp, yaw + (Math.random() - 0.5) * sp, 0, 'YXZ'));
  }
  // 視線の上の当たり: 壁までの距離と、その手前の敵（近い順）
  // origin を渡すとそこから（跳弾の 2 本目）。wallBox は最初に当たった箱
  function castRay(dir, range, origin) {
    const o = origin || camera.position;
    ray.set(o, dir);
    let wall = range, wallBox = null;
    for (const b of boxes) { const hit = ray.intersectBox(b.box, tmpV); if (hit) { const d = hit.distanceTo(o); if (d < wall) { wall = d; wallBox = b; } } }
    const hits = [];
    for (const e of enemies) {
      const hit = ray.intersectSphere(new THREE.Sphere(e.mesh.position, e.radius), tmpV);
      if (hit) { const d = hit.distanceTo(o); if (d < wall) hits.push({ e, d }); }
    }
    hits.sort((a, b) => a.d - b.d);
    return { wall, hits, wallBox, origin: o };
  }
  const muzzle = () => player.pos.clone().addScaledVector(rightVec(), 0.5);
  function spawnBolt(endDist, dir, m0 = muzzle(), erase = false) { spawnBoltTo(m0, camera.position.clone().addScaledVector(dir, endDist), erase); }
  function spawnBoltTo(m0, end, erase = false) {
    const bdir = end.clone().sub(m0); const left = bdir.length(); bdir.normalize();
    const mesh = new THREE.Mesh(boltGeo, boltMat); mesh.add(new THREE.Mesh(boltGlowGeo, boltGlowMat));
    mesh.position.copy(m0); mesh.lookAt(end); scene.add(mesh);
    tracers.push({ mesh, dir: bdir, left, erase });
  }
  // 1 発撃って先頭の敵に当てる（通常の銃とガトリング）
  // o: { base（照準の向きの代わり）, muzzle（光弾の出る位置）, erase（敵弾を消す） }
  function shootBolt(spreadDeg, dmg, src, o = {}) {
    const dir = aimDir(spreadDeg, o.base), r = castRay(dir, C.gun.range);
    const first = r.hits[0];
    spawnBolt(first ? first.d : r.wall, dir, o.muzzle || muzzle(), !!o.erase);
    if (first) damageEnemy(first.e, dmg, src);
    else if (r.wallBox && r.wall < C.gun.range && aug.has('ricochet')) augRicochet(dir, r, C.gun.range, 1, (e) => damageEnemy(e, dmg, src), { erase: !!o.erase });
  }
  // 太い光線（ライフル）。少しずつ消える
  const beams = [];
  const beamGeo = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true).rotateX(Math.PI / 2);
  function spawnBeam(from, to, color, width) {
    const len = from.distanceTo(to);
    // 両面を描く（極太レーザーではカメラが光線の太さの内側に入るため）
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: width > 1 ? 0.55 : 0.9, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
    const mesh = new THREE.Mesh(beamGeo, mat);
    mesh.scale.set(width, width, len); mesh.position.copy(from).lerp(to, 0.5); mesh.lookAt(to); scene.add(mesh);
    beams.push({ mesh, t: 0.3, t0: 0.3 });
  }
  // 斬撃の弧（剣）。カメラの向きに合わせた扇形が一瞬光る
  const slashes = [];
  function spawnSlash(range, arcDeg, tilt) {
    const a = arcDeg * Math.PI / 180;
    const g = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ color: 0xc8f4ff, transparent: true, opacity: 0.85, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
    const ring = new THREE.Mesh(new THREE.RingGeometry(range * 0.35, range, 24, 1, Math.PI / 2 - a / 2, a), mat);
    ring.rotation.x = -Math.PI / 2; // XY 面 → XZ 面（角度 90° が前方 -Z）
    g.add(ring); g.position.copy(player.pos); g.rotation.set(player.pitch, player.yaw, tilt, 'YXZ'); scene.add(g);
    slashes.push({ g, mat, t: 0.16 });
  }

  const chargeOrb = new THREE.Mesh(new THREE.SphereGeometry(0.5, 14, 10), new THREE.MeshBasicMaterial({ color: 0x80f0ff, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }));
  chargeOrb.visible = false; scene.add(chargeOrb);
  const beamMat = (color, op) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity: op, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
  const laserOuter = new THREE.Mesh(beamGeo, beamMat(0x80f0ff, 0.8)), laserCore = new THREE.Mesh(beamGeo, beamMat(0xffffff, 0.9));
  laserOuter.visible = laserCore.visible = false; scene.add(laserOuter); scene.add(laserCore);
  function placeBeam(mesh, from, to, w) { mesh.scale.set(w, w, Math.max(0.01, from.distanceTo(to))); mesh.position.copy(from).lerp(to, 0.5); mesh.lookAt(to); }
  const weapon = (function () {
    const Wc = C.weapons;
    const state = {
      type: params.get('weapon') || Wc.type,
      cd: 0, spin: 0, heldT: 0, wasHeld: false, zoom: 0, mark: null, swingSide: 1,
      // オーグメント用のつまみ（既定はすべて 1 倍）
      mods: { damageMul: 1, rateMul: 1 },
      up: '', ups: {}, // 強化。'A2' なら { A1: true, A2: true }（2 段目は同じ方向の 1 段目を含む）
    };
    function setUpgrade(code) {
      state.up = /^[AB][12]$/.test(code || '') ? code : ''; state.ups = {};
      if (state.up) for (let k = 1; k <= Number(state.up[1]); k++) state.ups[state.up[0] + k] = true;
    }
    setUpgrade(params.get('up') || Wc.upgrade);
    const rate = () => ult.fireRateMul() * state.mods.rateMul; // オーバードライブの連射増しはどの武器にも効く
    const dmg = (x) => x * state.mods.damageMul;

    const WEAPONS = {
      // 通常の銃（初期装備）
      gun: {
        name: 'マシンガン',
        update(held) {
          if (!held || state.cd > 0) return;
          state.cd = 1 / (C.gun.fireRate * rate()); stats.shots++; Sfx.shot();
          shootBolt(C.gun.spread, dmg(C.gun.damage), 'gun');
        },
      },
      // ガトリング: 撃ち始めは遅く、回転が上がると超連射。撃ち続けるほど散る（熱の仕組みはなし）
      gatling: {
        name: 'ガトリング',
        upNames: { A1: '速度連射', A2: '自動照準', B1: '弾消し', B2: '三連銃身' },
        // A2: 自動照準が効くのは、ワイヤーを刺している間か、高速域（右上の速度が highSpeed 以上）
        autoAimOn: () => !!player.wire || player.vel.length() * C.timeScale >= Wc.gatling.upgrades.A2.highSpeed,
        // A1: 自分の速さで連射が上がる倍率
        speedMul() {
          const U = Wc.gatling.upgrades.A1;
          if (!state.ups.A1) return 1;
          const k = (player.vel.length() * C.timeScale - U.speedFrom) / (U.speedTo - U.speedFrom);
          return 1 + (U.maxMul - 1) * Math.max(0, Math.min(1, k));
        },
        update(held, dt) {
          const G = Wc.gatling, U = G.upgrades, ups = state.ups;
          state.spin = held ? Math.min(1, state.spin + dt / G.spinUp) : Math.max(0, state.spin - dt / G.spinDown);
          state.heldT = held ? state.heldT + dt : 0;
          // A2: ワイヤーを刺している間は、照準から一定の角度の中で一番近い敵へ自動で向ける
          state.mark = null;
          if (ups.A2 && this.autoAimOn()) {
            const cand = enemies.filter((e) => e.spawnT <= 0);
            const i = L.pickWarpTarget(arr(camera.position), arr(forward()), cand.map((e) => arr(e.mesh.position)), U.A2.coneAngle, C.gun.range);
            if (i >= 0) state.mark = cand[i];
          }
          if (!held) return;
          const r = (G.minRate + (G.maxRate - G.minRate) * state.spin) * this.speedMul() * rate();
          const spread = (G.spreadMin + (G.spreadMax - G.spreadMin) * Math.min(1, state.heldT / G.spreadTime)) * (ups.B2 ? U.B2.spreadMul : 1);
          const barrels = ups.B2 ? U.B2.barrels : 1;
          const f = forward(), up = new V3().crossVectors(rightVec(), f).normalize();
          // 1 フレームに何発でも撃てる（高い連射がフレームの速さで頭打ちにならないように）
          let fired = 0;
          for (; state.cd <= 0 && fired < 6; fired++) {
            state.cd += 1 / r; stats.shots++;
            const base = state.mark ? state.mark.mesh.position.clone().sub(camera.position).normalize() : null;
            if (base) stats.autoAimShots = (stats.autoAimShots || 0) + 1;
            for (let k = 0; k < barrels; k++) {
              // B2: 銃身 3 本（右・左・上）から撃つ
              const off = barrels === 1 ? 0 : k - 1;
              const m0 = player.pos.clone().addScaledVector(rightVec(), 0.5 + off * 0.5).addScaledVector(up, off === 0 && barrels > 1 ? 0.35 : 0);
              shootBolt(spread, dmg(G.damage), 'gatling', { base, muzzle: m0, erase: ups.B1 });
            }
          }
          if (fired) Sfx.shot();
        },
        hud() {
          let s = '回転 ' + Math.round(state.spin * 100) + '%';
          if (state.ups.A1) s += '  連射×' + this.speedMul().toFixed(1);
          if (state.ups.A2 && this.autoAimOn()) s += state.mark ? '  自動照準' : '  自動照準（範囲外）';
          return s;
        },
        marks: () => state.mark ? [state.mark] : [],
      },
      // ライフル: 左長押しでスコープ（拡大）、離すと撃つ。貫通・高火力。外すと次の 1 発まで長い
      rifle: {
        name: 'ライフル',
        upNames: { A1: '浮遊スコープ', A2: '連続命中', B1: 'レーザー', B2: '極太レーザー' },
        update(held, dt) {
          if (state.ups.B1) return this.laser(held, dt); // B: スコープの代わりにチャージして撃つレーザー
          const R = Wc.rifle, U = R.upgrades;
          const z0 = state.zoom; // 離した瞬間の覗き具合で精度が決まる（覗かずに撃つと散る）
          state.zoom = held && state.cd <= 0 ? Math.min(1, state.zoom + dt / R.zoomTime) : Math.max(0, state.zoom - dt / R.zoomTime);
          const release = state.wasHeld && !held;
          if (!release || state.cd > 0) return;
          stats.shots++; Sfx.rifle();
          const dir = aimDir(R.spread * (1 - z0)), r = castRay(dir, R.range);
          const pierced = r.hits.slice(0, R.pierce + 1);
          const end = pierced.length > R.pierce ? pierced[pierced.length - 1].d : r.wall;
          spawnBeam(muzzle(), camera.position.clone().addScaledVector(dir, end), 0xfff0b0, 0.35);
          for (const h of pierced) { damageEnemy(h.e, dmg(R.damage), 'rifle'); fx.burst(h.e.mesh.position, 0xfff0b0, 14, 0.6); }
          // 跳弾: 貫通を使い切らずに壁に当たったら、跳ね返った先の敵にも残りの数だけ当たる
          if (pierced.length <= R.pierce && r.wallBox && r.wall < R.range && aug.has('ricochet')) {
            const rb = augRicochet(dir, r, R.range, R.pierce + 1 - pierced.length, (e) => { damageEnemy(e, dmg(R.damage), 'rifle'); fx.burst(e.mesh.position, 0xfff0b0, 14, 0.6); }, { beam: true });
            spawnBeam(rb.from, rb.to, 0xfff0b0, 0.35);
          }
          state.cd = (pierced.length ? R.hitInterval : R.missInterval) / rate();
          if (pierced.length) stats.rifleHits = (stats.rifleHits || 0) + 1;
          // A2: 連続で命中すると（2 発目から）、次の 1 発の待ちが 0 になり、ガスが 1 回復する。外すと数え直し
          if (state.ups.A2) {
            state.streak = pierced.length ? (state.streak || 0) + 1 : 0;
            if (state.streak >= U.A2.streakFrom) {
              state.cd = 0; addGas(U.A2.gasRefill, 'rifleA2');
              stats.streakBonus = (stats.streakBonus || 0) + 1; hud.popup('連続命中 ×' + state.streak); Sfx.pop();
            }
          }
          fx.shake = Math.max(fx.shake, 0.15);
        },
        // B1 / B2: 左長押しでチャージ、離すと一定時間照射し続ける。照射中は照準に合わせて光線が動き、太さの中の敵すべてに少しずつダメージ
        laser(held, dt) {
          const U = Wc.rifle.upgrades, B1 = U.B1, B2 = U.B2;
          if (state.beam) { this.beamTick(dt); return; } // 照射中はチャージできない
          const cmax = state.ups.B2 ? B2.chargeMax : 1;
          const prevC = state.charge || 0;
          if (held && state.cd <= 0) state.charge = Math.min(cmax, prevC + dt / B1.chargeTime);
          // 1 段・2 段に達した瞬間に知らせる
          for (const lv of [1, 2]) if (prevC < lv && state.charge >= lv) { Sfx.chargeFull(lv); fx.burst(muzzle(), lv === 1 ? 0x80f0ff : 0xff80ff, 16, 0.5); }
          this.orb();
          const release = state.wasHeld && !held;
          if (!release || state.cd > 0 || state.charge <= 0) { if (!held) state.charge = 0; return; }
          const c = Math.max(B1.minCharge, state.charge); state.charge = 0; this.orb();
          // 威力（照射し続けたときの合計）・太さ・照射時間: 0→1 段は B1 の範囲、1→2 段は B2 の最大まで
          const lerp = (a, b, t) => a + (b - a) * t;
          const pick = (a0, a1, a2) => (c <= 1 ? lerp(a0, a1, c) : lerp(a1, a2, c - 1));
          const damage = pick(B1.minDamage, B1.maxDamage, B2.maxDamage);
          const radius = pick(B1.minRadius, B1.maxRadius, B2.maxRadius);
          const dur = pick(B1.minDuration, B1.duration, B2.duration);
          state.beam = { t: dur, dur, dps: damage / dur, radius, c, hit: new Set(), fxT: 0, ticked: false };
          stats.shots++; Sfx.laser(c, dur);
          this.beamTick(0);
        },
        beamTick(dt) {
          const bm = state.beam;
          bm.t -= dt; bm.fxT -= dt; bm.ticked = true;
          const dir = aimDir(0), r = castRay(dir, Wc.rifle.range);
          const from = muzzle(), to = camera.position.clone().addScaledVector(dir, r.wall);
          const a = arr(camera.position), b = arr(to), col = bm.c > 1 ? 0xff90ff : 0x80f0ff;
          const burst = bm.fxT <= 0; if (burst) bm.fxT = 0.08;
          for (const e of enemies.slice()) {
            if (e.spawnT > 0 || L.segmentPointDistance(a, b, arr(e.mesh.position)) > e.radius + bm.radius) continue;
            if (!bm.hit.has(e)) { bm.hit.add(e); stats.laserHits = (stats.laserHits || 0) + 1; }
            if (burst) fx.burst(e.mesh.position, col, 8, 0.6);
            if (dt > 0) damageEnemy(e, dmg(bm.dps * dt), 'laser');
          }
          if (burst) fx.burst(to, col, 6, 0.4); // 光線の先（壁に当たっている所）にも火花
          // 見た目: ちらつきながら、終わり際 0.15 秒で細くなる
          const k = Math.min(1, Math.max(0, bm.t) / 0.15), flick = 0.85 + 0.15 * Math.sin(performance.now() / 25);
          const w = bm.radius * Math.max(0.15, k) * flick;
          placeBeam(laserOuter, from, to, w); laserOuter.material.color.setHex(col); laserOuter.material.opacity = bm.radius > 1 ? 0.5 : 0.8;
          placeBeam(laserCore, from, to, Math.max(0.08, w * 0.35));
          laserOuter.visible = laserCore.visible = true;
          fx.shake = Math.max(fx.shake, 0.05 + 0.08 * bm.c);
          if (bm.t <= 0) endBeam(true);
        },
        // チャージ中、銃口に光の玉がふくらむ
        orb() {
          const c = state.charge || 0;
          chargeOrb.visible = c > 0;
          if (!c) return;
          chargeOrb.position.copy(muzzle()).addScaledVector(forward(), 1.2);
          chargeOrb.scale.setScalar(0.3 + 0.9 * c);
          chargeOrb.material.color.setHex(c > 1 ? 0xff90ff : 0x80f0ff);
          chargeOrb.material.opacity = 0.5 + 0.4 * Math.abs(Math.sin(performance.now() / (c >= 1 ? 50 : 120)));
        },
        fov: () => (state.ups.B1 ? 0 : state.zoom),
        hud() {
          if (state.ups.B1 && state.beam) return '照射中 ' + Math.max(0, state.beam.t).toFixed(1) + '秒';
          if (state.ups.B1) return state.cd > 0 ? '冷却中' : state.charge > 0 ? 'チャージ ' + Math.round(state.charge * 100) + '%' : '長押しでチャージ';
          const s = state.cd > 0 ? '装填中' : state.zoom >= 1 ? 'スコープ — 離して撃つ' : '';
          return s + (state.ups.A2 && state.streak ? '  連続 ' + state.streak : '');
        },
        // A1: スコープを覗いている間の落下の遅さ（0〜1）
        fallSlow: () => (state.ups.A1 ? state.zoom : 0),
      },
      // ミサイル: 照準の円の中で一番近い敵を自動で追う。爆発で周りも巻き込む
      missile: {
        name: 'ミサイル',
        upNames: { A1: '分裂', A2: '子機', B1: '大型弾頭', B2: '誘爆連鎖' },
        // 撃つミサイルの設定（強化を反映）
        opts(dir, from) {
          const M = Wc.missile, U = M.upgrades, ups = state.ups, big = ups.B1 ? U.B1 : null, swarm = ups.A1 ? U.A1 : null;
          const spMul = (swarm ? swarm.speedMul : 1) * (big ? big.speedMul : 1); // 弾速の倍率（A も B も 0.5 倍）
          return { dir, from, speed: M.launchSpeed * spMul, damage: dmg(M.damage) * (big ? big.damageMul : 1) * (swarm ? swarm.damageMul : 1), blast: M.blast * (big ? big.blastMul : 1),
            src: 'missile', hitKey: 'missileWpnHits', retarget: false, maxSpeed: M.speed * spMul, turnRate: M.turnRate, lifetime: M.lifetime,
            scale: big ? big.scale : 1, split: ups.A1 ? U.A1 : null, chain: ups.B2 ? U.B2 : null };
        },
        update(held, dt) {
          const M = Wc.missile, U = M.upgrades;
          const cand = enemies.filter((e) => e.spawnT <= 0);
          const i = L.pickWarpTarget(arr(camera.position), arr(forward()), cand.map((e) => arr(e.mesh.position)), M.coneAngle, M.range);
          state.mark = i >= 0 ? cand[i] : null;
          // A2: 子機が近くの敵へ自動で撃つ（左クリックと関係なく）
          if (state.ups.A2) {
            ensureDrones(U.A2.drones);
            for (const d of drones) {
              d.cd -= dt;
              if (d.cd > 0) continue;
              const near = cand.filter((e) => e.mesh.position.distanceTo(player.pos) < U.A2.range)
                .sort((a, b) => a.mesh.position.distanceTo(player.pos) - b.mesh.position.distanceTo(player.pos))[0];
              if (!near) continue;
              d.cd = U.A2.interval / rate();
              const out = d.mesh.position.clone().sub(player.pos).normalize();
              ult.launchMissile(near, Object.assign(this.opts(out.add(new V3(0, 0.8, 0)), d.mesh.position), { hitKey: 'droneHits' }));
              stats.droneShots = (stats.droneShots || 0) + 1;
            }
          }
          if (!held || state.cd > 0) return;
          state.cd = 1 / (M.fireRate * (state.ups.B1 ? U.B1.rateMul : 1) * rate()); stats.shots++;
          state.swingSide = -state.swingSide;
          const dir = forward().addScaledVector(rightVec(), state.swingSide * 0.5).add(new V3(0, 0.35, 0)).normalize();
          ult.launchMissile(state.mark, this.opts(dir));
          Sfx.missileLaunch();
        },
        hud: () => (state.ups.A2 ? '子機 ' + drones.length : ''),
        marks: () => state.mark ? [state.mark] : [],
      },
      // 剣: 前方の扇形を斬る。速いほど強い。斬った範囲の敵弾も消える。敵へのワイヤーは巻き取って近づく
      sword: {
        name: '剣',
        upNames: { A1: '斬り抜け', A2: 'うなじ斬り', B1: '回転斬り', B2: '飛ぶ斬撃' },
        power: () => dmg(Wc.sword.base + Wc.sword.perSpeed * player.vel.length() * C.timeScale), // 速いほど強い（右上の速度表示の値）
        update(held, dt) {
          const S = Wc.sword, U = S.upgrades, ups = state.ups;
          if (state.pierceT > 0) this.pierceTick(dt); // A2: 突き抜け斬りの続き
          if (ups.B1) return this.spin(held, dt);     // B: 押している間は回転斬り
          if (!held || state.cd > 0) return;
          state.cd = S.interval / rate(); stats.shots++;
          const speed = player.vel.length() * C.timeScale; // 画面右上の速度表示と同じ値
          // A2: 速いときの一振りは「うなじ斬り」（威力 2 倍、その後しばらく飛んだ道筋の敵も斬る）
          const nape = ups.A2 && speed >= U.A2.speed;
          const d = this.power() * (nape ? U.A2.mul : 1);
          const f = forward(), half = S.arc / 2 * Math.PI / 180;
          state.swingSide = -state.swingSide;
          spawnSlash(S.range + 2.4, S.arc, state.swingSide * 0.5); Sfx.slash();
          let n = 0;
          for (const e of enemies.slice()) {
            if (e.spawnT > 0) continue;
            const to = e.mesh.position.clone().sub(player.pos), dist = to.length();
            if (dist - e.radius > S.range || f.angleTo(to) > half) continue;
            damageEnemy(e, d, 'sword'); fx.burst(e.mesh.position, 0xc8f4ff, 16, 0.7); n++;
          }
          let cut = 0;
          for (let i = bullets.length - 1; i >= 0; i--) {
            const to = bullets[i].mesh.position.clone().sub(player.pos);
            if (to.length() > S.range + S.bulletReach || f.angleTo(to) > half) continue;
            fx.burst(bullets[i].mesh.position, 0xffffff, 4, 0.3); scene.remove(bullets[i].mesh); bullets.splice(i, 1); cut++;
          }
          if (n) { stats.slashHits = (stats.slashHits || 0) + n; fx.shake = Math.max(fx.shake, 0.2); }
          if (cut) { stats.bulletsCut = (stats.bulletsCut || 0) + cut; Sfx.cut(); }
          stats.maxSlash = Math.max(stats.maxSlash || 0, Math.round(d));
          // A1: 当たったら前へ加速し、ガスが少し戻る（勢いを落とさず次の敵へ）
          if (ups.A1 && n) {
            player.vel.addScaledVector(forward(), U.A1.boost); addGas(U.A1.gas, 'swordA1');
            speedFx.onDash(forward()); stats.slashBoosts = (stats.slashBoosts || 0) + 1;
          }
          if (nape) {
            state.pierceT = U.A2.time; state.pierceDmg = d; state.pierceSet = new Set(); state.napeShown = false;
            stats.napeSlashes = (stats.napeSlashes || 0) + 1;
            if (n) this.napeHit(); // 表示は当たったときだけ
          }
        },
        // A2: 突き抜け斬り。しばらくの間、自機の近くを通った敵を 1 回ずつ斬る
        pierceTick(dt) {
          const R = Wc.sword.upgrades.A2.radius;
          state.pierceT -= dt;
          fx.burst(player.pos, 0xc8f4ff, 3, 0.25);
          for (const e of enemies.slice()) {
            if (e.spawnT > 0 || state.pierceSet.has(e) || e.mesh.position.distanceTo(player.pos) > R + e.radius) continue;
            state.pierceSet.add(e); damageEnemy(e, state.pierceDmg, 'sword'); fx.burst(e.mesh.position, 0xc8f4ff, 20, 0.8);
            stats.pierceHits = (stats.pierceHits || 0) + 1; Sfx.slash(); this.napeHit();
          }
        },
        napeHit() { if (state.napeShown) return; state.napeShown = true; hud.popup('うなじ斬り'); fx.flash('warp'); stats.napeHits = (stats.napeHits || 0) + 1; },
        // B1: 押している間、自機の周り 360° を回転斬りし続ける（一定間隔で周りの敵と敵弾を斬る）。B2 は回転中に斬撃を飛ばす
        spin(held, dt) {
          const S = Wc.sword, U = S.upgrades, B1 = U.B1;
          spinBlades.visible = held;
          if (!held) { state.spinT = 0; return; }
          state.spinA = (state.spinA || 0) + dt * B1.spinSpeed;
          // 面は自機の向きに合わせ、前側を持ち上げてカメラ（後ろ上）から見えるようにする
          spinBlades.position.copy(player.pos); spinBlades.rotation.set(B1.visual.tilt, player.yaw, 0, 'YXZ');
          spinner.rotation.y = state.spinA;
          spinTrailMat.opacity = 0.75 + 0.25 * Math.max(0, (state.spinFlash || 0) / 0.1); state.spinFlash = Math.max(0, (state.spinFlash || 0) - dt);
          state.spinT = (state.spinT || 0) - dt;
          if (state.spinT <= 0) {
            state.spinT = B1.tick / rate(); stats.shots++;
            const d = this.power() * B1.damageMul;
            let n = 0, cut = 0;
            for (const e of enemies.slice()) {
              if (e.spawnT > 0 || e.mesh.position.distanceTo(player.pos) - e.radius > S.range) continue;
              damageEnemy(e, d, 'sword'); fx.burst(e.mesh.position, 0xc8f4ff, 10, 0.6); n++;
            }
            for (let i = bullets.length - 1; i >= 0; i--) {
              if (bullets[i].mesh.position.distanceTo(player.pos) > S.range + S.bulletReach) continue;
              fx.burst(bullets[i].mesh.position, 0xffffff, 4, 0.3); scene.remove(bullets[i].mesh); bullets.splice(i, 1); cut++;
            }
            Sfx.slash();
            if (n) { stats.slashHits = (stats.slashHits || 0) + n; state.spinFlash = 0.1; } // 当たった瞬間は軌跡が明るくなる
            if (cut) { stats.bulletsCut = (stats.bulletsCut || 0) + cut; Sfx.cut(); }
          }
          // B2: 回転中、一定間隔で照準の方向へ三日月形の刃を飛ばす
          if (state.ups.B2) {
            state.waveT = (state.waveT || 0) - dt;
            if (state.waveT <= 0) { state.waveT = U.B2.interval / rate(); launchWave(this.power() * U.B2.damageMul); }
          }
        },
        hud() {
          const U = Wc.sword.upgrades, sp = player.vel.length() * C.timeScale;
          let s = '威力 ' + Math.round(this.power());
          if (state.ups.A2) s += sp >= U.A2.speed ? '  うなじ斬り可' : '  うなじ斬りまで ' + Math.ceil(U.A2.speed - sp) + 'm/s';
          if (state.ups.B1 && spinBlades.visible) s += '  回転中';
          return s;
        },
        orbitMin: () => Wc.sword.orbitMin,
        // 強化したら（A・B とも）、敵へのワイヤーは巻き取りの代わりにまっすぐ近づく
        straightPull: () => (state.up ? Wc.sword.upgrades.pull : null),
      },
    };
    const def = () => WEAPONS[state.type] || WEAPONS.gun;

    function update(dt) {
      const held = mouseLeft && !player.dead;
      state.cd -= dt;
      if (state.cd < 0 && !held) state.cd = 0; // 連射の端数は撃ち続けている間だけ持ち越す
      const shots0 = stats.shots;
      def().update(held, dt);
      state.wasHeld = held;
      aug.crystalCd -= dt; if (stats.shots > shots0) augCrystalShot(); // 結晶の弾
    }
    // 敵弾を消した印: 白金の輪がはじけて広がり、火花が散る。音は短く間引いて鳴らす
    const pops = [], popGeo = new THREE.RingGeometry(0.75, 1, 24);
    let popSoundT = 0;
    function popBullet(pos) {
      const P = Wc.gatling.upgrades.B1.pop;
      const mat = new THREE.MeshBasicMaterial({ color: 0xfff0b0, transparent: true, opacity: 1, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
      const mesh = new THREE.Mesh(popGeo, mat);
      mesh.position.copy(pos); mesh.lookAt(camera.position); mesh.scale.setScalar(P.size0); scene.add(mesh);
      pops.push({ mesh, mat, t: P.time });
      fx.burst(pos, 0xfff0c0, 10, 0.5);
      if (popSoundT <= 0) { Sfx.pop(); popSoundT = 0.05; }
    }
    // 線分の近くの敵弾を消す（弾消しの共通部品。剣の飛ぶ斬撃などでも使える）
    function eraseBulletsOnSegment(a, b, radius) {
      for (let i = bullets.length - 1; i >= 0; i--) {
        if (L.segmentPointDistance(a, b, arr(bullets[i].mesh.position)) > radius + C.bullet.radius) continue;
        popBullet(bullets[i].mesh.position); scene.remove(bullets[i].mesh); bullets.splice(i, 1);
        stats.boltCuts = (stats.boltCuts || 0) + 1;
      }
    }
    // 回転斬りの見た目: ヘリコプターの羽／土星の輪のように、機体の周り一周に刃の軌跡の輪が出る。
    // 刃 2 枚（向かい合わせ）が回り、それぞれの後ろに半周ぶんの軌跡（刃の所が最も明るく、後ろほど薄いが消えきらない）。
    // 内外の縁の線で輪の形を見せる。回る面はカメラ（後ろ上）から見えるよう傾ける
    const spinBlades = new THREE.Group(), spinner = new THREE.Group();
    const spinTrailMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 1, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
    {
      const V = Wc.sword.upgrades.B1.visual, R = Wc.sword.range + 2.4; // 外側の半径＝当たる範囲（敵の表面まで range）
      const tg = new THREE.RingGeometry(V.inner, R, 64, 6, -Math.PI, Math.PI);
      const pos = tg.attributes.position, col = new Float32Array(pos.count * 3), c0 = new THREE.Color(V.color);
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), y = pos.getY(i), th = Math.atan2(y, x), r = Math.hypot(x, y);
        const along = Math.max(0, Math.min(1, (th + Math.PI) / Math.PI));           // 0（半周後ろ）→ 1（刃の所）
        const t = V.floor + (1 - V.floor) * Math.pow(along, 2.2);
        const rr = (r - V.inner) / (R - V.inner);
        const band = 0.8 + 0.2 * Math.sin(rr * Math.PI * 7);                          // 土星の輪のような同心の縞
        const rf = (0.45 + 0.55 * rr) * band;
        col[i * 3] = c0.r * t * rf; col[i * 3 + 1] = c0.g * t * rf; col[i * 3 + 2] = c0.b * t * rf;
      }
      tg.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const len = V.bladeLen;
      const coreGeo = new THREE.BoxGeometry(len, 0.12, 0.3), glowGeo = new THREE.BoxGeometry(len * 1.03, 0.5, 0.9);
      const coreMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      const glowMat = new THREE.MeshBasicMaterial({ color: V.color, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false });
      for (let k = 0; k < V.blades; k++) {
        const arm = new THREE.Group(); arm.rotation.y = k * Math.PI * 2 / V.blades;
        const trail = new THREE.Mesh(tg, spinTrailMat); trail.rotation.x = -Math.PI / 2; arm.add(trail);
        const core = new THREE.Mesh(coreGeo, coreMat), glow = new THREE.Mesh(glowGeo, glowMat);
        core.position.x = glow.position.x = V.inner + len / 2; arm.add(core); arm.add(glow);
        spinner.add(arm);
      }
      // 輪の内外の縁（一周、回っても変わらない）
      const edgeMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.65, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
      for (const [a, b] of [[R - 0.22, R], [V.inner, V.inner + 0.12]]) {
        const e = new THREE.Mesh(new THREE.RingGeometry(a, b, 96), edgeMat); e.rotation.x = -Math.PI / 2; spinBlades.add(e);
      }
      spinBlades.add(spinner); spinBlades.visible = false; scene.add(spinBlades);
    }
    const waves = [];
    function launchWave(damage) {
      const B2 = Wc.sword.upgrades.B2;
      const g = new THREE.Group();
      const mat = new THREE.MeshBasicMaterial({ color: 0xa0e8ff, transparent: true, opacity: 0.9, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
      const ring = new THREE.Mesh(new THREE.RingGeometry(B2.radius * 0.6, B2.radius, 24, 1, Math.PI / 2 - 1.1, 2.2), mat);
      ring.rotation.x = -Math.PI / 2; g.add(ring);
      const dir = aimDir(0);
      g.position.copy(player.pos); g.rotation.set(player.pitch, player.yaw, 0, 'YXZ'); scene.add(g);
      waves.push({ g, mat, dir, left: B2.range, damage, hit: new Set() });
      stats.waves = (stats.waves || 0) + 1;
    }
    function updateWaves(dt) {
      const B2 = Wc.sword.upgrades.B2;
      for (let i = waves.length - 1; i >= 0; i--) {
        const w = waves[i], step = Math.min(w.left, B2.speed * dt);
        const a = arr(w.g.position);
        w.g.position.addScaledVector(w.dir, step); w.left -= step;
        const b = arr(w.g.position);
        for (const e of enemies.slice()) {
          if (e.spawnT > 0 || w.hit.has(e) || L.segmentPointDistance(a, b, arr(e.mesh.position)) > B2.radius + e.radius) continue;
          w.hit.add(e); damageEnemy(e, w.damage, 'wave'); fx.burst(e.mesh.position, 0xa0e8ff, 14, 0.6); stats.waveHits = (stats.waveHits || 0) + 1;
        }
        eraseBulletsOnSegment(a, b, B2.radius);
        w.mat.opacity = 0.9 * Math.min(1, w.left / (B2.range * 0.3));
        if (w.left <= 0 || insideAnyBox(w.g.position, 0)) { scene.remove(w.g); w.mat.dispose(); waves.splice(i, 1); }
      }
    }
    const drones = [];
    let droneT = 0;
    function ensureDrones(n) {
      while (drones.length < n) {
        const mesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.4), new THREE.MeshBasicMaterial({ color: 0xffc070 }));
        mesh.add(new THREE.Mesh(new THREE.SphereGeometry(0.7, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff9040, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false })));
        mesh.position.copy(player.pos); scene.add(mesh);
        drones.push({ mesh, cd: 0.3 + 0.5 * drones.length });
      }
    }
    function updateDrones(dt) {
      if (!drones.length) return;
      const A = Wc.missile.upgrades.A2; droneT += dt;
      drones.forEach((d, i) => {
        const a = droneT * A.orbitSpeed + i * Math.PI * 2 / drones.length;
        const want = player.pos.clone().add(new V3(Math.cos(a) * A.orbitRadius, 1 + Math.sin(a * 2) * 0.4, Math.sin(a) * A.orbitRadius));
        d.mesh.position.lerp(want, Math.min(1, 12 * dt)); d.mesh.rotation.y += dt * 4;
      });
    }
    function endBeam(natural) {
      const bm = state.beam; if (!bm) return;
      laserOuter.visible = laserCore.visible = false;
      if (natural) spawnBeam(muzzle(), laserOuter.position.clone().multiplyScalar(2).sub(muzzle()), bm.c > 1 ? 0xff90ff : 0x80f0ff, bm.radius * 0.6); // 余韻
      stats.maxLaser = Math.max(stats.maxLaser || 0, Math.round(bm.dps * bm.dur));
      state.beam = null; state.cd = Wc.rifle.upgrades.B1.interval / rate();
    }
    function updateFx(dt) {
      if (state.beam) { if (!state.beam.ticked) endBeam(false); else state.beam.ticked = false; }
      updateDrones(dt); ult.updateBlasts(dt); updateWaves(dt); augUpdateFx(dt);
      if (spinBlades.visible && !(mouseLeft && state.ups.B1 && state.type === 'sword')) spinBlades.visible = false;
      for (let i = tracers.length - 1; i >= 0; i--) {
        const t = tracers[i], step = B.speed * dt;
        const prev = t.erase ? arr(t.mesh.position) : null;
        t.mesh.position.addScaledVector(t.dir, Math.min(step, t.left)); t.left -= step;
        if (t.erase) eraseBulletsOnSegment(prev, arr(t.mesh.position), Wc.gatling.upgrades.B1.radius);
        if (t.left <= 0) { scene.remove(t.mesh); tracers.splice(i, 1); }
      }
      for (let i = beams.length - 1; i >= 0; i--) {
        const b = beams[i]; b.t -= dt; b.mesh.material.opacity = (b.mesh.scale.x > 1 ? 0.55 : 0.9) * Math.max(0, b.t / b.t0);
        b.mesh.scale.x = b.mesh.scale.y = b.mesh.scale.x * (1 - dt * 3);
        if (b.t <= 0) { scene.remove(b.mesh); b.mesh.material.dispose(); beams.splice(i, 1); }
      }
      popSoundT -= dt;
      for (let i = pops.length - 1; i >= 0; i--) {
        const p = pops[i], P = Wc.gatling.upgrades.B1.pop; p.t -= dt;
        const k = 1 - Math.max(0, p.t) / P.time; // 0 → 1
        p.mesh.scale.setScalar(P.size0 + (P.size1 - P.size0) * (1 - (1 - k) * (1 - k))); p.mat.opacity = 1 - k;
        p.mesh.lookAt(camera.position);
        if (p.t <= 0) { scene.remove(p.mesh); p.mat.dispose(); pops.splice(i, 1); }
      }
      for (let i = slashes.length - 1; i >= 0; i--) {
        const s = slashes[i]; s.t -= dt; s.mat.opacity = 0.85 * Math.max(0, s.t / 0.16); s.g.position.copy(player.pos);
        if (s.t <= 0) { scene.remove(s.g); s.mat.dispose(); slashes.splice(i, 1); }
      }
    }
    return {
      state, WEAPONS, update, updateFx, popBullet,
      name: () => def().name + (state.up && def().upNames ? '［' + state.up + ' ' + def().upNames[state.up] + '］' : ''),
      setUpgrade,
      zoom: () => (def().fov ? def().fov() : 0),
      hudText: () => (def().hud ? def().hud.call(def()) : ''),
      marks: () => (def().marks ? def().marks() : []),
      orbitMin: () => (def().orbitMin ? def().orbitMin() : 0),
      fallSlow: () => (def().fallSlow ? def().fallSlow() : 0),
      straightPull: () => (def().straightPull ? def().straightPull() : null),
    };
  })();
  // 既存の呼び出し名を残す
  const fireGun = (dt) => weapon.update(dt);
  const updateTracers = (dt) => weapon.updateFx(dt);

  // ---------- 5 敵 ----------
  const enemies = [];
  const enemyGeo = new THREE.IcosahedronGeometry(2.0, 0), ringGeo = new THREE.TorusGeometry(3, 0.18, 6, 24);
  const outlineMat = new THREE.MeshBasicMaterial({ color: 0x15171d, side: THREE.BackSide }); // 縁取り（裏面だけを少し大きく描く）
  // o: { hp（体力の上書き）, near（この位置の近くに出す） }
  function spawnEnemy(type, o = {}) {
    const T = C.enemies[type], S = C.spawn, R = C.world.arenaRadius - S.edge;
    // ステージ全体に散らばる（自機から minDist 以上）。ボスだけ自機から bossDist の距離（11-20）
    const pos = new V3();
    for (let k = 0; k < 30; k++) {
      const a = Math.random() * Math.PI * 2;
      if (type === 'boss') { const r = S.bossDist[0] + Math.random() * (S.bossDist[1] - S.bossDist[0]); pos.set(player.pos.x + Math.cos(a) * r, 0, player.pos.z + Math.sin(a) * r); }
      else { const r = Math.sqrt(Math.random()) * R; pos.set(Math.cos(a) * r, 0, Math.sin(a) * r); }
      const hr = Math.hypot(pos.x, pos.z); if (hr > R) { pos.x *= R / hr; pos.z *= R / hr; }
      pos.y = S.minY + Math.random() * (S.maxY - S.minY);
      if (type === 'boss' || pos.distanceTo(player.pos) >= S.minDist) break;
    }
    if (o.near) pos.copy(o.near).add(new V3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(24));
    // 昼の空でも浮くよう、体は色を落とした濃い色＋暗い縁取り（裏返しの殻）。輪は明るい色のまま（11-20b）
    const mat = new THREE.MeshLambertMaterial({ color: new THREE.Color(T.color).multiplyScalar(0.45), emissive: T.color, emissiveIntensity: 0.4 });
    const mesh = new THREE.Mesh(enemyGeo, mat);
    const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: T.color }));
    const shell = new THREE.Mesh(enemyGeo, outlineMat); shell.scale.setScalar(1.14);
    mesh.add(ring); mesh.add(shell); mesh.position.copy(pos); mesh.scale.setScalar(0.01); scene.add(mesh);
    const aim = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new V3(), new V3()]),
      new THREE.LineBasicMaterial({ color: T.color, transparent: true, opacity: 0.8 }));
    aim.visible = false; scene.add(aim);
    const size = T.size || 1, hp = (o.hp || T.hp) * (o.hpMul || 1), fireMul = o.fireMul || 1;
    enemies.push({ type, T, mesh, ring, mat, aim, hp, maxHp: hp, size, radius: 2.4 * size, vel: new V3(), pattern: -1,
      fireMul, hpMul: o.hpMul || 1,
      fireT: (1.5 + Math.random() * T.fireInterval) / fireMul, orbit: Math.random() < 0.5 ? 1 : -1, chargeT: 0,
      lockDir: null, flash: 0, spawnT: 0.6 });
  }
  function killEnemy(e) {
    stats.kills++; Sfx.kill(); ult.addCharge(C.ult.killCharge); addGas(C.gasGain.kill, 'kill');
    fx.burst(e.mesh.position, e.T.color, 30);
    spawnCrystal(e.mesh.position);
    scene.remove(e.mesh); scene.remove(e.aim);
    enemies.splice(enemies.indexOf(e), 1);
    if (e.type !== 'boss') augLightning(e); // 連鎖電撃
    // ボスを倒したら手下もまとめて消える（戦闘が終わる）
    if (e.type === 'boss') {
      for (const m of enemies.slice()) { fx.burst(m.mesh.position, m.T.color, 20); scene.remove(m.mesh); scene.remove(m.aim); }
      enemies.length = 0; fx.burst(e.mesh.position, 0xffffff, 80, 2); fx.shake = 0.6; hud.flash('warp'); stats.bossKills = (stats.bossKills || 0) + 1;
    }
  }
  // ボスの攻撃: 扇状の弾幕 → 追尾弾 → ため撃ち → 手下を呼ぶ を順に
  function bossAttack(e, p, dir) {
    const T = e.T; e.pattern = (e.pattern + 1) % 4;
    if (e.pattern === 0) for (const f of L.fanDirections(arr(dir), T.count, T.fanAngle)) fireBullet(p, new V3(f[0], f[1], f[2]), T, false);
    else if (e.pattern === 1) for (let j = 0; j < T.homingCount; j++) fireBullet(p, dir.clone().add(new V3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(0.8)).normalize(), T, true);
    else if (e.pattern === 2) e.chargeT = T.chargeTime;
    else if (enemies.length < T.maxEnemies) for (let j = 0; j < T.minions; j++) spawnEnemy(run.act >= 1 ? 'spread' : 'straight', { near: p, hpMul: e.hpMul, fireMul: e.fireMul });
    stats.bossAttacks = (stats.bossAttacks || 0) + 1;
  }
  function clearEnemies() { for (const e of enemies.slice()) { scene.remove(e.mesh); scene.remove(e.aim); } enemies.length = 0; }

  function updateEnemies(dt, time) {
    for (const e of enemies.slice()) {
      if (!enemies.includes(e)) continue; // 投げた敵の爆発で途中で消えた
      const T = e.T, p = e.mesh.position;
      if (e.spawnT > 0) { e.spawnT -= dt; e.mesh.scale.setScalar(Math.max(0.01, 1 - e.spawnT / 0.6) * e.size); continue; }
      if (e.thrown) { augThrownStep(e, dt); continue; } // 投げられて飛んでいる敵（撃たない）
      // 距離を保ちながらプレイヤーの周りを回る
      const toP = player.pos.clone().sub(p); const d = toP.length(); toP.normalize();
      const tangent = new V3(-toP.z, 0, toP.x).multiplyScalar(e.orbit);
      const desired = toP.clone().multiplyScalar((d - T.keepDist) * 0.15).add(tangent.multiplyScalar(0.8));
      desired.y += (Math.max(C.spawn.minY, Math.min(C.spawn.maxY, player.pos.y + 8)) - p.y) * 0.05;
      if (desired.length() > 1) desired.normalize();
      // 遠い敵（engageDist より遠い）は approachSpeed でゆっくり寄ってくる（11-20。ステージ全体に散らばって出るため）
      e.vel.lerp(desired.multiplyScalar(d > C.spawn.engageDist ? Math.max(T.speed, C.spawn.approachSpeed) : T.speed), Math.min(1, dt * 1.5));
      p.addScaledVector(e.vel, dt);
      e.ring.rotation.x += dt * 2; e.ring.rotation.y += dt * 1.3;
      e.mat.emissiveIntensity = e.flash > 0 ? 1.5 : 0.4 + (e.chargeT > 0 ? 0.8 * Math.sin(time * 30) ** 2 : 0);
      e.flash -= dt;
      // 射撃
      if ((T.shot === 'charge' || T.shot === 'boss') && e.chargeT > 0) {
        e.chargeT -= dt;
        const progress = 1 - e.chargeT / T.chargeTime;
        if (progress < 0.75) e.lockDir = player.pos.clone().sub(p).normalize(); // 75% で照準を固定
        const end = p.clone().addScaledVector(e.lockDir, 200);
        e.aim.geometry.setFromPoints([p.clone(), end]); e.aim.visible = true;
        e.aim.material.opacity = progress < 0.75 ? 0.35 : 0.95;
        if (e.chargeT <= 0) { e.aim.visible = false; fireBullet(p, e.lockDir, T.shot === 'boss' ? Object.assign({}, T, T.chargeShot) : T, false); }
        continue;
      }
      e.fireT -= dt;
      if (e.fireT > 0 || d > 160 || player.dead) continue;
      e.fireT = T.fireInterval / C.difficulty.fireRateMul / e.fireMul * (0.8 + Math.random() * 0.4);
      const dir = player.pos.clone().sub(p).normalize();
      if (T.shot === 'straight') fireBullet(p, dir, T, false);
      else if (T.shot === 'spread') for (const f of L.fanDirections(arr(dir), T.count, T.fanAngle)) fireBullet(p, new V3(f[0], f[1], f[2]), T, false);
      else if (T.shot === 'homing') fireBullet(p, dir, T, true);
      else if (T.shot === 'charge') { e.chargeT = T.chargeTime; }
      else if (T.shot === 'boss') bossAttack(e, p, dir);
    }
  }

  // ---------- 6 弾 ----------
  const bullets = [];
  const bulletGeo = new THREE.SphereGeometry(C.bullet.radius, 10, 8), haloGeo = new THREE.SphereGeometry(C.bullet.radius * C.bullet.haloScale, 10, 8);
  const bulletMats = {};
  // 昼の空・白い雲・草原のどれの上でも見えるよう、明るい色の芯を暗い縁で囲む（11-20b。夜空向けの白い芯＋加算の光から変更）。
  // 霧をかけず、雲より後に描く（雲の中・向こうの弾も見える）
  function bulletMat(color) {
    if (!bulletMats[color]) {
      const c = new THREE.Color(color);
      bulletMats[color] = {
        core: new THREE.MeshBasicMaterial({ color: c.clone().lerp(new THREE.Color(0xffffff), 0.3), transparent: true, fog: false }),
        halo: new THREE.MeshBasicMaterial({ color: c.clone().multiplyScalar(0.22), transparent: true, opacity: 0.6, depthWrite: false, fog: false }),
      };
    }
    return bulletMats[color];
  }
  function fireBullet(from, dir, T, homing) {
    if (bullets.length >= C.difficulty.maxBullets) return; // 処理落ち防止の上限
    const m = bulletMat(T.color);
    const mesh = new THREE.Mesh(bulletGeo, m.core), halo = new THREE.Mesh(haloGeo, m.halo);
    mesh.renderOrder = 6; halo.renderOrder = 5; mesh.add(halo);
    mesh.position.copy(from).addScaledVector(dir, 2); scene.add(mesh);
    bullets.push({ mesh, vel: dir.clone().multiplyScalar(T.bulletSpeed), t: C.bullet.lifetime,
      homing: homing ? T.homingTime : 0, turn: T.turnRate || 0, near: false });
    stats.peakBullets = Math.max(stats.peakBullets || 0, bullets.length);
  }
  function clearBullets() { for (const b of bullets) scene.remove(b.mesh); bullets.length = 0; }
  function updateBullets(dt) {
    const pp = arr(player.pos);
    for (let i = bullets.length - 1; i >= 0; i--) {
      const b = bullets[i], p = b.mesh.position;
      b.t -= dt;
      if (b.homing > 0) {
        b.homing -= dt;
        const speed = b.vel.length();
        const want = player.pos.clone().sub(p).normalize();
        const cur = b.vel.clone().normalize();
        const ang = cur.angleTo(want), maxA = b.turn * dt;
        if (ang > 1e-4) cur.lerp(want, Math.min(1, maxA / ang)).normalize();
        b.vel.copy(cur.multiplyScalar(speed));
      }
      const prev = arr(p);
      p.addScaledVector(b.vel, dt);
      const res = L.classifyBulletPass(prev, arr(p), pp, C.bullet.radius + C.player.radius, C.nearMiss.distance);
      let remove = b.t <= 0 || insideAnyBox(p, 0) || p.y < 0;
      if (res === 'hit' && !isInvuln()) { damagePlayer(C.bullet.damage); remove = true; }
      else if (res && !b.near && !player.dead) {
        // ニアミス、または無敵中のすり抜け
        b.near = true; stats.nearMiss++; Sfx.nearMiss();
        addGas(C.nearMiss.dashRefill, res === 'hit' ? (player.dashInvulnT > 0 ? 'passDash' : 'passHurt') : 'near');
        hud.popup(res === 'hit' ? 'すり抜け!' : 'ニアミス');
      }
      if (remove) { scene.remove(b.mesh); bullets.splice(i, 1); }
    }
  }

  // ---------- 7 結晶 ----------
  const crystals = [];
  let wireTarget = null;
  const wireMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 1, 6).rotateX(Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x3b3530 })); // 昼の空で見えるよう濃い色の綱（11-20b。夜空向けの光る線から変更）
  wireMesh.visible = false; scene.add(wireMesh);
  const crystalGeo = new THREE.OctahedronGeometry(C.crystal.radius, 0);
  const targetRing = new THREE.Mesh(new THREE.TorusGeometry(1.8, 0.1, 6, 32),
    new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true }));
  targetRing.renderOrder = 10; targetRing.visible = false; scene.add(targetRing);
  { // 白い空・雲の上でも見えるよう、後ろに暗い太めの輪を敷く（11-20b）
    const back = new THREE.Mesh(new THREE.TorusGeometry(1.8, 0.22, 6, 32), new THREE.MeshBasicMaterial({ color: 0x101418, depthTest: false, transparent: true, opacity: 0.55 }));
    back.renderOrder = 9; targetRing.add(back);
  }
  function spawnCrystal(pos) {
    const cfg = Object.assign({}, C.crystal, stage.current().crystal || {});
    const mesh = new THREE.Mesh(crystalGeo, new THREE.MeshBasicMaterial({ color: 0x60ffff, transparent: true }));
    const shell = new THREE.Mesh(crystalGeo, outlineMat); shell.scale.setScalar(1.25); mesh.add(shell); // 暗い縁取り（11-20b）
    mesh.position.copy(pos); scene.add(mesh); stats.crystals++;
    const removed = L.pushCrystal(crystals, { mesh, t: cfg.lifetime, locked: false }, cfg.maxCount);
    for (const r of removed) { if (r.locked) { crystals.unshift(r); continue; } scene.remove(r.mesh); }
  }
  function removeCrystal(c) { const i = crystals.indexOf(c); if (i >= 0) crystals.splice(i, 1); scene.remove(c.mesh); }
  function clearCrystals() { for (const c of crystals.slice()) removeCrystal(c); wireTarget = null; }
  function updateCrystals(dt, time) {
    for (const c of crystals.slice()) {
      if (!c.locked) c.t -= dt;
      c.mesh.rotation.y += dt * 2;
      c.mesh.material.opacity = c.t < 2 ? (Math.sin(time * 20) > 0 ? 1 : 0.25) : 1;
      if (c.t <= 0) removeCrystal(c);
    }
    // ワイヤーの刺し先: 照準の近く（甘め）の結晶 → 敵 → 照準の先の柱・足場 → 照準の近くの破片
    wireTarget = player.wire ? null : pickWireTarget();
    targetRing.visible = !!wireTarget;
    if (wireTarget) {
      targetRing.position.copy(wireTarget.point); targetRing.quaternion.copy(camera.quaternion);
      const s = wireTarget.kind === 'crystal' || wireTarget.kind === 'enemy' ? 1 : Math.max(0.25, camera.position.distanceTo(wireTarget.point) * 0.012);
      targetRing.scale.setScalar(s);
      targetRing.material.color.setHex(wireTarget.kind === 'crystal' ? 0x60ffff : wireTarget.kind === 'enemy' ? 0xff6060 : 0xffffff);
    }
    // ワイヤーの線
    if (player.wire) {
      const a = anchorPoint(player.wire), from = player.pos.clone().addScaledVector(rightVec(), 0.3);
      const len = from.distanceTo(a);
      wireMesh.position.copy(from).lerp(a, 0.5); wireMesh.lookAt(a); wireMesh.scale.set(1, 1, len); wireMesh.visible = true;
      wireMesh.material.color.setHex(player.wire.kind === 'crystal' ? 0x1590a8 : player.wire.kind === 'enemy' ? 0xc03838 : 0x3b3530);
    } else wireMesh.visible = false;
  }
  function pickWireTarget() {
    const W = C.wire, cam = arr(camera.position), aim = arr(forward());
    const ci = L.pickWarpTarget(cam, aim, crystals.map((c) => arr(c.mesh.position)), W.aimAngle, W.range);
    if (ci >= 0) return { kind: 'crystal', ref: crystals[ci], point: crystals[ci].mesh.position.clone() };
    const live = enemies.filter((e) => e.spawnT <= 0);
    const ei = L.pickWarpTarget(cam, aim, live.map((e) => arr(e.mesh.position)), W.enemyAimAngle, W.range);
    if (ei >= 0) return { kind: 'enemy', ref: live[ei], point: live[ei].mesh.position.clone() };
    ray.set(camera.position, forward());
    let best = W.range, hitP = null, hitB = null;
    for (const b of boxes) {
      const h = ray.intersectBox(b.box, tmpV);
      if (h) { const d = h.distanceTo(camera.position); if (d < best && d > 2) { best = d; hitP = h.clone(); hitB = b; } }
    }
    // 見本の区画の岩の箱なら、刺す点を同じ視線が見た目の岩に当たる点へ寄せる（箱と岩の面の隙間で宙に刺さらないように。11-20e）
    if (hitP && hitB.plot && window.Plot) hitP = Plot.snap(camera.position, forward(), best, hitP);
    if (hitP) return { kind: 'surface', ref: null, point: hitP };
    const di = L.pickWarpTarget(cam, aim, feel.debrisPos.map(arr), W.debrisAimAngle, W.range);
    if (di >= 0) return { kind: 'debris', ref: null, point: feel.debrisPos[di].clone() };
    return null;
  }

  // ---------- 8 ステージ ----------
  // spec があればラン（分岐マップ）の戦闘、なければ従来の単発ステージ（URL の ?stage=N。確認用）
  const stage = {
    idx: 0, spec: null, wave: 0, state: 'intro', timer: 2,
    current() { return this.spec || C.stages[Math.min(this.idx, C.stages.length - 1)]; },
    playing() { return this.state === 'intro' || this.state === 'between' || this.state === 'fight'; },
    start(idx) { this.spec = null; this.idx = idx; this.begin(false); },
    startSpec(spec) { this.spec = spec; this.begin(true); },
    begin(keepHp) {
      this.wave = 0; this.state = 'intro'; this.timer = 2;
      clearEnemies(); clearBullets(); clearCrystals(); resetPlayer(keepHp); ult.cancel();
      const st = this.current();
      hud.message(st.name, 'ウェーブ ' + st.waves.length + (st.hpMul ? '　敵の体力 ×' + st.hpMul.toFixed(2) + '・攻撃 ×' + st.fireMul.toFixed(2) : ''));
    },
    spawnWave() {
      const w = this.current().waves[this.wave], rest = Object.assign({}, w);
      const st = this.current(), mul = { hpMul: st.hpMul || 1, fireMul: st.fireMul || 1 };
      if (rest.boss) { spawnEnemy('boss', { hp: st.bossHp, fireMul: mul.fireMul, hpMul: 1 }); delete rest.boss; } // ボスは数の倍率をかけず、体力は面ごとの値のまま（攻撃の頻度だけ上がる）
      for (const t of L.expandWave(rest, C.difficulty.enemyCountMul)) spawnEnemy(t, mul);
      this.state = 'fight'; hud.message('', '');
    },
    onDeath() {
      this.state = 'dead';
      if (this.spec) { run.onDeath(); return; }
      hud.message('撃墜', 'R でステージをやり直す');
    },
    update(dt) {
      if (this.state === 'intro' || this.state === 'between') {
        this.timer -= dt; if (this.timer <= 0) this.spawnWave();
      } else if (this.state === 'fight' && enemies.length === 0) {
        this.wave++;
        if (this.wave >= this.current().waves.length) {
          clearBullets();
          if (this.spec) { this.state = 'clear'; this.timer = 1.6; hud.message(this.current().waves[0].boss ? 'ボス撃破' : 'クリア', ''); }
          else if (this.idx >= C.stages.length - 1) { this.state = 'allclear'; hud.message('全ステージクリア', 'R で最初から'); }
          else { this.state = 'clear'; hud.message(this.current().name + ' クリア', 'Enter で次のステージ'); }
        } else { this.state = 'between'; this.timer = 1.5; hud.message('ウェーブ ' + (this.wave + 1), ''); }
      }
      // ラン: クリアの文字を少し見せてから報酬の画面へ
      if (this.spec && this.state === 'clear') { this.timer -= dt; if (this.timer <= 0) { this.state = 'menu'; hud.message('', ''); run.onFightClear(); } }
      if (!this.spec) {
        if (consume('KeyR')) this.start(this.state === 'allclear' ? 0 : this.idx);
        if (consume('Enter') && this.state === 'clear') this.start(this.idx + 1);
      } else if (consume('KeyR') && ui.kind === 'death') run.newRun();
    },
  };

  // ---------- 8b ラン（分岐マップ・報酬・武器選択・進化） ----------
  // 面ごとに分岐マップを下から上へ。マスは 通常戦・強敵・休憩、最後にボス。1 面の半分で武器選択、2 面の始めと半分で進化
  const runMode = !params.has('stage');
  const RC = C.run;
  const TYPE_NAME = { fight: '通常戦', elite: '強敵', rest: '休憩', boss: 'ボス' };
  const run = {
    act: 0, map: null, cur: null, path: [], rng: null, fights: 0, log: [], queue: [], midDone: false, seed: 0,
    newRun() {
      this.seed = Number(params.get('seed')) || RC.seed || ((Math.random() * 1e9) | 0);
      this.rng = L.makeRng(this.seed); this.fights = 0; this.log = [];
      augRng = L.makeRng(this.seed + 7919); // オーグメントの候補は別の乱数で選ぶ（マップの並びを変えないため）
      // 武器・強化・報酬の効き目を初期状態へ。武器と強化は最初のマップで選んだテスト用の装備（既定はマシンガン・強化なし。
      // URL の ?weapon= / ?up= は確認用にそのまま効く。10b 節）
      loadout.apply();
      Object.assign(weapon.state.mods, { damageMul: 1, rateMul: 1 });
      ult.state.mods.chargeMul = 1; ult.state.charge = 0;
      player.maxHp = C.player.maxHp; player.hp = player.maxHp; player.gasGainMul = 1; player.dead = false;
      stage.spec = { name: '', waves: [{}] }; stage.state = 'menu'; clearEnemies(); clearBullets(); clearCrystals();
      this.startAct(Number(params.get('act') || 0));
      if (params.get('boss') === '1') { this.queue = []; this.cur = this.map.rows[RC.map.rows - 1].find(Boolean); this.choose(this.map.boss); } // 確認用: いきなりその面のボス
    },
    actCfg() { return RC.acts[this.act]; },
    startAct(i) {
      this.act = i; this.map = L.generateActMap(this.rng, RC.map); this.cur = null; this.path = []; this.midDone = false;
      this.queue = this.actCfg().startEvent ? [this.actCfg().startEvent] : [];
      this.next();
    },
    // 次の画面（出来事の列が空ならマップ）
    next() {
      const ev = this.queue.shift();
      if (!ev) return ui.showMap();
      if (ev === 'weapon') return ui.showWeapon();
      if (ev === 'up1' || ev === 'up2') return ui.showUpgrade(ev === 'up1' ? 1 : 2);
      if (ev === 'rest') return ui.showRest();
      if (ev === 'augment') return ui.showAugment();
      if (ev === 'nextAct') return this.startAct(this.act + 1);
      if (ev === 'victory') return ui.showVictory();
      if (ev.reward) return ui.showReward(ev.reward);
      return this.next();
    },
    // 面の半分まで進んだら、その面の出来事（武器選択・進化）を差し込む
    afterNode() {
      const A = this.actCfg();
      if (!this.midDone && A.midEvent && this.cur && this.cur.type !== 'boss' && this.cur.r >= RC.midRow - 1) { this.midDone = true; this.queue.push(A.midEvent); }
    },
    choose(node) {
      this.cur = node; this.path.push(node); this.log.push(node.type[0]);
      if (node.type === 'rest') { this.queue = ['rest']; this.afterNode(); this.next(); return; }
      const A = this.actCfg();
      const step = this.act * (RC.map.rows + 1) + (node.type === 'boss' ? RC.map.rows : node.r); // 0（最初の戦闘）〜 14（第3面のボス）
      const scale = { hpMul: 1 + RC.scale.hpPerStep * step, fireMul: 1 + RC.scale.firePerStep * step };
      stats.maxStep = Math.max(stats.maxStep || 0, step);
      const spec0 = node.type === 'boss'
        ? { name: A.name + ' ボス', waves: [{ boss: 1 }], crystal: A.crystal, bossHp: A.bossHp }
        : Object.assign(L.buildFight(this.act, node.r, node.type, this.rng, RC.fights), { name: A.name + '  ' + (node.r + 1) + '段目 ' + TYPE_NAME[node.type], crystal: A.crystal });
      const spec = Object.assign(spec0, scale);
      ui.close(); stage.startSpec(spec);
      if (params.get('smoke') !== '1') lockPointer();
    },
    onFightClear() {
      this.fights++;
      // オーグメント: 戦闘に every 回勝つごとに、いつもの報酬のあとで選ぶ（11-20 人間決定。最後のボスの後は出さない）
      const last = this.cur.type === 'boss' && this.act >= RC.acts.length - 1;
      const augEv = !last && this.fights % C.augments.every === 0 && augPool().length ? ['augment'] : [];
      if (this.cur.type === 'boss') {
        player.hp = Math.min(player.maxHp, player.hp + player.maxHp * RC.bossHeal);
        this.queue = [{ reward: 'boss' }].concat(augEv, [last ? 'victory' : 'nextAct']);
      } else { this.queue = [{ reward: this.cur.type }].concat(augEv); this.afterNode(); }
      this.next();
    },
    onDeath() { if (params.get('smoke') === '1') ui.showDeath(); else setTimeout(() => ui.showDeath(), 1200); }, // 撃墜の文字を少し見せてから
  };

  // 報酬の効き目（v は config の値。強敵・ボスは eliteMul 倍）
  const REWARDS = {
    heal: { desc: (v) => '体力を最大の ' + Math.round(v * 100) + '% 回復', apply: (v) => { player.hp = Math.min(player.maxHp, player.hp + player.maxHp * v); } },
    maxhp: { desc: (v) => '最大体力 +' + Math.round(v) + '（その分回復）', apply: (v) => { player.maxHp += v; player.hp += v; } },
    damage: { desc: (v) => '威力 +' + Math.round(v * 100) + '%', apply: (v) => { weapon.state.mods.damageMul += v; } },
    rate: { desc: (v) => '連射 +' + Math.round(v * 100) + '%', apply: (v) => { weapon.state.mods.rateMul += v; } },
    gas: { desc: (v) => 'ガスの回復量 +' + Math.round(v * 100) + '%（撃破・最高速・結晶など）', apply: (v) => { player.gasGainMul += v; } }, // 11-19 に「回復が速くなる」→回復量（時間では戻らなくなったため）
    ult: { desc: (v) => 'ウルトのたまりが ' + Math.round(v * 100) + '% 速くなる', apply: (v) => { ult.state.mods.chargeMul += v; } },
  };

  // ラン中の画面（マップ・報酬・武器選択・進化・休憩・撃墜・全クリア）。マウスで選ぶので、開いている間は視点の固定を外す
  const ui = {
    open: false, kind: '', options: [], onPick: null,
    show(kind, title, sub, body, options, onPick) {
      this.open = true; this.kind = kind; this.options = options; this.onPick = onPick;
      const el = document.getElementById('run');
      document.getElementById('run-title').textContent = title;
      document.getElementById('run-sub').textContent = sub;
      document.getElementById('run-body').innerHTML = body;
      document.getElementById('run-foot').textContent = this.status();
      el.style.display = 'flex'; hud.start.style.display = 'none'; hud.pause.style.display = 'none';
      if (document.pointerLockElement) document.exitPointerLock();
      mouseLeft = false; wireHeld = false;
      run.log.push(kind[0].toUpperCase());
    },
    close() { this.open = false; this.kind = ''; document.getElementById('run').style.display = 'none'; },
    pick(i) { const f = this.onPick, o = this.options[i]; if (!f || o === undefined) return; Sfx.init(); f(o, i); },
    status() {
      const w = C.weaponInfo[weapon.state.type], up = weapon.state.up;
      return '体力 ' + Math.ceil(player.hp) + '/' + player.maxHp + '　武器 ' + (w ? w.name : 'マシンガン') + (up && w ? '［' + w[up][0] + '］' : '')
        + '　威力 ×' + weapon.state.mods.damageMul.toFixed(2) + '　連射 ×' + weapon.state.mods.rateMul.toFixed(2)
        + (aug.owned.size ? '　オーグメント ' + augNames().join('・') : '');
    },
    cards(list) {
      return '<div class="cards">' + list.map((c, i) => '<button class="card" data-i="' + i + '"><b>' + c.name + '</b><span>' + c.desc + '</span></button>').join('') + '</div>';
    },
    showMap() {
      const A = run.actCfg(), map = run.map, opts = L.nextChoices(map, run.cur);
      const W = 560, H = 500, rows = map.rows.length, lanes = RC.map.lanes;
      const X = (n) => n.type === 'boss' ? W / 2 : 100 + n.l * (W - 200) / (lanes - 1);
      const Y = (n) => n.type === 'boss' ? 46 : H - 46 - n.r * (H - 150) / (rows - 1);
      const inPath = (a, b) => { const i = run.path.indexOf(a); return i >= 0 && run.path[i + 1] === b; };
      let svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="map">';
      // ランの最初のマップだけ、下にテスト用の装備選択を出す（10b 節。選び直すと下の線の出し消しも変わる）
      const atStart = !run.cur && run.fights === 0 && params.get('smoke') !== '1';
      // 面の半分の出来事の線（テスト用の装備では武器選択・進化がないので出さない）
      if (A.midEvent && !run.midDone && (atStart || !loadout.test())) {
        const y = H - 46 - (RC.midRow - 0.5) * (H - 150) / (rows - 1);
        svg += '<g class="mid-event"><line x1="40" x2="' + (W - 40) + '" y1="' + y + '" y2="' + y + '" class="mid"/><text x="' + (W - 40) + '" y="' + (y - 6) + '" class="midt">ここを越えると' + (A.midEvent === 'weapon' ? '武器選択' : '進化') + '</text></g>';
      }
      for (const row of map.rows) for (const n of row) {
        if (!n) continue;
        const nx = n.r === rows - 1 ? [map.boss] : n.next.map((l) => map.rows[n.r + 1][l]);
        for (const m of nx) svg += '<line x1="' + X(n) + '" y1="' + Y(n) + '" x2="' + X(m) + '" y2="' + Y(m) + '" class="road' + (inPath(n, m) ? ' walked' : '') + '"/>';
      }
      const all = map.rows.flat().filter(Boolean).concat([map.boss]);
      for (const n of all) {
        const i = opts.indexOf(n), visited = run.path.includes(n);
        const cls = 'node ' + n.type + (i >= 0 ? ' avail' : '') + (visited ? ' visited' : '') + (i < 0 && !visited && run.cur && n.r <= run.cur.r ? ' past' : '');
        const r = n.type === 'boss' ? 32 : 22, label = { fight: '戦', elite: '強', rest: '休', boss: 'ボス' }[n.type];
        svg += '<g class="' + cls + '"' + (i >= 0 ? ' data-i="' + i + '"' : '') + '><circle cx="' + X(n) + '" cy="' + Y(n) + '" r="' + r + '"/><text x="' + X(n) + '" y="' + (Y(n) + 6) + '">' + label + '</text></g>';
      }
      svg += '</svg><div class="legend">戦＝通常戦　強＝強敵（敵が多い・報酬の効き目 2 倍）　休＝休憩（回復か鍛錬）</div>';
      this.show('map', A.name + '（' + (run.act + 1) + '/' + RC.acts.length + '）', run.cur ? '次に進むマスを選ぶ（光っているマス）' : '最初のマスを選ぶ（光っているマス）。下から上へ進み、最後にボス', svg, opts, (n) => run.choose(n));
      const body = document.getElementById('run-body');
      body.classList.toggle('with-pick', atStart); // 装備選択を出すときはマップを小さめにして画面に収める
      if (atStart) loadout.mountRun(body);
    },
    showReward(kind) {
      const mul = kind === 'fight' ? 1 : RC.eliteMul, pool = RC.rewards.slice(), list = [];
      while (list.length < 3 && pool.length) list.push(pool.splice((run.rng() * pool.length) | 0, 1)[0]);
      const cards = list.map((r) => ({ name: r.name, desc: REWARDS[r.id].desc(r.v * mul), r }));
      const title = kind === 'boss' ? 'ボス撃破' : kind === 'elite' ? '強敵を倒した' : 'クリア';
      const sub = (kind === 'boss' ? '体力が全回復した。' : '') + '報酬を 1 つ選ぶ' + (mul > 1 ? '（効き目 2 倍）' : '');
      this.show('reward', title, sub, this.cards(cards), cards, (c) => { REWARDS[c.r.id].apply(c.r.v * mul); stats['rw_' + c.r.id] = (stats['rw_' + c.r.id] || 0) + 1; run.next(); });
    },
    showRest() {
      const R = RC.rest;
      const cards = [{ name: '休む', desc: '体力を最大の ' + Math.round(R.heal * 100) + '% 回復', id: 'heal' }, { name: '鍛錬', desc: '威力 +' + Math.round(R.train * 100) + '%', id: 'train' }];
      this.show('rest', '休憩', 'どちらか 1 つ', this.cards(cards), cards, (c) => {
        if (c.id === 'heal') player.hp = Math.min(player.maxHp, player.hp + player.maxHp * R.heal); else weapon.state.mods.damageMul += R.train;
        run.next();
      });
    },
    showWeapon() {
      if (loadout.test()) return run.next(); // テスト用の装備で進んでいるときは選ばない（10b 節）
      const ids = ['gatling', 'rifle', 'missile', 'sword'];
      const cards = ids.map((id) => ({ id, name: C.weaponInfo[id].name, desc: C.weaponInfo[id].desc }));
      this.show('weapon', '武器を選ぶ', run.actCfg().name + 'の半分まで来た。ここからの通常攻撃を 1 つ選ぶ（マシンガンと取り替え）', this.cards(cards), cards, (c) => {
        weapon.state.type = c.id; weapon.setUpgrade(''); stats.runWeapon = c.id; run.next();
      });
    },
    showUpgrade(level) {
      if (loadout.test()) return run.next(); // テスト用の装備で進んでいるときは進化しない（10b 節）
      const w = C.weaponInfo[weapon.state.type];
      let codes;
      if (level === 1) codes = ['A1', 'B1'];
      else codes = weapon.state.up ? [weapon.state.up[0] + '2'] : [];
      if (!w || !codes.length) return run.next(); // 武器を持っていない・1 段目がない ときは飛ばす
      const cards = codes.map((code) => ({ code, name: w[code][0], desc: w[code][1] }));
      const sub = level === 1 ? w.name + 'の進化先を選ぶ（A と B で性格が変わる。2 段目は同じ方向に進む）' : w.name + 'が 2 段目に進化する';
      this.show('upgrade', '進化（' + level + ' 段目）', sub, this.cards(cards), cards, (c) => { weapon.setUpgrade(c.code); stats.runUp = c.code; run.next(); });
    },
    showDeath() {
      const cards = [{ name: '最初から', desc: '第1面からやり直す（R でも可）' }];
      this.show('death', '撃墜', run.actCfg().name + (run.cur ? ' ' + (run.cur.type === 'boss' ? 'ボス' : (run.cur.r + 1) + '段目') : '') + 'で力尽きた。戦闘 ' + run.fights + ' 回クリア', this.cards(cards), cards, () => run.newRun());
    },
    // オーグメント: 持っていないもの（今の武器に合うもの）から choices 枚。選ぶとすぐ効く
    showAugment() {
      const ids = L.pickDistinct(augPool(), C.augments.choices, augRng);
      if (!ids.length) return run.next();
      const cards = ids.map((id) => ({ id, name: AUG[id].name, desc: AUG[id].desc }));
      this.show('augment', 'オーグメント', '動きや撃ち方を変える強化を 1 つ（戦闘 ' + C.augments.every + ' 回ごと）', this.cards(cards), cards, (c) => {
        aug.owned.add(c.id); stats.augs = augNames().join('・'); run.next();
      });
    },
    showVictory() {
      const cards = [{ name: 'もう一度', desc: '新しいマップで第1面から' }];
      stats.victory = true;
      this.show('victory', '全 ' + RC.acts.length + ' 面クリア', '戦闘 ' + run.fights + ' 回・撃破 ' + stats.kills, this.cards(cards), cards, () => run.newRun());
    },
    // 自動操縦（?smoke=1）での選び方: マスは ?pick=（fight / elite / rest）を優先、武器は ?weapon=、進化は ?branch=B なら B
    autoPick() {
      if (this.kind === 'death' || this.kind === 'victory' || params.get('stopat') === this.kind) return; // ?stopat=画面の種類 でその画面のまま止める（撮影用）
      let i = 0;
      if (this.kind === 'map') { const want = params.get('pick'); const j = this.options.findIndex((n) => n.type === want); if (j >= 0) i = j; }
      if (this.kind === 'weapon') { const j = this.options.findIndex((c) => c.id === params.get('weapon')); if (j >= 0) i = j; }
      if (this.kind === 'upgrade' && params.get('branch') === 'B') i = this.options.length - 1;
      if (this.kind === 'augment') { const j = this.options.findIndex((c) => c.id === params.get('augpick')); if (j >= 0) i = j; }
      this.pick(i);
    },
  };
  document.getElementById('run-body').addEventListener('click', (e) => {
    const t = e.target.closest('[data-i]'); if (t) ui.pick(Number(t.dataset.i));
  });

  // ---------- 9 演出 ----------
  const fx = {
    shake: 0, parts: [],
    burst(pos, color, n, k = 1) {
      const mat = new THREE.PointsMaterial({ color, size: 0.5 * Math.max(0.5, k), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
      const geo = new THREE.BufferGeometry(); const ps = new Float32Array(n * 3); const vs = [];
      for (let i = 0; i < n; i++) { ps[i * 3] = pos.x; ps[i * 3 + 1] = pos.y; ps[i * 3 + 2] = pos.z;
        vs.push(new V3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar((6 + Math.random() * 14) * k)); }
      geo.setAttribute('position', new THREE.BufferAttribute(ps, 3));
      const pts = new THREE.Points(geo, mat); scene.add(pts); this.parts.push({ pts, vs, t: 0.6 });
    },
    flash(kind) { hud.flash(kind); },
    update(dt) {
      for (let i = this.parts.length - 1; i >= 0; i--) {
        const p = this.parts[i]; p.t -= dt; const a = p.pts.geometry.attributes.position;
        for (let j = 0; j < p.vs.length; j++) { a.array[j * 3] += p.vs[j].x * dt; a.array[j * 3 + 1] += p.vs[j].y * dt; a.array[j * 3 + 2] += p.vs[j].z * dt; }
        a.needsUpdate = true; p.pts.material.opacity = Math.max(0, p.t / 0.6);
        if (p.t <= 0) { scene.remove(p.pts); p.pts.geometry.dispose(); p.pts.material.dispose(); this.parts.splice(i, 1); }
      }
      this.shake = Math.max(0, this.shake - dt);
    },
  };
  // 速度線: 高速時にプレイヤー前方へ置いた短い線が後ろへ流れていく
  const streaks = [];
  {
    const mat = new THREE.LineBasicMaterial({ color: 0xcfe0ff, transparent: true, opacity: 0 });
    for (let i = 0; i < 70; i++) {
      const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new V3(), new V3(0, 0, 1)]), mat);
      l.frustumCulled = false; scene.add(l); streaks.push(l);
    }
  }
  function updateStreaks() {
    const speed = player.vel.length();
    const k = Math.max(0, Math.min(1, (speed - C.player.maxSpeed - 3) / 30));
    streaks[0].material.opacity = k * 0.7;
    if (k <= 0) return;
    const dir = player.vel.clone().normalize();
    for (const l of streaks) {
      const a = l.geometry.attributes.position;
      const head = new V3(a.array[0], a.array[1], a.array[2]);
      const rel = head.clone().sub(player.pos);
      if (rel.dot(dir) < -4 || rel.length() > 40) {
        const side = new V3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(4 + Math.random() * 10);
        head.copy(player.pos).addScaledVector(dir, 10 + Math.random() * 25).add(side);
      }
      const tail = head.clone().addScaledVector(dir, -(1 + speed * 0.08));
      a.array.set([head.x, head.y, head.z, tail.x, tail.y, tail.z]); a.needsUpdate = true;
    }
  }
  const pose = { lean: 0, bank: 0, stretch: 0 };
  let camRoll = 0;
  function updateCamera(dt) {
    const o = C.camera.offset;
    const f = forward(), r = rightVec(), up = new V3().crossVectors(r, f).normalize();
    camRoll += ((player.wire ? -player.vel.dot(rightVec()) * C.camera.wireRoll : 0) - camRoll) * Math.min(1, 6 * dt);
    camera.rotation.set(player.pitch, player.yaw, camRoll);
    camera.position.copy(player.pos).addScaledVector(r, o[0]).addScaledVector(up, o[1]).addScaledVector(f, -o[2]);
    camera.position.add(speedFx.lag); // ダッシュ開始でカメラが置いていかれる
    camera.position.y = Math.max(C.world.floorY + 0.8, camera.position.y); // 地面の下にもぐらない（11-20b）
    if (fx.shake > 0) camera.position.add(new V3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(fx.shake));
    const target = C.camera.fov + Math.min(C.camera.speedFovMax, Math.max(0, player.vel.length() - C.player.maxSpeed) * C.camera.speedFov);
    const zoom = weapon.zoom(), fovT = target + (C.weapons.rifle.zoomFov - target) * zoom;
    camera.fov += (fovT - camera.fov) * Math.min(1, (zoom > 0 ? 20 : C.camera.fovLerp) * dt); camera.updateProjectionMatrix();
    playerMesh.position.copy(player.pos);
    // 姿勢: 進む向きへ前傾、横移動でバンク、ガス噴射中は機体が伸びる
    const PO = C.feel.posture, k = Math.min(1, PO.smooth * dt);
    const vf = player.vel.dot(flatForward()) / C.player.maxSpeed, vs = player.vel.dot(rightVec()) / C.player.maxSpeed;
    pose.lean += (Math.max(-1, Math.min(1, vf)) * PO.lean - pose.lean) * k;
    pose.bank += (-Math.max(-1, Math.min(1, vs)) * PO.bank - pose.bank) * k;
    pose.stretch += ((player.gasT > 0 ? PO.stretch : 0) - pose.stretch) * Math.min(1, 25 * dt);
    playerMesh.rotation.set(player.pitch - pose.lean, player.yaw, pose.bank, 'YXZ');
    playerMesh.scale.set(1 - pose.stretch * 0.3, 1 - pose.stretch * 0.3, 1 + pose.stretch);
    playerMesh.visible = !player.dead && !(player.invulnT > 0 && Math.floor(performance.now() / 60) % 2 === 0);
  }

  // ---------- 9b 速さの演出 ----------
  // 放射ブラー＋色収差＋周辺減光（後処理）、集中線（2D 重ね）、残像、カメラの置き去り、視野角の瞬間拡大
  const speedFx = (function () {
    const S = C.speedFx;
    const rtOpts = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    const makeRT = () => {
      const w = innerWidth * renderer.getPixelRatio(), h = innerHeight * renderer.getPixelRatio();
      return (renderer.capabilities.isWebGL2 && THREE.WebGLMultisampleRenderTarget)
        ? new THREE.WebGLMultisampleRenderTarget(w, h, rtOpts) : new THREE.WebGLRenderTarget(w, h, rtOpts);
    };
    let rt = makeRT();
    // 明るい所のにじみ（11-20b）: 4 分の 1 の大きさで明るい所だけを取り出し、縦横にぼかして最後に足す
    const BL = C.scenery.bloom;
    const makeSmall = () => new THREE.WebGLRenderTarget(Math.max(1, Math.floor(innerWidth * renderer.getPixelRatio() / 4)), Math.max(1, Math.floor(innerHeight * renderer.getPixelRatio() / 4)), rtOpts);
    let b1 = makeSmall(), b2 = makeSmall();
    const QUAD_VS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
    const brightMat = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, threshold: { value: BL.threshold } }, vertexShader: QUAD_VS, depthTest: false, depthWrite: false,
      fragmentShader: [
        'uniform sampler2D tDiffuse; uniform float threshold; varying vec2 vUv;',
        'void main(){ vec3 c = texture2D(tDiffuse, vUv).rgb; float l = dot(c, vec3(0.3, 0.55, 0.15));',
        '  gl_FragColor = vec4(c * smoothstep(threshold, threshold + 0.25, l), 1.0); }'].join('\n'),
    });
    const blurMat = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, step: { value: new THREE.Vector2() } }, vertexShader: QUAD_VS, depthTest: false, depthWrite: false,
      fragmentShader: [
        'uniform sampler2D tDiffuse; uniform vec2 step; varying vec2 vUv;',
        'void main(){ vec3 c = texture2D(tDiffuse, vUv).rgb * 0.227;',
        '  c += (texture2D(tDiffuse, vUv + step * 1.38).rgb + texture2D(tDiffuse, vUv - step * 1.38).rgb) * 0.316;',
        '  c += (texture2D(tDiffuse, vUv + step * 3.23).rgb + texture2D(tDiffuse, vUv - step * 3.23).rgb) * 0.070;',
        '  gl_FragColor = vec4(c, 1.0); }'].join('\n'),
    });
    const postMat = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, tBloom: { value: null }, bloom: { value: BL.strength }, amount: { value: 0 }, center: { value: new THREE.Vector2(0.5, 0.5) },
        blur: { value: S.blur }, chroma: { value: S.chroma }, vignette: { value: S.vignette },
        clear: { value: new THREE.Vector2(S.blurClear[0], S.blurClear[1]) } },
      vertexShader: QUAD_VS,
      fragmentShader: [
        'uniform sampler2D tDiffuse, tBloom; uniform float amount, blur, chroma, vignette, bloom; uniform vec2 center, clear; varying vec2 vUv;',
        'void main(){',
        '  vec2 dir = vUv - center; float d = length(dir); vec3 col = vec3(0.0);',
        // 照準のまわり（画面中央）はぼかさない。流れの中心が端へ寄っても中央は見える
        '  float keep = smoothstep(clear.x, clear.y, length(vUv - 0.5));',
        '  float b = amount * blur * d * 2.0 * keep; vec2 ca = dir * amount * chroma * 2.0 * keep;',
        '  for (int i = 0; i < 10; i++) { float t = float(i) / 9.0; vec2 uv = vUv - dir * b * t;',
        '    col.r += texture2D(tDiffuse, uv + ca).r; col.g += texture2D(tDiffuse, uv).g; col.b += texture2D(tDiffuse, uv - ca).b; }',
        '  col /= 10.0;',
        '  col += texture2D(tBloom, vUv).rgb * bloom;',
        // 色の調子（11-20b）: 少し鮮やかに・明るい所を柔らかく。画面の四隅をわずかに落とす
        '  float l = dot(col, vec3(0.3, 0.55, 0.15)); col = mix(vec3(l), col, 1.1);',
        '  col = col / (1.0 + max(col - 0.85, 0.0) * 0.8);',
        '  col *= 1.0 - (0.1 + amount * vignette) * smoothstep(0.3, 0.85, length(vUv - 0.5) * 1.4);',
        '  gl_FragColor = vec4(col, 1.0);',
        '}'].join('\n'),
      depthTest: false, depthWrite: false,
    });
    const postScene = new THREE.Scene(), postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), postMat); quad.frustumCulled = false;
    postScene.add(quad);
    const pass = (m, target) => { quad.material = m; renderer.setRenderTarget(target); renderer.render(postScene, postCam); };
    addEventListener('resize', () => { rt.dispose(); rt = makeRT(); b1.dispose(); b2.dispose(); b1 = makeSmall(); b2 = makeSmall(); lines.width = innerWidth; lines.height = innerHeight; });

    const lines = document.getElementById('speedlines');
    lines.width = innerWidth; lines.height = innerHeight;
    const g2 = lines.getContext('2d');

    const ghosts = [];
    const ghostMat = new THREE.MeshBasicMaterial({ color: 0x80e8ff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    let ghostT = 0;

    // lag はカメラの遅れ（自機の後ろの決まった位置からのずれ）、lagVel はその速さ（11-20d）
    const fx = { amount: 0, lag: new V3(), lagVel: new V3(), center: new THREE.Vector2(0.5, 0.5) };
    fx.onDash = function (dir) {
      this.amount = 1;
      // カメラを一瞬で動かさず、遅れの速さだけ与える（自機は噴射の速さで先へ出て、カメラは少し遅れてついていく）。
      // 下の update のばね（減衰がちょうど振動しない強さ）で、camLagTime 秒後に遅れが camLag m になり、そこから戻る
      this.lagVel.addScaledVector(dir, -S.camLag * Math.E / S.camLagTime);
      camera.fov += S.fovPunch; camera.updateProjectionMatrix();
    };
    fx.update = function (dt) {
      const dashing = player.gasT > 0;
      const excess = Math.max(0, player.vel.length() - C.player.maxSpeed);
      const target = dashing ? 1 : Math.min(S.speedMax, excess / S.speedFull);
      this.amount = target > this.amount ? target : this.amount + (target - this.amount) * Math.min(1, S.decay * dt);
      { // 遅れのばねを dt だけ進める（厳密解なので dt が大きくても暴れない）: x←(x+(v+ωx)dt)e^(−ωdt)、v←(v−ω(v+ωx)dt)e^(−ωdt)
        const w = 1 / S.camLagTime, e = Math.exp(-w * dt), k = this.lagVel.clone().addScaledVector(this.lag, w);
        this.lag.addScaledVector(k, dt).multiplyScalar(e);
        this.lagVel.addScaledVector(k, -w * dt).multiplyScalar(e);
      }
      // 残像
      ghostT -= dt;
      if (dashing && ghostT <= 0) {
        ghostT = S.ghostInterval;
        const gm = playerMesh.clone();
        gm.traverse((o) => { if (o.isMesh) o.material = ghostMat.clone(); });
        scene.add(gm); ghosts.push({ m: gm, t: S.ghostLife });
      }
      for (let i = ghosts.length - 1; i >= 0; i--) {
        const gh = ghosts[i]; gh.t -= dt;
        const k = Math.max(0, gh.t / S.ghostLife);
        gh.m.traverse((o) => { if (o.isMesh) o.material.opacity = 0.55 * k; });
        gh.m.scale.setScalar(1 + (1 - k) * 0.4);
        if (gh.t <= 0) { scene.remove(gh.m); gh.m.traverse((o) => { if (o.isMesh) o.material.dispose(); }); ghosts.splice(i, 1); }
      }
      // 流れの中心＝進行方向の消失点（画面外なら中央）
      const v = player.vel.lengthSq() > 1 ? player.vel.clone().normalize() : forward();
      const p = player.pos.clone().addScaledVector(v, 200).project(camera);
      const cx = p.z < 1 ? Math.max(0.15, Math.min(0.85, (p.x + 1) / 2)) : 0.5;
      const cy = p.z < 1 ? Math.max(0.15, Math.min(0.85, (p.y + 1) / 2)) : 0.5;
      this.center.set(this.center.x + (cx - this.center.x) * Math.min(1, 12 * dt), this.center.y + (cy - this.center.y) * Math.min(1, 12 * dt));
      this.drawLines();
    };
    fx.drawLines = function () {
      g2.clearRect(0, 0, lines.width, lines.height);
      const a = this.amount;
      if (a < 0.05) return;
      const W = lines.width, H = lines.height, cx = this.center.x * W, cy = (1 - this.center.y) * H;
      const R = Math.hypot(W, H);
      g2.strokeStyle = 'rgba(235,245,255,' + (S.linesAlpha * a) + ')';
      for (let i = 0; i < S.lines * a; i++) {
        const ang = Math.random() * Math.PI * 2, r0 = R * (0.28 + Math.random() * 0.25);
        g2.lineWidth = 1 + Math.random() * 2.5;
        g2.beginPath();
        g2.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
        g2.lineTo(cx + Math.cos(ang) * R, cy + Math.sin(ang) * R);
        g2.stroke();
      }
    };
    // 毎フレーム後処理を通す（11-20b。にじみと色の調子のため。以前は速いときだけ）
    fx.render = function () {
      renderer.setRenderTarget(rt); renderer.render(scene, camera);
      brightMat.uniforms.tDiffuse.value = rt.texture; pass(brightMat, b1);
      for (let k = 1; k <= (art.low ? 0 : 2); k++) {
        blurMat.uniforms.tDiffuse.value = b1.texture; blurMat.uniforms.step.value.set(k / b1.width, 0); pass(blurMat, b2);
        blurMat.uniforms.tDiffuse.value = b2.texture; blurMat.uniforms.step.value.set(0, k / b1.height); pass(blurMat, b1);
      }
      postMat.uniforms.tDiffuse.value = rt.texture; postMat.uniforms.tBloom.value = b1.texture; postMat.uniforms.bloom.value = art.low ? 0 : BL.strength;
      postMat.uniforms.amount.value = this.amount < 0.02 ? 0 : this.amount;
      postMat.uniforms.center.value.copy(this.center);
      pass(postMat, null);
    };
    return fx;
  })();

  // ---------- 9c 見た目の速さ（漂う粒・浮遊破片・衝撃波） ----------
  const feel = (function () {
    const F = C.feel, D = F.dust, N = D.count, R = D.range;
    // 漂う粒: 自機の周り（一辺 2R の箱）に常にあり、はみ出たら反対側へ回す。速いほど尾が伸びる
    const pts = new Float32Array(N * 3), seg = new Float32Array(N * 6);
    const p0 = [player.pos.x, player.pos.y, player.pos.z];
    for (let i = 0; i < N * 3; i++) pts[i] = (Math.random() * 2 - 1) * R + p0[i % 3];
    const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.BufferAttribute(pts, 3));
    const dots = new THREE.Points(pg, new THREE.PointsMaterial({ color: 0xfff6e0, size: D.size, transparent: true, opacity: 0.6, depthWrite: false }));
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(seg, 3));
    const trails = new THREE.LineSegments(sg, new THREE.LineBasicMaterial({ color: 0xfff6e0, transparent: true, opacity: 0, depthWrite: false }));
    dots.frustumCulled = false; trails.frustumCulled = false; scene.add(dots); scene.add(trails);

    // 浮遊破片（当たり判定なし。中距離の流れの目印）
    const B = F.debris;
    const deb = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), // 浮かぶ小石（11-20b に夜空向けの青い破片から変更）
      new THREE.MeshLambertMaterial({ color: 0x8f8270 }), B.count);
    let seed = 99; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new V3(), debrisPos = [];
    for (let i = 0; i < B.count; i++) {
      const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * C.world.arenaRadius;
      q.setFromEuler(new THREE.Euler(rnd() * 6, rnd() * 6, rnd() * 6));
      sc.setScalar(B.minSize + rnd() * (B.maxSize - B.minSize));
      const dp = new V3(Math.cos(a) * r, 4 + rnd() * (C.world.ceiling - 40), Math.sin(a) * r); debrisPos.push(dp);
      m4.compose(dp, q, sc);
      deb.setMatrixAt(i, m4);
    }
    scene.add(deb);

    // 衝撃波の輪（進行方向に垂直な面で広がる）
    const rings = [];
    const ringGeo2 = new THREE.RingGeometry(0.85, 1, 48);
    function shock(pos, dir) {
      const m = new THREE.Mesh(ringGeo2, new THREE.MeshBasicMaterial({ color: 0xbff4ff, transparent: true,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }));
      m.position.copy(pos); m.lookAt(pos.clone().add(dir)); scene.add(m);
      rings.push({ m, life: F.shockwave.life });
    }

    function update(dt) {
      const p = [player.pos.x, player.pos.y, player.pos.z], v = player.vel, sp = v.length(), k = D.streak;
      for (let i = 0; i < N; i++) {
        const j = i * 3;
        for (let a = 0; a < 3; a++) {
          const rel = pts[j + a] - p[a];
          if (rel > R) pts[j + a] -= 2 * R; else if (rel < -R) pts[j + a] += 2 * R;
        }
        const o = i * 6;
        seg[o] = pts[j]; seg[o + 1] = pts[j + 1]; seg[o + 2] = pts[j + 2];
        seg[o + 3] = pts[j] - v.x * k; seg[o + 4] = pts[j + 1] - v.y * k; seg[o + 5] = pts[j + 2] - v.z * k;
      }
      pg.attributes.position.needsUpdate = true; sg.attributes.position.needsUpdate = true;
      trails.material.opacity = Math.max(0, Math.min(0.8, (sp - 6) / 40));
      for (let i = rings.length - 1; i >= 0; i--) {
        const r = rings[i]; r.life -= dt;
        const t = 1 - Math.max(0, r.life / F.shockwave.life);
        r.m.scale.setScalar(1 + t * F.shockwave.scale); r.m.material.opacity = 0.8 * (1 - t);
        if (r.life <= 0) { scene.remove(r.m); r.m.material.dispose(); rings.splice(i, 1); }
      }
    }
    return { update, shock, debrisPos };
  })();

  // ---------- 9d 機体の推進表現と警告（スラスター・姿勢制御の噴射・ロックオン/追尾弾の警告） ----------
  const mech = (function () {
    const T = C.thruster, W = C.warning;
    // スラスター: 背面 2 基。円錐（先端が後ろ）を外炎・芯の 2 層で重ねる
    const flameGeo = new THREE.ConeGeometry(1, 1, 12, 1, true).translate(0, 0.5, 0).rotateX(Math.PI / 2);
    const outerMat = new THREE.MeshBasicMaterial({ color: T.color, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const coreMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const flames = [];
    for (const x of T.nozzles) {
      const outer = new THREE.Mesh(flameGeo, outerMat), core = new THREE.Mesh(flameGeo, coreMat);
      outer.position.set(x, 0, 0.55); core.position.set(x, 0, 0.55);
      outer.scale.set(T.radius, T.radius, T.idle); core.scale.set(T.radius * 0.45, T.radius * 0.45, T.idle * 0.6); // 初めの大きさ（止めた画面で 1m の円錐が出ないよう。11-20b）
      playerMesh.add(outer); playerMesh.add(core); flames.push({ outer, core });
    }
    let boost = 0;
    const prevKeys = {};
    // 姿勢制御の噴射: 移動キーを押した瞬間、反対側から小さく噴く
    const rcs = { KeyW: [0, 0, 1], KeyS: [0, 0, -1], KeyA: [1, 0, 0], KeyD: [-1, 0, 0], Space: [0, -1, 0], KeyC: [0, 1, 0] };

    function onDash() {
      boost = T.dashBoost;
      // 誘導切り: 追尾中の弾の追尾を止める
      if (!C.dash.cutsHoming) return;
      let n = 0;
      for (const b of bullets) if (b.homing > 0) { b.homing = 0; n++; }
      if (n) { stats.homingCut = (stats.homingCut || 0) + n; Sfx.cut(); }
    }
    let beepT = 0;
    function update(dt) {
      // 炎の長さ = 待機 + 速度比例 + ダッシュ直後の増し分。ちらつきを足す
      const sp = player.vel.length();
      boost = Math.max(0, boost - T.boostDecay * dt);
      const len = (T.idle + T.perSpeed * Math.min(1.5, sp / C.player.maxSpeed) + boost) * (0.85 + Math.random() * 0.3);
      for (const f of flames) {
        f.outer.scale.set(T.radius, T.radius, len); f.core.scale.set(T.radius * 0.45, T.radius * 0.45, len * 0.6);
        f.outer.visible = f.core.visible = !player.dead;
      }
      // 姿勢制御の噴射
      if (!player.dead) {
        for (const code in rcs) {
          if (keys[code] && !prevKeys[code]) {
            const d = rcs[code];
            const out = rightVec().multiplyScalar(d[0]).add(new V3(0, d[1], 0)).add(flatForward().multiplyScalar(-d[2]));
            fx.burst(player.pos.clone().addScaledVector(out, 0.7), T.rcsColor, 7, 0.25); Sfx.puff();
          }
        }
      }
      for (const code in rcs) prevKeys[code] = !!keys[code];

      // 警告: 予告線で狙っている敵（ロックオン）と、近づいてくる追尾弾
      const threats = [];
      if (!player.dead) {
        for (const e of enemies) if (e.chargeT > 0) threats.push({ pos: e.mesh.position, kind: 'lock', dist: e.mesh.position.distanceTo(player.pos) });
        for (const b of bullets) {
          if (b.homing <= 0) continue;
          const to = player.pos.clone().sub(b.mesh.position), d = to.length();
          if (d < W.homingDist && b.vel.dot(to) > 0) threats.push({ pos: b.mesh.position, kind: 'homing', dist: d });
        }
      }
      hud.alert(threats);
      // 警告音: ロックオンは一定間隔の二連音、追尾弾は近いほど速い単音
      beepT -= dt;
      if (threats.length && beepT <= 0) {
        const homing = threats.filter((t) => t.kind === 'homing').sort((a, b) => a.dist - b.dist)[0];
        if (homing) { Sfx.alert(1500); beepT = W.beepMin + (W.beepMax - W.beepMin) * Math.min(1, homing.dist / W.homingDist); }
        else { Sfx.alert(1100); setTimeout(() => Sfx.alert(1100), 90); beepT = W.lockBeep; }
      }
    }
    return { update, onDash };
  })();

  // ---------- 9e ウルト（敵を倒すとたまり、満タンで Q） ----------
  // 種類は ULTS に並べる。将来のオーグメントは ult.mods の値を書き換えるか、ULTS に種類を足して ult.type を差し替える。
  const ult = (function () {
    const U = C.ult;
    const state = {
      type: params.get('ult') || U.type, charge: 0, active: null, t: 0,
      // オーグメント用のつまみ（既定はすべて 1 倍）
      mods: { chargeMul: 1, durationMul: 1, missileCountMul: 1, missileDamageMul: 1, lockMaxAdd: 0, slowMul: 1 },
    };

    // --- ミサイル（ウルト以外の拡張でも使えるよう独立させる） ---
    const missiles = [];
    const mGeo = new THREE.ConeGeometry(0.25, 1.4, 8).rotateX(-Math.PI / 2);
    const mMat = new THREE.MeshBasicMaterial({ color: 0xffe0a0 });
    const mGlow = new THREE.MeshBasicMaterial({ color: 0xff9040, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false });
    const mGlowGeo = new THREE.SphereGeometry(0.6, 8, 6);
    // o: { dir, speed, damage, blast（爆発の半径。0 なら直撃だけ）, src, retarget（目標が消えたら近い敵へ）, maxSpeed, turnRate, lifetime, hitKey }
    // o: { dir, speed, damage, blast（爆発の半径。0 なら直撃だけ）, src, retarget（目標が消えたら近い敵へ）, maxSpeed, turnRate, lifetime, hitKey,
    //      from（発射位置。既定は自機）, scale（見た目の大きさ）, split（途中で分裂する設定）, chain（爆風に当たった敵が連鎖して爆発する設定） }
    function launchMissile(target, o) {
      const M = U.missiles;
      const mesh = new THREE.Mesh(mGeo, mMat); mesh.add(new THREE.Mesh(mGlowGeo, mGlow));
      mesh.position.copy(o.from || player.pos); mesh.scale.setScalar(o.scale || 1); scene.add(mesh);
      missiles.push({ mesh, vel: o.dir.clone().normalize().multiplyScalar(o.speed), target, trailT: 0, age: 0,
        t: o.lifetime || M.lifetime, damage: o.damage, blast: o.blast || 0, src: o.src || 'ult', retarget: o.retarget !== false,
        maxSpeed: o.maxSpeed || M.speed, turn: o.turnRate || M.turnRate, hitKey: o.hitKey || 'missileHits',
        split: o.split || null, chain: o.chain || null, scale: o.scale || 1 });
    }
    // 分裂: 小型ミサイルに分かれ、元の目標と、近い別の敵を順に追う
    function splitMissile(m) {
      const S = m.split;
      const others = enemies.filter((e) => e.spawnT <= 0 && e !== m.target)
        .sort((a, b) => a.mesh.position.distanceTo(m.mesh.position) - b.mesh.position.distanceTo(m.mesh.position));
      const targets = (m.target && enemies.includes(m.target) ? [m.target] : []).concat(others);
      const fwd = m.vel.clone().normalize(), side = new V3().crossVectors(fwd, new V3(0, 1, 0)).normalize();
      for (let k = 0; k < S.count; k++) {
        const a = (k / Math.max(1, S.count - 1) - 0.5) * 2; // -1 〜 1
        const dir = fwd.clone().addScaledVector(side, a * 0.8).add(new V3(0, 0.3, 0));
        launchMissile(targets.length ? targets[k % targets.length] : null, { from: m.mesh.position, dir, speed: m.vel.length() * 0.7,
          damage: S.damage, blast: S.blast, src: m.src, hitKey: m.hitKey, retarget: true, maxSpeed: m.maxSpeed * 1.1, turnRate: m.turn * 1.6,
          lifetime: S.lifetime, scale: S.scale, chain: m.chain });
      }
      fx.burst(m.mesh.position, 0xffe0a0, 14, 0.5); Sfx.pop(); stats.splits = (stats.splits || 0) + 1;
    }
    // 爆発の見た目: 半径まで広がって消える球
    const blasts = [], pendingChains = [];
    const blastGeo = new THREE.SphereGeometry(1, 16, 12);
    function blastShell(pos, radius, color) {
      const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false });
      const mesh = new THREE.Mesh(blastGeo, mat); mesh.position.copy(pos); mesh.scale.setScalar(radius * 0.3); scene.add(mesh);
      blasts.push({ mesh, mat, radius, t: 0.28 });
    }
    // 爆発: 直撃と爆風。chain があれば、爆風に当たった敵（倒れていなくても）が少し遅れて自分も爆発する
    function explode(m, hit) {
      const pos = m.mesh.position;
      fx.burst(pos, 0xffb060, m.blast ? 30 : 18, m.blast ? 1 : 0.6); Sfx.missileHit();
      const victims = [];
      if (hit) { stats[m.hitKey] = (stats[m.hitKey] || 0) + 1; victims.push(hit); damageEnemy(hit, m.damage, m.src); }
      if (m.blast) {
        blastShell(pos, m.blast, 0xffa040); feel.shock(pos, m.vel.clone().normalize());
        for (const e of enemies.slice()) if (e !== hit && e.spawnT <= 0 && e.mesh.position.distanceTo(pos) < m.blast + e.radius) {
          victims.push(e); damageEnemy(e, m.damage, m.src); stats.blastHits = (stats.blastHits || 0) + 1;
        }
      }
      if (m.chain) { const ch = { cfg: m.chain, done: new Set(), depth: 0 }; for (const e of victims) scheduleChain(e, ch); }
    }
    function scheduleChain(e, ch) {
      if (ch.done.has(e) || ch.depth >= ch.cfg.maxDepth) return;
      ch.done.add(e);
      pendingChains.push({ t: ch.cfg.delay, pos: e.mesh.position.clone(), src: e, ch: { cfg: ch.cfg, done: ch.done, depth: ch.depth + 1 } });
    }
    // 爆発の見た目と、連鎖の爆発（クリア中も止めずに進める）
    function updateBlasts(dt) {
      for (let i = blasts.length - 1; i >= 0; i--) {
        const b = blasts[i]; b.t -= dt; const k = 1 - Math.max(0, b.t) / 0.28;
        b.mesh.scale.setScalar(b.radius * (0.3 + 0.7 * (1 - (1 - k) * (1 - k)))); b.mat.opacity = 0.45 * (1 - k);
        if (b.t <= 0) { scene.remove(b.mesh); b.mat.dispose(); blasts.splice(i, 1); }
      }
      for (let i = pendingChains.length - 1; i >= 0; i--) {
        const p = pendingChains[i]; p.t -= dt;
        if (p.t > 0) continue;
        pendingChains.splice(i, 1);
        const C2 = p.ch.cfg;
        blastShell(p.pos, C2.radius, 0xff6040); fx.burst(p.pos, 0xff8040, 20, 0.8); Sfx.missileHit();
        stats.chainBlasts = (stats.chainBlasts || 0) + 1; stats.maxChainDepth = Math.max(stats.maxChainDepth || 0, p.ch.depth);
        for (const e of enemies.slice()) {
          if (e === p.src || e.spawnT > 0 || e.mesh.position.distanceTo(p.pos) >= C2.radius + e.radius) continue;
          damageEnemy(e, C2.damage, 'chain'); scheduleChain(e, p.ch);
        }
      }
    }
    // ウルトの一斉発射: 扇状に打ち出してから曲がって向かう
    function launchFan(target, i, n) {
      const M = U.missiles;
      const spreadA = (i / Math.max(1, n - 1) - 0.5) * Math.PI * 1.2;
      const dir = rightVec().multiplyScalar(Math.sin(spreadA)).add(new V3(0, 0.6, 0)).add(flatForward().multiplyScalar(-Math.cos(spreadA) * 0.3));
      launchMissile(target, { dir, speed: M.launchSpeed, damage: M.damage * state.mods.missileDamageMul, src: 'ult' });
    }
    function updateMissiles(dt) {
      const M = U.missiles;
      for (let i = missiles.length - 1; i >= 0; i--) {
        const m = missiles[i]; m.t -= dt; m.age += dt;
        if (m.split && m.age >= m.split.after) { splitMissile(m); scene.remove(m.mesh); missiles.splice(i, 1); continue; }
        if (m.target && !enemies.includes(m.target) && !m.retarget) m.target = null;
        else if (!enemies.includes(m.target) && m.retarget) m.target = enemies.slice().sort((a, b) => a.mesh.position.distanceTo(m.mesh.position) - b.mesh.position.distanceTo(m.mesh.position))[0] || null;
        const sp = Math.min(m.maxSpeed, m.vel.length() + M.accel * dt);
        let dir = m.vel.clone().normalize();
        if (m.target) {
          const want = m.target.mesh.position.clone().sub(m.mesh.position).normalize();
          const ang = dir.angleTo(want), maxA = m.turn * dt;
          if (ang > 1e-4) dir.lerp(want, Math.min(1, maxA / ang)).normalize();
        }
        m.vel.copy(dir.multiplyScalar(sp));
        m.mesh.position.addScaledVector(m.vel, dt);
        m.mesh.lookAt(m.mesh.position.clone().add(m.vel));
        m.trailT -= dt;
        if (m.trailT <= 0) { m.trailT = 0.03; fx.burst(m.mesh.position, 0xffa060, 2, 0.12); }
        let hit = null;
        for (const e of enemies) if (e.spawnT <= 0 && e.mesh.position.distanceTo(m.mesh.position) < e.radius + 1) { hit = e; break; }
        if (hit || m.t <= 0 || insideAnyBox(m.mesh.position, 0)) {
          explode(m, hit);
          scene.remove(m.mesh); missiles.splice(i, 1);
        }
      }
    }

    // --- ウルトの種類 ---
    const ULTS = {
      // マルチロック: 照準の周りの敵を順にロック → もう一度 Q か時間切れで一斉発射
      missiles: {
        name: 'マルチロック・ミサイル',
        start(s) { s.locks = []; s.lockT = 0; s.t = U.missiles.lockTime; Sfx.ultStart(); },
        update(s, dt) {
          const M = U.missiles, max = M.lockMax + state.mods.lockMaxAdd;
          s.lockT -= dt;
          if (s.lockT <= 0 && s.locks.length < max) {
            const cam = arr(camera.position), aim = arr(forward());
            const cand = enemies.filter((e) => e.spawnT <= 0 && !s.locks.includes(e));
            const i = L.pickWarpTarget(cam, aim, cand.map((e) => arr(e.mesh.position)), M.lockAngle, M.lockRange);
            if (i >= 0) { s.locks.push(cand[i]); s.lockT = M.lockInterval; Sfx.alert(2200); }
          }
          s.locks = s.locks.filter((e) => enemies.includes(e));
          if (consume('KeyQ')) s.t = 0; // 2 回目の Q で即発射
          return s.t > 0;
        },
        end(s) {
          const M = U.missiles;
          let targets = s.locks.slice();
          // 1 体もロックしていなければ近い敵へ
          if (!targets.length) targets = enemies.filter((e) => e.spawnT <= 0).sort((a, b) => a.mesh.position.distanceTo(player.pos) - b.mesh.position.distanceTo(player.pos)).slice(0, 4);
          const per = Math.max(1, Math.round(M.perTarget * state.mods.missileCountMul));
          const list = []; for (const e of targets) for (let k = 0; k < per; k++) list.push(e);
          list.forEach((e, i) => launchFan(e, i, list.length));
          stats.missiles = (stats.missiles || 0) + list.length;
          if (list.length) Sfx.missileLaunch();
          s.locks = [];
        },
      },
      // オーバードライブ: 敵と弾の時間が遅くなり、自分は通常。ガス使い放題・連射増し
      overdrive: {
        name: 'オーバードライブ',
        start(s) { s.t = U.overdrive.duration * state.mods.durationMul; player.dash = C.dash.charges; Sfx.ultStart(); hud.flash('warp'); },
        update(s) { player.dash = C.dash.charges; return s.t > 0; },
        end() {},
      },
    };

    function addCharge(k) { if (!state.active) state.charge = Math.min(1, state.charge + k * state.mods.chargeMul); }
    function update(dt) {
      if (!state.active && state.charge >= 1 && consume('KeyQ') && !player.dead) {
        const def = ULTS[state.type] || ULTS.missiles;
        state.active = { def }; state.charge = 0; stats.ults = (stats.ults || 0) + 1;
        def.start(state.active);
      } else if (!state.active) pressed.KeyQ = false;
      if (state.active) {
        state.active.t -= dt;
        if (!state.active.def.update(state.active, dt)) { state.active.def.end(state.active); state.active = null; }
      }
      updateMissiles(dt);
    }
    function cancel() {
      if (state.active) { state.active = null; }
      for (const m of missiles) scene.remove(m.mesh); missiles.length = 0; pendingChains.length = 0;
      for (const b of blasts) scene.remove(b.mesh); blasts.length = 0;
    }
    const active = (type) => !!(state.active && state.active.def === ULTS[type]);
    return {
      state, update, addCharge, cancel, ULTS, launchMissile, updateBlasts, blastShell,
      // 他の処理から参照する効果
      worldTimeMul: () => active('overdrive') ? U.overdrive.slow * state.mods.slowMul : 1,
      fireRateMul: () => active('overdrive') ? U.overdrive.fireRateMul : 1,
      locks: () => (state.active && state.active.locks) || [],
      name: () => (ULTS[state.type] || ULTS.missiles).name,
    };
  })();

  // ---------- 10 HUD ----------
  const $ = (id) => document.getElementById(id);
  const hud = {
    start: $('start'), pause: $('pause'),
    message(a, b) { $('msg-main').textContent = a; $('msg-sub').textContent = b; },
    popup(text) { const el = $('popup'); el.textContent = text; el.classList.remove('show'); void el.offsetWidth; el.classList.add('show'); },
    hitMarker() { const el = $('hitmark'); el.classList.remove('show'); void el.offsetWidth; el.classList.add('show'); },
    flash(kind) { const el = $('flash'); el.className = ''; void el.offsetWidth; el.className = 'show ' + kind; },
    update() {
      $('hp-fill').style.width = (player.hp / player.maxHp * 100) + '%';
      const boss = enemies.find((e) => e.type === 'boss');
      $('boss-wrap').style.display = boss ? 'block' : 'none';
      if (boss) $('boss-fill').style.width = Math.max(0, boss.hp / boss.maxHp * 100) + '%';
      const pips = $('dash').children;
      for (let i = 0; i < pips.length; i++) pips[i].firstChild.style.width = (Math.max(0, Math.min(1, player.dash - i)) * 100) + '%';
      $('jumps').textContent = '空中ジャンプ あと ' + airJumpsLeft() + ' 回（次 ' + airJumpCost(0) + ' 本）'; // ガスで続けて跳べる回数（11-19）
      const st = stage.current();
      $('stage').textContent = st.name + '  ウェーブ ' + Math.min(stage.wave + 1, st.waves.length) + '/' + st.waves.length + '  敵 ' + enemies.length;
      $('crystals').textContent = '結晶 ' + crystals.length + '/' + (st.crystal ? st.crystal.maxCount : C.crystal.maxCount);
      const hint = $('warp-hint');
      hint.textContent = wireTarget ? ({ crystal: '右クリック長押し：ワイヤー（巻き取り切ると回収）', enemy: '右クリック長押し：ワイヤー（敵について動く）', surface: '右クリック長押し：ワイヤー', debris: '右クリック長押し：ワイヤー' })[wireTarget.kind] : '';
      hint.style.opacity = wireTarget ? 1 : 0;
      $('speed').innerHTML = Math.round(player.vel.length() * C.timeScale) + ' m/s<small>高度 ' + Math.round(player.pos.y) + ' m</small>'; // 高度は 11-20b（地面→雲→雲海の上）
      this.indicators();
      this.ult();
      const wt = weapon.hudText();
      $('weapon').textContent = '武器 ' + weapon.name() + (wt ? '  ' + wt : '');
      $('augs').textContent = aug.owned.size ? 'オーグメント ' + augNames().join('・') + (aug.crystalCharges > 0 ? '（結晶の弾 ×' + aug.crystalCharges + '）' : '') : '';
      $('scope').style.opacity = weapon.zoom();
    },
    // ウルトのゲージ（円）とロックオン表示、オーバードライブ中の色
    lockPool: [],
    ult() {
      const s = ult.state, el = $('ult'), pct = Math.floor(s.charge * 100);
      const ready = s.charge >= 1 && !s.active;
      el.style.setProperty('--p', (s.active ? 100 : pct) + '%');
      el.classList.toggle('ready', ready); el.classList.toggle('active', !!s.active);
      $('ult-text').textContent = s.active ? Math.max(0, s.active.t).toFixed(1) : ready ? 'Q' : pct + '%';
      $('ult-name').textContent = ult.name();
      $('od-tint').style.opacity = ult.worldTimeMul() < 1 ? 1 : 0;
      // ロックオンの印
      const locks = ult.locks().concat(weapon.marks()), box = $('locks');
      let n = 0;
      for (const e of locks) {
        const p = e.mesh.position.clone().project(camera);
        if (p.z > 1) continue;
        let m = this.lockPool[n];
        if (!m) { m = document.createElement('div'); m.className = 'lock'; box.appendChild(m); this.lockPool.push(m); }
        m.style.transform = 'translate(' + ((p.x + 1) / 2 * innerWidth) + 'px,' + ((1 - p.y) / 2 * innerHeight) + 'px) translate(-50%,-50%) rotate(45deg)';
        m.style.display = 'block'; n++;
      }
      for (let i = n; i < this.lockPool.length; i++) this.lockPool[i].style.display = 'none';
      $('lock-hint').style.opacity = s.active && s.active.locks ? 1 : 0;
    },
    // 警告: 文字と、脅威のある側の画面端を赤く光らせる（画面内の脅威は文字だけ）
    alert(threats) {
      const el = $('alert'), blink = Math.sin(performance.now() / 70) > 0;
      const lock = threats.some((t) => t.kind === 'lock'), homing = threats.some((t) => t.kind === 'homing');
      el.textContent = homing ? '⚠ 追尾弾接近' : lock ? '⚠ ロックオン' : '';
      el.style.opacity = threats.length ? (blink ? 1 : 0.45) : 0;
      const side = { l: 0, r: 0, t: 0, b: 0 };
      camera.updateMatrixWorld();
      const tanY = Math.tan(camera.fov * Math.PI / 360), m = C.indicator.margin;
      for (const t of threats) {
        const c = t.pos.clone().applyMatrix4(camera.matrixWorldInverse);
        const r = L.edgeIndicator([c.x, c.y, c.z], innerWidth, innerHeight, tanY, m);
        if (!r) continue;
        const k = t.kind === 'homing' ? 1 : 0.7;
        if (r.x <= m + 1) side.l = Math.max(side.l, k); if (r.x >= innerWidth - m - 1) side.r = Math.max(side.r, k);
        if (r.y <= m + 1) side.t = Math.max(side.t, k); if (r.y >= innerHeight - m - 1) side.b = Math.max(side.b, k);
      }
      for (const s in side) $('edge-' + s).style.opacity = side[s] * (blink ? C.warning.edgeOpacity : C.warning.edgeOpacity * 0.5);
    },
    // 画面外の敵の方向に、画面端へ薄い三角形を出す（予告中の敵は濃く点滅）
    indPool: [],
    indicators() {
      const I = C.indicator, box = $('indicators');
      camera.updateMatrixWorld();
      const tanY = Math.tan(camera.fov * Math.PI / 360);
      let n = 0;
      for (const e of enemies) {
        if (player.dead) break;
        const c = e.mesh.position.clone().applyMatrix4(camera.matrixWorldInverse);
        const r = L.edgeIndicator([c.x, c.y, c.z], innerWidth, innerHeight, tanY, I.margin);
        if (!r) continue;
        let el = this.indPool[n];
        if (!el) { el = document.createElement('div'); el.className = 'ind'; box.appendChild(el); this.indPool.push(el); }
        const col = '#' + e.T.color.toString(16).padStart(6, '0');
        el.style.borderLeftColor = col;
        el.style.borderWidth = (I.size * 0.6) + 'px 0 ' + (I.size * 0.6) + 'px ' + I.size + 'px';
        el.style.opacity = e.chargeT > 0 ? (Math.sin(performance.now() / 50) > 0 ? I.chargeOpacity : I.opacity) : I.opacity;
        el.style.transform = 'translate(' + r.x + 'px,' + r.y + 'px) translate(-50%,-50%) rotate(' + r.angle + 'rad)';
        el.style.display = 'block';
        n++;
      }
      for (let i = n; i < this.indPool.length; i++) this.indPool[i].style.display = 'none';
    },
  };
  {
    const dash = $('dash');
    for (let i = 0; i < C.dash.charges; i++) { const d = document.createElement('div'); d.className = 'pip'; d.appendChild(document.createElement('i')); dash.appendChild(d); }
  }

  // ---------- 10b 装備の選択（テストプレイ用） ----------
  // 武器・強化・ウルトを始める前に選ぶ。ランでは各ランの最初のマップの下、単発ステージ（?stage=N）では開始画面に出す。
  // マシンガン・強化なし以外を選ぶと、ランの最初からその装備で進み、ラン途中の武器選択と進化の画面は出さない
  // （撃墜されてやり直しても同じ装備。11-19 人間決定）。選んだ組み合わせはこのブラウザに覚えておく。
  // URL の ?weapon= / ?up= / ?ult= を付けたときはそちらが先。検証用の ?smoke=1 / ?autostart=1 では覚えた値を使わず、
  // ランも従来どおり（マシンガンで始まり、武器選択・進化を自動で選ぶ）
  const loadout = (function () {
    const KEY = 'aerial-shooter-wire-loadout';
    const WN = weapon.WEAPONS, UN = ult.ULTS, ws = weapon.state;
    const auto = params.get('smoke') === '1' || params.get('autostart') === '1';
    const hasUp = (type) => !!(WN[type] || WN.gun).upNames;
    // up は強化のないマシンガンを選んでも覚えておき、別の武器に戻したら付け直す
    // augs: 最初から持つオーグメント（11-20）。URL の ?aug=id,id か ?aug=all が先
    const urlAug = params.get('aug'), augList = (urlAug === 'all' ? Object.keys(AUG) : (urlAug || '').split(',')).filter((id) => AUG[id]);
    const chosen = { weapon: WN[ws.type] ? ws.type : 'gun', up: ws.up, ult: UN[ult.state.type] ? ult.state.type : 'missiles', augs: augList };
    if (!auto) {
      try {
        const s = JSON.parse(localStorage.getItem(KEY) || 'null');
        if (s && !params.get('weapon') && WN[s.weapon]) chosen.weapon = s.weapon;
        if (s && !params.get('up') && /^([AB][12])?$/.test(s.up)) chosen.up = s.up;
        if (s && !params.get('ult') && UN[s.ult]) chosen.ult = s.ult;
        if (s && urlAug == null && Array.isArray(s.augs)) chosen.augs = s.augs.filter((id) => AUG[id]);
      } catch (e) { /* 読めなければ既定のまま */ }
    }
    const save = () => { try { localStorage.setItem(KEY, JSON.stringify(chosen)); } catch (e) { /* 覚えられなくても選択は効く */ } };
    // 選んだ装備を自機に付ける（ランの始めと、選び直したとき）
    function apply() {
      ws.type = chosen.weapon; weapon.setUpgrade(hasUp(chosen.weapon) ? chosen.up : ''); ult.state.type = chosen.ult;
      aug.owned = new Set(chosen.augs); aug.crystalCharges = 0; aug.chainN = 0;
    }
    // テスト用の装備か（マシンガン・強化なしなら通常のラン）
    const test = () => !auto && chosen.weapon !== 'gun';
    const box = $('loadout'), q = (id) => box.querySelector('#' + id);
    let inRun = false;
    function button(parent, label, on, pick) {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = label; b.className = on ? 'on' : ''; b.disabled = !pick;
      if (pick) b.addEventListener('click', () => { pick(); apply(); save(); render(); });
      parent.appendChild(b);
    }
    function render() {
      if (!box) return;
      const d = WN[chosen.weapon] || WN.gun, up = hasUp(chosen.weapon) ? chosen.up : '';
      const wBox = q('pick-weapon'), uBox = q('pick-up'), xBox = q('pick-ult'), aBox = q('pick-aug');
      wBox.textContent = uBox.textContent = xBox.textContent = '';
      if (aBox) {
        aBox.textContent = '';
        // オーグメントは何個でも選べる（押すたびに付け外し）。説明はボタンに重ねると出る
        for (const k of Object.keys(AUG)) {
          button(aBox, AUG[k].name, chosen.augs.includes(k), () => { chosen.augs = chosen.augs.includes(k) ? chosen.augs.filter((x) => x !== k) : chosen.augs.concat(k); });
          aBox.lastChild.title = AUG[k].desc + (AUG[k].weapons ? '（' + AUG[k].weapons.map((w) => (WN[w] || {}).name).join('・') + 'のみ）' : '');
        }
      }
      for (const k of Object.keys(WN)) button(wBox, WN[k].name, chosen.weapon === k, () => { chosen.weapon = k; });
      if (!d.upNames) button(uBox, 'なし（この武器は強化なし）', true, null);
      else {
        button(uBox, 'なし', !up, () => { chosen.up = ''; });
        // 2 段目は同じ方向の 1 段目を含むので「A1 の名前＋A2 の名前」と出す
        for (const c of ['A1', 'A2', 'B1', 'B2']) {
          const label = c + ' ' + (c[1] === '2' ? d.upNames[c[0] + '1'] + '＋' : '') + d.upNames[c];
          button(uBox, label, up === c, () => { chosen.up = c; });
        }
      }
      for (const k of Object.keys(UN)) button(xBox, UN[k].name, chosen.ult === k, () => { chosen.ult = k; });
      q('pick-note').textContent = (chosen.augs.length ? '選んだオーグメントは最初から持つ（ほかは戦闘 ' + C.augments.every + ' 回ごとに選べる）。' : '')
        + (!inRun ? '枠の中のクリックでは始まらない。選んだ装備はこのブラウザが覚えておく'
        : test() ? 'テスト用の装備：このランは最初からこの装備で進み、武器選択と進化の画面は出ない。選んだ装備はこのブラウザが覚えておく'
        : 'マシンガンなら通常のラン（第1面の半分で武器、第2面で進化を選ぶ）。ほかを選ぶと最初からその装備で進む');
      if (ui.open) $('run-foot').textContent = ui.status();
      for (const g of document.querySelectorAll('#run-body .mid-event')) g.style.display = test() ? 'none' : '';
    }
    // ランの最初のマップの下に付ける（マップの画面は開くたびに中身を作り直すので、そのたびに付け直す）
    function mountRun(parent) { if (!box) return; inRun = true; parent.appendChild(box); render(); }
    apply(); render();
    return { apply, test, mountRun };
  })();

  // ---------- 10c オーグメントの効き目（11-20） ----------
  // 動きや撃ち方を変える強化。戦闘に C.augments.every 回勝つごとに、いつもの報酬のあとで選ぶ（run.onFightClear）。
  // 持っているものは aug.owned。ランの始めは装備選択で選んだもの（URL の ?aug= が先）
  let augRng = L.makeRng(1);
  // 今の武器で候補に出せるもの（持っていない・武器の指定に合う）
  function augPool() { return Object.keys(AUG).filter((id) => !aug.has(id) && (!AUG[id].weapons || AUG[id].weapons.includes(weapon.state.type))); }
  const augNames = () => [...aug.owned].map((id) => AUG[id].name);
  const byDist = (P) => (a, b) => a.mesh.position.distanceTo(P) - b.mesh.position.distanceTo(P);
  // 壁蹴り: 空中で側面に当たった瞬間、壁から離れる向きへ大きく跳ねる。同じ壁は sameWall 秒あける
  function augWallKick(b, pen) {
    const A = AUG.wallkick, n = [0, 0, 0]; n['xyz'.indexOf(pen[1])] = pen[2];
    const v = arr(player.vel);
    if (v[0] * n[0] + v[1] * n[1] + v[2] * n[2] > -1) return false; // 壁へ向かって動いていない（沿って動いているだけ）なら跳ねない
    if (b === aug.lastWall && player.clock - aug.lastWallT < A.sameWall) return false;
    const k = L.wallKickVelocity(v, n, A);
    player.vel.set(k[0], k[1], k[2]); aug.lastWall = b; aug.lastWallT = player.clock;
    fx.burst(player.pos, 0x9ff0ff, 16, 0.6); speedFx.onDash(player.vel.clone().normalize()); Sfx.dash();
    stats.aug_wallkick = (stats.aug_wallkick || 0) + 1;
    return true;
  }
  // 跳弾: 壁に当たった弾を面で跳ね返し、残りの射程で先の敵に当てる（maxHits 体まで）。o.beam ならライフルの光線（呼び出し側で描く）
  function augRicochet(dir, r, range, maxHits, onHit, o = {}) {
    const p = r.origin.clone().addScaledVector(dir, r.wall), bx = r.wallBox.box;
    const d2 = L.reflect(arr(dir), L.boxFaceNormal(arr(p), arr(bx.min), arr(bx.max)));
    const nd = new V3(d2[0], d2[1], d2[2]).normalize(), from = p.clone().addScaledVector(nd, 0.15);
    // 跳ね返った向きから aimAngle 度以内の敵がいれば、その敵へ向け直す
    const live = enemies.filter((x) => x.spawnT <= 0 && !x.thrown);
    const j = L.pickWarpTarget(arr(from), arr(nd), live.map((x) => arr(x.mesh.position)), AUG.ricochet.aimAngle, Math.max(0, range - r.wall));
    if (j >= 0) { nd.copy(live[j].mesh.position).sub(from).normalize(); stats.aug_ricochetAimed = (stats.aug_ricochetAimed || 0) + 1; }
    const r2 = castRay(nd, Math.max(0, range - r.wall), from), hit = r2.hits.slice(0, maxHits);
    const to = from.clone().addScaledVector(nd, hit.length >= maxHits ? hit[hit.length - 1].d : r2.wall);
    if (!o.beam) spawnBoltTo(from, to, !!o.erase);
    fx.burst(p, 0xfff0b0, 5, 0.3);
    stats.aug_ricochet = (stats.aug_ricochet || 0) + 1; if (hit.length) stats.aug_ricochetHits = (stats.aug_ricochetHits || 0) + hit.length;
    for (const h of hit) onHit(h.e);
    return { from, to };
  }
  // 連鎖電撃: 倒した敵から近くの敵へ稲妻。稲妻で倒した敵からも depth 段まで続く
  const zaps = [];
  let zapDepth = 0;
  function augLightning(e) {
    if (!aug.has('lightning') || zapDepth >= AUG.lightning.depth) return;
    const A = AUG.lightning, from = e.mesh.position.clone();
    const near = enemies.filter((x) => x.spawnT <= 0 && !x.thrown && x.mesh.position.distanceTo(from) < A.range + x.radius).sort(byDist(from)).slice(0, A.targets);
    if (!near.length) return;
    const d = Math.max(A.minDmg, (e.lastDmg || 0) * A.dmgMul);
    zapDepth++;
    for (const t of near) { spawnZap(from, t.mesh.position); stats.aug_zaps = (stats.aug_zaps || 0) + 1; damageEnemy(t, d, 'lightning'); }
    zapDepth--;
    Sfx.pop();
  }
  function spawnZap(a, b) {
    const pts = [a.clone()], n = 6;
    for (let k = 1; k < n; k++) pts.push(a.clone().lerp(b, k / n).add(new V3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(2.5)));
    pts.push(b.clone());
    const mat = new THREE.LineBasicMaterial({ color: 0xa0f0ff, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false });
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat); scene.add(line);
    zaps.push({ line, mat, t: 0.2 });
  }
  // 花火: 空中ジャンプのたびに、周りへ追尾弾（近い敵へ順に割り振る）
  function augAirJump() {
    if (!aug.has('fireworks')) return;
    const A = AUG.fireworks, P = player.pos;
    const cand = enemies.filter((x) => x.spawnT <= 0 && !x.thrown && x.mesh.position.distanceTo(P) < A.range).sort(byDist(P));
    for (let k = 0; k < A.count; k++) {
      const a = k / A.count * Math.PI * 2;
      ult.launchMissile(cand.length ? cand[k % cand.length] : null, { dir: new V3(Math.cos(a), 0.2, Math.sin(a)), speed: A.speed,
        damage: A.damage * weapon.state.mods.damageMul, blast: 0, src: 'fireworks', hitKey: 'aug_fireworksHits', retarget: true, maxSpeed: 95, turnRate: 4.5, lifetime: 2.5, scale: 0.6 });
    }
    fx.burst(P, 0xffd080, 14, 0.6); stats.aug_fireworks = (stats.aug_fireworks || 0) + 1;
  }
  // 投げ: 刺した敵を照準の方向へ投げる。柱・敵・地面に当たるか fuse 秒で爆発し、投げた敵も倒れる
  function augThrow(e) {
    const A = AUG.throw;
    e.thrown = { t: A.fuse, vel: forward().multiplyScalar(Math.max(A.speed, player.vel.length() * 1.1)) };
    e.aim.visible = false; e.chargeT = 0;
    fx.burst(e.mesh.position, 0xffc070, 14, 0.6); Sfx.dash(); stats.aug_throws = (stats.aug_throws || 0) + 1;
  }
  function augThrownStep(e, dt) {
    const T = e.thrown, p = e.mesh.position;
    T.vel.y -= C.world.gravity * 0.5 * dt; p.addScaledVector(T.vel, dt); T.t -= dt;
    e.mesh.rotation.x += dt * 12; e.mesh.rotation.y += dt * 9;
    fx.burst(p, 0xffa040, 1, 0.2);
    const hitFoe = enemies.some((x) => x !== e && x.spawnT <= 0 && !x.thrown && x.mesh.position.distanceTo(p) < x.radius + e.radius);
    if (hitFoe || T.t <= 0 || p.y < 1 || insideAnyBox(p, e.radius * 0.5)) augThrowBoom(e);
  }
  function augThrowBoom(e) {
    const A = AUG.throw, pos = e.mesh.position.clone(), d = A.damage * weapon.state.mods.damageMul;
    ult.blastShell(pos, A.blast, 0xffa040); fx.burst(pos, 0xffb060, 30, 1); fx.shake = Math.max(fx.shake, 0.25); Sfx.missileHit();
    stats.aug_throwBooms = (stats.aug_throwBooms || 0) + 1;
    for (const x of enemies.slice()) {
      if (x === e || x.spawnT > 0 || x.mesh.position.distanceTo(pos) >= A.blast + x.radius) continue;
      stats.aug_throwHits = (stats.aug_throwHits || 0) + 1; damageEnemy(x, d, 'throw');
    }
    e.thrown = null; damageEnemy(e, e.hp + 1, 'throw');
  }
  // 結晶の弾: 撃つたびに（interval 秒に 1 回まで）照準の近くの敵へ追尾弾。結晶 1 個で perCrystal 回ぶん
  function augCrystalShot() {
    if (!aug.has('crystalShot') || aug.crystalCharges <= 0 || aug.crystalCd > 0) return;
    const A = AUG.crystalShot, P = player.pos;
    const cand = enemies.filter((x) => x.spawnT <= 0 && !x.thrown && x.mesh.position.distanceTo(P) < A.range);
    if (!cand.length) return; // 狙う敵がいなければ使わずに取っておく
    const i = L.pickWarpTarget(arr(camera.position), arr(forward()), cand.map((x) => arr(x.mesh.position)), 30, A.range);
    const target = i >= 0 ? cand[i] : cand.sort(byDist(P))[0];
    ult.launchMissile(target, { dir: forward().add(new V3(0, 0.25, 0)), speed: 45, damage: A.damage * weapon.state.mods.damageMul, blast: 0,
      src: 'crystalShot', hitKey: 'aug_crystalShotHits', retarget: true, maxSpeed: 110, turnRate: 5, lifetime: 3, scale: 0.7 });
    aug.crystalCharges--; aug.crystalCd = A.interval; stats.aug_crystalShots = (stats.aug_crystalShots || 0) + 1;
  }
  function augUpdateFx(dt) {
    for (let i = zaps.length - 1; i >= 0; i--) {
      const z = zaps[i]; z.t -= dt; z.mat.opacity = Math.max(0, z.t / 0.2);
      if (z.t <= 0) { scene.remove(z.line); z.line.geometry.dispose(); z.mat.dispose(); zaps.splice(i, 1); }
    }
  }

  // ---------- 10b 撮影と計測（11-20e。見本の区画の比較用）----------
  // ?cam=x,y,z,tx,ty,tz: カメラをその位置からその点へ向けて止める（自機は隠す）。?hud=0: 画面の文字を隠す。?fov=度
  // ?perf=1: 画面の左下に、直近 4 秒ほどのフレーム時間（平均・95% 点・最大）を出す（実機のブラウザで測る用）
  // window.__game.shoot: 外から 1 フレームずつ進める（動画の書き出し・ヘッドレスでの GPU 計測）
  const shoot = (function () {
    const camQ = params.get('cam') ? params.get('cam').split(',').map(Number) : null;
    if (params.get('hud') === '0') { const st = document.createElement('style'); st.textContent = '.hud, .overlay, #hud, #bottom { visibility: hidden !important; }'; document.head.appendChild(st); }
    const perfOn = params.get('perf') === '1';
    let perfEl = null, lastNow = 0;
    const times = [];
    if (perfOn) {
      perfEl = document.createElement('div');
      perfEl.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:60;background:rgba(0,0,0,.65);color:#fff;font:12px monospace;padding:6px 8px;border-radius:4px;white-space:pre;pointer-events:none';
      document.body.appendChild(perfEl);
    }
    const o = {
      hold: false, cam: camQ,
      camera() {
        if (!o.cam) return;
        camera.position.set(o.cam[0], o.cam[1], o.cam[2]); camera.up.set(0, 1, 0); camera.lookAt(o.cam[3], o.cam[4], o.cam[5]);
        if (params.get('fov')) { camera.fov = Number(params.get('fov')); camera.updateProjectionMatrix(); }
        playerMesh.visible = false;
      },
      perfHud(now) {
        if (!perfOn) return;
        if (lastNow) times.push(now - lastNow);
        lastNow = now;
        while (times.length > 240) times.shift();
        if (times.length && times.length % 15 === 0) {
          const a = times.slice().sort((p, q) => p - q), avg = a.reduce((p, q) => p + q, 0) / a.length;
          perfEl.textContent = 'frame ' + avg.toFixed(1) + 'ms avg / ' + a[Math.floor(a.length * 0.95)].toFixed(1) + ' p95 / ' + a[a.length - 1].toFixed(1) + ' max\n'
            + innerWidth + 'x' + innerHeight + ' x' + renderer.getPixelRatio() + '  ' + (window.Plot && Plot.on ? 'plot ' + Plot.mode : '') + '\nmouse spikes dropped ' + look.dropped;
        }
      },
      // 1 フレーム進めて描く（dt はゲーム内の秒）。fn(i, dt) で自機を動かす
      step(dt, fn, i) {
        if (fn) fn(i, dt);
        updateCrystals(0, time); // ワイヤーの線・刺し先の輪（dt 0 なので結晶の寿命は進まない）
        updateCamera(dt); o.camera(); art.update(dt, player.pos); speedFx.render();
      },
      // 計測: n フレームを続けて描き、1 フレームごとに GPU の完了を待って時間を測る（readPixels で同期。描き終わるまでの実時間）
      measure(n, fn) {
        const gl = renderer.getContext(), px = new Uint8Array(4), ts = [];
        renderer.info.autoReset = false; let calls = 0, tris = 0; // 1 フレーム全体（場面＋後処理）の描画回数と三角形の数
        for (let i = 0; i < n; i++) {
          const t0 = performance.now();
          renderer.info.reset();
          o.step(C.timeScale / 60, fn, i);
          calls += renderer.info.render.calls; tris += renderer.info.render.triangles;
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
          ts.push(performance.now() - t0);
        }
        renderer.info.autoReset = true;
        const a = ts.slice(5).sort((p, q) => p - q), avg = a.reduce((p, q) => p + q, 0) / a.length;
        return { frames: a.length, avg: +avg.toFixed(2), p50: +a[Math.floor(a.length / 2)].toFixed(2), p95: +a[Math.floor(a.length * 0.95)].toFixed(2),
          max: +a[a.length - 1].toFixed(2), calls: Math.round(calls / n), tris: Math.round(tris / n) };

      },
      // 動画・計測の動き: 'walk'（地上を歩く。見回しながら区画を抜ける）・'wire'（浮島の下にワイヤーを刺して振り、離して飛ぶ。本物の物理）
      tour(kind) {
        stage.state = 'test'; clearEnemies(); clearCrystals(); resetPlayer(); player.invulnT = 0; o.cam = null;
        const PL = C.scenery.plot;
        if (kind === 'walk') {
          const path = [[10, -4], [6, -21], [-16, -25], [-18, -56], [-6, -74], [14, -66]]; // 地面の岩（-4, -36）と木の幹を避ける（歩きは当たり判定を通さない）
          const pt = (u) => {
            const f = u * (path.length - 1), i = Math.min(path.length - 2, Math.floor(f)), t = f - i;
            return [path[i][0] + (path[i + 1][0] - path[i][0]) * t, path[i][1] + (path[i + 1][1] - path[i][1]) * t];
          };
          return (i, dt) => {
            const u = Math.min(1, i / 600), p = pt(u), q = pt(Math.min(1, u + 0.01)), prev = player.pos.clone();
            player.pos.set(p[0], C.player.radius, p[1]);
            player.vel.copy(player.pos).sub(prev).divideScalar(Math.max(dt, 1e-6));
            if (i === 0) player.vel.set(0, 0, 0);
            const yaw = Math.atan2(-(q[0] - p[0]), -(q[1] - p[1])) + Math.sin(i * 0.02) * 0.5;
            let dy = yaw - player.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
            player.yaw += dy * (i ? 0.08 : 1); player.pitch = 0.08 + Math.sin(i * 0.013) * 0.1;
            speedFx.update(dt); feel.update(dt);
          };
        }
        // wire: 区画の浮島の下へ前進しながら刺す（刺す点は当たり判定の箱の面＝ゲームと同じ）
        const isl = new V3(PL.island.pos[0], PL.island.pos[1] - 6, PL.island.pos[2]);
        player.pos.set(-6, 12, -26); player.vel.set(0, 0, 0);
        return (i, dt) => {
          if (i === 0) {
            const d = isl.clone().sub(player.pos).normalize(), ray = new THREE.Ray(player.pos.clone(), d), tv = new V3();
            let best = Infinity, anchor = null, hb = null;
            for (const b of boxes) { const h = ray.intersectBox(b.box, tv); if (h) { const dd = h.distanceTo(player.pos); if (dd < best) { best = dd; anchor = h.clone(); hb = b; } } }
            if (anchor && hb.plot && window.Plot) anchor = Plot.snap(player.pos, d, best, anchor); // ゲームの刺し先と同じ寄せ方
            player.yaw = Math.atan2(-d.x, -d.z); player.pitch = 0.25;
            player.vel.copy(flatForward()).multiplyScalar(18);
            if (anchor) { attachWire({ kind: 'surface', ref: null, point: anchor }); wireHeld = true; wireWasHeld = true; o.anchor = anchor; }
          }
          wireHeld = i < 160;
          updatePlayer(dt); speedFx.update(dt); feel.update(dt); mech.update(dt);
          const v = player.vel;
          if (v.lengthSq() > 4) { let dy = Math.atan2(-v.x, -v.z) - player.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); player.yaw += dy * 0.05; }
          player.pitch += (0.05 - player.pitch) * 0.03;
        };
      },
    };
    return o;
  })();

  // ---------- 11 ループ ----------
  let last = performance.now(), time = 0;
  if (params.get('autostart') === '1') { started = true; hud.start.style.display = 'none'; }
  // ?shot=1: 撮影用。開始画面を消し、ゲームは止めたまま（雲は流れる）。自機の位置と向きは window.__game.player で決める（11-20b）
  if (params.get('shot') === '1') hud.start.style.display = 'none';
  if (runMode) run.newRun(); else stage.start(Number(params.get('stage') || 0)); // ?stage=N は検証用の単発ステージ
  // 検証用: ?smoke=1 で自動操縦のシミュレーションを回し、結果を #smoke に書く（画面操作なしで結合を確かめる）
  if (params.get('smoke') === '1') {
    started = true; hud.start.style.display = 'none';
    if (params.get('ultfull') === '1') ult.state.charge = 1; // 検証用: 最初からウルト満タン
    let sim = 0; Sfx.init(); // 音の処理経路も通す（ヘッドレスでは鳴らない）
    let steps = 60 * Number(params.get('sec') || 40);
    // ?swing=1: 敵を消し、前方上の浮島の裏に刺して 2.5 秒振り、離して 1.5 秒飛ぶ。速度と移動距離を記録
    // 11-20b に「開始地点の前方上の柱」から「高さ 100〜400m の浮島（上の段の幅 25m 以上）の 45m 下・25m 手前から、その裏の真ん中へ」に変更
    // （浮遊岩を減らし、柱も低くしたため、開始地点の近くに刺す先が無くなった。地形で結果が変わらないよう、置く位置を浮島に合わせる）
    if (params.get('swing') === '1') {
      window.__instantReel = params.get('instant') === '1'; // 変更前（瞬間到達）との比較用
      stage.state = 'test'; clearEnemies();
      const b = boxes.filter((x) => x.box.min.y > 100 && x.box.max.y < 400 && x.box.max.x - x.box.min.x > 25)
        .sort((p, q) => p.mesh.position.length() - q.mesh.position.length())[0];
      player.pos.set(b.mesh.position.x, b.box.min.y - 45, b.mesh.position.z + 25); player.vel.set(0, 0, 0);
      updateCamera(0);
      const top = new V3(b.mesh.position.x, b.box.min.y, b.mesh.position.z);
      const start = player.pos.clone(); const log = [], early = []; let dbg = null;
      for (let i = 0, n = Number(params.get('sf') || 240); i < n; i++) {
        const dt = C.timeScale / 60;
        const d = top.clone().sub(camera.position);
        if (i < 2) { player.yaw = Math.atan2(-d.x, -d.z); player.pitch = Math.atan2(d.y, Math.hypot(d.x, d.z)); }
        if (i === 0) player.vel.copy(flatForward().multiplyScalar(15)); // 柱の方向へ前進中に刺す
        updateCamera(dt); updateCrystals(0, i);
        wireHeld = i < 150;
        updatePlayer(dt); feel.update(dt); speedFx.update(dt); mech.update(dt);
        if (i % 30 === 0) log.push(Math.round(player.vel.length()));
        if (i < 12) early.push(Math.round(player.vel.length()));
        if (i === 0) dbg = { vel: arr(player.vel).map(Math.round), wire: player.wire && { kind: player.wire.kind, len: Math.round(player.wire.len) }, toAnchor: player.wire && arr(anchorPoint(player.wire).clone().sub(player.pos)).map(Math.round), onGround: player.onGround };
      }
      const out = { swing: true, kind: stats.wire_surface ? 'surface' : (stats.wire_debris ? 'debris' : 'none'),
        dbg, early, speeds: log, maxSpeed: stats.maxSpeed, travelled: Math.round(player.pos.distanceTo(start)), y: Math.round(player.pos.y),
        peaks: stats.peaks || 0, gas: +player.dash.toFixed(2), popup: $('popup').textContent };
      const el = document.createElement('pre'); el.id = 'smoke'; el.textContent = JSON.stringify(out); document.body.appendChild(el);
      // 撮影用: 速さの演出の強さ（&fxamt=0〜1）と流れの中心（&fxcx= 0〜1、画面の横位置）を固定する
      if (params.get('fxamt')) speedFx.amount = Number(params.get('fxamt'));
      if (params.get('fxcx')) speedFx.center.set(Number(params.get('fxcx')), 0.5);
      if (params.get('fxamt') || params.get('fxcx')) speedFx.drawLines();
      steps = 0;
    }
    // ?grab=1: 壁の点・結晶・敵を同じ位置関係（前方 30m・上 20m）に置き、それぞれに刺して 2.5 秒の動きを記録する。
    // 刺し先で動きが揃っているかの確認用。地形は一時的に外し、敵は動かさない（ワイヤーの動きだけを比べる）
    if (params.get('grab') === '1') {
      stage.state = 'test'; clearEnemies(); clearCrystals();
      const saved = boxes.splice(0), out = { grab: true };
      for (const kind of ['surface', 'crystal', 'enemy']) {
        resetPlayer(); player.invulnT = 0; player.pos.set(0, 60, 0); player.vel.set(0, 0, -15);
        const at = new V3(0, 80, -30);
        let t = { kind, ref: null, point: at.clone() };
        if (kind === 'crystal') { spawnCrystal(at); t.ref = crystals[crystals.length - 1]; }
        if (kind === 'enemy') { spawnEnemy('straight'); const e = enemies[enemies.length - 1]; e.spawnT = 0; e.mesh.scale.setScalar(1); e.mesh.position.copy(at); t.ref = e; }
        const w0 = stats.warps, speeds = [], dists = [];
        let invuln = 0, maxSp = 0;
        attachWire(t); wireHeld = true; wireWasHeld = true;
        for (let i = 0; i < 150; i++) {
          updatePlayer(C.timeScale / 60);
          if (isInvuln()) invuln++;
          maxSp = Math.max(maxSp, player.vel.length());
          if (i % 15 === 14) { speeds.push(Math.round(player.vel.length())); dists.push(Math.round(player.pos.distanceTo(at))); }
        }
        out[kind] = { speeds, dists, maxSpeed: Math.round(maxSp), wireStill: !!player.wire, collected: stats.warps - w0, invulnFrames: invuln };
        wireHeld = false; updatePlayer(C.timeScale / 60); wireWasHeld = false;
        clearEnemies(); clearCrystals();
      }
      boxes.push(...saved);
      const el = document.createElement('pre'); el.id = 'smoke'; el.textContent = JSON.stringify(out); document.body.appendChild(el);
      steps = 0;
    }
    // ?falltest=1: 敵を消し、高さ 120m から 3 秒、左を押しっぱなしで落ちる。0.5 秒ごとの落下速度（右上の表示と同じ単位）を出す
    if (params.get('falltest') === '1') {
      stage.state = 'test'; clearEnemies(); player.pos.set(0, 120, 0); player.vel.set(0, 0, 0);
      const log = [];
      for (let i = 0; i < 120; i++) {
        const dt = C.timeScale / 60;
        mouseLeft = true; updateCamera(dt); updatePlayer(dt); fireGun(dt);
        if (i % 20 === 19) log.push(Math.round(-player.vel.y * C.timeScale));
      }
      const el = document.createElement('pre'); el.id = 'smoke';
      el.textContent = JSON.stringify({ falltest: true, weapon: weapon.state.type, up: weapon.state.up, fallSpeeds: log, dropped: Math.round(120 - player.pos.y) });
      document.body.appendChild(el); steps = 0;
    }
    // ?augtest=extend: 前方上の足場に刺し、0.3 秒後から 1 秒 Space を押して離す（繰り出し）。0.25 秒ごとのロープの長さを出す
    // ?augtest=wallkick: 足場の側面へ 30m/s で飛び込み、当たった後の速度を出す。続けて同じ面へもう一度飛び込み、2 回目は跳ねないことを見る
    if (params.get('augtest')) {
      const kind = params.get('augtest'), out = { augtest: kind, has: [...aug.owned] };
      stage.state = 'test'; clearEnemies(); clearCrystals(); resetPlayer(); player.invulnT = 0;
      const dt = C.timeScale / 60;
      if (kind === 'extend') {
        player.pos.set(0, 60, 0); player.vel.set(0, 0, -10);
        const at = new V3(0, 90, -40), lens = [];
        attachWire({ kind: 'surface', ref: null, point: at }); wireHeld = true; wireWasHeld = true;
        for (let i = 0; i < 150; i++) {
          keys.Space = i >= 18 && i < 78;
          updatePlayer(dt);
          if (i % 15 === 14) lens.push(Math.round(player.wire ? player.wire.len : -1));
        }
        keys.Space = false;
        Object.assign(out, { ropeLenEvery025s: lens, extendSec: +((stats.aug_extendT || 0) / C.timeScale).toFixed(2), airJumps: stats.airJumps || 0 });
      } else if (kind === 'wallkick') {
        // 地面から 10m 以上の高さに真ん中がある箱を選ぶ（11-20c: 岩の柱の箱が地面の下 4m から始まるようになり、一番近い箱の真ん中が地面すれすれ＝着地扱いで蹴れなくなったため）
        const b = boxes.slice().sort((a, q) => a.mesh.position.length() - q.mesh.position.length()).find((x) => x.box.max.y - x.box.min.y > 6 && x.box.max.z - x.box.min.z > 6 && (x.box.min.y + x.box.max.y) / 2 > 10);
        const bx = b.box, cy = (bx.min.y + bx.max.y) / 2, cz = (bx.min.z + bx.max.z) / 2;
        const tries = [];
        for (let n = 0; n < 2; n++) {
          player.pos.set(bx.max.x + 8, cy, cz); player.vel.set(-30, 0, 5); player.wire = null;
          const k0 = stats.aug_wallkick || 0;
          for (let i = 0; i < 30; i++) updatePlayer(dt);
          tries.push({ kicks: (stats.aug_wallkick || 0) - k0, velAfter: arr(player.vel).map(Math.round), xAfter: Math.round(player.pos.x - bx.max.x) });
        }
        Object.assign(out, { wallFaceX: Math.round(bx.max.x), tries });
      }
      const el = document.createElement('pre'); el.id = 'smoke'; el.textContent = JSON.stringify(out); document.body.appendChild(el); steps = 0;
    }
    // ?hover=1: 高さ 60m・ガス満タンから、その場で空中ジャンプを続ける（落ちる速さが跳ぶ速さに並ぶたびに跳ぶ＝高さを保つ跳び方）。
    // 地面に着くまでの実時間の秒・跳べた回数を出す。&stage=1&foes=1 なら敵を残して撃ち続ける（撃破でガスが戻っても浮いていられるか。被弾では死なない。&realhp=1 なら本来の体力で、撃墜されたらそこで止める）
    if (params.get('hover') === '1') {
      const foes = params.get('foes') === '1';
      if (!foes) { stage.state = 'test'; clearEnemies(); }
      const realHp = params.get('realhp') === '1';
      resetPlayer(); player.invulnT = 0; if (!realHp) player.maxHp = player.hp = 1e6; player.pos.set(0, 60, 0); player.vel.set(0, 0, 0);
      const k0 = stats.kills, g0 = stats.gasGained || 0, heights = [];
      let t = 0, landT = null;
      for (let i = 0; i < 60 * 180 && landT == null && !player.dead; i++) {
        const dt = C.timeScale / 60; t += dt;
        const e = foes && enemies.find((x) => x.spawnT <= 0);
        if (e) { const d = e.mesh.position.clone().sub(camera.position); player.yaw = Math.atan2(-d.x, -d.z); player.pitch = Math.atan2(d.y, Math.hypot(d.x, d.z)); }
        mouseLeft = !!e;
        if (!player.onGround && player.vel.y <= -C.player.jumpImpulse) pressed.Space = true;
        updateCamera(dt); updatePlayer(dt); fireGun(dt);
        ult.update(dt); updateTracers(dt);
        if (foes) { updateEnemies(dt, t); updateBullets(dt); stage.update(dt); }
        updateCrystals(dt, t);
        if (i % 120 === 0) heights.push(Math.round(player.pos.y));
        if (player.onGround) landT = t;
      }
      const el = document.createElement('pre'); el.id = 'smoke';
      el.textContent = JSON.stringify({ hover: true, foes, landedRealSec: landT == null ? null : +(landT / C.timeScale).toFixed(1), deadRealSec: player.dead ? +(t / C.timeScale).toFixed(1) : null,
        airJumps: stats.airJumps || 0, kills: stats.kills - k0, hits: stats.hits, bySrc: Object.fromEntries(Object.keys(stats).filter((k) => k.indexOf('gas_') === 0).map((k) => [k.slice(4), +stats[k].toFixed(2)])), gasGained: +((stats.gasGained || 0) - g0).toFixed(2), heightsEvery2s: heights });
      document.body.appendChild(el); steps = 0;
    }
    for (let i = 0; i < steps; i++) {
      const dt = C.timeScale / 60; sim += dt;
      if (ui.open) ui.autoPick(); // ラン: マス・報酬・武器・進化を自動で選ぶ
      // 自動操縦: 敵がいれば撃ちつつ 4 秒ごとに 1.2 秒だけ柱か敵へワイヤー、敵がいなければ結晶をワイヤーで回収
      // 一番近い敵を狙う（11-20 に「並びの先頭」→「一番近い」。ステージを広げて敵が散らばるため）
      let e = null; for (const x of enemies) if (x.spawnT <= 0 && (!e || x.mesh.position.distanceToSquared(player.pos) < e.mesh.position.distanceToSquared(player.pos))) e = x;
      const phase = sim % 4;
      let aimAt = null;
      if (e) aimAt = e.mesh.position;
      if (!e && crystals.length) aimAt = crystals[0].mesh.position;
      if (aimAt) {
        const d = aimAt.clone().sub(camera.position);
        player.yaw = Math.atan2(-d.x, -d.z) + Number(params.get('aimerr') || 0) * Math.PI / 180; // ?aimerr=度: わざと狙いをずらす（自動照準の効き目を測る）
        player.pitch = Math.atan2(d.y, Math.hypot(d.x, d.z));
      }
      const wtype = weapon.state.type;
      const holdF = weapon.state.ups.B2 ? 90 : weapon.state.ups.B1 ? 50 : 16; // ライフルの押す長さ（フレーム）
      mouseLeft = !!e && (wtype !== 'rifle' || i % (holdF + 8) < holdF);
      if (i % 120 === 0 || (params.get('dashlast') === '1' && i === steps - 3)) pressed.ShiftLeft = true;
      // 空中ジャンプはガスを使うので、跳んだあとに噴射 1 回ぶん（1 本）が残るときだけ跳ぶ（11-19。以前は 50 フレームごとに必ず押していた）
      if (i % 50 === 0 && (player.onGround || player.dash - airJumpCost(0) >= 1 - 1e-9)) pressed.Space = true;
      // 結晶を回収し終えたら一度離す（ワイヤーは離すまで外れないので、次の結晶へ刺し直す）
      wireHeld = !(player.wire && player.wire.spentMesh) && ((!e && crystals.length > 0) || (!!e && phase < (wtype === 'sword' ? 3.2 : 1.2)));
      updateCamera(dt);
      updateCrystals(0, sim);
      if (ult.state.charge >= 1 && !ult.state.active && enemies.some((x) => x.spawnT <= 0)) pressed.KeyQ = true;
      if (!player.dead && stage.playing()) { updatePlayer(dt); fireGun(dt); ult.update(dt); }
      const wdt = dt * ult.worldTimeMul();
      updateEnemies(wdt, sim); updateBullets(wdt); updateCrystals(dt, sim); updateTracers(dt); stage.update(dt);
      if (stats.endSec == null && (ui.kind === 'victory' || ui.kind === 'death')) stats.endSec = Math.round(sim / C.timeScale); // ランが終わった実時間の秒
      if (stats.clearT == null && (stage.state === 'clear' || stage.state === 'allclear')) stats.clearT = Math.round(sim); fx.update(dt); speedFx.update(dt); feel.update(dt); mech.update(dt);
    }
    // ?laserdemo=N: チャージ N（0〜2）のレーザーを前方へ照射し始めた瞬間で止める（見た目の確認用）
    if (params.get('laserdemo')) {
      const ws = weapon.state; ws.charge = Number(params.get('laserdemo')); ws.wasHeld = true; ws.cd = 0;
      weapon.WEAPONS.rifle.laser(false, 0);
    }
    // ?popdemo=1: 前方に弾消しの印を 5 つ出して途中まで進めた状態で止める（見た目の確認用。smoke 中は描画の更新が止まっている）
    if (params.get('popdemo') === '1') {
      for (let k = 0; k < 5; k++) weapon.popBullet(camera.position.clone().addScaledVector(forward(), 14 + k * 3).addScaledVector(rightVec(), (k - 2) * 3));
      weapon.updateFx(0.1);
    }
    if (steps) {
    if (runMode) stats.run = { act: run.act + 1, row: run.cur ? (run.cur.type === 'boss' ? 'boss' : run.cur.r + 1) : 0, fights: run.fights, log: run.log.join(''), screen: ui.kind, maxHp: player.maxHp,
      dmgMul: +weapon.state.mods.damageMul.toFixed(2), rateMul: +weapon.state.mods.rateMul.toFixed(2), seed: run.seed };
    const out = Object.assign({ weapon: weapon.state.type, up: weapon.state.up }, stats, { hp: player.hp, stage: stage.idx, wave: stage.wave, state: stage.state,
      boxes: boxes.length, enemies: enemies.length, bullets: bullets.length, bolts: tracers.length, nan: [player.pos.x, player.pos.y, player.pos.z].some(Number.isNaN) });
    for (const k in out) if (typeof out[k] === 'number') out[k] = Math.round(out[k]);
    const el = document.createElement('pre'); el.id = 'smoke'; el.textContent = JSON.stringify(out); document.body.appendChild(el);
    }
  }
  function frame(now) {
    if (shoot.hold) { last = now; requestAnimationFrame(frame); return; } // 撮影・計測で 1 フレームずつ進めている間は止める（11-20e）
    const dt = Math.min(0.033, (now - last) / 1000) * C.timeScale; last = now; // ゲーム内の時間の流れ
    const running = started && (locked || params.get('autostart') === '1');
    if (running) {
      time += dt;
      if (!player.dead && stage.playing()) { updatePlayer(dt); fireGun(dt); ult.update(dt); }
      const wdt = dt * ult.worldTimeMul(); // オーバードライブ中は敵と弾だけ遅くなる
      updateEnemies(wdt, time); updateBullets(wdt); updateCrystals(dt, time); updateTracers(dt);
      stage.update(dt); fx.update(dt);
    }
    if (consume('KeyM')) hud.popup(Sfx.toggleMute() ? '消音' : '音あり');
    Sfx.wind(running ? player.vel.length() * C.timeScale : 0);
    if (running) { speedFx.update(dt); feel.update(dt); mech.update(dt); }
    updateCamera(dt); updateStreaks(); hud.update(); shoot.camera(); art.update(dt, player.pos); // 雲・霧・草（11-20b）
    speedFx.render(); shoot.perfHud(now);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  // デバッグ・検証用
  window.__game = { player, boxes, ult, weapon, run, ui, enemies, bullets, crystals, stage, spawnEnemy, killEnemy, aug, scene, camera, art, playerMesh, fireBullet, shoot, renderer, attachWire };
})();
