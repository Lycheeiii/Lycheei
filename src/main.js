import { APP_VERSION, BUILD_DATE, DEFAULT_REPO, CHANGELOG, PRESETS, EMOTIONS } from "./config.js";
import { $, toast, showError, confirmAction } from "./utils.js";
import { cfg, history, sessions, curSid, stories, saveStore, loadStore, ctxEmotion, applySessionState, startBlankSession, appendSession, pickLastSession, addAffinity, resetHistory, resetAffinity, activeChar, syncActiveToCfg, pushActiveFromCfg, activeProtag, syncProtagToCfg, pushProtagFromCfg } from "./store.js";
import { applyScene, applyCfg, applySprite, showImageSprite, setEmotion, toggleTtsUI, typeText, showSessionLast, typing, streamStart, streamAppend, streamEnd } from "./stage.js";
import { speak, speakFish, stopFishAudio, IS_NATIVE, playFishBlob, replayFish } from "./tts.js";
import { stopLip as stopLipExport } from "./lipsync.js";
import { BUILTIN_BGS, DEFAULT_SPRITES, getSpriteSrc } from "./assets.js";
import { renderStories, consumePendingFrame } from "./story.js";
import { importModel, importFromZip, listModels, getActiveId, setActiveModel, renameModel, updatePreview, deleteModel, hasModel, getModelOptions, preview as l2dPreview, refreshFit as l2dRefreshFit } from "./live2d.js";

