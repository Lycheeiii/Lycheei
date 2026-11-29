import puppeteer from "puppeteer-core";
import { createServer } from "http";
import { readFileSync, existsSync } from "fs";
import { join, extname } from "path";

const dist = "/root/lycheei-app/dist";
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".webp": "image/webp", ".png": "image/png", ".svg": "image/svg+xml" };
const server = createServer((req, res) => {
  let p = join(dist, req.url === "/" ? "index.html" : req.url.split("?")[0]);
  if (!existsSync(p)) { res.writeHead(404); res.end("nf"); return; }
  res.writeHead(200, { "Content-Type": mime[extname(p)] || "application/octet-stream" });
  res.end(readFileSync(p));
});
await new Promise(r => server.listen(8931, r));

const browser = await puppeteer.launch({ executablePath: "/usr/bin/chromium", args: ["--no-sandbox", "--disable-gpu"] });
const page = await browser.newPage();
const errors = [], logs = [];
page.on("console", m => { if (m.type() === "error" || m.type() === "warning") logs.push(m.type() + ": " + m.text()); });
page.on("pageerror", e => errors.push("PAGEERROR: " + e.message));

await page.goto("http://localhost:8931/", { waitUntil: "networkidle0" });
await new Promise(r => setTimeout(r, 1200));

const checks = [];
checks.push(["页面标题/立绘", await page.$eval("#default-sprite", el => el.src.includes("webp") && el.style.display !== "none")]);
checks.push(["情绪徽标", await page.$eval("#emo-badge", el => el.textContent.length > 0)]);
checks.push(["对话框内容", (await page.$eval("#dialog-text", el => el.textContent.length)) > 5]);
checks.push(["立绘可见", await page.$eval("#default-sprite", el => el.naturalWidth > 100)]);

// 对话框折叠 / 展开（Galgame 式）
await page.evaluate(() => document.getElementById("btn-dialog-mini").click());
await new Promise(r => setTimeout(r, 400));
checks.push(["对话框收起", await page.$eval("#dialog-box", el => el.classList.contains("mini"))]);
checks.push(["收起后台词隐藏", (await page.$eval("#dialog-text", el => getComputedStyle(el).display)) === "none"]);
await page.evaluate(() => document.getElementById("btn-dialog-mini").click());
await new Promise(r => setTimeout(r, 400));
checks.push(["对话框展开", !(await page.$eval("#dialog-box", el => el.classList.contains("mini")))]);
checks.push(["收起状态记忆", await page.evaluate(() => JSON.parse(localStorage.getItem("shinsekai_lite_cfg")).dialogMini === false)]);

// 检查更新弹窗（mock GitHub API 返回新版本）
await page.evaluate(() => {
  window.fetch = async (url) => {
    if (String(url).includes("api.github.com")) {
      return new Response(JSON.stringify({ tag_name: "v9.9.9", body: "测试更新说明", assets: [{ name: "lycheei.apk", browser_download_url: "https://example.com/lycheei.apk" }] }), { headers: { "Content-Type": "application/json" } });
    }
    return new Response("{}", { headers: { "Content-Type": "application/json" } });
  };
});
await page.evaluate(() => document.getElementById("btn-check-update").click());
await new Promise(r => setTimeout(r, 600));
checks.push(["更新弹窗弹出", await page.$eval("#update-modal", el => el.classList.contains("show"))]);
checks.push(["弹窗显示新版本号", (await page.$eval("#um-version", el => el.textContent)) === "v9.9.9"]);
checks.push(["弹窗含更新说明", (await page.$eval("#um-notes", el => el.textContent)).includes("测试更新说明")]);
await page.evaluate(() => document.getElementById("um-close").click());
await new Promise(r => setTimeout(r, 200));
checks.push(["弹窗可关闭", !(await page.$eval("#update-modal", el => el.classList.contains("show")))]);

// 工作台切换角色（回归：曾因缺 import 报 ReferenceError）
await page.evaluate(() => {
  const c = JSON.parse(localStorage.getItem("shinsekai_lite_cfg"));
  c.characters.push({ id: 2, name: "雪音", persona: "B人设", spriteStyle: "chibi" });
  localStorage.setItem("shinsekai_lite_cfg", JSON.stringify(c));
  location.reload();
});
await new Promise(r => setTimeout(r, 1500));
await page.evaluate(() => document.getElementById("btn-workbench").click());
await new Promise(r => setTimeout(r, 400));
await page.evaluate(() => {
  const chips = [...document.querySelectorAll("#wb-char-chips .chip")];
  chips.find(c => c.textContent === "雪音").click();
});
await new Promise(r => setTimeout(r, 500));
checks.push(["工作台切换角色", await page.evaluate(() => JSON.parse(localStorage.getItem("shinsekai_lite_cfg")).activeCharId) === 2]);
checks.push(["工作台切换后名牌更新", (await page.$eval("#char-name", el => el.textContent)).includes("雪音")]);
await page.evaluate(() => document.getElementById("wb-close").click());

// 多任务切换恢复角色（回归：会话需记住 charId）
await page.evaluate(() => document.getElementById("btn-sessions").click());
await new Promise(r => setTimeout(r, 400));
await page.evaluate(() => document.getElementById("sb-new").click());
await new Promise(r => setTimeout(r, 400));
await page.evaluate(() => { document.getElementById("btn-sessions").click(); });
await new Promise(r => setTimeout(r, 400));
// 此时处于新会话（雪音），切回含旧对话的会话应恢复角色
await page.evaluate(() => {
  const items = [...document.querySelectorAll("#sb-list > div")];
  items.find(i => i.textContent.includes("测试对话") || i.textContent.includes("主对话"))?.click();
});
await new Promise(r => setTimeout(r, 500));
checks.push(["多任务列表显示角色名", (await page.$$eval("#sb-list .s-meta", els => els.some(e => e.textContent.includes("雪音"))))]);
await page.evaluate(() => { document.getElementById("sb-close").click(); });

