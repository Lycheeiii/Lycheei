// ============ 舞台表现（场景背景 / 立绘 / 表情 / 打字机 / 角色chips） ============
import { APP_VERSION, BUILD_DATE } from "./config.js";
import { BUILTIN_BGS, getSpriteSrc } from "./assets.js";
import { $, toast } from "./utils.js";
import { cfg, history, affinity, activeChar, syncActiveToCfg, pushActiveFromCfg, activeProtag, syncProtagToCfg, pushProtagFromCfg, saveStore } from "./store.js";
import { IS_NATIVE } from "./tts.js";
import { mount as l2dMount, destroy as l2dDestroy, applyEmotion as l2dEmotion } from "./live2d.js";

let typing = false, typeTimer = null, fullText = "";
let streaming = false; // 流式接收中（点击跳字不可打断）

function applyScene() {
  const st = $("stage");
  st.className = ""; st.style.background = "";
  if (cfg.scene && cfg.scene.startsWith("custom-")) {
    const bg = (cfg.backgrounds || [])[+cfg.scene.slice(7)];
    if (bg) { st.style.background = '#222 url("' + bg.data + '") center / cover no-repeat'; $("clouds").style.display = "none"; }
    else { st.className = "scene-default"; $("clouds").style.display = ""; }
  } else if (cfg.scene && cfg.scene.startsWith("builtin-bg-")) {
    const bg = BUILTIN_BGS[+cfg.scene.slice(11)];
    if (bg) { st.style.background = '#222 url("' + bg.src + '") center / cover no-repeat'; $("clouds").style.display = "none"; }
    else { st.className = "scene-default"; $("clouds").style.display = ""; }
  } else {
    st.className = cfg.scene || "scene-default";
    $("clouds").style.display = "";
  }
}
function applyCfg(opts) {
  // skipSprite: 折叠对话框等纯 UI 操作传 true，避免重新 mount 立绘
  // （折叠时容器处于 CSS 过渡中间态，重新 mount 会读到错误宽度导致立绘忽宽忽窄）
  const skipSprite = !!(opts && opts.skipSprite);
  $("char-name").textContent = "✦ " + cfg.name;
  applyScene();
  // Galgame 对话框折叠态
  $("dialog-box").classList.toggle("mini", !!cfg.dialogMini);
  $("btn-dialog-mini").textContent = cfg.dialogMini ? "▢" : "—";
  $("affinity-val").textContent = affinity;
  $("btn-tts-toggle").textContent = cfg.ttsOn ? "语音: 开" : "语音: 关";
  // 表单回填
  $("cfg-url").value = cfg.url; $("cfg-key").value = cfg.key;
  $("cfg-model").value = cfg.model; $("cfg-name").value = cfg.name;
  $("cfg-persona").value = cfg.persona; $("cfg-username").value = cfg.username;
  const up = $("cfg-userpersona"); if (up) up.value = cfg.userPersona || "";
  $("cfg-ttslang").value = cfg.ttslang; $("cfg-rate").value = cfg.rate;
  $("cfg-pitch").value = cfg.pitch; $("cfg-scene").value = cfg.scene;
  $("lbl-rate").textContent = cfg.rate; $("lbl-pitch").textContent = cfg.pitch;
  $("cfg-ttsprovider").value = cfg.ttsProvider;
  $("cfg-emotags").checked = cfg.fishEmoTags !== false;
  const lip = $("cfg-lipsync"); if (lip) lip.checked = cfg.lipSync !== false;
  window.__lipSyncOn = cfg.lipSync !== false;
  $("cfg-fishkey").value = cfg.fishKey; $("cfg-fishvoice").value = cfg.fishVoice;
  $("cfg-fishproxy").value = cfg.fishProxy;
  $("fish-voice-name").textContent = cfg.fishVoiceName ? "已选: " + cfg.fishVoiceName : "";
  $("cfg-theme").value = cfg.theme;
  $("cfg-font").value = cfg.fontSize; $("lbl-font").textContent = cfg.fontSize;
  $("cfg-typewriter").checked = cfg.typewriter;
  $("cfg-updatesurl").value = cfg.updatesUrl;
  $("cfg-repo").value = cfg.repo;
  $("about-version").textContent = "v" + APP_VERSION; $("about-date").textContent = BUILD_DATE;
  $("about-env").textContent = (typeof IS_NATIVE !== "undefined" && IS_NATIVE) ? "APK 原生" : "网页浏览器";
  // 多角色与主角
  renderCharChips(); renderProtagChips();
  $("char-voice-name").textContent = cfg.fishVoiceName ? "已选: " + cfg.fishVoiceName : "未设置";
  $("user-voice-name").textContent = cfg.userVoiceName ? "已选: " + cfg.userVoiceName : "未设置";
  $("narr-voice-name").textContent = cfg.narrVoiceName ? "已选: " + cfg.narrVoiceName : "未设置";
  $("cfg-speakuser").checked = !!cfg.speakUser;
  const ua = $("user-avatar"), uap = $("user-avatar-preview");
  if (cfg.userSprite) { ua.src = cfg.userSprite; ua.style.display = ""; uap.src = cfg.userSprite; }
  else { ua.style.display = "none"; uap.removeAttribute("src"); }
  document.body.classList.toggle("light", cfg.theme === "light");
  document.documentElement.style.setProperty("--dlg-font", cfg.fontSize + "rem");
  toggleTtsUI();
  if (!skipSprite) applySprite();
}
function toggleTtsUI() {
  const fish = cfg.ttsProvider === "fish";
  $("fish-config").style.display = fish ? "" : "none";
  $("browser-tts-config").style.display = fish ? "none" : "";
}
let spriteLoadSeq = 0;
// 普通立绘显示（同步、无竞态），供 Live2D 失败/关闭时兜底
function showImageSprite() {
  const def = $("default-sprite"), img = $("custom-sprite"), hint = $("sprite-hint"), l2d = $("live2d-wrap");
  l2dDestroy();
  l2d.style.display = "none";
  if (cfg.sprites && cfg.sprites.normal) {
    def.style.display = "none"; img.style.display = "block";
    img.src = cfg.sprites.normal;
    hint.style.display = "block";
  } else {
    def.style.display = "block"; img.style.display = "none";
    def.src = getSpriteSrc(cfg);
    hint.style.display = "none";
  }
}

