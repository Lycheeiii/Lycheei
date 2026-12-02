// ============ 状态与持久化（cfg / 聊天记录 / 多任务会话 / 故事） ============
// 只有本模块允许对 state 变量重新赋值，其他模块通过接口写入
import { PRESETS } from "./config.js";
import { toast } from "./utils.js";

let cfg = {
  url: "https://api.deepseek.com/v1",
  key: "", model: "deepseek-chat",
  name: "织烟", persona: PRESETS[0].persona,
  username: "你", userPersona: "", ttslang: "zh-CN", rate: 1, pitch: 1.1,
  backstory: "",   // 当前对话的背景故事情景（会话级，切会话时恢复）
  scene: "scene-default", ttsOn: true, backgrounds: [], spriteStyle: "chibi",
  spriteMode: "image", live2dMap: {}, live2dId: null,
  l2dScale: 1, l2dOffsetX: 0, l2dOffsetY: 0,  // Live2D 缩放倍率与位置偏移（像素）
  sprites: null,   // {normal, happy, shy, angry, sad, surprised} -> dataURL
  ttsProvider: "fish",
  fishKey: "", fishVoice: "", fishVoiceName: "", fishModel: "s2.1-pro-free", fishProxy: "", fishEmoTags: true,
  lipSync: true,   // 说话口型（仅 Live2D 模式生效）
  userSprite: "", userVoice: "", userVoiceName: "", speakUser: false,
  narrVoice: "", narrVoiceName: "",
  characters: null, activeCharId: null,   // 多角色: [{id,name,persona,voiceId,voiceName,spriteStyle,sprites}]
  protagonists: null, activeProtagId: null, // 多主角: [{id,name,persona,sprite,voiceId,voiceName}]
  theme: "dark", fontSize: 1.12, typewriter: true, updatesUrl: "",
  repo: ""
};
let history = [];       // {role, content, emo}
let stories = [];       // {id, title, date, scene, msgs}
let affinity = 0;
let sessions = [];      // 多任务会话: {id, title, date, msgs, affinity}
let curSid = null;      // 当前会话 id

function activeChar() { return cfg.characters.find(c => c.id === cfg.activeCharId) || cfg.characters[0]; }
function syncActiveToCfg() {
  const c = activeChar();
  cfg.name = c.name; cfg.persona = c.persona; cfg.spriteStyle = c.spriteStyle || "chibi";
  cfg.sprites = c.sprites || null; cfg.fishVoice = c.voiceId || ""; cfg.fishVoiceName = c.voiceName || "";
  cfg.spriteMode = c.spriteMode || "image"; cfg.live2dMap = c.live2dMap || {}; cfg.live2dId = c.live2dId || null;
  cfg.l2dScale = typeof c.l2dScale === "number" ? c.l2dScale : 1;
  cfg.l2dOffsetX = typeof c.l2dOffsetX === "number" ? c.l2dOffsetX : 0;
  cfg.l2dOffsetY = typeof c.l2dOffsetY === "number" ? c.l2dOffsetY : 0;
}
function pushActiveFromCfg() {
  const c = activeChar();
  c.name = cfg.name; c.persona = cfg.persona; c.spriteStyle = cfg.spriteStyle;
  c.sprites = cfg.sprites; c.voiceId = cfg.fishVoice; c.voiceName = cfg.fishVoiceName;
  c.spriteMode = cfg.spriteMode || "image"; c.live2dMap = cfg.live2dMap || {}; c.live2dId = cfg.live2dId || null;
  c.l2dScale = cfg.l2dScale; c.l2dOffsetX = cfg.l2dOffsetX; c.l2dOffsetY = cfg.l2dOffsetY;
}
// ---- 多主角：当前主角镜像到 cfg.username/userPersona/userSprite/userVoice ----
function activeProtag() { return cfg.protagonists.find(p => p.id === cfg.activeProtagId) || cfg.protagonists[0]; }
function syncProtagToCfg() {
  const p = activeProtag(); if (!p) return;
  cfg.username = p.name || "你"; cfg.userPersona = p.persona || "";
  cfg.userSprite = p.sprite || ""; cfg.userVoice = p.voiceId || ""; cfg.userVoiceName = p.voiceName || "";
}
function pushProtagFromCfg() {
  const p = activeProtag(); if (!p) return;
  p.name = cfg.username || "你"; p.persona = cfg.userPersona || "";
  p.sprite = cfg.userSprite || ""; p.voiceId = cfg.userVoice || ""; p.voiceName = cfg.userVoiceName || "";
}