// 打开设置
await page.evaluate(() => document.getElementById("btn-settings").click());
await new Promise(r => setTimeout(r, 400));
checks.push(["设置面板打开", await page.$eval("#settings", el => el.classList.contains("open"))]);
checks.push(["角色chips渲染", (await page.$$eval("#char-chips .chip", els => els.length)) >= 2]);
await page.evaluate(() => document.getElementById("close-settings").click());

// 多任务侧边栏
await page.evaluate(() => document.getElementById("btn-sessions").click());
await new Promise(r => setTimeout(r, 400));
checks.push(["侧边栏+会话列表", await page.$$eval("#sb-list > div", els => els.length) >= 1]);
await page.evaluate(() => document.getElementById("sb-close").click());

// 工作台
await page.evaluate(() => document.getElementById("btn-workbench").click());
await new Promise(r => setTimeout(r, 400));
checks.push(["工作台打开", await page.$eval("#workbench", el => el.classList.contains("show"))]);
checks.push(["内置背景缩略图", (await page.$$eval("#bg-builtin .bg-thumb", els => els.length)) >= 3]);
await page.evaluate(() => document.getElementById("wb-close").click());

// 故事剧场
await page.evaluate(() => document.getElementById("btn-story").click());
await new Promise(r => setTimeout(r, 400));
checks.push(["故事面板打开", await page.$eval("#story-panel", el => el.classList.contains("show"))]);

// 往 localStorage 塞一个故事，测试播放器
await page.evaluate(() => {
  const hist = [{ role: "user", content: "你好呀", emo: "平静" }, { role: "assistant", content: "（抬头看了你一眼）……嗯，你好。", emo: "害羞" }];
  const sessions = [{ id: 1, title: "测试对话", date: "x", msgs: hist, affinity: 5 }];
  localStorage.setItem("shinsekai_lite_cfg", JSON.stringify({ key: "test", fishKey: "", characters: [{ id: 1, name: "织烟", persona: "x", spriteStyle: "chibi" }], activeCharId: 1, name: "织烟" }));
  localStorage.setItem("shinsekai_lite_sessions", JSON.stringify(sessions));
  localStorage.setItem("shinsekai_lite_cur", "1");
  localStorage.setItem("shinsekai_lite_hist", JSON.stringify(hist));
  localStorage.setItem("shinsekai_lite_stories", JSON.stringify([{ id: 9, title: "测试故事", date: "x", scene: "scene-default", msgs: hist }]));
});
await page.reload({ waitUntil: "networkidle0" });
await new Promise(r => setTimeout(r, 800));
await page.evaluate(() => document.getElementById("btn-story").click());
await new Promise(r => setTimeout(r, 300));
const hasStory = (await page.$$eval(".story-item", els => els.length)) >= 1;
checks.push(["故事列表显示", hasStory]);
if (hasStory) {
  await page.evaluate(() => document.querySelector(".story-item .btn").click());
  await new Promise(r => setTimeout(r, 200));
  const shownEarly = await page.$eval("#story-player", el => el.classList.contains("show"));
  await new Promise(r => setTimeout(r, 1500));   // headless 里语音瞬间播完，故事结束自动关弹窗（设计行为）
  const shownLate = await page.$eval("#story-player", el => el.classList.contains("show"));
  const allDone = await page.$eval(".sp-line", el => el.classList.contains("done"));
  checks.push(["播放器弹窗打开且播完自动关闭", shownEarly && !shownLate]);
  checks.push(["全部行标记已播", allDone]);
  checks.push(["播放器渲染行", (await page.$$eval(".sp-line", els => els.length)) === 2]);
  checks.push(["播放高亮/已播", await page.$eval(".sp-line", el => el.classList.contains("playing") || el.classList.contains("done"))]);
  // 点击第二行跳转
  await page.evaluate(() => document.querySelectorAll(".sp-line")[1].click());
  await new Promise(r => setTimeout(r, 600));
  checks.push(["点击行跳转不报错", errors.length === 0]);
  await page.evaluate(() => document.getElementById("sp-stop").click());
  await new Promise(r => setTimeout(r, 300));
}

// 发送消息（无 key 会走错误分支，验证不崩溃）
await page.click("#btn-close-story").catch(() => {});
await page.type("#user-input", "你好");
await page.evaluate(() => document.getElementById("btn-send").click());
await new Promise(r => setTimeout(r, 800));
checks.push(["发送后无页面错误", errors.length === 0]);

console.log("=== 检查结果 ===");
let fail = 0;
for (const [name, ok] of checks) { console.log((ok ? "PASS" : "FAIL") + "  " + name); if (!ok) fail++; }
console.log("=== console错误 ==="); logs.slice(0, 8).forEach(l => console.log(l));
console.log("=== 页面异常 ==="); errors.length ? errors.forEach(e => console.log(e)) : console.log("(无)");
console.log(fail === 0 && errors.length === 0 ? "ALL_PASS" : "HAS_FAIL=" + fail);
await browser.close();
server.close();
process.exit(0);
