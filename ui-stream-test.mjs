// 流式 LLM 专项测试：SSE 分包（情绪标签故意拆开）→ 增量显示 → 情绪/历史正确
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
await new Promise(r => server.listen(8941, r));

const browser = await puppeteer.launch({ executablePath: "/usr/bin/chromium", args: ["--no-sandbox", "--disable-gpu"] });
const page = await browser.newPage();
const errors = [];
page.on("console", m => { if (m.type() === "error") errors.push("console: " + m.text()); });
page.on("pageerror", e => errors.push("PAGEERROR: " + e.message));

await page.goto("http://localhost:8941/", { waitUntil: "networkidle0" });
await new Promise(r => setTimeout(r, 1200));

// 初始化配置 + mock fetch 为 SSE 流（标签 [开心] 拆在两个 chunk 里，共 5 段延时下发）
await page.evaluate(() => {
  localStorage.setItem("shinsekai_lite_cfg", JSON.stringify({ key: "test", url: "https://mock.api/v1", model: "m", fishKey: "", fishEmoTags: false, characters: [{ id: 1, name: "织烟", persona: "x", spriteStyle: "chibi" }], activeCharId: 1, name: "织烟", username: "玩家" }));
  localStorage.removeItem("shinsekai_lite_hist");
  localStorage.removeItem("shinsekai_lite_sessions");
  location.reload();
});
await new Promise(r => setTimeout(r, 1500));

await page.evaluate(() => {
  const chunks = ["[开", "心]（眼睛一亮）", "你来得正", "好呀，今天想", "和我聊点什么呢？"];
  window.fetch = async (url, opts) => {
    const body = JSON.parse(opts.body);
    if (!body.stream) return new Response(JSON.stringify({ choices: [{ message: { content: "nonstream" } }] }), { headers: { "Content-Type": "application/json" } });
    const enc = new TextEncoder();
    const stream = new ReadableStream({
      async start(c) {
        for (const ch of chunks) {
          c.enqueue(enc.encode("data: " + JSON.stringify({ choices: [{ delta: { content: ch } }] }) + "\n\n"));
          await new Promise(r => setTimeout(r, 250));
        }
        c.enqueue(enc.encode("data: [DONE]\n\n"));
        c.close();
      }
    });
    return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
  };
});

await page.type("#user-input", "你好");
// 跳过开场白打字机（typing 锁会拦住发送）
await page.evaluate(() => document.getElementById("stage").click());
await page.evaluate(() => document.getElementById("btn-send").click());
await new Promise(r => setTimeout(r, 500));

// 500ms 时应该只显示了一部分（流式中间态）
const midLen = await page.$eval("#dialog-text", el => el.textContent.length);
const midTyping = await page.evaluate(() => document.getElementById("dialog-text").querySelector(".cursor") !== null);
await new Promise(r => setTimeout(r, 1800));

const fullTxt = await page.$eval("#dialog-text", el => el.textContent);
const emo = await page.$eval("#emo-badge", el => el.textContent);
const hist = await page.evaluate(() => {
  const s = JSON.parse(localStorage.getItem("shinsekai_lite_sessions") || "[]");
  return (s[0]?.msgs) || JSON.parse(localStorage.getItem("shinsekai_lite_hist") || "[]");
});
const last = hist[hist.length - 1];
const cursorGone = await page.evaluate(() => document.getElementById("dialog-text").querySelector(".cursor") === null);

const checks = [];
checks.push(["流式中间态：500ms 时未显示完整回复", midLen > 0 && midLen < 20]);
checks.push(["流式中间态：仍处于接收中（光标显示）", midTyping]);
checks.push(["最终文本完整且无情绪标签", fullTxt.includes("你来得正好呀") && !fullTxt.includes("[开")]);
checks.push(["情绪标签跨包解析为开心", emo === "开心"]);
checks.push(["光标已消失（流结束）", cursorGone]);
checks.push(["历史记录含情绪", last && last.role === "assistant" && last.emo === "开心" && last.content.includes("你来得正好呀")]);

let pass = true;
for (const [name, ok] of checks) { console.log((ok ? "PASS " : "FAIL ") + name); if (!ok) pass = false; }
console.log("页面异常: " + (errors.length ? errors.join(" | ") : "无"));
if (!pass || errors.length) { console.log("STREAM_FAIL"); process.exit(1); }
console.log("STREAM_ALL_PASS");
await browser.close();
server.close();
process.exit(0);