function compareVer(a, b) {
  const pa = a.split(".").map(Number), pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) > (pb[i] || 0)) return 1;
    if ((pa[i] || 0) < (pb[i] || 0)) return -1;
  }
  return 0;
}
async function checkUpdate() {
  const repo = cfg.repo || DEFAULT_REPO;
  if (!repo && !cfg.updatesUrl) {
    toast(`当前 v${APP_VERSION} · 请在设置里填写 GitHub 仓库（owner/repo）以联网检查更新`);
    return;
  }
  try {
    let latest = "", notes = "", apkUrl = "";
    if (repo) {
      // GitHub Releases 模式：读取仓库最新 Release
      const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { cache: "no-store" });
      if (res.status === 404) throw new Error("仓库或 Release 不存在，检查 owner/repo 是否正确");
      if (!res.ok) throw new Error("GitHub API HTTP " + res.status);
      const rel = await res.json();
      latest = (rel.tag_name || "").replace(/^v/i, "");
      notes = rel.body || "";
      const asset = (rel.assets || []).find(a => /\.(apk)$/i.test(a.name)) || (rel.assets || [])[0];
      if (asset) apkUrl = asset.browser_download_url;
    } else {
      // 自建清单模式
      const res = await fetch(cfg.updatesUrl, { cache: "no-store" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      latest = (data.version || "").trim();
      notes = data.notes || "";
      apkUrl = data.url || "";
    }
    if (compareVer(latest, APP_VERSION) > 0) {
      showUpdateModal(latest, notes, apkUrl);
    } else {
      toast(`已是最新版本 v${APP_VERSION}`);
    }
  } catch (e) {
    toast("检查更新失败: " + (e instanceof TypeError ? "网络不可达（GitHub API 需可访问）" : e.message));
  }
}
// 用系统浏览器打开外部链接：APK 走原生插件（WebView 内无法下载 APK），网页版开新标签
function openExternal(url) {
  if (!url) return;
  try {
    const plugin = (typeof IS_NATIVE !== "undefined" && IS_NATIVE && window.Capacitor && window.Capacitor.Plugins.FishTTS) ? window.Capacitor.Plugins.FishTTS : null;
    if (plugin && plugin.openUrl) {
      plugin.openUrl({ url }).catch(() => window.open(url, "_blank"));
    } else {
      window.open(url, "_blank");
    }
  } catch (e) { window.open(url, "_blank"); }
}
function showUpdateModal(ver, notes, apkUrl) {
  $("um-version").textContent = "v" + ver;
  $("um-notes").textContent = notes || "（无更新说明）";
  const btnInstall = $("um-install");
  btnInstall.style.display = apkUrl ? "" : "none";
  btnInstall.onclick = () => { openExternal(apkUrl); $("update-modal").classList.remove("show"); };
  $("um-release").onclick = () => {
    const repo = cfg.repo || DEFAULT_REPO;
    openExternal(repo ? `https://github.com/${repo}/releases/latest` : apkUrl);
    $("update-modal").classList.remove("show");
  };
  $("um-close").onclick = () => $("update-modal").classList.remove("show");
  $("update-modal").classList.add("show");
}
function renderChangelog() {
  $("cl-current").textContent = `当前版本 v${APP_VERSION} · 构建日期 ${BUILD_DATE}`;
  const list = $("changelog-list");
  list.innerHTML = "";
  CHANGELOG.forEach(entry => {
    const box = document.createElement("div");
    box.className = "hist-item";
    const head = document.createElement("div");
    const isCur = entry.ver === APP_VERSION;
    head.innerHTML = `<b>v${entry.ver}</b> <span style="color:#a898c0;font-size:.85rem">${entry.date}</span>` +
      (isCur ? ` <span style="color:var(--accent);font-size:.8rem">当前版本</span>` : "");
    const ul = document.createElement("ul");
    ul.style.cssText = "margin:8px 0 0 18px;font-size:.9rem;line-height:1.8";
    entry.items.forEach(it => { const li = document.createElement("li"); li.textContent = it; ul.appendChild(li); });
    box.appendChild(head); box.appendChild(ul);
    list.appendChild(box);
  });
}

const EMO_KEYS = {
  happy:   ["开心", "高兴", "笑", "happy", "smile"],
  shy:     ["害羞", "脸红", "shy", "blush"],
  angry:   ["生气", "愤怒", "angry", "mad"],
  sad:     ["伤心", "难过", "哭", "sad", "cry"],
  surprised:["惊讶", "吃惊", "surprised", "shock"],
  normal:  ["平静", "正常", "默认", "normal", "default", "stand"]
};
function matchEmotion(name) {
  const lower = name.toLowerCase();
  for (const emo of Object.keys(EMO_KEYS)) {
    if (EMO_KEYS[emo].some(k => lower.includes(k))) return emo;
  }
  return null;
}
function resizeImage(file, maxH = 1100) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxH / img.height);
        const c = document.createElement("canvas");
        c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        const mime = file.type === "image/png" ? "image/png" : "image/jpeg";
        resolve(c.toDataURL(mime, 0.88));
      };
      img.onerror = reject;
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}
// ============ 立绘自动去白底 ============
function loadImageFile(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = r.result;
    };
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}
function dataURLToImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}
// 边缘洪泛填充去纯色底（白底/浅色底均可），返回带透明的 webp dataURL；去得太狠返回 null
function cutoutImage(img) {
  const max = 1024;
  const scale = Math.min(1, max / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale)), h = Math.max(1, Math.round(img.height * scale));
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const ctx = c.getContext("2d");
  ctx.drawImage(img, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h);
  const px = d.data;
  // 背景色取四角均值
  let br = 0, bg = 0, bb = 0;
  [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]].forEach(([x, y]) => {
    const i = (y * w + x) * 4; br += px[i]; bg += px[i + 1]; bb += px[i + 2];
  });
  br /= 4; bg /= 4; bb /= 4;
  const dist2 = i => { const dr = px[i] - br, dg = px[i + 1] - bg, db = px[i + 2] - bb; return dr * dr + dg * dg + db * db; };
  const T = 28 * 28;
  const visited = new Uint8Array(w * h);
  const stack = [];
  const push = p => { if (!visited[p]) { visited[p] = 1; stack.push(p); } };
  for (let x = 0; x < w; x++) {
    if (dist2(x * 4) < T) push(x);
    if (dist2(((h - 1) * w + x) * 4) < T) push((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    if (dist2(y * w * 4) < T) push(y * w);
    if (dist2((y * w + w - 1) * 4) < T) push(y * w + w - 1);
  }
  while (stack.length) {
    const p = stack.pop();
    px[p * 4 + 3] = 0;
    const x = p % w, y = (p - x) / w;
    if (x > 0 && !visited[p - 1] && dist2((p - 1) * 4) < T) push(p - 1);
    if (x < w - 1 && !visited[p + 1] && dist2((p + 1) * 4) < T) push(p + 1);
    if (y > 0 && !visited[p - w] && dist2((p - w) * 4) < T) push(p - w);
    if (y < h - 1 && !visited[p + w] && dist2((p + w) * 4) < T) push(p + w);
  }
  // 边缘收缩：紧贴透明区且仍接近背景色的像素一并去掉，消除白边
  const aCopy = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) aCopy[p] = px[p * 4 + 3];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = y * w + x;
    if (!aCopy[p]) continue;
    const i = p * 4;
    const dr = px[i] - br, dg = px[i + 1] - bg, db = px[i + 2] - bb;
    if (dr * dr + dg * dg + db * db >= 40 * 40) continue;
    let edge = (x === 0 || y === 0 || x === w - 1 || y === h - 1);
    if (!edge) {
      if (!aCopy[p - 1] || !aCopy[p + 1] || !aCopy[p - w] || !aCopy[p + w]) edge = true;
    }
    if (edge) px[i + 3] = 0;
  }
  let removed = 0;
  for (let p = 0; p < w * h; p++) if (!px[p * 4 + 3]) removed++;
  if (removed / (w * h) > 0.92) return null;   // 误判风险大（背景占比异常），交回原图
  ctx.putImageData(d, 0, 0);
  return c.toDataURL("image/webp", 0.85);
}
// 上传立绘统一处理：去底 + 缩放，失败回退普通缩放
async function processSprite(file, cutout = true) {
  const img = await loadImageFile(file);
  if (cutout) {
    const cut = cutoutImage(img);
    if (cut) return cut;
  }
  const scale = Math.min(1, 1100 / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL("image/webp", 0.88);
}
$("cfg-sprite").addEventListener("change", async e => {
  const files = Array.from(e.target.files || []);
  if (!files.length) return;
  toast("正在处理立绘（自动去白底）…");
  const map = {}; let defaultURL = null; let bound = [];
  try {
    for (const f of files) {
      const url = await processSprite(f);
      const emo = matchEmotion(f.name);
      if (emo) { map[emo] = url; bound.push(f.name + " → " + emo); }
      else if (!defaultURL) defaultURL = url;
    }
    if (!map.normal) map.normal = defaultURL || Object.values(map)[0];
    if (!map.normal) { toast("未识别到可用立绘"); return; }
    cfg.sprites = map;
    saveStore(); applySprite(); setEmotion("normal");
    toast("立绘已导入（已去白底）" + (bound.length ? `（表情绑定: ${bound.join(", ")}）` : ""));
  } catch (err) {
    toast("立绘导入失败: " + err.message);
  }
  e.target.value = "";
});
$("btn-sprite-reset").onclick = () => {
  cfg.sprites = null; cfg.spriteStyle = "chibi"; saveStore(); applySprite(); setEmotion("开心"); renderWorkbench();
  toast("已恢复默认立绘");
};

// ============ Fish 音色库 ============
async function fetchVoices(pageNum, query, lang) {
  const base = (cfg.fishProxy || "https://api.fish.audio").replace(/\/+$/, "");
  const p = new URLSearchParams({ page_size: "20", page_number: String(pageNum), sort_by: "task_count" });
  if (query) p.set("title", query);
  if (lang) p.set("language", lang);
  const res = await fetch(base + "/model?" + p.toString(), {
    headers: { "Authorization": "Bearer " + cfg.fishKey }
  });
  if (!res.ok) {
    const errText = await res.text();
    showError("音色列表加载失败", `HTTP 状态码: ${res.status}\n响应内容: ${errText.slice(0, 300)}\n\n常见原因: API Key 未填写或无效（401）、网络不通、请求限速（429）`);
  }
  return res.json();
}
let fishPreview = null;
let vpPage = 1;
function voiceCard(v) {
  const d = document.createElement("div");
  d.className = "voice-card";
  const info = document.createElement("div");
  info.className = "v-info";
  info.innerHTML = `<div class="v-title">${(v.title || "未命名").replace(/</g, "&lt;")}</div>
    <div class="v-meta">${(v.like_count ?? 0)} · ${(v.languages || []).join("/")} · ${(v.tags || []).slice(0, 4).join(" / ")}</div>`;
  const acts = document.createElement("div");
  acts.className = "v-actions";
  const btnPlay = document.createElement("button");
  btnPlay.className = "btn ghost small"; btnPlay.textContent = "▶ 试听";
  const sample = v.samples && v.samples[0] && v.samples[0].audio;
  btnPlay.onclick = () => {
    if (!sample) { toast("该音色没有试听样本"); return; }
    if (fishPreview) fishPreview.pause();
    fishPreview = new Audio(sample);
    fishPreview.play();
  };
  const btnUse = document.createElement("button");
  btnUse.className = "btn small"; btnUse.textContent = "选用";
  btnUse.onclick = () => {
    if (vpTarget === "user") {
      cfg.userVoice = v._id; cfg.userVoiceName = v.title || v._id;
    } else if (vpTarget === "narr") {
      cfg.narrVoice = v._id; cfg.narrVoiceName = v.title || v._id;
    } else {
      const c = activeChar(); c.voiceId = v._id; c.voiceName = v.title || v._id;
      syncActiveToCfg();
    }
    saveStore(); applyCfg();
    $("voice-picker").classList.remove("show");
    toast("音色已选用: " + (v.title || v._id));
  };
  acts.appendChild(btnPlay); acts.appendChild(btnUse);
  d.appendChild(info); d.appendChild(acts);
  return d;
}
async function vpLoad(reset) {
  if (reset) { vpPage = 1; $("vp-list").innerHTML = "加载中…"; }
  try {
    const data = await fetchVoices(vpPage, $("vp-query").value.trim(), $("vp-lang").value);
    const list = $("vp-list");
    if (reset) list.innerHTML = "";
    const items = data.items || [];
    if (!items.length && reset) { list.innerHTML = "<p style='color:#999'>没有找到音色，换个关键词试试～</p>"; }
    items.forEach(v => list.appendChild(voiceCard(v)));
    vpPage++;
    $("vp-more").style.display = (data.has_more === false || !items.length) ? "none" : "";
  } catch (e) {
    $("vp-list").innerHTML = "";
    if (e instanceof TypeError) {
      showError("音色列表连接失败", "fetch 请求被拦截。\n- 网页版直连 api.fish.audio 会被浏览器 CORS 拦截，需填写 API 代理地址\n- APK 版不受限制，建议安装 APK 使用");
    } else if (e.message && !e.message.startsWith("Unexpected")) {
      showError("音色列表加载失败", e.message);
    }
  }
}
let vpTarget = "char";   // 音色写入目标："char" = 当前角色, "user" = 主角
function openVoicePicker(target) {
  vpTarget = target;
  if (!cfg.fishKey) { showError("缺少 API Key", "使用音色库前请先填写 Fish Audio API Key 并保存设置。"); return; }
  $("voice-picker").classList.add("show"); vpLoad(true);
}
$("btn-voice-picker").onclick = () => openVoicePicker("char");
$("btn-char-voice").onclick = () => openVoicePicker("char");
$("btn-user-voice").onclick = () => openVoicePicker("user");
$("btn-narr-voice").onclick = () => openVoicePicker("narr");
$("btn-test-tts").onclick = () => {
  if (!cfg.fishKey) { showError("缺少 API Key", "请先在上方「Fish Audio API Key」输入框填入 Key，并点击底部「保存设置」。"); return; }
  toast("正在生成测试语音…（失败会弹出详细原因）");
  speakFish("你好呀，我是你的专属语音助手，很高兴见到你！", "开心");
};
$("tts-replay").onclick = () => replayFish();
// 主角立绘上传（自动去白底 + 压缩到 256px 存储）
$("cfg-usersprite").onchange = async e => {
  const f = e.target.files && e.target.files[0]; if (!f) return;
  toast("正在处理主角立绘（自动去白底）…");
  try {
    const img = await loadImageFile(f);
    const cut = cutoutImage(img);
    const src = cut || await new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(f); });
    const im2 = await dataURLToImage(src);
    const max = 256, sc = Math.min(1, max / Math.max(im2.width, im2.height));
    const cv = document.createElement("canvas");
    cv.width = Math.round(im2.width * sc); cv.height = Math.round(im2.height * sc);
    cv.getContext("2d").drawImage(im2, 0, 0, cv.width, cv.height);
    cfg.userSprite = cv.toDataURL("image/webp", 0.85);
    saveStore(); applyCfg();
    toast(cut ? "主角立绘已设置（已去白底）" : "主角立绘已设置");
  } catch (err) { toast("导入失败: " + (err.message || err)); }
};
$("btn-usersprite-clear").onclick = () => { cfg.userSprite = ""; saveStore(); applyCfg(); toast("已清除主角立绘"); };
$("cfg-speakuser").onchange = e => { cfg.speakUser = e.target.checked; saveStore(); toast(cfg.speakUser ? "将朗读主角台词" : "不再朗读主角台词"); };
$("cfg-lipsync").onchange = e => { cfg.lipSync = e.target.checked; window.__lipSyncOn = e.target.checked; if (!e.target.checked) stopLipExport(); saveStore(); toast(e.target.checked ? "说话口型已开启" : "说话口型已关闭"); };
$("btn-char-delete").onclick = () => {
  if (cfg.characters.length <= 1) { toast("至少保留一个角色"); return; }
  const c = activeChar();
  if (!confirm("删除角色「" + (c.name || "未命名") + "」？其音色与立绘设置将一并删除，聊天记录保留。")) return;
  cfg.characters = cfg.characters.filter(x => x.id !== c.id);
  cfg.activeCharId = cfg.characters[0].id;
  syncActiveToCfg(); saveStore(); applyCfg();
  toast("角色已删除");
};
$("btn-protag-delete").onclick = () => {
  if (cfg.protagonists.length <= 1) { toast("至少保留一个主角"); return; }
  pushProtagFromCfg();
  const p = activeProtag();
  if (!confirm("删除主角「" + (p.name || "未命名") + "」？其设定、立绘与音色将一并删除。")) return;
  cfg.protagonists = cfg.protagonists.filter(x => x.id !== p.id);
  cfg.activeProtagId = cfg.protagonists[0].id;
  syncProtagToCfg(); saveStore(); applyCfg();
  toast("主角已删除");
};
// 用户首次触摸时解锁音频通道（部分 WebView/浏览器要求手势解锁媒体播放）
document.addEventListener("pointerdown", function unlockAudio() {
  const a = new Audio("data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=");
  a.volume = 0; a.play().catch(() => {});
  document.removeEventListener("pointerdown", unlockAudio);
}, { once: true });
$("vp-close").onclick = () => { $("voice-picker").classList.remove("show"); if (fishPreview) fishPreview.pause(); };
$("vp-search").onclick = () => vpLoad(true);
$("vp-query").addEventListener("keydown", e => { if (e.key === "Enter") vpLoad(true); });
$("vp-more").onclick = () => vpLoad(false);


