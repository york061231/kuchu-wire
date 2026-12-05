// 描画に依存しない純粋ロジック。ベクトルは [x, y, z] の配列。node --test でも読む。
(function (root) {
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const len = (a) => Math.sqrt(dot(a, a));
  const norm = (a) => { const l = len(a); return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };

  // 照準方向から aimAngleDeg 以内・range 以内の結晶のうち、角度が最も小さいものの添字。無ければ -1。
  function pickWarpTarget(origin, aimDir, crystalPositions, aimAngleDeg, range) {
    const dir = norm(aimDir);
    const cosLimit = Math.cos(aimAngleDeg * Math.PI / 180);
    let best = -1, bestCos = -2;
    for (let i = 0; i < crystalPositions.length; i++) {
      const to = sub(crystalPositions[i], origin);
      const d = len(to);
      if (d < 1e-6 || d > range) continue;
      const c = dot(to, dir) / d;
      if (c >= cosLimit && c > bestCos) { bestCos = c; best = i; }
    }
    return best;
  }

  // ダッシュゲージ（小数の本数）を時間で回復
  function rechargeGauge(gauge, max, dt, rechargeTime) {
    return Math.min(max, gauge + dt / rechargeTime);
  }

  // 段階表 [[しきい値, 値], ...]（しきい値の小さい順）から、x 以上で最も高い段の値。どれにも届かなければ 0（スイングの最高速のガス）
  function tierValue(x, tiers) { let v = 0; for (const [t, val] of tiers) if (x >= t) v = val; return v; }
  // 空中ジャンプのガス: 続けて n 回目（0 始まり）の 1 回ぶん。表の最後の値で頭打ち
  function chainCost(costs, n) { return costs[Math.min(n, costs.length - 1)]; }
  // ガス g から、続けて chain 回跳んだ後にあと何回跳べるか
  function jumpsAffordable(g, costs, chain) { let n = 0; g += 1e-9; while (n < 50 && g >= chainCost(costs, chain + n)) { g -= chainCost(costs, chain + n); n++; } return n; }

  // ---- オーグメント（11-20） ----
  // 向き d を、面の向き n（単位ベクトル）で鏡のように跳ね返す（跳弾）
  function reflect(d, n) { const k = 2 * dot(d, n); return [d[0] - k * n[0], d[1] - k * n[1], d[2] - k * n[2]]; }
  // 箱（min・max の角）の表面の点 p が乗っている面の外向きの向き（いちばん近い面）
  function boxFaceNormal(p, min, max) {
    const c = [[p[0] - min[0], [-1, 0, 0]], [max[0] - p[0], [1, 0, 0]], [p[1] - min[1], [0, -1, 0]], [max[1] - p[1], [0, 1, 0]], [p[2] - min[2], [0, 0, -1]], [max[2] - p[2], [0, 0, 1]]];
    let best = c[0]; for (const x of c) if (Math.abs(x[0]) < Math.abs(best[0])) best = x;
    return best[1];
  }
  // 壁蹴り: 速度 v で向き n（壁から外向き）の壁に当たった後の速度。壁に沿った分は keep 倍で残し、壁から離れる向きへ out＋ぶつかった速さの半分、上へ up
  function wallKickVelocity(v, n, o) {
    const vn = dot(v, n), t = [v[0] - vn * n[0], v[1] - vn * n[1], v[2] - vn * n[2]];
    const away = o.out + Math.max(0, -vn) * 0.5;
    return [t[0] * o.keep + n[0] * away, t[1] * o.keep + n[1] * away + o.up, t[2] * o.keep + n[2] * away];
  }
  // 候補 pool（id の配列）から、重ならないように n 個を選ぶ（rng は 0〜1 を返す）
  function pickDistinct(pool, n, rng) {
    const a = pool.slice(), out = [];
    while (a.length && out.length < n) out.push(a.splice(Math.floor(rng() * a.length), 1)[0]);
    return out;
  }

  // 入力（右 x, 前 z）とカメラの yaw/pitch からダッシュ方向。無入力ならカメラ正面（上下も含む）。
  function dashDirection(inputX, inputZ, yaw, pitch) {
    const fwd = [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
    const right = [Math.cos(yaw), 0, -Math.sin(yaw)];
    if (inputX === 0 && inputZ === 0) return norm(fwd);
    return norm([
      fwd[0] * inputZ + right[0] * inputX,
      fwd[1] * inputZ,
      fwd[2] * inputZ + right[2] * inputX,
    ]);
  }

  // 線分 a→b と点 p の最短距離（弾の 1 フレーム移動に対する当たり・ニアミス判定）
  // マウスで見回す 1 回ぶんの動き（画素）を受けるか（11-29）。
  // Windows の Chrome では、マウスを画面に固定している間に、まれに数百〜数千画素の飛び値が 1 回だけ届く。
  // そのまま足すと縦の角度が上限に張り付き、視点が急に真上・真下を向く。
  //   受ける: 縦横とも free 画素以下か、直前の動きの ratio 倍＋free 以下（手の動きは数フレームかけて速くなるので、速い振りは通る）
  //   捨てる: それを超える 1 回、数でない値、固定した直後の st.skip 回。前の動きから resetMs 以上たっていれば「直前の動き」は 0 とみなす
  // st = { skip, last, lastT, dropped }（呼ぶ側が持つ。捨てた回は last を変えない）
  function mouseLookAccept(dx, dy, now, st, o) {
    if (st.skip > 0) { st.skip--; st.dropped++; return false; }
    const m = Math.max(Math.abs(dx), Math.abs(dy));
    const last = now - st.lastT > o.resetMs ? 0 : st.last;
    if (!(m <= o.free || m <= last * o.ratio + o.free)) { st.dropped++; return false; } // NaN もここで捨てる
    st.last = m; st.lastT = now; return true;
  }

  function segmentPointDistance(a, b, p) {
    const ab = sub(b, a);
    const l2 = dot(ab, ab);
    let t = l2 > 1e-12 ? dot(sub(p, a), ab) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    return len(sub([a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t], p));
  }

  // 'hit' / 'near' / null
  function classifyBulletPass(prev, cur, playerPos, hitRadius, nearRadius) {
    const d = segmentPointDistance(prev, cur, playerPos);
    if (d <= hitRadius) return 'hit';
    if (d <= nearRadius) return 'near';
    return null;
  }

  // { straight: 3, spread: 1 } → ['straight','straight','straight','spread']
  // mul: 敵の数の倍率（種類ごとに四捨五入。最低 1 体）
  function expandWave(spec, mul) {
    const out = [], m = mul || 1;
    for (const k of Object.keys(spec)) {
      const n = spec[k] > 0 ? Math.max(1, Math.round(spec[k] * m)) : 0;
      for (let i = 0; i < n; i++) out.push(k);
    }
    return out;
  }

  // 結晶を追加し、上限を超えたら古い順に捨てる。捨てた要素の配列を返す
  function pushCrystal(list, item, maxCount) {
    list.push(item);
    const removed = [];
    while (list.length > maxCount) removed.push(list.shift());
    return removed;
  }

  // 扇状弾の方向（中心方向 dir を水平に回転して count 本）
  function fanDirections(dir, count, fanAngleDeg) {
    const out = [];
    const half = fanAngleDeg * Math.PI / 360;
    for (let i = 0; i < count; i++) {
      const a = count === 1 ? 0 : -half + (2 * half) * i / (count - 1);
      const c = Math.cos(a), s = Math.sin(a);
      out.push(norm([dir[0] * c - dir[2] * s, dir[1], dir[0] * s + dir[2] * c]));
    }
    return out;
  }

  // 画面外の敵の方向表示。c はカメラ座標（x 右・y 上・-z が正面）。
  // 画面内なら null、画面外なら画面端（margin 内側）の位置 {x, y}（左上原点・y 下向き）と向き angle（ラジアン）。
  function edgeIndicator(c, width, height, tanHalfFovY, margin) {
    const aspect = width / height, tanX = tanHalfFovY * aspect;
    if (c[2] < 0 && Math.abs(c[0] / -c[2]) < tanX && Math.abs(c[1] / -c[2]) < tanHalfFovY) return null;
    let dx = c[0], dy = -c[1];
    if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) { dx = 0; dy = 1; } // 真後ろは下に出す
    const hw = width / 2 - margin, hh = height / 2 - margin;
    const s = Math.min(Math.abs(dx) > 1e-9 ? hw / Math.abs(dx) : Infinity, Math.abs(dy) > 1e-9 ? hh / Math.abs(dy) : Infinity);
    return { x: width / 2 + dx * s, y: height / 2 + dy * s, angle: Math.atan2(dy, dx) };
  }

  // ロープ（伸びない・縮むのは自由）の拘束。支点からの距離が len を超えたら len に戻し、外向きの速度を消す。
  // 外向き成分だけを消すので、残りの速度は接線方向に回る＝振り子になる
  function ropeConstrain(pos, vel, anchor, len) {
    const d = sub(pos, anchor), dist = len3(d);
    if (dist <= len || dist < 1e-9) return { pos: pos.slice(), vel: vel.slice() };
    const n = [d[0] / dist, d[1] / dist, d[2] / dist];
    const p = [anchor[0] + n[0] * len, anchor[1] + n[1] * len, anchor[2] + n[2] * len];
    const vr = dot(vel, n);
    const v = vr > 0 ? [vel[0] - n[0] * vr, vel[1] - n[1] * vr, vel[2] - n[2] * vr] : vel.slice();
    return { pos: p, vel: v };
  }
  function len3(a) { return Math.sqrt(dot(a, a)); }

  // ---------- ラン（分岐マップ・戦闘の中身） ----------
  // 種から決まる乱数（0〜1）。同じ種なら同じマップになる
  function makeRng(seed) {
    let a = (seed >>> 0) || 1;
    return function () { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  // 面の分岐マップ。rows 段 × lanes 列。下（段 0）から上へ進み、最後の段の全マスがボスにつながる。
  // paths 本の道を下から歩いて作る（1 段ごとに列が -1/0/+1 ずれる。辺は交差させない）。
  // 戻り値: { rows: [[node|null, ...], ...], boss: { r, l, type: 'boss' } }。node = { r, l, type, next: [列, ...] }
  function generateActMap(rng, o) {
    const rows = [], diag = new Set();
    for (let r = 0; r < o.rows; r++) rows.push(new Array(o.lanes).fill(null));
    const node = (r, l) => rows[r][l] || (rows[r][l] = { r, l, type: null, next: [] });
    const key = (r, from, to) => r * 100 + from * 10 + to;
    for (let p = 0; p < o.paths; p++) {
      let l = (rng() * o.lanes) | 0;
      if (p < o.lanes && p > 0) l = p; // 最初の数本は別々の列から始めて広がりを出す
      for (let r = 0; r < o.rows; r++) {
        const n = node(r, l);
        if (r === o.rows - 1) break;
        let nl = Math.max(0, Math.min(o.lanes - 1, l + ((rng() * 3) | 0) - 1));
        if (nl !== l && diag.has(key(r, nl, l))) nl = l; // 逆向きの斜めがあると交差する
        if (!n.next.includes(nl)) n.next.push(nl);
        if (nl !== l) diag.add(key(r, l, nl));
        l = nl;
      }
    }
    // マスの種類: 段 0 は通常戦。それ以外は重みで決める（休憩から休憩へ続かないよう引き直す）
    const W = o.weights, total = W.fight + W.elite + W.rest;
    for (let r = 0; r < o.rows; r++) for (const n of rows[r]) {
      if (!n) continue;
      if (r === 0) { n.type = 'fight'; continue; }
      let t;
      for (let k = 0; k < 4; k++) {
        const x = rng() * total;
        t = x < W.fight ? 'fight' : x < W.fight + W.elite ? 'elite' : 'rest';
        const prevRest = rows[r - 1].some((m) => m && m.type === 'rest' && m.next.includes(n.l));
        if (!(t === 'rest' && prevRest)) break;
      }
      n.type = t;
    }
    for (const row of rows) for (const n of row) if (n) n.next.sort((x, y) => x - y);
    return { rows, boss: { r: o.rows, l: (o.lanes - 1) / 2, type: 'boss' } };
  }
  // マップの中で、今いるマス（null なら開始前）から次に選べるマス
  function nextChoices(map, cur) {
    if (!cur) return map.rows[0].filter(Boolean);
    if (cur.type === 'boss') return [];
    if (cur.r >= map.rows.length - 1) return [map.boss];
    return cur.next.map((l) => map.rows[cur.r + 1][l]).filter(Boolean);
  }
  // 戦闘の中身（ウェーブごとの敵の種類と数）。面が進むほど敵の種類と数が増え、強敵は 1 ウェーブ多く数も多い
  function buildFight(act, row, type, rng, o) {
    const kinds = o.kinds[Math.min(act, o.kinds.length - 1)];
    const waves = [], nWaves = o.waves[type] || 2;
    const base = o.base + o.perAct * act + o.perRow * row;
    for (let w = 0; w < nWaves; w++) {
      const n = Math.round((base + w * o.perWave) * (type === 'elite' ? o.eliteMul : 1));
      const spec = {};
      for (let i = 0; i < n; i++) { const k = kinds[(rng() * kinds.length) | 0]; spec[k] = (spec[k] || 0) + 1; }
      if (type === 'elite') { const k = kinds[kinds.length - 1]; spec[k] = (spec[k] || 0) + 1; } // 強敵は一番強い種類が必ず入る
      waves.push(spec);
    }
    return { waves };
  }

  const L = { ropeConstrain, sub, dot, len, norm, pickWarpTarget, rechargeGauge, tierValue, chainCost, jumpsAffordable, reflect, boxFaceNormal, wallKickVelocity, pickDistinct, dashDirection, segmentPointDistance, mouseLookAccept,
    classifyBulletPass, expandWave, pushCrystal, fanDirections, edgeIndicator, makeRng, generateActMap, nextChoices, buildFight };
  if (typeof module !== 'undefined') module.exports = L; else root.Logic = L;
})(this);