async function applySprite() {
  const def = $("default-sprite"), img = $("custom-sprite"), hint = $("sprite-hint"), l2d = $("live2d-wrap");
  const seq = ++spriteLoadSeq;
  if (cfg.spriteMode === "live2d") {
    // 先清空旧画面，避免等待加载期间普通立绘/Live2D 叠在一起"指向不明"
    def.style.display = "none"; img.style.display = "none"; hint.style.display = "none";
    l2d.style.display = "none";
    try {
      await l2dMount(l2d, cfg.activeCharId, cfg.live2dId);
      if (seq !== spriteLoadSeq) return; // 加载期间又切换了角色/模式，交给最后一次
      l2d.style.display = "block";
      return;
    } catch (e) {
      if (seq !== spriteLoadSeq) return; // 过期请求失败，别覆盖新状态
      toast("Live2D 加载失败：" + e.message + "，改用普通立绘");
    }
  }
  // 过期请求不再改动画面（最后一次会处理）
  if (seq !== spriteLoadSeq) return;
  showImageSprite();
}

function renderCharChips() {
  const box = $("char-chips"); if (!box) return;
  box.innerHTML = "";
  cfg.characters.forEach(c => {
    const s = document.createElement("span");
    s.className = "chip" + (c.id === cfg.activeCharId ? " active" : "");
    s.textContent = c.name || "未命名";
    s.onclick = () => {
      pushActiveFromCfg(); cfg.activeCharId = c.id; syncActiveToCfg();
      saveStore(); applyCfg();
      window.dispatchEvent(new Event("lycheei-char-changed"));
      toast("已切换角色: " + c.name);
    };
    box.appendChild(s);
  });
  const add = document.createElement("span");
  add.className = "chip"; add.textContent = "＋ 新角色";
  add.onclick = () => {
    pushActiveFromCfg();
    const nc = { id: Date.now(), name: "新角色", persona: "", voiceId: "", voiceName: "", spriteStyle: "chibi", sprites: null, spriteMode: "image", live2dMap: {}, l2dScale: 1, l2dOffsetX: 0, l2dOffsetY: 0 };
    cfg.characters.push(nc); cfg.activeCharId = nc.id; syncActiveToCfg();
    saveStore(); applyCfg();
    toast("已创建新角色，在下方填写名字与人设，再为 TA 选音色");
  };
  box.appendChild(add);
}