// ============ LLM 调用（SSE 流式，非流式接口自动降级） ============
function buildMessages(userMsg) {
  const others = cfg.characters.filter(c => c.id !== cfg.activeCharId && (c.name || "").trim() && (c.persona || "").trim());
  const sys = `你是「${cfg.name}」，一款 Galgame 角色扮演游戏中的角色，正在和「${cfg.username}」对话。

【角色设定】
${cfg.persona}
${(cfg.userPersona || "").trim() ? `
【主角设定（与你对话的人）】
主角名叫「${cfg.username}」。
${cfg.userPersona.trim()}
你在剧情中应把主角当作上述身份来对待。` : ""}
${(cfg.backstory || "").trim() ? `
【当前对话的背景故事 / 情景】
${cfg.backstory.trim()}
请在此情景下展开剧情，贴合上面的时间、地点与氛围。` : ""}
${others.length ? `
【同场其他角色】
${others.map(c => `・${c.name}：${c.persona}`).join("\n")}
剧情需要时可以让上述角色少量插话，推动剧情。此时每一句角色台词都必须以「角色名：」开头标明说话人，例如：
${cfg.name}：（台词）
${others[0].name}：（台词）
你自己的多数台词可以不加前缀；旁白和动作描写不加前缀。` : ""}
【输出格式要求——必须严格遵守】
每次回复的第一行必须是情绪标签，只能是这几个之一：[${EMOTIONS.join("/")}]（带方括号）。情绪标签要结合整段对话的氛围和角色当前的心理状态来判断，不要机械地只看当前一句话。
第二行开始是角色的台词，台词要口语化、有 Galgame 味道，长度 30~120 字，可以带一点动作描写（用括号）。
不要替「${cfg.username}」说话，不要出现以「${cfg.username}：」开头的行（主角的话由玩家自己说）。
不要出戏，不要提及你是 AI 或模型。`;

  const msgs = [{ role: "system", content: sys }];
  history.forEach(h => msgs.push({ role: h.role === "user" ? "user" : "assistant", content: h.content }));
  msgs.push({ role: "user", content: userMsg });
  return msgs;
}

