// ============ 故事剧场（打帧 / 有声小说播放器 / 整段语音下载） ============
import { BUILTIN_BGS, getSpriteSrc } from "./assets.js";
import { $, toast, showError } from "./utils.js";
import { cfg, history, stories, saveStore, ctxEmotion, activeChar } from "./store.js";
import { speakFish, FISH_TAGS, IS_NATIVE, stopFishAudio, stripNarration, splitSegments, parseSpeakers } from "./tts.js";
import { applyScene, applySprite, setEmotion, typeText, showSessionLast } from "./stage.js";

// ============ 打帧（场景+立绘标记，随故事回放还原） ============
let pendingFrame = null;
function resolveBgSrc(scene) {
  if (scene && scene.startsWith("custom-")) {
    const bg = (cfg.backgrounds || [])[+scene.slice(7)];
    return bg ? bg.data : null;
  }
  if (scene && scene.startsWith("builtin-bg-")) {
    const bg = BUILTIN_BGS[+scene.slice(11)];
    return bg ? bg.src : null;
  }
  return null;   // CSS 渐变场景用 className 还原
}
function captureFrame() {
  const ch = activeChar();
  return {
    scene: cfg.scene || "scene-default",
    bgSrc: resolveBgSrc(cfg.scene),
    sprite: (ch.sprites && ch.sprites.normal) || getSpriteSrc(cfg),
    name: ch.name || ""
  };
}
$("btn-frame").onclick = () => {
  pendingFrame = captureFrame();
  toast("已打帧：下一条对话将记录当前场景与立绘，回放时自动还原");
};

