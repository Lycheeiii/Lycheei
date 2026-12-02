// ============ Live2D 模块（仅测试版）：多模型导入/存储/渲染/情绪联动 ============
// 一个角色可导入多个模型，每个模型有 id / 自定义名字 / 预览图 / 文件。
// 模型文件存 IndexedDB（localStorage 装不下 moc3/贴图），载入时重建 blob URL。
// 关键：不能把 blob URL 写进 model3.json 让引擎 resolve —— 引擎内部会再 url.resolve
// 一次，把 "blob:http://" 的双斜杠吃掉变成无效地址（XHR Network error）。
// 正确做法（同引擎官方 FileLoader）：保留原始相对路径，覆盖 settings.resolveURL。
import * as PIXI from "pixi.js";
import { Live2DModel, Cubism4ModelSettings } from "pixi-live2d-display/cubism4";
import JSZip from "jszip";
import { sample as sampleLip, isLipActive } from "./lipsync.js";

Live2DModel.registerTicker(PIXI.Ticker);

// ---- 口型：每帧把 lipsync 的开合值写进 Cubism 嘴部参数 ----
// mouth ownership：说话期间只由这里写嘴部开合；不说话时归零，交还给表情/动作。
let mouthParamIds = [];       // 当前模型存在的嘴部开合参数 id
let lipHookInstalled = false;
function detectMouthParams(m) {
  const cm = m && m.internalModel && m.internalModel.coreModel;
  mouthParamIds = [];
  if (!cm) return;
  // Cubism4 标准嘴部开合参数；按模型实际存在的写入，避免不存在的参数报错
  const candidates = ["ParamMouthOpenY", "ParamMouthOpen", "ParamJawOpen", "PARAM_MOUTH_OPEN_Y"];
  for (const id of candidates) {
    try { if (cm.getParameterIndex(id) >= 0) mouthParamIds.push(id); } catch (e) {}
  }
}
function applyLipFrame() {
  if (!model || !mouthParamIds.length) return;
  const cm = model.internalModel && model.internalModel.coreModel;
  if (!cm) return;
  let v = 0;
  if (typeof window === "undefined" || window.__lipSyncOn !== false) {
    v = isLipActive() ? sampleLip() : 0;
  }
  try { for (const id of mouthParamIds) cm.setParameterValueById(id, v); } catch (e) {}
}
// 包装 internalModel.update：原逻辑（motion/物理/呼吸）跑完后立刻写嘴部，确保口型不被覆盖
function installLipHook(m) {
  const im = m && m.internalModel;
  if (!im || im.__lipHooked) return;
  const orig = im.update.bind(im);
  im.__lipHooked = true;
  im.update = function (...args) {
    const r = orig(...args);
    applyLipFrame();
    return r;
  };
}

const DB_NAME = "lycheei_live2d";
const STORE = "models";
let app = null, model = null, wrapEl = null, objectUrls = [], curCharId = null, curModelId = null;
// 模型原始尺寸（moc 画布固有尺寸，不随内部缩放/动作变化）——计算缩放必须用这个，
// 绝不能用 model.width/height（那是被 scale 和 motion 影响过的显示尺寸，会导致反馈放大）。
let baseW = 0, baseH = 0;

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbGet(key) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const r = db.transaction(STORE, "readonly").objectStore(STORE).get(key);
    r.onsuccess = () => resolve(r.result || null);
    r.onerror = () => reject(r.error);
  });
}
async function idbPut(key, val) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(val, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
async function idbDel(key) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

const basename = p => String(p).split(/[\\/]/).pop();
const safeBase = p => basename(decodeURI(String(p)));
const FILE_EXT = /\.(moc3|json|png|jpe?g|webp|wav|mp3)$/i;
const uid = () => "m" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// 兼容旧的单模型结构 { files, manifest } -> { models:[...], activeId }
function normalizeRec(rec) {
  if (!rec) return null;
  if (Array.isArray(rec.models)) return rec;
  if (rec.files && rec.manifest) {
    const id = uid();
    return { models: [{ id, name: "导入的模型", preview: "", files: rec.files, manifest: rec.manifest }], activeId: id };
  }
  return null;
}
function parseManifest(text) {
  let raw;
  try { raw = JSON.parse(text); } catch (e) { throw new Error("model3.json 格式不对：" + e.message); }
  return raw;
}
function extractOptions(raw) {
  const refs = raw.FileReferences || raw;
  const expressions = (refs.Expressions || []).map(e => ({ name: e.Name || e.name || basename(e.File || e.file || ""), file: basename(e.File || e.file || "") }));
  const motions = [];
  const groups = refs.Motions || {};
  Object.keys(groups).forEach(group => {
    (groups[group] || []).forEach((m, i) => motions.push({ group, index: i, name: m.Name || m.name || (group + " #" + (i + 1)), file: basename(m.File || m.file || "") }));
  });
  return { expressions, motions };
}
function validateFiles(files, raw, sourceLabel) {
  const refs = raw.FileReferences || raw;
  const names = new Set(files.map(f => basename(f.name)));
  const needed = [];
  if (refs.Moc) needed.push(basename(refs.Moc));
  (refs.Textures || []).forEach(t => needed.push(basename(t)));
  if (refs.Physics) needed.push(basename(refs.Physics));
  if (refs.Pose) needed.push(basename(refs.Pose));
  (refs.Expressions || []).forEach(e => needed.push(basename(e.File || e.file || "")));
  Object.values(refs.Motions || {}).forEach(arr => (arr || []).forEach(m => needed.push(basename(m.File || m.file || ""))));
  const missing = needed.filter(n => n && !names.has(n));
  if (missing.length) throw new Error("缺少模型文件：" + missing.slice(0, 5).join("、") + (missing.length > 5 ? " 等" : ""));
}

// 压缩预览图为小 dataURL（工作台缩略图用）
function compressPreview(file) {
  if (!file || !/^image\//.test(file.type || "")) return Promise.resolve("");
  return new Promise(resolve => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const max = 180, s = Math.min(1, max / Math.max(img.width || 1, img.height || 1));
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(img.width * s));
        c.height = Math.max(1, Math.round(img.height * s));
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL("image/jpeg", 0.82));
      } catch (e) { resolve(""); }
      URL.revokeObjectURL(url);
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(""); };
    img.src = url;
  });
}