async function streamLLM(userMsg, onDelta) {
  const res = await fetch(cfg.url.replace(/\/+$/, "") + "/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Authorization": "Bearer " + cfg.key, "Accept": "text/event-stream" },
    body: JSON.stringify({ model: cfg.model, messages: buildMessages(userMsg), temperature: 0.9, max_tokens: 400, stream: true })
  });
  if (!res.ok) {
    const t = await res.text();
    throw new Error(`API 错误 ${res.status}: ${t.slice(0, 200)}`);
  }
  // 接口不支持流式时降级为普通 JSON 读取
  const ct = (res.headers.get("content-type") || "").toLowerCase();
  if (ct.includes("application/json")) {
    const data = await res.json();
    const content = (data.choices?.[0]?.message?.content || "").trim();
    if (content) onDelta(content);
    return content;
  }

  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "", raw = "";
  const handleSSE = line => {
    const t = line.trim();
    if (!t.startsWith("data:")) return;
    const payload = t.slice(5).trim();
    if (!payload || payload === "[DONE]") return;
    try {
      const j = JSON.parse(payload);
      const piece = j.choices?.[0]?.delta?.content || "";
      if (piece) { raw += piece; onDelta(raw); }
    } catch (e) { /* 忽略无法解析的心跳行 */ }
  };
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop();
    lines.forEach(handleSSE);
  }
  if (buf.trim()) handleSSE(buf);
  // 流结束但一条都没解析出来：尝试按整体 JSON 兜底
  if (!raw) {
    try {
      const data = JSON.parse(dec.decode());
      const content = (data.choices?.[0]?.message?.content || "").trim();
      if (content) { raw = content; onDelta(content); }
    } catch (e) { /* 保持空 */ }
  }
  return raw;
}

// 从回复开头提取情绪标签；标签被流拆在多个 chunk 时靠累积文本解析
// 返回 null 表示还无法判断（可能正处于标签中间），调用方应继续等待
function tryExtractEmo(raw) {
  const head = raw.replace(/^\s*/, "");
  const m = head.match(/^[【\[]/);
  if (!m) return { emo: "平静", line: raw };
  const close = head.search(/[】\]]/);
  if (close === -1) {
    // 还没收尾：超过标签可能长度就当没有标签
    if (head.length > 8) return { emo: "平静", line: raw };
    return null;
  }
  const tag = head.slice(1, close);
  if (EMOTIONS.includes(tag)) return { emo: tag, line: head.slice(close + 1).trimStart() };
  return { emo: "平静", line: raw };
}

// ============ 发送流程 ============
async function send() {
  const input = $("user-input");
  const text = input.value.trim();
  if (!text || typing) return;
  if (!cfg.key) { openSettings(); toast("请先在设置里填 API Key 哦～"); return; }

  input.value = "";
  input.style.height = "auto";
  history.push({ role: "user", content: text, emo: "平静" });
  const fr = consumePendingFrame();
  if (fr) { history[history.length - 1].frame = fr; }
  // 新会话自动用第一句话命名
  const curSes = sessions.find(x => x.id === curSid);
  if (curSes && (!curSes.title || curSes.title === "新对话")) {
    curSes.title = text.slice(0, 14) + (text.length > 14 ? "…" : "");
  }
  $("char-name").textContent = "✦ " + cfg.username;
  typeText(text);
  $("btn-send").disabled = true;

  let fin = null; // 最终 {emo, line}
  try {
    streamStart();
    let emo = "平静", emoSet = false, shown = 0;
    const raw = await streamLLM(text, acc => {
      const r = tryExtractEmo(acc);
      if (!r) return; // 情绪标签还没收完，先不显示
      if (!emoSet) {
        emo = r.emo; emoSet = true;
        setEmotion(emo);
        $("char-name").textContent = "✦ " + cfg.name;
      }
      const line = r.line;
      if (line.length > shown) { streamAppend(line.slice(shown)); shown = line.length; }
    });
    fin = tryExtractEmo(raw) || { emo: "平静", line: raw.trim() };
    fin.line = fin.line.trim();
    if (!fin.line) throw new Error("回复为空");
    if (!emoSet) { setEmotion(fin.emo); $("char-name").textContent = "✦ " + cfg.name; }
    streamEnd();

    // 好感度：情绪影响
    const delta = { "开心": 2, "害羞": 3, "生气": -1, "伤心": 0, "惊讶": 1, "平静": 1 }[fin.emo] ?? 1;
    $("affinity-val").textContent = addAffinity(delta);

    history.push({ role: "assistant", content: fin.line, emo: fin.emo });
    saveStore();
    // 语音情绪结合上下文：当次为平静时，沿用最近对话的主导情绪
    const effEmo = (fin.emo !== "平静") ? fin.emo : (ctxEmotion() || "平静");
    speak(fin.line, effEmo);
  } catch (err) {
    streamEnd();
    $("char-name").textContent = "✦ 系统";
    typeText("" + err.message);
  } finally {
    $("btn-send").disabled = false;
    $("user-input").focus();
  }
}

// ============ 历史面板 ============
function renderHistory() {
  const list = $("history-list");
  list.innerHTML = history.length ? "" : "<p style='color:#999'>还没有对话记录～</p>";
  history.forEach(h => {
    const d = document.createElement("div");
    d.className = "hist-item";
    const b = document.createElement("b");
    b.textContent = (h.role === "user" ? cfg.username : cfg.name) + "：";
    d.appendChild(b);
    d.appendChild(document.createTextNode(h.content));
    const badge = document.createElement("span");
    badge.className = "hist-emo";
    badge.setAttribute("data-emo", h.emo || "平静");
    badge.textContent = h.emo || "平静";
    d.appendChild(badge);
    list.appendChild(d);
  });
}

