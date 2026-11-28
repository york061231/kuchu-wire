// 効果音。素材ファイルは使わず WebAudio で合成する。ゲーム状態には触れない（呼ばれたら鳴らすだけ）。
// 調整値は CFG.audio。M キーで消音（game.js 側）。
(function (root) {
  'use strict';
  const A = root.CFG.audio;
  let ctx = null, master = null, noiseBuf = null, wind = null, muted = false;

  function init() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    const AC = root.AudioContext || root.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = A.master; master.connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // 風切り音: ノイズ → バンドパス → ゲイン（速度で音程と音量が変わる）
    const src = ctx.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 0.8; bp.frequency.value = A.wind.minFreq;
    const g = ctx.createGain(); g.gain.value = 0;
    src.connect(bp); bp.connect(g); g.connect(master); src.start();
    wind = { bp, g };
  }

  const now = () => ctx.currentTime;
  function noise(dur, type, f0, f1, vol, q) {
    const s = ctx.createBufferSource(); s.buffer = noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = type; f.Q.value = q || 1;
    const g = ctx.createGain(), t = now();
    f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(master); s.start(t, Math.random()); s.stop(t + dur + 0.05);
  }
  function tone(dur, wave, f0, f1, vol) {
    const o = ctx.createOscillator(); o.type = wave;
    const g = ctx.createGain(), t = now();
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.05);
  }
  const ok = () => ctx && !muted;

  const Sfx = {
    init,
    toggleMute() { muted = !muted; if (master) master.gain.value = muted ? 0 : A.master; return muted; },
    // 毎フレーム: 速度（m/秒）に応じて風切り音
    wind(speed) {
      if (!ctx || !wind) return;
      const k = Math.max(0, Math.min(1, (speed - A.wind.minSpeed) / (A.wind.maxSpeed - A.wind.minSpeed)));
      const t = now();
      wind.g.gain.setTargetAtTime(muted ? 0 : A.wind.minVol + (A.wind.maxVol - A.wind.minVol) * k * k, t, 0.05);
      wind.bp.frequency.setTargetAtTime(A.wind.minFreq + (A.wind.maxFreq - A.wind.minFreq) * k, t, 0.05);
    },
    // ダッシュ: 高い風切りが一気に下がる＋低い破裂音
    dash() { if (!ok()) return; noise(0.35, 'bandpass', 4000, 300, A.dash, 1.2); tone(0.22, 'sine', 140, 40, A.dash * 1.4); },
    warpArrive() { if (!ok()) return; tone(0.3, 'sine', 1600, 800, A.warp); tone(0.3, 'triangle', 2400, 1200, A.warp * 0.5); },
    shot() { if (!ok()) return; noise(0.05, 'highpass', 3000, 1500, A.shot, 0.7); tone(0.04, 'square', 900, 300, A.shot * 0.4); },
    kill() { if (!ok()) return; noise(0.5, 'lowpass', 2500, 80, A.kill, 0.7); tone(0.3, 'sine', 120, 35, A.kill); },
    hurt() { if (!ok()) return; tone(0.25, 'square', 200, 60, A.hurt); noise(0.2, 'lowpass', 800, 100, A.hurt); },
    // ワイヤー: 射出の「シュッ」と刺さる「カキン」、外す音
    wireFire() { if (!ok()) return; noise(0.12, 'bandpass', 5000, 1500, A.wire, 2); tone(0.05, 'square', 2200, 1800, A.wire * 0.5); },
    wireRelease() { if (!ok()) return; noise(0.06, 'highpass', 3000, 5000, A.wire * 0.5, 1); },
    // 武器: ライフルの重い一発、剣の風切り
    rifle() { if (!ok()) return; noise(0.25, 'lowpass', 4000, 200, A.rifle, 0.7); tone(0.18, 'sawtooth', 220, 55, A.rifle * 0.6); },
    slash() { if (!ok()) return; noise(0.14, 'bandpass', 5000, 900, A.slash, 1.2); },
    // ウルト: 発動のうなり、ミサイルの発射と着弾
    ultStart() { if (!ok()) return; tone(0.6, 'sawtooth', 120, 900, A.ult * 0.6); tone(0.6, 'sine', 240, 1800, A.ult * 0.5); noise(0.5, 'bandpass', 600, 4000, A.ult * 0.4, 1); },
    missileLaunch() { if (!ok()) return; noise(0.6, 'bandpass', 1200, 300, A.missile * 2, 0.8); },
    missileHit() { if (!ok()) return; noise(0.35, 'lowpass', 1800, 90, A.missile, 0.7); tone(0.2, 'sine', 110, 40, A.missile); },
    // 誘導切り: 鋭い上昇音
    // レーザー: チャージ量 k（0〜2）で太く低く。チャージ完了の合図
    laser(k, dur) { if (!ok()) return; const v = A.rifle * (0.6 + 0.4 * k); noise(0.25, 'lowpass', 6000, 300, v, 0.8); tone(dur, 'sawtooth', 240 - 50 * k, 200 - 50 * k, v * 0.45); noise(dur, 'bandpass', 2600 - 600 * k, 1800 - 600 * k, v * 0.5, 2); },
    chargeFull(lv) { if (!ok()) return; tone(0.12, 'sine', lv === 1 ? 1200 : 1800, lv === 1 ? 1800 : 2600, A.pop * 1.5); },
    // 敵弾を消した: 高く短いはじける音
    pop() { if (!ok()) return; tone(0.07, 'sine', 1600, 3200, A.pop); noise(0.05, 'highpass', 5000, 3000, A.pop * 0.6, 1); },
    cut() { if (!ok()) return; tone(0.15, 'triangle', 900, 2600, A.cut); },
    // 姿勢制御の噴射: 短い「プシュッ」
    puff() { if (!ok()) return; noise(0.08, 'highpass', 4000, 2500, A.puff, 0.7); },
    // 警告音
    alert(freq) { if (!ok()) return; tone(0.06, 'square', freq, freq, A.alert); },
    // ニアミス: 弾が耳元を通り過ぎる音
    nearMiss() { if (!ok()) return; noise(0.18, 'bandpass', 2500, 900, A.nearMiss, 3); },
  };
  root.Sfx = Sfx;
})(this);
