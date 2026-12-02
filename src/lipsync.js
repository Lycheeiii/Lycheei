// ============ 轻量口型包络（时间驱动，无需模型口型文件 / 无需解码音频） ============
// 说话期间按「真实音频时长」生成 0..1 的嘴部开合值，模拟中文音节的张合节奏。
// 单一数据源：live2d.js 每帧 sample() 取值写入 Cubism 嘴部参数；播完/打断 stop() 归零。
// 尊重 mouth ownership：只有口型模块在说话期间写嘴部开合参数，情绪表情不动它。

let state = { active: false, start: 0, duration: 0, seed: 0, gain: 1 };
let lastValue = 0;

// 按文本字数估算时长（拿不到真实时长时兜底）：中文朗读约 3.3 字/秒（每字 ~300ms），吐字清晰偏慢
export function estimateDuration(text) {
  const n = (text || "").replace(/[\s，。！？、…；：,.!?;:]/g, "").length;
  return Math.max(600, Math.min(20000, Math.round(n * 300 + 400)));
}

// 启动一段口型。durationMs 为真实音频时长；text 用于按字数自适应音节节奏（每字张一次嘴）
export function startLip(durationMs, opts = {}) {
  const dur = Math.max(300, Number(durationMs) || 800);
  // 音节数 ≈ 有效字数；周期 = 时长 / 字数，限制在 260~480ms（约 2~3.8 字/秒），避免张合过快
  const n = (opts.text || "").replace(/[\s，。！？、…；：,.!?;:]/g, "").length;
  const syllableMs = (opts.syllableMs != null) ? opts.syllableMs
    : (n > 0 ? Math.max(260, Math.min(480, Math.round(dur / n))) : 340);
  state = {
    active: true,
    start: (typeof performance !== "undefined" ? performance.now() : Date.now()),
    duration: dur,
    syllableMs,
    seed: opts.seed != null ? opts.seed : Math.floor(Math.random() * 10000),
    gain: opts.gain || 1
  };
  lastValue = 0;
}
export function stopLip() {
  state.active = false;
  lastValue = 0;
}
export function isLipActive() { return state.active; }

// 采样当前开合值 0..1。nowMs 可省略（内部取 performance.now）
export function sample(nowMs) {
  if (!state.active) return 0;
  const now = nowMs != null ? nowMs : (typeof performance !== "undefined" ? performance.now() : Date.now());
  const t = now - state.start;
  if (t < 0 || t > state.duration) { state.active = false; lastValue = 0; return 0; }

  // attack / release：开头淡入、结尾淡出，避免嘴巴突然张到最大或戛然而止
  const attack = Math.min(1, t / 90);
  const release = Math.min(1, (state.duration - t) / 160);
  const edge = attack * release;

  // 音节节奏：按字数自适应的周期（每字一张合），叠加更慢的起伏波让强弱自然
  const s = state.seed;
  const per = state.syllableMs || 340;
  const beat = 0.5 + 0.5 * Math.sin((t / per) * Math.PI * 2 + s);  // 0..1
  const slow = 0.78 + 0.22 * Math.sin((t / (per * 4)) * Math.PI * 2 + s * 0.37);
  // 只在音节的「张开相」张嘴，闭口相留一点底开合，读起来更像连续说话
  let v = (0.16 + 0.84 * beat) * slow;
  // 去掉原先 90ms 的高频颤动项——那是「张合过快/抖动」观感的主因
  v = Math.max(0, Math.min(1, v * edge * state.gain));
  // 平滑：向上/向下限速，避免逐帧抖动
  const maxStep = 0.22;
  if (v > lastValue) lastValue = Math.min(v, lastValue + maxStep);
  else lastValue = Math.max(v, lastValue - maxStep * 0.8);
  return lastValue;
}