function renderSessions() {
  const list = $("sb-list"); list.innerHTML = "";
  if (!sessions.length) {
    list.innerHTML = '<p style="color:#999;font-size:.85rem">暂无对话</p>';
    return;
  }
  sessions.slice().reverse().forEach(s => {
    const d = document.createElement("div");
    d.className = "session-item" + (s.id === curSid ? " active" : "");
    const title = document.createElement("div");
    title.className = "s-title"; title.textContent = s.title || "未命名对话";
    const meta = document.createElement("div");
    meta.className = "s-meta";
    const sChar = s.charId && cfg.characters.find(c => c.id === s.charId);
    meta.textContent = (sChar ? "[" + (sChar.name || "角色") + "] " : "") + (s.date || "") + " · " + ((s.msgs || []).length) + " 条";
    const del = document.createElement("button");
    del.className = "s-del"; del.textContent = "✕";
    del.onclick = ev => { ev.stopPropagation(); deleteSession(s.id); };
    d.appendChild(title); d.appendChild(meta); d.appendChild(del);
    d.onclick = () => switchSession(s.id);
    list.appendChild(d);
  });
}
function openSidebar() {
  $("sb-backstory").value = cfg.backstory || "";
  renderSessions(); $("sidebar").classList.add("open"); $("sidebar-mask").classList.add("show");
}
// 当前对话背景故事：输入即保存到当前会话，并同步到 cfg（供提示词使用）
$("sb-backstory").addEventListener("input", e => {
  cfg.backstory = e.target.value;
  const cur = sessions.find(x => x.id === curSid);
  if (cur) cur.backstory = cfg.backstory;
  saveStore();
});
function closeSidebar() { $("sidebar").classList.remove("open"); $("sidebar-mask").classList.remove("show"); }

function switchSession(id) {
  if (id === curSid) { closeSidebar(); return; }
  saveStore(); // 先保存当前会话
  const s = sessions.find(x => x.id === id);
  if (!s) return;
  applySessionState(s);
  $("sb-backstory").value = cfg.backstory || "";
  saveStore(); applyCfg(); refreshLive2dUI(); closeSidebar();
  showSessionLast();
  toast("已切换: " + (s.title || "对话"));
}
function newSession() {
  saveStore();
  appendSession({ id: Date.now(), title: "新对话",
    date: new Date().toLocaleString("zh-CN", { hour12: false }),
    msgs: [], affinity: 0, protagId: cfg.activeProtagId, backstory: "" });
  startBlankSession();
  saveStore(); applyCfg(); closeSidebar();
  setEmotion("开心");
  typeText("新对话开始啦～" + cfg.name + "在这里等你哦。");
  toast("已新建对话");
}
function deleteSession(id) {
  const idx = sessions.findIndex(x => x.id === id);
  if (idx < 0) return;
  sessions.splice(idx, 1);
  if (id === curSid) {
    if (sessions.length) {
      pickLastSession();
      applyCfg(); showSessionLast();
    } else {
      appendSession({ id: Date.now(), title: "新对话",
        date: new Date().toLocaleString("zh-CN", { hour12: false }),
        msgs: [], affinity: 0, protagId: cfg.activeProtagId, backstory: "" });
      startBlankSession();
      applyCfg();
      setEmotion("开心");
      typeText("新对话开始啦～" + cfg.name + "在这里等你哦。");
    }
  }
  saveStore(); renderSessions();
  toast("对话已删除");
}

$("btn-sessions").onclick = openSidebar;
$("sb-close").onclick = closeSidebar;
$("sidebar-mask").onclick = closeSidebar;
$("sb-new").onclick = newSession;

// ============ 事件绑定 ============
$("btn-send").onclick = send;
$("user-input").addEventListener("keydown", e => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
});
$("user-input").addEventListener("input", function () {
  this.style.height = "auto"; this.style.height = Math.min(this.scrollHeight, 120) + "px";
});

$("btn-settings").onclick = openSettings;
function openSettings() { $("settings").classList.add("open"); refreshLive2dUI(); }
// 设置分区标签导航
function switchSettingsTab(sec) {
  document.querySelectorAll(".settings-tab").forEach(t => t.classList.toggle("active", t.dataset.sec === sec));
  document.querySelectorAll(".settings-sec").forEach(s => s.style.display = (s.dataset.sec === sec ? "" : "none"));
  $("settings").scrollTop = 0;
}
document.querySelectorAll(".settings-tab").forEach(t => t.onclick = () => switchSettingsTab(t.dataset.sec));

// ============ Live2D（测试版）：导入 / 多模型管理 / 情绪映射 UI ============
async function refreshLive2dUI() {
  const sel = $("cfg-sprite-mode"); if (!sel) return;
  sel.value = cfg.spriteMode || "image";
  const wbSel = $("wb-l2d-mode"); if (wbSel) wbSel.value = cfg.spriteMode || "image";
  // 保持cfg.live2dId与该角色当前模型同步
  try {
    const activeId = await getActiveId(cfg.activeCharId);
    if (activeId && !cfg.live2dId) cfg.live2dId = activeId;
  } catch (e) {}
  let options = null;
  try { options = await getModelOptions(cfg.activeCharId, cfg.live2dId); } catch (e) {}
  $("live2d-status").textContent = options
    ? "已导入模型：" + options.expressions.length + " 个表情 / " + options.motions.length + " 个动作"
    : "未导入模型";
  document.querySelectorAll("#l2d-map select").forEach(s => {
    const emo = s.dataset.emo;
    const cur = (cfg.live2dMap || {})[emo] || "none";
    s.innerHTML = '<option value="none">无（不触发）</option>' +
      (options ? options.expressions.map(e => `<option value="exp:${e.name.replace(/"/g, "&quot;")}">表情：${e.name}</option>`).join("") +
        options.motions.map(m => `<option value="motion:${m.group}:${m.index}">动作：${m.name}</option>`).join("") : "");
    s.value = cur;
  });
  // 回填大小/位置滑块
  syncViewInputs();
  if ($("workbench").classList.contains("show")) renderWbLive2d();
}
// 把 cfg 的 Live2D 视图参数同步到渲染模块与滑块显示
function syncViewInputs() {
  const scale = $("cfg-l2d-scale"), x = $("cfg-l2d-x"), y = $("cfg-l2d-y");
  if (!scale || !x || !y) return;
  scale.value = cfg.l2dScale != null ? cfg.l2dScale : 1;
  x.value = cfg.l2dOffsetX || 0;
  y.value = cfg.l2dOffsetY || 0;
  $("lbl-l2d-scale").textContent = Math.round(scale.value * 100) + "%";
  $("lbl-l2d-x").textContent = x.value;
  $("lbl-l2d-y").textContent = y.value;
  applyViewToEngine();
}
// 将当前 cfg 视图参数推给渲染引擎并立即重排
function applyViewToEngine() {
  window.__l2dView = { scale: cfg.l2dScale, offsetX: cfg.l2dOffsetX || 0, offsetY: cfg.l2dOffsetY || 0 };
  if (cfg.spriteMode === "live2d") l2dRefreshFit();
}
function onLive2dImported(opts) {
  toast("模型已添加：" + opts.expressions.length + " 个表情 / " + opts.motions.length + " 个动作");
  refreshLive2dUI();
  if (cfg.spriteMode === "live2d") applySprite();
}
// 设置区导入（保留，兼容旧流程）
$("btn-live2d-import-zip").onclick = async () => {
  const input = $("cfg-live2d-zip");
  if (!input.files || !input.files.length) { toast("请先选中模型的 zip 压缩包"); return; }
  try {
    const r = await importFromZip(cfg.activeCharId, input.files[0]);
    cfg.live2dId = r.id; saveStore();
    onLive2dImported(r);
  } catch (e) { showError("从 ZIP 导入模型失败", e.message); }
};
$("btn-live2d-import").onclick = async () => {
  const input = $("cfg-live2d-files");
  if (!input.files || !input.files.length) { toast("请先选中模型文件夹里的全部文件"); return; }
  try {
    const r = await importModel(cfg.activeCharId, input.files);
    cfg.live2dId = r.id; saveStore();
    onLive2dImported(r);
  } catch (e) { showError("导入 Live2D 模型失败", e.message); }
};
$("btn-live2d-clear").onclick = async () => {
  const id = cfg.live2dId || await getActiveId(cfg.activeCharId);
  if (id) await deleteModel(cfg.activeCharId, id);
  cfg.live2dId = null; cfg.spriteMode = "image";
  saveStore(); applyCfg(); refreshLive2dUI();
  toast("当前模型已删除");
};