// 追加一个模型到角色（meta: { name, previewFile, sourceLabel, defaultName }）
async function addModel(charId, files, meta = {}) {
  if (!files.length) throw new Error("没有可用的模型文件");
  const manifestFile = files.find(f => /\.model3\.json$/i.test(f.name));
  if (!manifestFile) throw new Error("没找到 .model3.json 入口文件，" + (meta.sourceLabel || "请确认选择正确"));
  const text = await manifestFile.blob.text();
  const raw = parseManifest(text);
  validateFiles(files, raw, meta.sourceLabel);
  const rec = normalizeRec(await idbGet(charId)) || { models: [], activeId: null };
  const id = uid();
  const fallbackName = meta.defaultName || basename(manifestFile.name).replace(/\.model3\.json$/i, "") || "Live2D 模型";
  rec.models.push({
    id,
    name: (meta.name || "").trim() || fallbackName,
    preview: meta.preview || "",
    files: files.map(f => ({ name: basename(f.name), blob: f.blob })),
    manifest: text
  });
  if (!rec.activeId || rec.models.length === 1) rec.activeId = id; // 第一个模型默认选中
  await idbPut(charId, rec);
  return { id, ...extractOptions(raw) };
}

// 方式一：多选原始文件（电脑端方便）
async function importModel(charId, fileList, meta) {
  const preview = meta && meta.previewFile ? await compressPreview(meta.previewFile) : "";
  const files = Array.from(fileList).map(f => ({ name: f.name, blob: f }));
  return addModel(charId, files, { ...meta, preview, sourceLabel: "请把模型文件夹里的文件全部选中" });
}
// 方式二：从 ZIP 压缩包导入（手机端只需选一个文件）
async function importFromZip(charId, zipFile, meta = {}) {
  let zip;
  try { zip = await JSZip.loadAsync(zipFile); }
  catch (e) { throw new Error("无法解压这个 zip：" + e.message); }
  const entries = Object.values(zip.files).filter(e =>
    !e.dir && FILE_EXT.test(e.name) && !/(^|\/)\.|__MACOSX/i.test(e.name)
  );
  if (!entries.length) throw new Error("压缩包里没有模型文件（.model3.json / .moc3 / 贴图等）");
  const files = [];
  for (const e of entries) files.push({ name: basename(e.name), blob: await e.async("blob") });
  const preview = meta.previewFile ? await compressPreview(meta.previewFile) : "";
  const defaultName = meta.defaultName || String(zipFile.name || "").replace(/\.zip$/i, "");
  return addModel(charId, files, { ...meta, preview, defaultName, sourceLabel: "请确认压缩包里包含 .model3.json" });
}

