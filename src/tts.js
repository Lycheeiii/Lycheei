// ============ 语音合成与播放（Fish Audio 原生流式 + 网页兜底 + 多角色调度） ============
import { $, toast, showError } from "./utils.js";
import { cfg, history, ctxEmotion } from "./store.js";
import { startLip, stopLip, estimateDuration } from "./lipsync.js";

// 口型总开关：仅 Live2D 模式下生效，受设置里的 lipSync 控制；用 window 标记供实时读取
function lipEnabled() { return cfg.lipSync !== false; }
function lipStart(durationMs, text) {
  if (!lipEnabled()) return;
  const dur = (Number(durationMs) > 0) ? durationMs : estimateDuration(text);
  // 传 text 让音节周期按字数自适应（每字一张合），节奏贴合语速、不再过快
  startLip(dur, { text: text || "" });
}
function lipEnd() { stopLip(); }

// ============ TTS ============
// Fish Audio S2 官方情绪标签（docs.fish.audio/docs/core-features/emotions）
const FISH_TAGS = { "开心": "happy", "害羞": "embarrassed", "生气": "angry", "伤心": "sad", "惊讶": "surprised" };
let fishAudio = null;

function speak(text, emo) {
  if (!cfg.ttsOn) return;
  if (cfg.ttsProvider === "fish" && cfg.fishKey) speakScript(text, emo);
  else speakBrowser(text);
}
// ============ 多角色台词朗读 ============
// 把 AI 回复按「角色名：台词」解析成 [{name, text}]，无前缀的行归主角色
function parseSpeakers(text) {
  const names = cfg.characters.map(c => c.name).filter(Boolean);
  const groups = [];
  (text || "").split(/\n+/).forEach(ln0 => {
    const ln = ln0.trim(); if (!ln) return;
    const m = ln.match(/^([^：:]{1,10})[：:]\s*(.*)$/);
    if (m && (names.includes(m[1]) || m[1] === cfg.username)) {
      groups.push({ name: m[1], text: m[2] || "" });
    } else if (groups.length) {
      groups[groups.length - 1].text += " " + ln;
    } else {
      groups.push({ name: cfg.name, text: ln });
    }
  });
  return groups;
}
// 多角色调度：主角色用其音色+情绪标签，配角用各自音色，主角台词按设置朗读
async function speakScript(text, emo, onEnd) {
  let groups;
  try { groups = parseSpeakers(text); } catch (e) { groups = [{ name: cfg.name, text }]; }
  const queue = groups.filter(g => {
    if (g.name === cfg.username) return !!cfg.speakUser && !!cfg.userVoice;
    if (g.name === cfg.name) return true;
    const ch = cfg.characters.find(c => c.name === g.name);
    return !!(ch && ch.voiceId);   // 没配音色的配角不出声
  });
  if (!queue.length) { if (onEnd) onEnd(); return; }
  // 只有主角色自己 → 原有单角色链路（整段流式）
  // 用 queue[0].text（已剥离「角色名：」前缀），不要传原始 text，否则角色名被一起朗读
  if (queue.length === 1 && queue[0].name === cfg.name) { await speakFish(queue[0].text, emo, onEnd); return; }
  for (let i = 0; i < queue.length; i++) {
    const g = queue[i];
    const isUser = g.name === cfg.username;
    const vid = isUser ? cfg.userVoice : cfg.characters.find(c => c.name === g.name).voiceId;
    const last = i === queue.length - 1;
    // 情绪语气标签：主角色用当次情绪，配角参考上下文情绪
    await speakFish(g.text, (g.name === cfg.name) ? emo : (ctxEmotion() || "平静"), last ? onEnd : null, vid);
  }
}
function speakBrowser(text) {
  if (!window.speechSynthesis) return;
  speechSynthesis.cancel();
  lipEnd();
  const u = new SpeechSynthesisUtterance(text);
  const voices = speechSynthesis.getVoices().filter(v => v.lang.toLowerCase().startsWith(cfg.ttslang.slice(0, 2)));
  if (voices.length) u.voice = voices[0];
  u.lang = cfg.ttslang; u.rate = cfg.rate; u.pitch = cfg.pitch;
  u.onstart = () => lipStart(0, text);
  u.onend = () => lipEnd();
  u.onerror = () => lipEnd();
  speechSynthesis.speak(u);
}
const IS_NATIVE = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
let fishDoneCb = null;
let currentNativeAbort = null;   // 当前分句流水线的中断函数
if (IS_NATIVE && window.Capacitor.Plugins.FishTTS) {
  window.Capacitor.Plugins.FishTTS.addListener("done", (data) => {
    lipEnd();   // 原生播完（或出错）→ 口型归零
    if (fishDoneCb) { const cb = fishDoneCb; fishDoneCb = null; cb(data); }
  });
}
// 终止正在进行的原生语音流水线
let speechStopSeq = 0;   // 外部停止计数：被叫停的语音用它识别自己已停止，静默退出不弹错误
function abortNativeSpeech() {
  lipEnd();   // 打断语音 → 口型归零
  if (currentNativeAbort) { try { currentNativeAbort(); } catch (e) {} currentNativeAbort = null; }
  if (fishDoneCb) { const cb = fishDoneCb; fishDoneCb = null; cb(); }
  speechStopSeq++;
}
// 剥离括号旁白 / 舞台指示，只朗读真正说出口的台词
function stripNarration(text) {
  let s = text || "";
  s = s.replace(/（[^）]*）/g, " ");
  s = s.replace(/\([^)]*\)/g, " ");
  s = s.replace(/【[^】]*】/g, " ");
  s = s.replace(/\*[^*\n]*\*/g, " ");
  return s.replace(/\s+/g, " ").trim();
}
// 剥离开头的「角色名：」前缀（只匹配已知角色名，避免误伤台词里的冒号）
function stripLeadingSpeaker(s) {
  const names = [...(cfg.characters || []).map(c => c.name), cfg.username, cfg.name].filter(Boolean);
  names.sort((a, b) => String(b).length - String(a).length);
  for (const n of names) {
    const esc = String(n).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp("^\\s*" + esc + "\\s*[：:]\\s*");
    if (re.test(s)) return s.replace(re, "");
  }
  return s;
}
// 按标点切短句（首句越短出声越快），超长句强制截断
function splitSegments(text) {
  const raw = (text || "").replace(/\r/g, "").replace(/\n+/g, "。");
  const parts = raw.split(/(?<=[。！？!?…；;])/);
  const segs = [];
  let cur = "";
  for (let p of parts) {
    p = p.trim(); if (!p) continue;
    cur += p;
    if (cur.length >= 16 || /[。！？!?…；;]/.test(p.slice(-1))) { segs.push(cur); cur = ""; }
  }
  if (cur) segs.push(cur);
  const out = [];
  segs.forEach(s => {
    while (s.length > 60) { out.push(s.slice(0, 60)); s = s.slice(60); }
    if (s) out.push(s);
  });
  return out.filter(x => x.trim());
}
async function speakFish(text, emo, onEnd, voiceId) {
  // 语音只读台词，旁白（括号内容）不读；voiceId 可指定角色音色（多角色）
  // 情绪语气标签可开关（S2 系模型支持 [happy] 等；若被念出英文请关闭）
  // 依次剥离：括号旁白 → 【】/[] 标签 → 开头「角色名：」前缀（防止把说话人名也读出来）
  const spoken = stripLeadingSpeaker(stripNarration(text)
    .replace(/^\s*[【\[][^】\]]{1,6}[】\]]\s*/, "")).trim();
  const tag = (cfg.fishEmoTags !== false) ? FISH_TAGS[emo] : null;
  const withTag = s => tag ? "[" + tag + "] " + s : s;
  if (!spoken) { if (onEnd) onEnd(); return; }
  const vId = voiceId || cfg.fishVoice || "";
  // APK 原生通道：首选整段流式播放（一次合成、情绪语调连贯、边合成边播），失败退回分句流水线
  if (IS_NATIVE) {
    const plugin = window.Capacitor.Plugins.FishTTS;
    if (!plugin) {
      showError("原生语音插件未加载", "检测到 APK 环境，但 FishTTS 原生插件不存在（当前版本 v" + APP_VERSION + "）。\n请卸载旧版后重新安装最新 APK。");
      if (onEnd) onEnd();
      return;
    }
    const fullText = withTag(spoken);
    const opts = t => ({ text: t, apiKey: cfg.fishKey, model: cfg.fishModel || "s2.1-pro-free", voiceId: vId });
    const doneWait = ms => new Promise(res => {
      fishDoneCb = res;
      setTimeout(() => { if (fishDoneCb === res) { fishDoneCb = null; res(); } }, ms);
    });
    // 方案一：整段流式（fish stream:true 边合成边下发，本地代理转发给播放器）
    abortNativeSpeech();
    const mySeq = speechStopSeq;
    try {
      let stop = false;
      currentNativeAbort = () => { stop = true; try { plugin.stop(); } catch (e) {} };
      const r = await plugin.stream(opts(fullText));
      const playP = plugin.play({ url: r.url });
      const timeoutP = new Promise((_, rej) => setTimeout(() => rej(new Error("播放缓冲超时")), 25000));
      await Promise.race([playP, timeoutP]);
      // 关键：原生 play() 在 MediaPlayer.prepare()+start() 之后才 resolve（见 Java play 方法）。
      // 必须等它 resolve 才是真正出声的时机，否则 prepare 缓冲合成数据期间嘴会先动、声音后到。
      lipStart(r.durationMs || 0, spoken);
      const d = await doneWait(60000);
      if (stop || speechStopSeq !== mySeq) return;
      if (d && d.error) throw new Error(d.error);
      currentNativeAbort = null;
      if (onEnd) onEnd();
      return;
    } catch (e1) {
      // 流式不可用：清场后降级；若是被外部停止则直接结束，不再走兜底
      try { plugin.stop(); } catch (e) {}
      if (speechStopSeq !== mySeq) return;
    }
    // 方案二（兜底）：分句流水线——边播这句，边预合成下一句
    abortNativeSpeech();
    const mySeq2 = speechStopSeq;
    try {
      // 过滤纯标点/无实义句子（如「……」），Fish 对退化输入会返回极小的坏音频
      const segs = splitSegments(spoken)
        .filter(s => /[\u4e00-\u9fa5a-zA-Z0-9]/.test(s))
        .map(withTag);
      if (!segs.length) { if (onEnd) onEnd(); return; }
      let stop = false;
      currentNativeAbort = () => { stop = true; try { plugin.stop(); } catch (e) {} };
      let next = 0;
      let pending = null;    // {seg, p} 下一句的合成任务（同一时刻只发 1 个请求，避免免费接口并发限流）
      const kick = () => {
        if (!stop && next < segs.length && !pending) {
          const seg = segs[next++];
          pending = { seg, p: plugin.speak(opts(seg)).then(r => ({ path: r.path })).catch(e => ({ err: e })) };
        }
      };
      let played = 0, errStreak = 0;
      while (!stop && speechStopSeq === mySeq2 && (next < segs.length || pending)) {
        kick();
        if (!pending) break;
        let r = await pending.p;
        if (stop || speechStopSeq !== mySeq2) return;
        if (r.err) {
          await new Promise(res => setTimeout(res, 600));
          if (stop || speechStopSeq !== mySeq2) return;
          r = await plugin.speak(opts(pending.seg)).then(x => ({ path: x.path })).catch(e => ({ err: e }));
        }
        pending = null;
        if (r.err) {
          errStreak++;
          if (played === 0) {
            showError("语音合成失败", (r.err && r.err.message) || String(r.err));
            if (onEnd) onEnd();
            return;
          }
          if (errStreak >= 2) {
            toast("连续两句合成失败，本段语音停止：" + ((r.err && r.err.message) || String(r.err)).slice(0, 60));
            if (onEnd) onEnd();
            return;
          }
          continue;
        }
        errStreak = 0;
        kick();
        try {
          await plugin.play({ path: r.path });   // 等真正出声（prepare+start 完成）再张嘴
          lipStart(0, spoken);   // 口型：按文本内容开合（兜底分句链路）
        } catch (pe) {
          if (stop || speechStopSeq !== mySeq2) return;   // 停止导致的播放中断不算错误
          throw pe;
        }
        await doneWait(20000);
        played++;
      }
      if (stop || speechStopSeq !== mySeq2) return;
      if (onEnd) onEnd();
    } catch (e) {
      try { plugin.stop(); } catch (err) {}
      if (speechStopSeq !== mySeq2) { currentNativeAbort = null; return; }   // 被叫停：静默退出
      showError("语音合成失败", (e && e.message) || String(e));
      if (onEnd) onEnd();
    }
    currentNativeAbort = null;
    return;
  }
  // 网页通道（浏览器版）：整段一次合成
  try {
    stopFishAudio();
    const base = (cfg.fishProxy || "https://api.fish.audio").replace(/\/+$/, "");
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30000);
    const res = await fetch(base + "/v1/tts", {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + cfg.fishKey,
        "Content-Type": "application/json",
        "model": cfg.fishModel || "s2.1-pro-free"
      },
      body: JSON.stringify({ text: withTag(spoken), reference_id: vId || undefined, format: "mp3" }),
      signal: ctrl.signal
    });
    clearTimeout(timer);
    if (!res.ok) {
      const errText = await res.text();
      showError("Fish Audio 接口报错", `HTTP 状态码: ${res.status}\n响应内容: ${errText.slice(0, 400)}\n\n排查建议:\n- 401: API Key 无效或被吊销\n- 429: 请求过于频繁（免费额度限速）\n- 其他: 稍后重试或检查音色 ID 是否正确`);
      return;
    }
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    const blob = await res.blob();
    if (!ct.includes("audio") && blob.size < 1000) {
      const txt = await blob.text();
      showError("响应不是音频", `Content-Type: ${ct}\n响应大小: ${blob.size} 字节\n响应内容: ${txt.slice(0, 300)}`);
      return;
    }
    lastFishBlob = blob;
    await playFishBlob(blob, onEnd, spoken);
  } catch (e) {
    if (e.name === "AbortError") {
      showError("语音请求超时", "30 秒内未收到 Fish Audio 响应。\n排查建议: 检查网络是否能访问 api.fish.audio；若在网页版使用，确认代理地址可用。");
    } else if (e instanceof TypeError) {
      showError("连接失败（可能是浏览器跨域拦截）", `错误: ${e.message || "fetch 请求被拦截"}\n\n原因说明:\n网页版直连 api.fish.audio 会被浏览器 CORS 拦截（Fish 官方未开放跨域）。\n解决方法:\n- APK 版不受此限制，请安装 APK 使用\n- 或在设置里填写 API 代理地址（如 Cloudflare Worker 反代）`);
    } else {
      showError("语音播放异常", e.message || String(e));
    }
  }
}
let lastFishBlob = null;
function playFishBlob(blob, onEnd, spokenText) {
  // 返回 Promise：网页通道可串行等待播放完成（多角色逐个朗读用）
  return new Promise(resolve => {
    fishAudio = new Audio(URL.createObjectURL(blob));
    const finish = () => { lipEnd(); if (onEnd) onEnd(); resolve(); };
    fishAudio.onended = finish;
    fishAudio.onerror = finish;
    // 拿到真实音频时长后启动口型（未就绪则用文本估算，保证一定张嘴）
    // 关键：口型必须在真正出声时启动，而不是 loadedmetadata（拿到时长但还没开始播）。
    // play() 的 Promise 在音频真正开播时 resolve，此时启动可避免「嘴先动、声音后到」。
    const kickLip = () => lipStart(fishAudio && fishAudio.duration ? fishAudio.duration * 1000 : 0, spokenText || "");
    fishAudio.play().then(() => {
      kickLip();   // 真正开播才张嘴
    }).catch(() => {
      lipEnd();
      // 自动播放被系统拦截（脱离了用户手势），给出点击重播入口
      const btn = $("tts-replay");
      btn.style.display = "flex";
      toast("网页版被拦截自动播放：点「播放语音」即可出声；想要自动出声请安装 APK 版");
      resolve();
    });
  });
}
function stopFishAudio() {
  lipEnd();   // 停止语音 → 口型归零
  if (fishAudio) { fishAudio.pause(); fishAudio = null; }
  if (window.speechSynthesis) speechSynthesis.cancel();
  if (IS_NATIVE) abortNativeSpeech();  // 终止分句流水线并停止播放
}
if (window.speechSynthesis) speechSynthesis.getVoices(); // 预热

// 网页版自动播放被拦截后，由「播放语音」按钮调用
export function replayFish() {
  $("tts-replay").style.display = "none";
  if (lastFishBlob) playFishBlob(lastFishBlob);
}

export { FISH_TAGS, IS_NATIVE, speak, parseSpeakers, speakScript, speakBrowser, abortNativeSpeech, stripNarration, splitSegments, speakFish, playFishBlob, stopFishAudio };