// ---- 获取 Live2D 模型：下载站跳转 + 压缩包打包教程 ----
function openL2dHelp() { $("l2d-help-modal").classList.add("show"); }
["btn-live2d-help", "wb-l2d-help"].forEach(id => { const el = $(id); if (el) el.onclick = openL2dHelp; });
$("l2d-help-close").onclick = () => $("l2d-help-modal").classList.remove("show");
$("l2d-help-modal").addEventListener("click", e => { if (e.target === $("l2d-help-modal")) $("l2d-help-modal").classList.remove("show"); });
document.querySelectorAll(".l2d-site").forEach(b => b.onclick = () => openExternal(b.dataset.url));

// ---- 工作台 Live2D 多模型管理 ----
async function renderWbLive2d() {
  const modeSel = $("wb-l2d-mode"); if (!modeSel) return;
  modeSel.value = cfg.spriteMode || "image";
  // 角色 chips
  const chips = $("wb-l2d-char-chips"); chips.innerHTML = "";
  cfg.characters.forEach(c => {
    const s = document.createElement("span");
    s.className = "chip" + (c.id === cfg.activeCharId ? " active" : "");
    s.textContent = c.name || "未命名";
    s.onclick = () => { pushActiveFromCfg(); cfg.activeCharId = c.id; syncActiveToCfg(); saveStore(); applyCfg(); renderWorkbench(); refreshLive2dUI(); };
    chips.appendChild(s);
  });
  // 模型列表
  const list = $("wb-l2d-list"); list.innerHTML = "";
  let models = [];
  try { models = await listModels(cfg.activeCharId); } catch (e) {}
  const activeId = cfg.live2dId || await getActiveId(cfg.activeCharId).catch(() => null);
  if (!models.length) {
    list.innerHTML = '<div style="font-size:.85rem;color:#a898c0;padding:8px">此角色还没有 Live2D 模型，用下面的方式添加</div>';
    return;
  }
  models.forEach(m => {
    const card = document.createElement("div");
    card.className = "l2d-model-card" + (m.id === activeId ? " active" : "");
    // 预览图
    const pv = document.createElement("img");
    pv.className = "l2d-model-pv";
    pv.src = m.preview || ""; pv.alt = "";
    pv.style.display = m.preview ? "" : "none";
    if (!m.preview) { pv.parentElement; }
    card.appendChild(pv);
    if (!m.preview) {
      const ph = document.createElement("div"); ph.className = "l2d-model-ph"; ph.textContent = (m.name || "模型").slice(0, 1);
      card.appendChild(ph);
    }
    const info = document.createElement("div"); info.className = "l2d-model-info";
    const nm = document.createElement("div"); nm.className = "l2d-model-name"; nm.textContent = m.name;
    const meta = document.createElement("div"); meta.className = "l2d-model-meta"; meta.textContent = m.expCount + " 表情 / " + m.motionCount + " 动作";
    info.appendChild(nm); info.appendChild(meta);
    card.appendChild(info);
    const acts = document.createElement("div"); acts.className = "l2d-model-acts";
    const mkBtn = (txt, fn) => { const b = document.createElement("button"); b.className = "btn ghost small"; b.textContent = txt; b.onclick = ev => { ev.stopPropagation(); fn(); }; return b; };
    if (m.id === activeId) {
      const tag = document.createElement("span"); tag.className = "l2d-default-tag"; tag.textContent = "默认"; acts.appendChild(tag);
    } else {
      acts.appendChild(mkBtn("设为默认", async () => {
        await setActiveModel(cfg.activeCharId, m.id);
        cfg.live2dId = m.id; saveStore();
        if (cfg.spriteMode === "live2d") applySprite();
        renderWbLive2d(); refreshLive2dUI(); toast("已设为默认模型: " + m.name);
      }));
    }
    acts.appendChild(mkBtn("改名", () => {
      const v = prompt("输入新的模型名字", m.name);
      if (v && v.trim()) { renameModel(cfg.activeCharId, m.id, v.trim()).then(() => { renderWbLive2d(); refreshLive2dUI(); }); }
    }));
    // 预览图上传（隐藏 input）
    const pvInput = document.createElement("input"); pvInput.type = "file"; pvInput.accept = "image/*"; pvInput.style.display = "none";
    pvInput.onchange = () => { if (pvInput.files[0]) updatePreview(cfg.activeCharId, m.id, pvInput.files[0]).then(() => renderWbLive2d()); };
    card.appendChild(pvInput);
    acts.appendChild(mkBtn("预览图", () => pvInput.click()));
    acts.appendChild(mkBtn("删除", async () => {
      if (!confirm("删除模型「" + m.name + "」？")) return;
      await deleteModel(cfg.activeCharId, m.id);
      if (cfg.live2dId === m.id) { const a = await getActiveId(cfg.activeCharId).catch(() => null); cfg.live2dId = a || null; }
      saveStore(); renderWbLive2d(); refreshLive2dUI();
      if (cfg.spriteMode === "live2d") applySprite();
      toast("模型已删除");
    }));
    card.appendChild(acts);
    list.appendChild(card);
  });
}
$("wb-l2d-mode").onchange = e => {
  cfg.spriteMode = e.target.value; saveStore(); applyCfg(); refreshLive2dUI();
  toast(cfg.spriteMode === "live2d" ? "已切换：Live2D 立绘" : "已切换：普通立绘");
};
async function wbImport(kind) {
  const name = ($("wb-l2d-name").value || "").trim();
  const previewFile = $("wb-l2d-preview").files[0] || null;
  const meta = { name, previewFile };
  try {
    let r;
    if (kind === "zip") {
      const input = $("wb-l2d-zip");
      if (!input.files || !input.files.length) { toast("请先选中 zip 压缩包"); return; }
      r = await importFromZip(cfg.activeCharId, input.files[0], meta);
    } else {
      const input = $("wb-l2d-files");
      if (!input.files || !input.files.length) { toast("请先选中模型文件"); return; }
      r = await importModel(cfg.activeCharId, input.files, meta);
    }
    // 第一个模型自动设为默认；后续新增不抢占当前默认
    if (!cfg.live2dId) cfg.live2dId = r.id;
    saveStore();
    $("wb-l2d-name").value = ""; $("wb-l2d-preview").value = "";
    $("wb-l2d-zip").value = ""; $("wb-l2d-files").value = "";
    onLive2dImported(r); renderWbLive2d();
  } catch (e) { showError("添加 Live2D 模型失败", e.message); }
}
$("wb-l2d-import-zip").onclick = () => wbImport("zip");
$("wb-l2d-import-files").onclick = () => wbImport("files");
window.addEventListener("lycheei-char-changed", () => refreshLive2dUI());
// 表情/动作预览：先关掉设置面板，让立绘露出来，再触发预览
document.querySelectorAll(".l2d-preview").forEach(b => b.onclick = async () => {
  const s = document.querySelector(`#l2d-map select[data-emo="${b.dataset.emo}"]`);
  if (!s || s.value === "none") { toast("请先选一个表情或动作"); return; }
  // 若当前不是 Live2D 模式，提示（预览只在 Live2D 立绘上有效）
  if (cfg.spriteMode !== "live2d") { toast("请先把立绘模式切到 Live2D 再预览"); return; }
  $("settings").classList.remove("open");
  await new Promise(r => setTimeout(r, 120));  // 等面板收起动画，露出立绘
  try { await l2dPreview(s.value); } catch (e) { toast("预览失败：" + e.message); }
});
// Live2D 大小/位置：拖动即时生效（无需重存）
["scale", "x", "y"].forEach(k => {
  const el = $("cfg-l2d-" + k); if (!el) return;
  el.addEventListener("input", () => {
    cfg.l2dScale = +$("cfg-l2d-scale").value;
    cfg.l2dOffsetX = +$("cfg-l2d-x").value;
    cfg.l2dOffsetY = +$("cfg-l2d-y").value;
    $("lbl-l2d-scale").textContent = Math.round(cfg.l2dScale * 100) + "%";
    $("lbl-l2d-x").textContent = cfg.l2dOffsetX;
    $("lbl-l2d-y").textContent = cfg.l2dOffsetY;
    applyViewToEngine();
  });
});
if ($("btn-l2d-reset-view")) $("btn-l2d-reset-view").onclick = () => {
  cfg.l2dScale = 1; cfg.l2dOffsetX = 0; cfg.l2dOffsetY = 0;
  syncViewInputs();
  toast("大小与位置已重置（点保存后永久生效）");
};
$("close-settings").onclick = () => $("settings").classList.remove("open");