async function listModels(charId) {
  const rec = normalizeRec(await idbGet(charId));
  if (!rec) return [];
  return rec.models.map(m => {
    const opts = extractOptions(parseManifest(m.manifest));
    return { id: m.id, name: m.name, preview: m.preview, expCount: opts.expressions.length, motionCount: opts.motions.length };
  });
}
async function getActiveId(charId) {
  const rec = normalizeRec(await idbGet(charId));
  return rec ? rec.activeId : null;
}
async function setActiveModel(charId, id) {
  const rec = normalizeRec(await idbGet(charId));
  if (!rec || !rec.models.some(m => m.id === id)) throw new Error("模型不存在");
  rec.activeId = id;
  await idbPut(charId, rec);
  if (curCharId === charId && curModelId !== id) destroy();
}
async function renameModel(charId, id, name) {
  const rec = normalizeRec(await idbGet(charId));
  if (!rec) return false;
  const m = rec.models.find(x => x.id === id);
  if (!m) return false;
  m.name = String(name || "").trim() || m.name;
  await idbPut(charId, rec);
  return true;
}
async function updatePreview(charId, id, previewFile) {
  const rec = normalizeRec(await idbGet(charId));
  if (!rec) return false;
  const m = rec.models.find(x => x.id === id);
  if (!m) return false;
  m.preview = await compressPreview(previewFile);
  await idbPut(charId, rec);
  return true;
}
async function deleteModel(charId, id) {
  const rec = normalizeRec(await idbGet(charId));
  if (!rec) return;
  rec.models = rec.models.filter(m => m.id !== id);
  if (!rec.models.length) {
    await idbDel(charId);
    if (curCharId === charId) destroy();
    return;
  }
  if (rec.activeId === id) rec.activeId = rec.models[0].id;
  await idbPut(charId, rec);
  if (curCharId === charId && curModelId === id) destroy();
}
async function getModelOptions(charId, modelId) {
  const rec = normalizeRec(await idbGet(charId));
  if (!rec) return null;
  const m = modelId ? rec.models.find(x => x.id === modelId) : (rec.models.find(x => x.id === rec.activeId) || rec.models[0]);
  return m ? extractOptions(parseManifest(m.manifest)) : null;
}
async function hasModel(charId) {
  const rec = normalizeRec(await idbGet(charId));
  return !!(rec && rec.models.length);
}

// 读取模型：返回 { settings(Cubism4ModelSettings 实例), options, raw }
async function readModel(charId, modelId) {
  const rec = normalizeRec(await idbGet(charId));
  if (!rec || !rec.models.length) return null;
  const m = modelId ? rec.models.find(x => x.id === modelId) : (rec.models.find(x => x.id === rec.activeId) || rec.models[0]);
  if (!m) return null;
  objectUrls.forEach(u => URL.revokeObjectURL(u));
  objectUrls = [];
  const urls = {};
  for (const f of m.files) {
    const url = URL.createObjectURL(f.blob);
    objectUrls.push(url);
    urls[safeBase(f.name)] = url;
    urls[String(f.name)] = url;
    urls[decodeURI(String(f.name))] = url;
  }
  const raw = parseManifest(m.manifest);
  raw.url = raw.url || "model3.json";
  const settings = new Cubism4ModelSettings(raw);
  settings.resolveURL = function (path) {
    const key = safeBase(path);
    return urls[key] || urls[String(path)] || urls[decodeURI(String(path))] || path;
  };
  curModelId = m.id;
  return { settings, options: extractOptions(raw), raw };
}

// 视图参数变更后立即重排（拖动滑块时调用，无需重新加载模型）
function refreshFit() { if (model && app && wrapEl) fit(); }

function destroy() {
  if (app) {
    try { app.destroy(true, { children: true, texture: true, baseTexture: true }); } catch (e) {}
    app = null; model = null;
  }
  objectUrls.forEach(u => URL.revokeObjectURL(u));
  objectUrls = [];
  mouthParamIds = []; lipHookInstalled = false;
  curCharId = null; curModelId = null; baseW = 0; baseH = 0;
}