function loadStore() {
  try {
    const s = JSON.parse(localStorage.getItem("shinsekai_lite_cfg") || "null");
    if (s) cfg = { ...cfg, ...s };
    history = JSON.parse(localStorage.getItem("shinsekai_lite_hist") || "[]");
    stories = JSON.parse(localStorage.getItem("shinsekai_lite_stories") || "[]");
    affinity = parseInt(localStorage.getItem("shinsekai_lite_aff") || "0");
  } catch (e) {}
  // 旧默认角色迁移：小樱 -> 织烟
  if (cfg.name === "小樱") cfg.name = "织烟";
  if (cfg.persona && cfg.persona.indexOf("你是小樱") === 0) cfg.persona = PRESETS[0].persona;
  // 多角色迁移：旧单角色配置 -> characters[0]
  if (!Array.isArray(cfg.characters) || !cfg.characters.length) {
    cfg.characters = [{ id: 1, name: cfg.name || "织烟", persona: cfg.persona || PRESETS[0].persona,
      voiceId: cfg.fishVoice || "", voiceName: cfg.fishVoiceName || "",
      spriteStyle: cfg.spriteStyle || "chibi", sprites: cfg.sprites || null }];
    cfg.activeCharId = 1;
  }
  if (!cfg.characters.find(c => c.id === cfg.activeCharId)) cfg.activeCharId = cfg.characters[0].id;
  // 多主角迁移：旧的单一主角字段 -> protagonists[0]
  if (!Array.isArray(cfg.protagonists) || !cfg.protagonists.length) {
    cfg.protagonists = [{ id: 1, name: cfg.username || "你", persona: cfg.userPersona || "",
      sprite: cfg.userSprite || "", voiceId: cfg.userVoice || "", voiceName: cfg.userVoiceName || "" }];
    cfg.activeProtagId = 1;
  }
  if (!cfg.protagonists.find(p => p.id === cfg.activeProtagId)) cfg.activeProtagId = cfg.protagonists[0].id;
  syncActiveToCfg();
  loadSessions();
}
function loadSessions() {
  try {
    sessions = JSON.parse(localStorage.getItem("shinsekai_lite_sessions") || "[]");
    curSid = parseInt(localStorage.getItem("shinsekai_lite_cur") || "null") || null;
  } catch (e) { sessions = []; curSid = null; }
  if (!sessions.length) {
    // 迁移旧版单对话为第一个会话
    sessions = [{ id: Date.now(), title: (cfg.name || "角色") + " · 主对话",
      date: new Date().toLocaleString("zh-CN", { hour12: false }),
      msgs: (history || []).slice(), affinity: affinity, protagId: cfg.activeProtagId, backstory: "" }];
    curSid = sessions[0].id;
  }
  if (!sessions.find(x => x.id === curSid)) curSid = sessions[sessions.length - 1].id;
  const cur = sessions.find(x => x.id === curSid);
  history = (cur.msgs || []).slice();
  affinity = (typeof cur.affinity === "number") ? cur.affinity : 0;
  cfg.backstory = cur.backstory || "";
  if (cur.protagId && Array.isArray(cfg.protagonists) && cfg.protagonists.find(p => p.id === cur.protagId)) {
    cfg.activeProtagId = cur.protagId;
    syncProtagToCfg();
  }
}
function saveStore() {
  try {
    pushActiveFromCfg(); pushProtagFromCfg();
    const cur = sessions.find(x => x.id === curSid);
    if (cur) { cur.msgs = history.slice(-60); cur.affinity = affinity; cur.charId = cfg.activeCharId; cur.protagId = cfg.activeProtagId; cur.backstory = cfg.backstory || ""; }
    localStorage.setItem("shinsekai_lite_cfg", JSON.stringify(cfg));
    localStorage.setItem("shinsekai_lite_sessions", JSON.stringify(sessions.slice(-30)));
    localStorage.setItem("shinsekai_lite_cur", String(curSid));
    localStorage.setItem("shinsekai_lite_stories", JSON.stringify(stories.slice(-20)));
  } catch (e) { toast("本地存储空间不足，最新的内容可能没存上"); }
}

function ctxEmotion() {
  const emos = [];
  for (let i = history.length - 1; i >= 0 && history.length - i <= 6 && emos.length < 4; i--) {
    const h = history[i];
    if (h.role === "assistant" && h.emo && h.emo !== "平静") emos.push(h.emo);
  }
  if (!emos.length) return null;
  const cnt = {}; emos.forEach(e => cnt[e] = (cnt[e] || 0) + 1);
  return Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0];
}

// ---------- 状态写入接口（多文件模块下只有本模块可以重新赋值这些变量） ----------
export function applySessionState(s) {   // 把某个会话载入为当前状态
  curSid = s.id;
  history = (s.msgs || []).slice();
  affinity = (typeof s.affinity === "number") ? s.affinity : 0;
  // 恢复该会话对应的角色（旧会话没有 charId 则保持当前角色）
  if (s.charId && Array.isArray(cfg.characters) && cfg.characters.find(c => c.id === s.charId)) {
    cfg.activeCharId = s.charId;
    syncActiveToCfg();
  }
  // 恢复该会话对应的主角与背景故事（旧会话没有则保持当前主角/空情景）
  if (s.protagId && Array.isArray(cfg.protagonists) && cfg.protagonists.find(p => p.id === s.protagId)) {
    cfg.activeProtagId = s.protagId;
    syncProtagToCfg();
  }
  cfg.backstory = s.backstory || "";
}
export function startBlankSession() { history = []; affinity = 0; cfg.backstory = ""; }
export function appendSession(s) { sessions.push(s); curSid = s.id; }
export function pickLastSession() {
  curSid = sessions[sessions.length - 1].id;
  return sessions[sessions.length - 1];
}
export function addAffinity(delta) {   // 好感度增减（带上下限），返回新值
  affinity = Math.max(-100, Math.min(100, affinity + delta));
  return affinity;
}
export function resetHistory() { history = []; }
export function resetAffinity() { affinity = 0; }

export { cfg, history, stories, affinity, sessions, curSid, activeChar, syncActiveToCfg, pushActiveFromCfg, activeProtag, syncProtagToCfg, pushProtagFromCfg, loadStore, loadSessions, saveStore, ctxEmotion };