$("btn-history").onclick = () => { renderHistory(); $("history-panel").classList.add("show"); };
$("btn-close-history").onclick = () => $("history-panel").classList.remove("show");

$("btn-tts-toggle").onclick = () => {
  cfg.ttsOn = !cfg.ttsOn;
  if (!cfg.ttsOn && window.speechSynthesis) speechSynthesis.cancel();
  applyCfg(); saveStore();
  toast(cfg.ttsOn ? "语音已开启" : "语音已关闭");
};

$("btn-scene").onclick = () => {
  const scenes = ["scene-default", "scene-sunset", "scene-night", "scene-school"];
  cfg.scene = scenes[(scenes.indexOf(cfg.scene) + 1) % scenes.length];
  applyScene(); saveStore(); toast("场景已切换");
};

$("cfg-rate").oninput = e => $("lbl-rate").textContent = e.target.value;
$("cfg-pitch").oninput = e => $("lbl-pitch").textContent = e.target.value;
$("cfg-ttsprovider").onchange = e => { cfg.ttsProvider = e.target.value; toggleTtsUI(); };

$("cfg-theme").onchange = e => { cfg.theme = e.target.value; document.body.classList.toggle("light", cfg.theme === "light"); saveStore(); };
$("cfg-font").oninput = e => {
  cfg.fontSize = +e.target.value; $("lbl-font").textContent = e.target.value;
  document.documentElement.style.setProperty("--dlg-font", cfg.fontSize + "rem");
};
$("cfg-typewriter").onchange = e => { cfg.typewriter = e.target.checked; saveStore(); };

$("btn-check-update").onclick = checkUpdate;
$("btn-changelog").onclick = () => { renderChangelog(); $("changelog-panel").classList.add("show"); };
$("btn-changelog-top").onclick = () => { renderChangelog(); $("changelog-panel").classList.add("show"); };
$("btn-close-changelog").onclick = () => $("changelog-panel").classList.remove("show");

document.querySelectorAll(".chip").forEach(chip => {
  chip.onclick = () => {
    const p = PRESETS[+chip.dataset.preset];
    $("cfg-name").value = p.name; $("cfg-persona").value = p.persona; $("cfg-scene").value = p.scene;
    toast("已载入预设「" + p.name + "」，保存后生效");
  };
});

function saveSettings() {
  Object.assign(cfg, {
    url: $("cfg-url").value.trim() || cfg.url,
    key: $("cfg-key").value.trim(),
    model: $("cfg-model").value.trim() || cfg.model,
    name: $("cfg-name").value.trim() || "角色",
    persona: $("cfg-persona").value.trim() || cfg.persona,
    username: $("cfg-username").value.trim() || "你",
    userPersona: $("cfg-userpersona").value.trim(),
    ttsProvider: $("cfg-ttsprovider").value,
    fishKey: $("cfg-fishkey").value.trim(),
    fishVoice: $("cfg-fishvoice").value.trim(),
    fishEmoTags: $("cfg-emotags").checked,
    lipSync: $("cfg-lipsync").checked,
    fishProxy: $("cfg-fishproxy").value.trim(),
    ttslang: $("cfg-ttslang").value,
    rate: +$("cfg-rate").value, pitch: +$("cfg-pitch").value,
    scene: $("cfg-scene").value,
    theme: $("cfg-theme").value,
    fontSize: +$("cfg-font").value,
    typewriter: $("cfg-typewriter").checked,
    updatesUrl: $("cfg-updatesurl").value.trim(),
    repo: $("cfg-repo").value.trim(),
    spriteMode: $("cfg-sprite-mode").value,
    l2dScale: +$("cfg-l2d-scale").value,
    l2dOffsetX: +$("cfg-l2d-x").value,
    l2dOffsetY: +$("cfg-l2d-y").value,
    live2dMap: (() => { const m = {}; document.querySelectorAll("#l2d-map select").forEach(s => m[s.dataset.emo] = s.value); return m; })()
  });
  saveStore(); applyCfg(); refreshLive2dUI();
  toast("设置已保存");
}
$("btn-save").onclick = () => { saveSettings(); $("settings").classList.remove("open"); };
document.querySelectorAll(".btn-save-local").forEach(b => b.onclick = () => saveSettings());