// 挂载到容器（必须在 cubism core 脚本已加载后调用）
async function mount(container, charId, modelId) {
  destroy();
  if (!window.Live2DCubismCore) throw new Error("Cubism Core 未加载");
  const rec = await readModel(charId, modelId);
  if (!rec) throw new Error("当前角色没有导入 Live2D 模型");
  wrapEl = container;
  curCharId = charId;
  app = new PIXI.Application({ backgroundAlpha: 0, antialias: true, autoStart: true, resolution: Math.min(window.devicePixelRatio || 1, 2) });
  container.innerHTML = "";
  container.appendChild(app.view);
  const m = await Live2DModel.from(rec.settings, { autoInteract: true });  // 恢复跟随指尖/目光
  model = m;
  app.stage.addChild(m);
  detectMouthParams(m);   // 口型：检测该模型真实的嘴部开合参数
  installLipHook(m);      // 口型：每帧写入开合值（说话时）
  readBaseSize(m);   // 固定固有尺寸，缩放计算从此不再依赖会变化的显示尺寸
  fit();
  // 每帧守护：防止真机渲染中模型几何被动作/焦点逻辑改动，导致放大跑位
  app.ticker.add(guard);
  // 首次显示时容器可能还没完成布局（display:none→block），延迟一帧再按真实尺寸重排，避免初次拉宽
  const myApp = app;
  requestAnimationFrame(() => { if (app === myApp && model) fit(); });
  if (!app._l2dResize) {
    app._l2dResize = true;
    window.addEventListener("resize", () => { if (app && model) fit(); });
  }
  return rec.options;
}
// 计算并锁定模型到容器：返回目标几何，供 fit 与每帧守护共用
// 关键：分母用 baseW/baseH（moc 固有尺寸），不用 model.width/height（含显示缩放+动作抖动）
// 支持用户自定义缩放倍率与位置偏移（仅显示层，不影响 moc 固有尺寸计算）
function getViewCfg() {
  // 动态读取，避免循环依赖：偏好 window.__l2dView，其次从全局 cfg 兼容
  const v = (typeof window !== "undefined" && window.__l2dView) || {};
  return {
    scale: Number(v.scale) > 0 ? Number(v.scale) : 1,
    offsetX: Number(v.offsetX) || 0,
    offsetY: Number(v.offsetY) || 0
  };
}
function layout() {
  const w = wrapEl.clientWidth || 300, h = wrapEl.clientHeight || 500;
  const mw = baseW || model.width || 1, mh = baseH || model.height || 1;
  const vc = getViewCfg();
  const scale = Math.min(w / mw, h / mh) * 0.98 * vc.scale;
  return { w, h, scale, offsetX: vc.offsetX, offsetY: vc.offsetY };
}
// 读取模型固有画布尺寸（Cubism 内部原始尺寸，不受 scale/动作影响）
function readBaseSize(m) {
  const im = m && m.internalModel;
  let w = im && (im.originalWidth || im.width), h = im && (im.originalHeight || im.height);
  // 兜底：用显示尺寸 / 初始 scale 还原固有尺寸
  if (!w || !h) { w = m.width / (m.scale.x || 1); h = m.height / (m.scale.y || 1); }
  baseW = Math.max(1, w || 1); baseH = Math.max(1, h || 1);
}
function fit() {
  if (!model || !app || !wrapEl) return;
  const { w, h, scale, offsetX, offsetY } = layout();
  app.renderer.resize(w, h);
  model.scale.set(scale);
  model.anchor.set(0.5, 1);
  model.x = w / 2 + offsetX;
  model.y = h + offsetY;
}
// 真机守护：pixi-live2d-display 的 autoInteract / 动作 / 焦点 可能在渲染中改动
// 模型的锚点/缩放/位置，导致「头被顶出屏幕只剩腿」。每帧强制拉回正确几何。
function guard() {
  if (!app || !model || !wrapEl) return;
  const { w, h, scale, offsetX, offsetY } = layout();
  // canvas 像素尺寸必须与容器一致，否则 CSS 100% 会把画面横向拉宽
  // （display:none→block 首次显示时最常见：打完字容器尺寸稳定后才恢复正常比例）
  if (app.screen && (Math.abs(app.screen.width - w) > 0.5 || Math.abs(app.screen.height - h) > 0.5)) {
    app.renderer.resize(w, h);
  }
  const tx = w / 2 + offsetX, ty = h + offsetY;
  if (model.anchor.x !== 0.5 || model.anchor.y !== 1) model.anchor.set(0.5, 1);
  if (Math.abs(model.scale.x - scale) > 0.0001 || Math.abs(model.scale.y - scale) > 0.0001) model.scale.set(scale);
  if (Math.abs(model.x - tx) > 0.5) model.x = tx;
  if (Math.abs(model.y - ty) > 0.5) model.y = ty;
}

// 情绪联动：映射值格式 "none" | "exp:表情名" | "motion:组名:序号"
async function applyEmotion(emo, map) {
  if (!model) return;
  const v = map && map[emo];
  if (!v || v === "none") return;
  try {
    if (v.startsWith("motion:")) {
      const [, group, idx] = v.split(":");
      await model.motion(group, Number(idx) || 0);
    } else if (v.startsWith("exp:")) {
      await model.expression(v.slice(4));
    }
  } catch (e) { console.warn("Live2D 情绪联动失败", emo, v, e); }
}
async function preview(value) {
  if (!model) return;
  if (value.startsWith("motion:")) {
    const [, group, idx] = value.split(":");
    return model.motion(group, Number(idx) || 0);
  }
  if (value.startsWith("exp:")) return model.expression(value.slice(4));
}

export {
  importModel, importFromZip, listModels, getActiveId, setActiveModel, renameModel,
  updatePreview, deleteModel, hasModel, getModelOptions, readModel,
  mount, destroy, applyEmotion, preview, extractOptions, refreshFit,
  detectMouthParams, applyLipFrame
};
