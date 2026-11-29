// ============ 状态与持久化（cfg / 聊天记录 / 多任务会话 / 故事） ============
// 只有本模块允许对 state 变量重新赋值，其他模块通过接口写入
import { PRESETS } from "./config.js";
import { toast } from "./utils.js";

let cfg = {
  url: "https://api.deepseek.com/v1",
  key: "", model: "deepseek-chat",
  name: "织烟", persona: PRESETS[0].persona,
  username: "你", ttslang: "zh-CN", rate: 1, pitch: 1.1,
  scene: "scene-default", ttsOn: true, backgrounds: [], spriteStyle: "chibi",
  sprites: null,   // {normal, happy, shy, angry, sad, surprised} -> dataURL
  ttsProvider: "fish",
  fishKey: "", fishVoice: "", fishVoiceName: "", fishModel: "s2.1-pro-free", fishProxy: "", fishEmoTags: true,
  userSprite: "", userVoice: "", userVoiceName: "", speakUser: false,
  narrVoice: "", narrVoiceName: "",
  characters: null, activeCharId: null,   // 多角色: [{id,name,persona,voiceId,voiceName,spriteStyle,sprites}]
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
}
function pushActiveFromCfg() {
  const c = activeChar();
  c.name = cfg.name; c.persona = cfg.persona; c.spriteStyle = cfg.spriteStyle;
  c.sprites = cfg.sprites; c.voiceId = cfg.fishVoice; c.voiceName = cfg.fishVoiceName;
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
      msgs: (history || []).slice(), affinity: affinity }];
    curSid = sessions[0].id;
  }
  if (!sessions.find(x => x.id === curSid)) curSid = sessions[sessions.length - 1].id;
  const cur = sessions.find(x => x.id === curSid);
  history = (cur.msgs || []).slice();
  affinity = (typeof cur.affinity === "number") ? cur.affinity : 0;
}
function saveStore() {
  try {
    pushActiveFromCfg();
    const cur = sessions.find(x => x.id === curSid);
    if (cur) { cur.msgs = history.slice(-60); cur.affinity = affinity; cur.charId = cfg.activeCharId; }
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
}
export function startBlankSession() { history = []; affinity = 0; }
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

export { cfg, history, stories, affinity, sessions, curSid, activeChar, syncActiveToCfg, pushActiveFromCfg, loadStore, loadSessions, saveStore, ctxEmotion };