// ============ 故事剧场（场景对话语音回放） ============
function speakAwait(text, role, emo) {
  return new Promise(resolve => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    if (!cfg.ttsOn) return setTimeout(finish, 700);
    if (cfg.ttsProvider === "fish" && cfg.fishKey) {
      speakFish(text, emo, finish);
      setTimeout(finish, 30000);
    } else if (window.speechSynthesis) {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      const voices = speechSynthesis.getVoices().filter(v => v.lang.toLowerCase().startsWith(cfg.ttslang.slice(0, 2)));
      if (voices.length) u.voice = voices[0];
      u.lang = cfg.ttslang; u.rate = cfg.rate; u.pitch = cfg.pitch;
      u.onend = finish; u.onerror = finish;
      speechSynthesis.speak(u);
      setTimeout(finish, 30000);
    } else setTimeout(finish, 700);
  });
}
let storyAbort = false, storyPlaying = false, lastStory = null;
// 把一段文本拆成 旁白/台词 交替片段（与 stripNarration 同一套括号规则）
function splitNarration(text) {
  const out = [];
  const re = /（[^）]*）|\([^)]*\)|【[^】]*】|\*[^*\n]*\*/g;
  let last = 0, m;
  while ((m = re.exec(text || ""))) {
    if (m.index > last) {
      const sp = text.slice(last, m.index).trim().replace(/\s+/g, " ");
      if (sp) out.push({ t: "sp", text: sp });
    }
    const inner = m[0].slice(1, -1).trim();
    if (inner) out.push({ t: "nr", text: inner });
    last = m.index + m[0].length;
  }
  if (last < (text || "").length) {
    const sp = text.slice(last).trim().replace(/\s+/g, " ");
    if (sp) out.push({ t: "sp", text: sp });
  }
  return out;
}
// 回放时按帧还原场景与立绘（不改动 cfg）
function applyFrame(f) {
  const st = $("stage");
  st.className = ""; st.style.background = "";
  if (f.bgSrc) {
    st.style.background = '#222 url("' + f.bgSrc + '") center / cover no-repeat';
    $("clouds").style.display = "none";
  } else {
    st.className = f.scene || "scene-default";
    $("clouds").style.display = "";
  }
  const def = $("default-sprite"), img = $("custom-sprite");
  img.style.display = "block"; img.src = f.sprite;
  def.style.display = "none";
  $("sprite-hint").style.display = "none";
}
// 把一条消息拆成 [{text, voiceId, emo}] 语音段（回放与整段下载共用）
// ctxEmo 为上下文情绪：当次平静时语音沿用之前的情绪基调
function storyVoiceSegments(m, ctxEmo) {
  const out = [];
  const eff = e => (e && e !== "平静") ? e : (ctxEmo || "平静");
  let groups;
  if (m.role === "user") {
    groups = [{ name: cfg.username, text: m.content }];
  } else {
    try { groups = parseSpeakers(m.content); } catch (e) { groups = [{ name: cfg.name, text: m.content }]; }
  }
  for (const g of groups) {
    const isUser = g.name === cfg.username;
    const ch = cfg.characters.find(c => c.name === g.name);
    const vid = isUser ? cfg.userVoice : (ch ? ch.voiceId : cfg.fishVoice);
    if (!vid) continue;
    const emo = (g.name === cfg.name) ? eff(m.emo || "平静") : (ctxEmo || "平静");
    for (const part of splitNarration(g.text)) {
      if (part.t === "nr") {
        if (!cfg.narrVoice) continue;   // 未设置旁白音色则跳过旁白
        const s = stripNarration(part.text).replace(/^\s*[【\[][^】\]]{1,6}[】\]]\s*/, "").trim();
        if (s) out.push({ text: s, voiceId: cfg.narrVoice, emo: "平静" });
      } else {
        const s = stripNarration(part.text).replace(/^\s*[【\[][^】\]]{1,6}[】\]]\s*/, "").trim();
        if (s) out.push({ text: s, voiceId: vid, emo });
      }
    }
  }
  return out;
}
// 故事回放语音：旁白用旁白音色，台词按角色分声（主角台词用主角音色）
async function speakStoryMsg(m, ctxEmo) {
  if (!cfg.ttsOn) return;
  if (!(cfg.ttsProvider === "fish" && cfg.fishKey)) {
    await speakAwait(m.content, m.role, m.emo || "平静");
    return;
  }
  try {
    for (const seg of storyVoiceSegments(m, ctxEmo)) {
      await speakFish(seg.text, seg.emo, null, seg.voiceId);
    }
  } catch (e) { /* 单条失败不中断回放 */ }
}
async function playStory(story, startIndex = 0) {
  if (storyPlaying) {
    requestStopStory();
    await new Promise(r => setTimeout(r, 1500));
    if (storyPlaying) { toast("当前播放还没停下，稍后再试"); return; }
  }
  storyPlaying = true; storyAbort = false;
  lastStory = story;
  const savedScene = cfg.scene;
  if (story.scene) { cfg.scene = story.scene; applyScene(); }
  // 打开有声小说播放器弹窗，把每条消息渲染成一行（可点击跳转进度）
  $("sp-title-text").textContent = "▶ " + story.title;
  const list = $("sp-list"); list.innerHTML = "";
  const rows = [];
  (story.msgs || []).forEach(m => {
    const d = document.createElement("div"); d.className = "sp-line";
    const who = m.role === "user" ? (cfg.username || "你") : (m.frame && m.frame.name) || (cfg.name || "她");
    const b = document.createElement("b");
    b.textContent = who + " · " + (m.emo || "平静");
    d.appendChild(b);
    d.appendChild(document.createTextNode(m.content));
    d.onclick = () => jumpStoryTo(rows.indexOf(d));
    list.appendChild(d); rows.push(d);
  });
  $("story-player").classList.add("show");
  // 从中间开始播放：先应用 startIndex 之前最后一次打帧的状态
  const items = story.msgs || [];
  let preFrame = null;
  if (startIndex > 0) {
    const preScene = story.scene || cfg.scene;
    for (let k = 0; k < startIndex; k++) if (items[k] && items[k].frame) preFrame = items[k].frame;
    if (preFrame) applyFrame(preFrame);
    else { cfg.scene = preScene; applyScene(); }
  }
  let rollEmo = null;   // 滚动上下文情绪：随剧情推进更新
  for (let k = 0; k < startIndex; k++) if (items[k] && items[k].emo && items[k].emo !== "平静") rollEmo = items[k].emo;
  for (let i = startIndex; i < items.length; i++) {
    if (storyAbort) break;
    const m = items[i];
    rows.forEach((el, idx) => { el.classList.toggle("playing", idx === i); el.classList.toggle("done", idx < i); });
    if (rows[i] && rows[i].scrollIntoView) rows[i].scrollIntoView({ block: "nearest" });
    $("char-name").textContent = "✦ " + (m.role === "user" ? (cfg.username || "你") : (m.frame && m.frame.name) || (cfg.name || "她"));
    setEmotion(m.emo || "平静");
    if (m.frame) applyFrame(m.frame);   // 有帧则换场景/立绘，无帧保持上一状态
    typeText(m.content, () => {});
    await speakStoryMsg(m, rollEmo);
    if (m.emo && m.emo !== "平静") rollEmo = m.emo;
    await new Promise(r => setTimeout(r, 350));
  }
  storyPlaying = false;
  rows.forEach(el => { el.classList.remove("playing"); el.classList.toggle("done", !storyAbort); });
  // 还原现场：场景/立绘 + 主界面回到当前对话的最后一条
  cfg.scene = savedScene; applyScene(); applySprite();
  showSessionLast();
  if (storyAbort) return;   // 手动停止：播放器保留，可点击任意一行继续播放
  $("story-player").classList.remove("show");
  typeText("（故事讲完啦～还想再听一遍吗？）");
}
// 停止故事播放：置标志 + 立刻停掉正在播的音频
function requestStopStory() {
  storyAbort = true;
  try { if (IS_NATIVE && window.Capacitor.Plugins.FishTTS) window.Capacitor.Plugins.FishTTS.stop(); } catch (e) {}
  stopFishAudio();
}
// 点击播放器里的某一行，跳转到该进度播放
function jumpStoryTo(i) {
  if (!lastStory || i < 0) return;
  if (storyPlaying) {
    requestStopStory();
    toast("跳转到第 " + (i + 1) + " 句");
    setTimeout(() => playStory(lastStory, i), 1600);
  } else {
    playStory(lastStory, i);
  }
}
// 下载整段故事语音：逐段合成 → 拼接 → 分享/保存
async function downloadStoryAudio(story) {
  if (!story) return;
  if (!(cfg.ttsProvider === "fish" && cfg.fishKey)) { toast("请先在设置里配置 Fish Audio 语音"); return; }
  if (storyPlaying) { toast("请先停止播放再下载"); return; }
  const plugin = IS_NATIVE ? window.Capacitor.Plugins.FishTTS : null;
  if (IS_NATIVE && !plugin) { toast("原生语音插件未加载"); return; }
  // 收集全部语音段（与回放同一套规则，情绪也随上下文）
  const segs = [];
  let rollEmo = null;
  (story.msgs || []).forEach(m => {
    storyVoiceSegments(m, rollEmo).forEach(s => segs.push(s));
    if (m.emo && m.emo !== "平静") rollEmo = m.emo;
  });
  if (!segs.length) { toast("没有可朗读的内容：请先设置音色（旁白需设置旁白音色）"); return; }
  const btn = $("sp-download"); btn.disabled = true;
  try {
    const pieces = [];
    for (let i = 0; i < segs.length; i++) {
      const tag = (cfg.fishEmoTags !== false) ? FISH_TAGS[segs[i].emo] : null;
      const t = tag ? "[" + tag + "] " + segs[i].text : segs[i].text;
      btn.textContent = "合成中 " + (i + 1) + "/" + segs.length;
      for (let retry = 0; retry < 2 && pieces.length === i; retry++) {
        try {
          if (IS_NATIVE) {
            const x = await plugin.speak({ text: t, apiKey: cfg.fishKey, model: cfg.fishModel || "s2.1-pro-free", voiceId: segs[i].voiceId });
            pieces.push(x.path);
          } else {
            const base = (cfg.fishProxy || "https://api.fish.audio").replace(/\/+$/, "");
            const res = await fetch(base + "/v1/tts", {
              method: "POST",
              headers: { "Authorization": "Bearer " + cfg.fishKey, "Content-Type": "application/json", "model": cfg.fishModel || "s2.1-pro-free" },
              body: JSON.stringify({ text: t, reference_id: segs[i].voiceId || undefined, format: "mp3" })
            });
            if (!res.ok) throw new Error("HTTP " + res.status);
            const blob = await res.blob();
            if (blob.size < 1000) throw new Error("响应不是音频（" + blob.size + " 字节）");
            pieces.push(blob);
          }
        } catch (e) {
          if (retry === 1) console.warn("语音段合成失败:", e);
        }
      }
    }
    if (!pieces.length) { toast("整段语音合成失败，请稍后重试"); return; }
    const safe = story.title.replace(/[\\/:*?"<>|]/g, "_").slice(0, 40) + ".mp3";
    if (IS_NATIVE) {
      const merged = await plugin.concat({ paths: pieces, filename: safe });
      await plugin.shareAudio({ path: merged.path, filename: safe });
      toast("已生成整段语音（" + pieces.length + " 段），在弹出的面板里选择保存位置");
    } else {
      const blob = new Blob(pieces, { type: "audio/mpeg" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = safe; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      toast("已下载整段语音（" + pieces.length + " 段拼接）");
    }
  } catch (e) {
    showError("整段语音合成失败", (e && e.message) || String(e));
  } finally {
    btn.disabled = false; btn.textContent = "下载整段语音";
  }
}
function renderStories() {
  const list = $("story-list"); list.innerHTML = "";
  if (!stories.length) {
    list.innerHTML = '<div style="color:#a898c0;font-size:.9rem">还没有故事。先去聊几句，然后点「当前对话存为故事」即可收录。</div>';
    return;
  }
  stories.slice().reverse().forEach((s, ri) => {
    const idx = stories.length - 1 - ri;
    const d = document.createElement("div"); d.className = "story-item";
    const info = document.createElement("div"); info.className = "story-info";
    const sceneName = (s.scene || "").startsWith("custom-") ? "自定义背景"
      : ({ "scene-default": "樱花之丘", "scene-sunset": "黄昏天台", "scene-night": "星空夜下", "scene-school": "放学教室" }[s.scene] || s.scene || "");
    info.innerHTML = '<div class="story-title">' + s.title.replace(/</g, "&lt;") + '</div><div class="story-meta">'
      + (s.date || "") + " · " + s.msgs.length + " 条对话 · " + sceneName + '</div>';
    const acts = document.createElement("div"); acts.className = "story-actions";
    const play = document.createElement("button"); play.className = "btn small"; play.textContent = "▶ 播放";
    play.onclick = () => playStory(s);
    const del = document.createElement("button"); del.className = "btn ghost small"; del.textContent = "删除";
    del.onclick = () => { stories.splice(idx, 1); saveStore(); renderStories(); };
    acts.appendChild(play); acts.appendChild(del);
    d.appendChild(info); d.appendChild(acts);
    list.appendChild(d);
  });
}
$("btn-story").onclick = () => { renderStories(); $("story-panel").classList.add("show"); };
$("btn-close-story").onclick = () => $("story-panel").classList.remove("show");
$("btn-story-stop").onclick = () => { requestStopStory(); toast("已停止播放"); };

// ============ 有声小说播放器（底部弹层） ============
$("sp-stop").onclick = () => { requestStopStory(); toast("已停止播放"); };
$("sp-close").onclick = () => { requestStopStory(); $("story-player").classList.remove("show"); };
$("sp-download").onclick = () => downloadStoryAudio(lastStory);
$("btn-story-save-current").onclick = () => {
  const msgs = history.filter(h => h.content).map(h => ({ role: h.role, content: h.content, emo: h.emo || "平静", frame: h.frame || null }));
  if (msgs.length < 2) { toast("当前对话太短，先聊几句再保存吧"); return; }
  const title = $("story-title").value.trim()
    || (cfg.name + "的故事 · " + new Date().toLocaleDateString("zh-CN"));
  stories.push({ id: Date.now(), title, date: new Date().toLocaleString("zh-CN", { hour12: false }), scene: cfg.scene, msgs });
  saveStore(); renderStories(); $("story-title").value = "";
  toast("故事已收录");
};

// ---------- 打帧标记的读写接口（send 在 main.js 中使用） ----------
export function stagePendingFrame(f) { pendingFrame = f; }
export function consumePendingFrame() { const f = pendingFrame; pendingFrame = null; return f; }

export { playStory, renderStories, downloadStoryAudio, captureFrame };
