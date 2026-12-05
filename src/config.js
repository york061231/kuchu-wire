// 調整用の定数はすべてここに集める。単位: 距離=m, 時間=秒, 角度=度。
// 遊び心地を変えるときは原則このファイルだけを触る。
(function (root) {
  const CFG = {
    timeScale: 1.5,          // ゲーム内の時間の流れ（11-17 に 1→1.5。距離・高さ・比は変えず、すべてが 1.5 倍速）
    world: {
      gravity: 10.0,         // 地球 9.8 程度（11-17 に 5.0→10.0）
      arenaRadius: 600,      // 水平方向の境界。超えると押し戻す（11-20 に 200→600。「ステージを数倍に」）
      ceiling: 1150,         // 天井（11-20 に 170→480、11-20b に 480→1150。「地面から飛び立ち、高空に雲、一番上からは雲海を見下ろす」。雲海は scenery.sea）
      layout: 'float',       // 'float'（板と箱が浮かぶ。11-20 に既定を forest→float）か 'forest'（柱の森）。URL の ?world=forest でも切替
      forest: { count: 45, clearRadius: 22, spacing: 30, wMin: 5, wMax: 11, hMin: 60, hMax: 160, platforms: 25 }, // ワイヤーの支点になる巨大な柱の森（11-17 に 90 本・間隔 22→45 本・30）
      float: {               // 浮遊空間（11-20b に板と箱→浮遊岩）。浮島（上に草・下へ細る岩の段）は下に刺して振り子、岩の壁と岩塊は横から刺して回り込む
        // 11-20 に広さ（半径 200→600・高さ 150→440）に合わせて数 90→650・間隔 24→40m。
        // 11-20b に高さ 440→1100（雲海の上まで）。数 650→約 380・間隔 40→60m・浮島の幅 16〜40→22〜56m（900 個では空が浮遊物で埋まり散らかって見えた）
        // 11-21 に数を 1.3 倍（浮島 170→221・大きな浮島 14→18・岩の壁 40→52・岩塊 100→130）。「飛び移るときにロープが届かないことが多い」
        islands: 221, bigIslands: 18, slabs: 52, boulders: 130,
        island: { wMin: 22, wMax: 56, tMin: 3, tMax: 5 },       // 浮島の上の段（幅・奥行き・厚さ）。下の段の比は scenery.rock.tiers
        bigIsland: { wMin: 70, wMax: 130, tMin: 5, tMax: 8 },   // 大きな浮島（上に木が生える）
        slab: { wMin: 14, wMax: 34, tMin: 3, tMax: 6 },         // 岩の壁（立てた板。11-20 までの縦板の厚さ 1.6〜3→3〜6）
        boulder: { sMin: 8, sMax: 20 },                         // 岩塊
        yMin: 30, yMax: 1100, spacing: 60,   // 中心同士の最小距離（3 次元）
        clearRadius: 40, clearHeight: 80,    // 開始地点の周り（半径 40m・高さ 80m まで）は空ける
      },
      spires: { count: 14, wMin: 30, wMax: 56, hMin: 24, hMax: 75, clearRadius: 80, spacing: 120 }, // 草原から立つ低く太い岩（11-20b 新設。地面の近くの支点。細長いと煙突に見えたので低く太く）
      floorY: 0,
      pillarCount: 26,       // 浮遊柱（空間把握の目印）
    },
    // 画づくり（11-20b 新設。src/scenery.js）。人間の指示「ゼルダに近づける。草原・青空・雲を重視。空中の足場は浮遊する岩。
    // 地面から飛び立ち、高空に雲、一番上からは雲海を見下ろす。戦闘中は漂う雲の間や中を飛び回る」
    scenery: {
      sun: [0.42, 0.74, 0.52],                                     // 太陽の向き（正規化して使う。高さ約 48°）
      light: { sun: 0xe8dcc6, sky: 0x7a8eab, ground: 0x76805e },   // 日なたの光・日陰を照らす空の青・下向きの面への草の照り返し
      sky: { zenith: 0x2a6cd6, horizon: 0xcde3f4 },                // 空の色（真上・地平線）
      fog: { color: 0xc4dbef, near: 120, scale: 1700, max: 0.9, builtinNear: 250, builtinFar: 5200 }, // 空気遠近（遠いほど空の色へ。最大 max）
      mist: { color: 0xeef3f8, scale: 50, rate: 3 },               // 雲の中の白い霧（見通しはおよそ scale×3 m。30 では 55m 先の敵もかすんだので 50）と、出入りで切り替わる速さ
      meadow: [0x4d7424, 0x86a03a, 0x9db24c],                      // 草原の色: 濃い緑・黄緑・若草
      // 11-28 に草の葉を消した（地面 60000→0 本・浮島の上 22000→0 本）。人間「少し重たい。草が負担なら無しで」。1920×1080 で重い瞬間（95% 点）9〜15.6→6.5〜7.1ms・三角形 121 万→83 万
      grass: { count: 0, half: 42, height: [0.5, 1.15], width: 0.09, hideAbove: 170 }, // 草の葉（自機の周り 84m 四方。高さ 170m より上では描かない。11-20c に 46000 本・80m 四方・0.7〜1.5m・幅 0.22m→60000・84m・0.5〜1.15m・0.18m）
      flowers: { count: 6000, half: 42, height: [0.45, 0.85], topCount: 1500, topDensity: 0.35 }, // 花（11-20c 新設。群れで咲くので見えるのは約 4 分の 1。浮島の上は 1m² あたり 0.35 本、1500 本まで）
      topGrass: { count: 0, density: 9, farDensity: 2.5, nearDist: 50, range: 150 }, // 浮島と岩の柱の上の草（50m 以内の上面は 1m² あたり 9 本、150m までは 2.5 本、合計 22000 本まで。11-20c に 4 本・16000 本から）
      // 木（見た目だけ。当たり判定なし。11-20c に作り直し: 葉の房の板を 1 本に数百枚。cards は板の数の倍率）。leaf は広葉樹・needle は針葉樹の葉の色、vine は蔦
      trees: { ground: 320, radius: 1500, clearRadius: 90, size: 15, cards: 1, trunk: 0x6b4a32, trunk2: 0x5a4030,
        leaf: [0x4f8a2a, 0x5c9630, 0x67a034, 0x46802c], needle: [0x2f6236, 0x376c3c, 0x2b5a33], vine: 0x4d7f2c },
      // 浮遊岩（11-20c に作り直し。型・輪郭・ひだ・地層・傾きを岩ごとに変える）。palettes は岩ごとの色の組 [地の色, 地層の帯の色]
      rock: { palettes: [[0xb39a7c, 0x8c735e], [0xa6a39b, 0x7e7c77], [0x9198a2, 0x6b7180], [0xc0a27a, 0x987552], [0xcac1ae, 0xa0978a]],
        bigWidth: 55, treesOnBig: [3, 8] },                        // 幅 55m 以上は大きな浮島（木が 3〜8 本）
      // 見本の区画（?plot=1。11-20e 新設。src/plot.js）: Blender で作った浮島・地面の岩・広葉樹と、草と土の地面を開始地点の正面に置く。
      // area は区画の中心 x, z と半径（この中の乱数で置く浮遊物は外す）。shadow は区画だけの太陽の影の地図（一辺の m と画素数）
      plot: { area: [0, -58, 62], island: { pos: [16, 40, -84], yaw: 0.6 }, outcrop: { pos: [-4, 0, -36], yaw: 1.2, scale: 1.25 },
        trees: [[-24, -44, 1.0, 0.4], [-11, -66, 0.82, 2.1], [27, -34, 1.08, 4.0], [33, -47, 0.7, 1.2]], islandTrees: [0.78, 0.6], // 木 [x, z, 大きさ, 向き]・浮島の上の木の大きさ
        rock: [0xa59a88, 0x776c5f], dirt: 0x6f5b42, leaf: [0x4b8628, 0x6aa236], bark: 0x6b4a32,
        shadow: { size: 170, res: 2048 }, ao: { size: 136, res: 512 }, boxBand: 3, boxCell: 8 }, // 浮島の当たり判定の箱: 高さ 3m・横 8m の升目ごと
      mountains: { count: 26, dist: [2600, 3900], height: [350, 1000], snowAbove: 650, rock: 0x7d8494, snow: 0xf2f6fa }, // 遠景の山（見た目だけ）
      hills: 160,                                                  // アリーナの外の丘の高さ
      shadowRange: 1600, shadowStrength: 0.42,                     // 地面に落ちる浮遊岩・木の影（±1600m）
      sea: { base: 760, top: 840, slices: 12, alpha: 0.58, scale: 1100, th: [0.42, 0.70], wind: [-0.0041, -0.00164] }, // 雲海（高さ 760〜830m）。th は下の板と上の板で雲になる濃さ
      clouds: { count: 44, yRange: [150, 720], high: 8, highY: [900, 1080], far: 36, farDist: [1200, 2800], farY: [300, 950], farScale: 1.5,
        puffs: [12, 22], size: [55, 120], spreadXZ: [70, 190], spreadY: [25, 60], wind: [4.5, 0, 1.8], domain: 900,
        sea: { count: 40, puffs: [10, 18], size: [90, 170], spreadXZ: [120, 260], spreadY: [12, 30] } }, // sea は雲海の上に盛り上がる積雲（雲海の濃い所にだけ出る。雲海は sea.wind で雲と同じ向き・速さに流れる） // 漂う雲の塊（count はアリーナ付近、high は雲海の上、far は遠景）
      cloudLit: 0xffffff, cloudShade: 0x889bba,                    // 雲の日なたと陰の色
      bloom: { threshold: 0.8, strength: 0.3 },                    // 明るい所のにじみ
      // ?q=low（軽い描画）で上書きする値。草は 11-28 から無し・花 6000→2000・木の葉の板を 0.55 倍・雲海の層 12→8（1 層を濃く）・雲の塊を約 6 割
      low: { grass: { count: 0, half: 32 }, flowers: { count: 2000, half: 32, topCount: 500 }, topGrass: { count: 0, density: 5 }, trees: { cards: 0.55 },
        sea: { slices: 8, alpha: 0.7 }, clouds: { count: 28, far: 22, sea: { count: 24 } } },
    },
    player: {
      maxHp: 100,
      radius: 0.6,
      accel: 38,             // 空中での加速
      maxSpeed: 15,          // 通常移動の上限
      drag: 2.2,             // 入力なし時の減速
      jumpImpulse: 12.7,     // Space の空中ジャンプ（高さ 8m を保つよう 11-17 に 9→12.7）
      // 空中ジャンプで使うガス（本）。続けて跳ぶほど増え、着地か、ワイヤーを gasGain.peakMinHold 秒以上刺すと最初の値に戻る。
      // 11-19 に「回数の上限なし・無料」→ガスを使う形に（同じ場所で跳び続けて浮いていられないように）。地面・足場の上からのジャンプは無料。
      // 一律 0.5 では、その場で撃ち続けると撃破のガスで 55 秒浮けた（hover=1&foes=1）ため、続けるほど高くした
      airJumpGas: [0.5, 1, 1.5],
      glideFallSpeed: 2.5,   // Space 長押し中の落下上限
      fastFallAccel: 22,     // Ctrl で急降下
      hitInvuln: 0.6,        // 被弾後の無敵
      airExcessDecay: 2,     // 空中で maxSpeed を超えた勢いの減り方 m/秒²（ワイヤー版: 勢いをほぼ保つ）
      groundExcessDecay: 40, // 接地中の減り方
      speedCap: 95,          // 速度の上限（ゲーム内 m/秒）
    },
    dash: {
      speed: 200,            // ダッシュ中の速度（11-17: 48→144→200）
      distance: 16,          // ダッシュ本体の距離（11-17: 46→32→16m。所要 0.08 秒）
      exitSpeed: 24,         // 終了時に残す速度（11-17: 速度×0.45＝約 65 → 24。惰性の滑りを約 100m→約 5m）
      invulnTime: 0.16,      // 出始めの無敵（ダッシュ本体より長く、抜けた直後まで続く）
      charges: 3,            // ゲージ本数。時間では戻らない（11-19 に「1.6 秒で 1 本」→なし）。戻り方は gasGain
      canShoot: true,
      cutsHoming: true,      // ダッシュで追尾中の弾の追尾を切る（誘導切り）
    },
    // ワイヤー（右クリック長押し）。離すとその瞬間の勢いで飛ぶ。
    // 刺し先（柱・板・箱・破片・結晶・敵）によらず動きは同じ（11-17 に統一。以前は結晶＝85m/秒で引き寄せ・敵＝半径 10〜30m の旋回）
    wire: {
      range: 200,            // 射程（11-21 に 140→200。浮遊物の数 1.3 倍と合わせ、行きたい向きに届く足場がある割合 17%→35%）
      aimAngle: 10,          // 結晶へのアシスト角（度）
      enemyAimAngle: 6,      // 敵へのアシスト角
      debrisAimAngle: 5,     // 破片へのアシスト角（柱に当たらないとき）
      reel: 28,              // 巻き取りの速さ（m/秒）。minLen まで縮んだら止まり、その半径で振り抜ける
      minLen: 12,
      airAccel: 22,          // ワイヤー中の WASD の効き
      reelAccel: 35,         // 巻き取りの速さに達するまでの加速度 m/秒²（11-17 新設。以前は刺した瞬間に到達）
      crystalCollectDist: 13, // 結晶: 巻き取り切って（minLen）この距離以内まで来たら回収。ワイヤーは離すまでそのまま
      // ロープは支点までの距離よりこれ以上短くならない（m。11-20d 新設）。岩に引っかかって近づけない間も縮み続け、
      // あとで自機を岩の向こうへ一瞬で引き抜いていた（カメラが飛ぶ）。1 フレームの巻き取り＋噴射の巻き取り（60fps で約 1.7m）より少し長く
      maxGap: 2,
    },
    // ガス噴射（Shift）。ゲージ・無敵・誘導切りは dash の値を使う
    // ワイヤー中の噴射はロープを reelBoost m 縮める。reelBoostTime 秒かけて縮める（11-20d 新設。以前は一瞬で縮め、自機が支点へ 6〜7m 瞬間移動していた）
    gas: { impulse: 26, reelBoost: 6, reelBoostTime: 0.15 },
    // ガスの戻り方（11-19 新設）。結晶・ニアミス・武器の強化の回復はそれぞれの値のまま。報酬「ガス」はここを含むすべての回復量に倍率をかける
    gasGain: {
      kill: 0.25,            // 敵 1 体を倒すごと（本）
      // スイングの最高速: ワイヤー 1 本につき 1 回。速度が伸びなくなった瞬間（最高から peakDrop 下がった）か、離した瞬間の最高速で決まる
      peak: [[50, 0.25], [80, 0.5], [110, 1]], // [右上の表示の速度 m/s 以上, 本]。何もしない一振りは表示 37〜52m/s（grab=1）
      peakDrop: 3,           // 最高からこれだけ（表示 m/s）下がったら「伸びなくなった」とみなす
      peakMinHold: 0.4,      // 刺してからこの秒数（ゲーム内）に満たないワイヤーは数えない（刺し直しの連打で稼げないように）
    },
    warp: {
      speed: 130,            // 高速移動の速さ
      aimAngle: 14,          // 照準からこの角度以内の結晶を候補にする（甘め判定）
      range: 150,
      carrySpeed: 10,        // 到着時に進行方向へ残す速度（11-17: 18→5→10）
      dashRefill: 0.5,       // 結晶を回収したときのガスの回復（本数）。11-19 に空中ジャンプの全回復（refillAirJumps）は外した（空中ジャンプもガスを使うため）
    },
    crystal: {
      // 寿命と最大数はステージごとに上書きできる（stages[].crystal）
      lifetime: 9,
      maxCount: 4,
      radius: 0.9,
    },
    gun: {
      fireRate: 12,          // 発/秒
      damage: 1,
      range: 220,
      spread: 0.6,           // 度
      // 自弾の見た目（当たりは即着弾のまま。見た目だけ光弾が飛ぶ）
      bolt: { radius: 0.22, length: 3.2, glow: 2.4, speed: 260, color: 0xffe680 },
    },
    // 速さの演出。amount（0〜1）はガス噴射=1・それ以外は超過速度に比例
    speedFx: {
      blur: 0.05,            // 放射ブラーの強さ（11-17 に 0.14→0.05。「高速域で見えない」）
      blurClear: [0.15, 0.45], // 画面中央からこの距離（画面の幅・高さを 1 とする）まではブラー・色収差をかけず、外側へ向けて強める（11-17 新設）
      chroma: 0.012,         // 色収差（画面端で赤青がずれる）
      vignette: 0.55,        // 周辺の暗さ
      lines: 46,             // 集中線の本数
      linesAlpha: 0.5,
      ghostInterval: 0.012,  // 残像を置く間隔（秒）
      ghostLife: 0.28,
      // ダッシュ開始でカメラが置いていかれる（11-20d に作り直し）: 自機が先に飛び出し、カメラが camLagTime 秒（ゲーム内）で最も遅れ（camLag m）、なめらかに追いつく。
      // 以前は camLag 3.5m を一瞬でカメラに足して camLagDecay 9 で戻していた＝画面ではカメラが 1 フレームで約 2.8m 後ろへ跳ねた
      camLag: 2.5,
      camLagTime: 0.18,
      fovPunch: 16,          // ダッシュ開始の瞬間に足す視野角
      decay: 6,              // 演出が引いていく速さ
      speedMax: 0.6, speedFull: 60, // ダッシュ以外の演出の強さ＝min(speedMax, 超過速度÷speedFull)
    },
    // 見た目の速さ（実際の速度は変えない）
    feel: {
      dust: { count: 1400, range: 40, size: 0.07, streak: 0.045 }, // 自機の周りに漂う粒。streak=速度×この秒数の尾
      debris: { count: 140, minSize: 0.5, maxSize: 2.0 },          // アリーナに浮かぶ小石（当たり判定なし。11-20b に 240→140・高さ 4〜144m→4〜1100m・大きさ 0.4〜1.6→0.5〜2m・色を岩に）
      shockwave: { life: 0.35, scale: 9 },                          // ダッシュ・ワープ到着で広がる輪
      posture: { lean: 0.35, bank: 0.7, smooth: 10, stretch: 0.6 }, // 前傾・バンク（ラジアン）、ダッシュ中の機体の伸び
    },
    audio: {
      master: 0.5,
      wind: { minSpeed: 3, maxSpeed: 70, minVol: 0.0, maxVol: 0.35, minFreq: 350, maxFreq: 2200 },
      dash: 0.5, warp: 0.25, shot: 0.08, kill: 0.4, hurt: 0.35, nearMiss: 0.3, cut: 0.25, puff: 0.12, alert: 0.12, wire: 0.3, ult: 0.4, missile: 0.18, rifle: 0.3, slash: 0.3, pop: 0.12,
    },
    // 武器（通常攻撃）。type は 'gun' / 'gatling' / 'rifle' / 'missile' / 'sword'（URL の ?weapon= でも切替）
    // 物差しは初期装備の gun（毎秒 12 発 × 1 ダメージ。敵の体力は 6〜12）
    weapons: {
      type: 'gun',
      upgrade: '',                     // 武器の強化（'A1' / 'A2' / 'B1' / 'B2'。URL の ?up= でも指定）
      gatling: {
        spinUp: 0.6, spinDown: 1.0,    // 回転が上がりきる・止まりきるまでの秒数
        minRate: 8, maxRate: 30,       // 発/秒（回転 0% → 100%）
        damage: 1,
        spreadMin: 0.6, spreadMax: 3, spreadTime: 1.5, // 撃ち続けるほど散る（度）。熱の仕組みは入れない
        // 強化（URL の ?up=A1 など。2 段目は同じ方向の 1 段目を含む）
        upgrades: {
          A1: { speedFrom: 20, speedTo: 80, maxMul: 2 },  // 速度連射: 右上の速度 20→80m/s で連射 1→2 倍
          A2: { coneAngle: 40, highSpeed: 50 },           // 自動照準: ワイヤー中か右上の速度 50m/s 以上のとき、照準から 40° 以内で一番近い敵へ
          B1: { radius: 1.2, pop: { time: 0.3, size0: 0.4, size1: 3 } }, // 弾消し: 光弾の通り道からこの距離の敵弾を消す。消えた所に輪が 0.4→3m に広がる（0.3 秒）
          B2: { barrels: 3, spreadMul: 1.6 },             // 三連銃身: 1 回で 3 発（連射 3 倍）。散りは 1.6 倍
        },
      },
      rifle: {
        damage: 20,                    // どの敵も一撃
        pierce: 99,                    // 貫通する敵の数（実質すべて）
        range: 400,
        spread: 4,                     // 覗かずに撃ったときの散り（度）。覗き切れば 0
        zoomFov: 28, zoomTime: 0.15, zoomSens: 0.4, // 覗いたときの視野角・覗くまでの秒数・視点の感度
        hitInterval: 0.5, missInterval: 0.85,       // 当てた・外した後の次の 1 発までの秒数
        // 強化（URL の ?up=A1 など。2 段目は同じ方向の 1 段目を含む）
        upgrades: {
          A1: { gravityMul: 0.15, maxFall: 3, brake: 6 },  // 浮遊スコープ: 覗いている間、重力 0.15 倍・落ちる速さは 3m/s まで（毎秒 6 の割合でなめらかに抑える）
          A2: { streakFrom: 2, gasRefill: 1 },             // 連続命中: 2 発続けて当てると、次の 1 発の待ち 0・ガス 1 回復（外すと数え直し）
          B1: { chargeTime: 1.0, minCharge: 0.15, minDamage: 6, maxDamage: 24, minRadius: 0.25, maxRadius: 0.8, minDuration: 0.4, duration: 1.0, interval: 0.3 }, // レーザー: 1 秒でチャージ 100%。離すと 0.4→1.0 秒照射し続ける。威力（照射し続けたときの合計）6→24、太さ（半径）0.25→0.8m。照射後 0.3 秒冷却
          B2: { chargeMax: 2, maxDamage: 60, maxRadius: 3, duration: 1.6 }, // 極太レーザー: さらに 1 秒ためて 200% まで。威力 24→60、太さ 0.8→3m、照射 1.0→1.6 秒
        },
      },
      missile: {
        fireRate: 2, damage: 6, blast: 6, // 発/秒・1 発・爆発の半径（m）
        coneAngle: 20, range: 200,     // 照準からこの角度の中で一番近い敵を狙う
        launchSpeed: 40, speed: 90, turnRate: 4, lifetime: 4,
        // 強化（URL の ?up=A1 など。2 段目は同じ方向の 1 段目を含む）
        upgrades: {
          A1: { after: 0.35, count: 3, damage: 1.5, blast: 3, scale: 0.6, lifetime: 2.5, damageMul: 0.5, speedMul: 0.5 }, // 分裂: 撃って 0.35 秒で小型 3 発（各 1.5 ダメージ・爆発半径 3m）に分かれ、元の目標と近い別の敵を追う。A は本体も威力・弾速 0.5 倍（11-18 に強すぎたため。小型 3→1.5）
          A2: { drones: 2, interval: 1.0, range: 120, orbitRadius: 2.6, orbitSpeed: 2.5 }, // 子機: 2 機が自機の周りを回り、120m 以内で一番近い敵へ 1 秒ごとに撃つ（分裂も効く）
          B1: { blastMul: 4, damageMul: 1.5, rateMul: 0.6, scale: 1.5, speedMul: 0.5 }, // 大型弾頭: 爆発半径 6→24m・威力 1.5 倍（9）・連射 0.6 倍（毎秒 1.2 発）・弾速 0.5 倍（11-18 に半径 12→24、弾速 1→0.5 倍）
          B2: { radius: 30, damage: 4, delay: 0.12, maxDepth: 8 },                    // 誘爆連鎖: 爆風に当たった敵は倒れていなくても 0.12 秒後に半径 30m・4 ダメージの爆発を起こす。同じ敵は 1 回まで・8 段まで（11-18 に半径 8→30。敵どうしの距離は中央値 46m で、8・14 では 1 段目で止まった）
        },
      },
      sword: {
        interval: 0.35,                // 振る間隔（秒）
        range: 8, arc: 120,            // 敵の表面までの距離（m）・扇の角度（度）
        base: 4, perSpeed: 0.4,        // 威力 = base + perSpeed × 速度（画面右上の表示の値）
        bulletReach: 2,                // 敵弾を消せる距離 = range + この値
        orbitMin: 6,                   // 敵へのワイヤーをここまで巻き取って近づく
        // 強化（URL の ?up=A1 など。2 段目は同じ方向の 1 段目を含む）
        upgrades: {
          pull: { speed: 55, accel: 120, arrive: 2 },          // A・B 共通: 敵へのワイヤーは巻き取りの代わりに、ゲーム内 55m/s（表示 82m/s）へ加速度 120 で近づけてまっすぐ飛ぶ。orbitMin＋2m で振り子に戻る
          A1: { boost: 10, gas: 0.3 },                          // 斬り抜け: 当たった一振りごとに前へ +10（表示 +15m/s）・ガス 0.3 回復
          A2: { speed: 60, mul: 2, time: 0.3, radius: 4 },      // うなじ斬り: 表示 60m/s 以上の一振りは威力 2 倍。その後 0.3 秒、自機から 4m 以内を通った敵も同じ威力で斬る
          B1: { tick: 0.15, damageMul: 0.35, spinSpeed: 20,   // 回る速さ rad/秒（11-18 に 14→20。羽が回る感じを出す）
                visual: { color: 0x7fe4ff, inner: 0.8, bladeLen: 5, blades: 2, floor: 0.22, tilt: 0.5 } }, // 見た目: 刃 2 枚（長さ 5m）・各刃の後ろに半周の軌跡（いちばん薄い所で明るさ 0.22）＝一周の輪・面の傾き 0.5rad（約 30°）   // 回転斬り: 押している間、0.15 秒ごとに周り 360° の敵（表面まで 8m）を 威力×0.35 で斬り、敵弾を消す
          B2: { interval: 0.35, damageMul: 0.5, speed: 80, range: 40, radius: 3 }, // 飛ぶ斬撃: 回転中 0.35 秒ごとに照準の方向へ刃を飛ばす（40m・半径 3m・威力×0.5・通り道の敵弾も消す）
        },
      },
    },
    // ウルト（Q）。敵 1 体で killCharge たまる。type は 'missiles' か 'overdrive'（URL の ?ult= でも切替）
    ult: {
      type: 'missiles',
      killCharge: 0.1,       // 撃破 1 体あたり（10 体で満タン）。使用中はたまらない
      missiles: {
        lockTime: 3,         // ロックできる時間（もう一度 Q で即発射）
        lockInterval: 0.18,  // 1 体ロックする間隔
        lockAngle: 28,       // 照準からこの角度以内の敵をロック
        lockRange: 220,
        lockMax: 12,
        perTarget: 2,        // 1 体あたりのミサイル数
        damage: 7,
        launchSpeed: 25, speed: 95, accel: 160, turnRate: 5, lifetime: 5,
      },
      overdrive: {
        duration: 6,
        slow: 0.45,          // 敵と弾の時間の流れ（自機は 1）
        fireRateMul: 1.5,    // 連射の倍率。ガスは使い放題
      },
    },
    // 機体の推進表現
    thruster: {
      nozzles: [-0.3, 0.3],  // 背面の噴射口（左右の位置）
      radius: 0.16,
      idle: 0.5,             // 止まっているときの炎の長さ（m）
      perSpeed: 1.6,         // 最高速度のときに足す長さ
      dashBoost: 4.5,        // ダッシュ直後に足す長さ（すぐ縮む）
      boostDecay: 14,
      color: 0x6fd0ff,
      rcsColor: 0xcfeaff,    // 姿勢制御の噴射の色
    },
    // 警告（ロックオン＝予告線の敵、追尾弾接近）
    warning: {
      homingDist: 70,        // この距離以内で近づいてくる追尾弾を警告
      beepMin: 0.08, beepMax: 0.35, // 追尾弾の警告音の間隔（近いほど短い）
      lockBeep: 0.45,
      edgeOpacity: 0.7,
    },
    // 画面外の敵の方向表示
    indicator: { margin: 36, size: 14, opacity: 0.45, chargeOpacity: 0.95 },
    nearMiss: {
      distance: 2.2,         // 弾がこの距離以内を通過したらニアミス
      dashRefill: 0.3,       // ゲージ回復（本数）
    },
    camera: {
      fov: 72,
      fovLerp: 8,
      offset: [1.2, 1.1, 6.0], // 右・上・後ろ
      speedFov: 0.35, speedFovMax: 24, // 速度に連動して視野角を広げる（超過速度×係数、上限）
      wireRoll: 0.006,       // ワイヤー中に横速度で画面を傾ける量
      sensitivity: 0.0022,
      // マウスの飛び値を捨てる（11-29。「カメラが急に真上や真下を向く」）。logic.js の mouseLookAccept。
      // 1 回の動きが縦横とも free 画素以下か、直前（resetMs 以内）の動きの ratio 倍＋free 以下なら受ける。固定した直後の skip 回は捨てる
      mouseSpike: { free: 100, ratio: 3, resetMs: 100, skip: 1 },
      rawMouse: true,        // マウスを固定するとき、OS の加速を通さない生の動きを頼む（unadjustedMovement。飛び値の主な出どころ）。使えないブラウザでは今まで通り
    },
    bullet: {
      damage: 10,
      radius: 0.33,          // 当たりと芯の半径（11-17 に 0.45→0.33）
      haloScale: 1.6,        // 光の輪の大きさ（芯の倍率。11-17 に 2→1.6）
      lifetime: 7,
    },
    // 敵の種類。shot: straight=狙い撃ち / spread=扇状 / homing=追尾 / charge=予告後に高速弾
    enemies: {
      straight: { hp: 6,  color: 0xff5050, speed: 9,  keepDist: 35, fireInterval: 1.8, shot: 'straight', bulletSpeed: 36 },
      spread:   { hp: 9,  color: 0xffa040, speed: 7,  keepDist: 40, fireInterval: 2.6, shot: 'spread',   bulletSpeed: 27, count: 7, fanAngle: 50 },
      homing:   { hp: 8,  color: 0xc060ff, speed: 8,  keepDist: 45, fireInterval: 3.2, shot: 'homing',   bulletSpeed: 21, turnRate: 1.3, homingTime: 3.5 },
      charge:   { hp: 12, color: 0x40e0ff, speed: 6,  keepDist: 55, fireInterval: 3.8, shot: 'charge',   bulletSpeed: 90, chargeTime: 1.1 },
      // 面の最後のボス。体力は run.acts[].bossHp。攻撃は 扇状の弾幕 → 追尾弾 → ため撃ち → 手下を呼ぶ を順に繰り返す
      boss:     { hp: 150, color: 0xff3070, speed: 5, keepDist: 60, fireInterval: 2.4, shot: 'boss', bulletSpeed: 30,
                  size: 3, count: 15, fanAngle: 120, homingCount: 4, turnRate: 1.2, homingTime: 3, chargeTime: 1.2,
                  chargeShot: { color: 0xff80a0, bulletSpeed: 90 }, minions: 2, maxEnemies: 7 },
    },
    // 難易度の倍率（リスク確認用）。敵の数はステージ定義×enemyCountMul（四捨五入）、
    // 発射間隔は fireInterval÷fireRateMul。11-17 に 1→2・1→2（弾の総量は約 4 倍）
    difficulty: { enemyCountMul: 6, fireRateMul: 4 / 3, maxBullets: 400 }, // 11-20 に数 3→6（ステージを広げ、敵が散らばって出るので）。11-19 に 数 2→3・撃つ頻度 2→1.33（1 体の攻撃を減らし、その分数を増やす。弾の総量はほぼ同じ 4 倍）
    // ステージ = ウェーブの列。全ウェーブ撃破でクリア
    stages: [
      { name: 'STAGE 1', crystal: { lifetime: 10, maxCount: 5 }, waves: [
        { straight: 3 },
        { straight: 4, spread: 1 },
      ] },
      { name: 'STAGE 2', crystal: { lifetime: 8, maxCount: 4 }, waves: [
        { straight: 3, spread: 2 },
        { homing: 2, straight: 3 },
        { spread: 2, homing: 2, charge: 1 },
      ] },
      { name: 'STAGE 3', crystal: { lifetime: 6, maxCount: 3 }, waves: [
        { straight: 4, charge: 2 },
        { spread: 3, homing: 3 },
        { straight: 4, spread: 2, homing: 2, charge: 2 },
      ] },
    ],
    // 敵の出る場所: 11-20 に「自機の周り 50〜100m」→ステージ全体に散らばる（自機から minDist 以上離す）。ボスだけ自機から bossDist の範囲
    // 遠い敵（engageDist より遠い）は approachSpeed でゆっくり寄ってくる（撃つのは 160m 以内だけ）
    spawn: { minDist: 80, edge: 30, minY: 25, maxY: 1100, bossDist: [140, 220], engageDist: 200, approachSpeed: 36 }, // approachSpeed は 12 だと自動操縦のランが約 15 分（待つ時間が長い）→ 24 で約 10 分。11-20b に高さを 1100m まで広げて 24 では 767 秒（種 5）に延びたため 36 に（571・650 秒＝種 5・9）
    // ラン（Slay the Spire を参考にした分岐マップ）: 面ごとに分岐マップを下から上へ進み、最後にボス。全 3 面。
    // 戦闘をクリアすると報酬を 1 つ選ぶ。体力は戦闘をまたいで持ち越す。URL に ?stage=N を付けると従来の単発ステージ（確認用）
    run: {
      seed: 0,                 // 0 なら毎回ちがうマップ。URL の ?seed= で固定できる
      map: { rows: 4, lanes: 3, paths: 4, weights: { fight: 0.6, elite: 0.22, rest: 0.18 } }, // 4 段 × 3 列 ＋ボス。マスの種類の重み
      midRow: 2,               // この段まで進んだら「面の半分」の出来事
      acts: [
        { name: '第1面', crystal: { lifetime: 10, maxCount: 5 }, bossHp: 500, midEvent: 'weapon' },               // 半分で武器を選ぶ
        { name: '第2面', crystal: { lifetime: 8, maxCount: 4 }, bossHp: 900, startEvent: 'up1', midEvent: 'up2' }, // 始めに 1 段階、半分で 2 段階の進化
        { name: '第3面', crystal: { lifetime: 7, maxCount: 4 }, bossHp: 1400 },  // ボスの体力（11-18 に 150/260/400→500/900/1400。150 では自動操縦のガトリングで出現から約 9 秒で倒れた）
      ],
      // 戦闘の中身: 敵の数（1 ウェーブ・倍率をかける前）= base + perAct×面 + perRow×段 + perWave×ウェーブ。強敵は ×eliteMul・ウェーブ 3
      fights: { kinds: [['straight', 'spread'], ['straight', 'spread', 'homing'], ['straight', 'spread', 'homing', 'charge']],
                waves: { fight: 2, elite: 3 }, base: 3, perAct: 2.5, perRow: 0.8, perWave: 1.5, eliteMul: 1.3 }, // 11-19 に perAct 1→2.5・perRow 0.4→0.8・perWave 1→1.5（数の増え方をより大きく）
      // 敵 1 体ごとの強さ: 段階（1 段ごと・ボスも 1 段。最初の戦闘 0 〜 第3面のボス 14）ごとに体力 +8%・攻撃の頻度 +4%。ボスは体力に倍率をかけない
      scale: { hpPerStep: 0.08, firePerStep: 0.04 },
      rest: { heal: 0.35, train: 0.1 },   // 休憩: 体力を最大の 35% 回復 か 威力 +10%
      bossHeal: 1,                         // ボスを倒すと体力を最大の 100% 回復
      eliteMul: 2,                         // 強敵とボスの報酬は効き目 2 倍
      // 報酬（クリアごとに 3 つから 1 つ）。v は効き目
      rewards: [
        { id: 'heal', name: '修理', v: 0.35 },
        { id: 'maxhp', name: '装甲', v: 20 },
        { id: 'damage', name: '火力', v: 0.12 },
        { id: 'rate', name: '連射', v: 0.12 },
        { id: 'gas', name: 'ガス', v: 0.2 },
        { id: 'ult', name: 'ウルト', v: 0.25 },
      ],
    },
    // オーグメント（11-20 新設）: 動きや撃ち方を変える強化。戦闘に every 回勝つごとに、いつもの報酬のあとで choices 枚から 1 つ選ぶ（人間の決定）。
    // 同じものは 2 度出ない。weapons がある案はその武器のときだけ候補に出る。秒はゲーム内の時間（実時間の 1.5 倍で進む）。URL の ?aug=id,id か ?aug=all で最初から持てる
    augments: {
      every: 2, choices: 3,
      list: {
        redirect: { name: '切り返し', desc: 'ガス噴射が「速さを足す」から「今の速さのまま照準の向きへ曲げる」に変わる。使うガスは 0.5 本',
          gas: 0.5 },
        chain: { name: '乗り継ぎ', desc: 'ワイヤーを離して 1.5 秒以内に次を刺すと、刺した瞬間に速度 +15%。続けるほど上がる',
          window: 2.25, mul: 1.15 },              // window はゲーム内の秒（実時間 1.5 秒。人間の指定）
        wallkick: { name: '壁蹴り', desc: '空中で柱や足場の側面に当たった瞬間、ガスを使わずに大きく跳ね返る。同じ壁では続けて出ない',
          out: 28, up: 10, keep: 0.8, sameWall: 1.5 }, // 壁から離れる向きへ +out・上へ +up（ゲーム内 m/s）。壁に沿った速さは keep 倍で残す。同じ壁は sameWall 秒あける
        ricochet: { name: '跳弾', desc: '弾が柱や足場で 1 回跳ね返り、跳ね返った向きの近く（30° 以内）の敵へ飛ぶ', weapons: ['gun', 'gatling', 'rifle'],
          aimAngle: 30 },                          // 跳ね返った向きからこの角度以内の敵へ向け直す（向け直さないと自動操縦で 6258 回中 24 回しか当たらなかった）
        lightning: { name: '連鎖電撃', desc: '敵を倒すと、近くの敵 2 体へ稲妻が飛ぶ（威力は倒した 1 発の半分）',
          targets: 2, range: 30, dmgMul: 0.5, minDmg: 4, depth: 2 }, // 稲妻で倒した敵からも depth 段まで続く
        fireworks: { name: '花火', desc: '空中ジャンプのたびに、周りへ追尾弾を 8 発撃つ',
          count: 8, damage: 3, speed: 34, range: 140 },
        throw: { name: '投げ', desc: '敵に刺したワイヤーを離すと、その敵を照準の方向へ投げる。柱か敵に当たるか 1.5 秒で爆発する（ボスは投げられない）',
          speed: 60, fuse: 1.5, blast: 12, damage: 25 },
        extend: { name: '繰り出し', desc: 'ワイヤー中に Space を押している間、ロープが伸びる（Shift で縮むのと対）。大きな弧で振れる',
          rate: 30 },                              // 伸びる速さ（ゲーム内 m/s）。最長はワイヤーの射程
        crystalShot: { name: '結晶の弾', desc: '結晶を 1 個回収するごとに、次に撃つ 5 回ぶん、近くの敵を追う弾が一緒に飛ぶ',
          perCrystal: 5, damage: 5, interval: 0.12, range: 160 },
      },
    },
    // 武器と強化の名前・説明（武器選択・進化の画面に出す）
    weaponInfo: {
      gatling: { name: 'ガトリング', desc: '回転が上がると超連射（最大毎秒 30 発）。撃ち続けるほど散る',
        A1: ['速度連射', '速いほど連射が上がる（80m/s で 2 倍）'], A2: ['自動照準', 'ワイヤー中か 50m/s 以上のとき、照準の近くの敵へ自動で向く'],
        B1: ['弾消し', '自分の弾が敵の弾を消す'], B2: ['三連銃身', '銃身 3 本で連射 3 倍。少し散りやすい'] },
      rifle: { name: 'ライフル', desc: '左長押しで覗き、離して撃つ。一撃 20 で直線上の敵をすべて貫く',
        A1: ['浮遊スコープ', '覗いている間、落ちる速さがゆっくりになる'], A2: ['連続命中', '2 発続けて当てると次の 1 発をすぐ撃て、ガスが 1 回復'],
        B1: ['レーザー', 'ためて離すと、しばらく照射し続けるレーザーになる'], B2: ['極太レーザー', 'ため 200% まで。最大威力 60・太さ 3m'] },
      missile: { name: 'ミサイル', desc: '照準の近くの敵を自動で追い、爆発で周りも巻き込む',
        A1: ['分裂', '途中で小型 3 発に分かれて別の敵を追う（威力・弾速は半分）'], A2: ['子機', '子機 2 機が近くの敵へ自動で撃つ'],
        B1: ['大型弾頭', '爆発半径 24m・威力 1.5 倍。連射と弾速は下がる'], B2: ['誘爆連鎖', '爆風に当たった敵が次々に爆発する'] },
      sword: { name: '剣', desc: '前方を斬る。速いほど強く、敵の弾も斬れる。敵へのワイヤーで近づく',
        A1: ['斬り抜け', '当たるたびに前へ加速しガスが戻る。敵へまっすぐ飛ぶ'], A2: ['うなじ斬り', '60m/s 以上の一振りは威力 2 倍。通り過ぎた敵も斬る'],
        B1: ['回転斬り', '押している間、周り一周を斬り続ける。敵へまっすぐ飛ぶ'], B2: ['飛ぶ斬撃', '回転中、前へ三日月形の刃を飛ばす'] },
    },
  };
  if (typeof module !== 'undefined') module.exports = CFG; else root.CFG = CFG;
})(this);