function renderProtagChips() {
  const box = $("protag-chips"); if (!box) return;
  box.innerHTML = "";
  cfg.protagonists.forEach(p => {
    const s = document.createElement("span");
    s.className = "chip" + (p.id === cfg.activeProtagId ? " active" : "");
    s.textContent = p.name || "未命名";
    s.onclick = () => {
      if (p.id === cfg.activeProtagId) return;
      pushProtagFromCfg(); cfg.activeProtagId = p.id; syncProtagToCfg();
      saveStore(); applyCfg();
      toast("已切换主角: " + (p.name || "未命名"));
    };
    box.appendChild(s);
  });
  const add = document.createElement("span");
  add.className = "chip"; add.textContent = "＋ 新主角";
  add.onclick = () => {
    pushProtagFromCfg();
    const np = { id: Date.now(), name: "新主角", persona: "", sprite: "", voiceId: "", voiceName: "" };
    cfg.protagonists.push(np); cfg.activeProtagId = np.id; syncProtagToCfg();
    saveStore(); applyCfg();
    toast("已创建新主角，在下方填写名字与人设");
  };
  box.appendChild(add);
}

function setEmotion(emo) {
  const badge = $("emo-badge");
  if (badge) { badge.textContent = emo || "平静"; badge.setAttribute("data-emo", emo || "平静"); }
  const w = $("sprite-wrap");
  if (cfg.sprites && cfg.sprites.normal) {
    $("custom-sprite").src = cfg.sprites[emo] || cfg.sprites.normal;
  } else {
    $("default-sprite").src = getSpriteSrc(cfg);
  }
  w.classList.remove("bounce"); void w.offsetWidth; w.classList.add("bounce");
  // Live2D 情绪联动（表情 / 动作）
  l2dEmotion(emo, cfg.live2dMap);
}

function typeText(text, cb) {
  clearInterval(typeTimer);
  const el = $("dialog-text");
  fullText = text;
  if (!cfg.typewriter) {
    typing = false;
    el.innerHTML = ""; el.appendChild(document.createTextNode(text));
    cb && cb(); return;
  }
  el.innerHTML = '<span class="cursor">▌</span>';
  let i = 0;
  typing = true;
  typeTimer = setInterval(() => {
    if (i >= text.length) {
      clearInterval(typeTimer); typing = false;
      el.innerHTML = ""; el.appendChild(document.createTextNode(text));
      cb && cb(); return;
    }
    const cur = el.querySelector(".cursor");
    cur.insertAdjacentText("beforebegin", text[i++]);
  }, 40);
}
$("stage").addEventListener("click", e => {
  if (typing && !streaming && !e.target.closest("button, textarea, input")) {
    clearInterval(typeTimer); typing = false;
    $("dialog-text").innerHTML = ""; $("dialog-text").appendChild(document.createTextNode(fullText));
  }
});

// ============ 流式接收渲染（LLM 边生成边显示） ============
function streamStart() {
  clearInterval(typeTimer);
  typing = true; streaming = true;
  fullText = "";
  const el = $("dialog-text");
  el.innerHTML = '<span class="cursor">▌</span>';
}
function streamAppend(text) {
  if (!text) return;
  fullText += text;
  const cur = $("dialog-text").querySelector(".cursor");
  if (cur) cur.insertAdjacentText("beforebegin", text);
  else $("dialog-text").appendChild(document.createTextNode(text));
}
function streamEnd() {
  streaming = false;
  typing = false;
  clearInterval(typeTimer);
  const el = $("dialog-text");
  el.innerHTML = "";
  el.appendChild(document.createTextNode(fullText));
}

function showSessionLast() {
  if (history.length) {
    const last = history[history.length - 1];
    $("char-name").textContent = "✦ " + (last.role === "user" ? cfg.username : cfg.name);
    fullText = last.content;
    $("dialog-text").innerHTML = "";
    $("dialog-text").appendChild(document.createTextNode(last.content));
    setEmotion(last.emo || "平静");
  } else {
    setEmotion("开心");
    typeText("新对话开始啦～" + cfg.name + "在这里等你哦。");
  }
}

export { applyScene, applyCfg, toggleTtsUI, applySprite, showImageSprite, setEmotion, renderCharChips, renderProtagChips, typeText, showSessionLast, typing, streamStart, streamAppend, streamEnd };
