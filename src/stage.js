// ============ 舞台表现（场景背景 / 立绘 / 表情 / 打字机 / 角色chips） ============
import { APP_VERSION, BUILD_DATE } from "./config.js";
import { BUILTIN_BGS, getSpriteSrc } from "./assets.js";
import { $, toast } from "./utils.js";
import { cfg, history, affinity, activeChar, syncActiveToCfg, pushActiveFromCfg, saveStore } from "./store.js";
import { IS_NATIVE } from "./tts.js";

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
function applyCfg() {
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
  $("cfg-ttslang").value = cfg.ttslang; $("cfg-rate").value = cfg.rate;
  $("cfg-pitch").value = cfg.pitch; $("cfg-scene").value = cfg.scene;
  $("lbl-rate").textContent = cfg.rate; $("lbl-pitch").textContent = cfg.pitch;
  $("cfg-ttsprovider").value = cfg.ttsProvider;
  $("cfg-emotags").checked = cfg.fishEmoTags !== false;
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
  renderCharChips();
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
  applySprite();
}
function toggleTtsUI() {
  const fish = cfg.ttsProvider === "fish";
  $("fish-config").style.display = fish ? "" : "none";
  $("browser-tts-config").style.display = fish ? "none" : "";
}
function applySprite() {
  const def = $("default-sprite"), img = $("custom-sprite"), hint = $("sprite-hint");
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
      toast("已切换角色: " + c.name);
    };
    box.appendChild(s);
  });
  const add = document.createElement("span");
  add.className = "chip"; add.textContent = "＋ 新角色";
  add.onclick = () => {
    pushActiveFromCfg();
    const nc = { id: Date.now(), name: "新角色", persona: "", voiceId: "", voiceName: "", spriteStyle: "chibi", sprites: null };
    cfg.characters.push(nc); cfg.activeCharId = nc.id; syncActiveToCfg();
    saveStore(); applyCfg();
    toast("已创建新角色，在下方填写名字与人设，再为 TA 选音色");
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

export { applyScene, applyCfg, toggleTtsUI, applySprite, setEmotion, renderCharChips, typeText, showSessionLast, typing, streamStart, streamAppend, streamEnd };