function clearAll() {
  resetHistory(); resetAffinity(); saveStore(); applyCfg();
  typeText("我们重新开始吧，" + cfg.username + "～");
  toast("当前对话已清空");
}
async function askClearAll() {
  const ok = await confirmAction("清空当前对话", "这会删除当前对话的全部聊天记录并重置好感度，且无法撤销。其它对话不受影响。确定要清空吗？", "确认清空");
  if (ok) clearAll();
}
$("btn-clear").onclick = askClearAll;
$("btn-clear-chat").onclick = askClearAll;
// Galgame 对话框折叠 / 展开
$("btn-dialog-mini").onclick = () => {
  cfg.dialogMini = !cfg.dialogMini;
  // 只切对话框样式，不要重建立绘（重建会在过渡动画中读到错误尺寸，导致立绘宽度变化）
  // Live2D 画布尺寸由渲染循环每帧守护，容器尺寸并未改变，无需重建
  saveStore(); applyCfg({ skipSprite: true });
  toast(cfg.dialogMini ? "对话框已收起" : "对话框已展开");
};

// ============ 形象工作台 ============
const BUILTIN_SCENES = [
  { v: "scene-default", cls: "builtin-s0", name: "樱花之丘" },
  { v: "scene-sunset",  cls: "builtin-s1", name: "黄昏天台" },
  { v: "scene-night",   cls: "builtin-s2", name: "星空夜下" },
  { v: "scene-school",  cls: "builtin-s3", name: "放学教室" }
];
function openWorkbench() { renderWorkbench(); $("workbench").classList.add("show"); }
$("btn-workbench").onclick = openWorkbench;
$("btn-open-workbench").onclick = openWorkbench;
$("btn-open-workbench2").onclick = () => { openWorkbench(); switchWbTab("bg"); };
$("wb-close").onclick = () => $("workbench").classList.remove("show");
function switchWbTab(tab) {
  document.querySelectorAll(".wb-tab").forEach(x => x.classList.toggle("active", x.dataset.tab === tab));
  $("wb-sprite").style.display = tab === "sprite" ? "" : "none";
  $("wb-live2d").style.display = tab === "live2d" ? "" : "none";
  $("wb-bg").style.display = tab === "bg" ? "" : "none";
  if (tab === "live2d") renderWbLive2d();
}
document.querySelectorAll(".wb-tab").forEach(t => t.onclick = () => switchWbTab(t.dataset.tab));
function renderWorkbench() {
  // 角色切换 chips
  const wcc = $("wb-char-chips"); wcc.innerHTML = "";
  cfg.characters.forEach(c => {
    const s = document.createElement("span");
    s.className = "chip" + (c.id === cfg.activeCharId ? " active" : "");
    s.textContent = c.name || "未命名";
    s.onclick = () => { pushActiveFromCfg(); cfg.activeCharId = c.id; syncActiveToCfg(); saveStore(); applyCfg(); renderWorkbench(); refreshLive2dUI(); };
    wcc.appendChild(s);
  });
  const pv = $("wb-sprite-preview");
  if (cfg.sprites && cfg.sprites.normal) { pv.src = cfg.sprites.normal; pv.style.display = ""; }
  else { pv.src = getSpriteSrc(cfg); pv.style.display = ""; }
  // 内置立绘
  const sb = $("sprite-builtin"); sb.innerHTML = "";
  DEFAULT_SPRITES.forEach(s => {
    const d = document.createElement("div");
    d.className = "sprite-thumb" + (!cfg.sprites && (cfg.spriteStyle || "chibi") === s.id ? " selected" : "");
    const img = document.createElement("img"); img.src = s.src; d.appendChild(img);
    const nm = document.createElement("div"); nm.className = "bg-name"; nm.textContent = s.name; d.appendChild(nm);
    d.onclick = () => {
      cfg.spriteStyle = s.id; cfg.sprites = null;
      saveStore(); applySprite(); setEmotion("开心"); renderWorkbench();
      toast("立绘已切换: " + s.name);
    };
    sb.appendChild(d);
  });
  const bb = $("bg-builtin"); bb.innerHTML = "";
  BUILTIN_SCENES.forEach(b => {
    const d = document.createElement("div");
    d.className = "bg-thumb " + b.cls + (cfg.scene === b.v ? " selected" : "");
    d.innerHTML = '<div class="bg-name">' + b.name + '</div>';
    d.onclick = () => { cfg.scene = b.v; saveStore(); applyScene(); renderWorkbench(); };
    bb.appendChild(d);
  });
  // 内置图片背景
  BUILTIN_BGS.forEach((b, i) => {
    const d = document.createElement("div");
    d.className = "bg-thumb" + (cfg.scene === "builtin-bg-" + i ? " selected" : "");
    const img = document.createElement("img"); img.src = b.src; d.appendChild(img);
    const nm = document.createElement("div"); nm.className = "bg-name";
    nm.textContent = b.name; d.appendChild(nm);
    d.onclick = () => { cfg.scene = "builtin-bg-" + i; saveStore(); applyScene(); renderWorkbench(); toast("背景已切换: " + b.name); };
    bb.appendChild(d);
  });
  const bc = $("bg-custom"); bc.innerHTML = "";
  (cfg.backgrounds || []).forEach((bg, i) => {
    const d = document.createElement("div");
    d.className = "bg-thumb" + (cfg.scene === "custom-" + i ? " selected" : "");
    const img = document.createElement("img"); img.src = bg.data; d.appendChild(img);
    const nm = document.createElement("div"); nm.className = "bg-name";
    nm.textContent = bg.name || ("背景 " + (i + 1)); d.appendChild(nm);
    const del = document.createElement("button"); del.className = "bg-del"; del.textContent = "✕";
    del.onclick = ev => {
      ev.stopPropagation();
      cfg.backgrounds.splice(i, 1);
      if (cfg.scene === "custom-" + i) { cfg.scene = "scene-default"; applyScene(); }
      saveStore(); renderWorkbench();
    };
    d.appendChild(del);
    d.onclick = () => { cfg.scene = "custom-" + i; saveStore(); applyScene(); renderWorkbench(); toast("背景已切换"); };
    bc.appendChild(d);
  });
}
$("cfg-bg").addEventListener("change", async e => {
  const files = [...e.target.files];
  if (!files.length) return;
  cfg.backgrounds = cfg.backgrounds || [];
  for (const f of files) {
    try {
      const data = await resizeImage(f, 1600);
      cfg.backgrounds.push({ name: f.name.replace(/\.[^.]+$/, ""), data });
    } catch (err) { toast("背景导入失败: " + f.name); }
  }
  saveStore(); renderWorkbench();
  toast("已添加 " + files.length + " 张背景，点击缩略图即可选用");
  e.target.value = "";
});


// 视口尺寸变化（键盘弹出/收起、旋转）时复位滚动，避免页面停在溢出位置
window.addEventListener("resize", () => { window.scrollTo(0, 0); document.body.scrollTop = 0; });
if (window.visualViewport) {
  window.visualViewport.addEventListener("resize", () => { window.scrollTo(0, 0); });
}

// 启动
loadStore();
applyViewToEngine();  // Live2D 立绘 mount 前先同步大小/位置参数
applyCfg();
if (history.length) {
  showSessionLast();
} else {
  setEmotion("开心");
  typeText("欢迎来到 Lycheei chat～点击「设置」填好 API Key，点「工作台」换立绘和背景，聊过的对话还能在「讲故事」里回放哦！");
}

