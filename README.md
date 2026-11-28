# 新世界 Lite (Shinsekai Lite)

单文件 Galgame 风格 AI 对话应用 —— 接入任意 OpenAI 兼容 API 与 Galgame 角色对话，支持云端/本地 TTS 语音朗读、自定义立绘、情绪联动演出。零依赖、零安装，浏览器打开 `index.html` 即用，也提供 Android APK。

> 灵感来源：[RachelForster/Shinsekai](https://github.com/RachelForster/Shinsekai)（本应用是其核心玩法的极简单文件复刻）

## ✨ 功能

- 🔌 **LLM 接入**：任意 OpenAI 兼容 API（DeepSeek / Gemini / OpenAI / Claude 等）
- 🎵 **Fish Audio 云端语音**：S2.1 Pro Free 免费模型，内置音色库（搜索 / 试听 / 一键选用），情绪自动转语气标签（`[excited]` `[angry]` `[sad]`…）
- 🔊 **浏览器本地 TTS**：离线兜底，语速音调可调
- 🖼 **自定义立绘**：多图导入，按文件名关键词自动绑定表情（开心/happy、生气/angry…）
- 🎭 **Galgame 演出**：打字机对白、6 种表情联动、4 套背景场景、好感度系统
- 👥 **角色预设**：元气甜妹 / 高冷学姐 / 傲娇妹妹，一键载入或自定义人设
- 🎨 **外观**：夜间 / 日间模式、对话字号、打字机效果开关
- 🔄 **版本更新**：检查更新直接读取 GitHub Releases 最新版本，发现新版提示下载
- 💾 **本地持久化**：设置、对话、好感度全部存 localStorage

## 🚀 使用

1. 下载 `index.html`，用 Chrome / Edge 打开（或安装 APK）
2. 打开「⚙ 设置」→ 填入 LLM API 地址 / Key / 模型名
3. 语音：在设置里填 Fish Audio API Key（[fish.audio](https://fish.audio) 注册即送免费额度），点「🎵 音色库选音色」挑选声线
4. 开始对话

## 📱 Android APK 构建

```bash
npm init -y
npm i @capacitor/core@6 @capacitor/cli@6 @capacitor/android@6
mkdir www && cp index.html www/
npx cap init "新世界Lite" "com.lcz.shinsekailite" --web-dir www
npx cap add android
npx cap sync android
cd android && ./gradlew assembleDebug
# 产物: android/app/build/outputs/apk/debug/app-debug.apk
```

> `capacitor.config.json` 已启用 `CapacitorHttp`（原生 HTTP 栈），APK 内调用 Fish Audio / LLM API 无浏览器跨域限制；网页版直连 Fish Audio 需自备 CORS 代理。

## 🔄 更新机制

应用内置版本号与更新日志。设置 →「检查版本更新」会请求本仓库的 GitHub Releases API：

```
https://api.github.com/repos/<owner>/<repo>/releases/latest
```

取 `tag_name` 与当前版本比较，新版会提示 Release 里的 APK 下载地址。发布新版本时打 tag（如 `v1.5.0`）并上传 APK 资产即可被客户端检测到。

## 📋 更新日志

| 版本 | 日期 | 内容 |
|---|---|---|
| v1.4.0 | 2026-11-28 | 夜间/日间模式、对话字号、打字机开关、检查版本更新、内置更新日志 |
| v1.3.0 | 2026-11-28 | Fish Audio S2.1 Pro Free 云端语音、音色库选择器、情绪语气标签 |
| v1.2.0 | 2026-11-28 | 自定义立绘导入（文件名绑定表情） |
| v1.1.0 | 2026-11-28 | 好感度系统、角色预设、背景场景、对话历史 |
| v1.0.0 | 2026-11-28 | 首发：Galgame AI 对话 + API 接入 + TTS + APK |

## ⚠️ 注意

- Fish Audio `s2.1-pro-free` 免费期至 2026-11-30，之后可能调整
- 请遵守各 API 服务商的使用条款；角色扮演内容仅供娱乐
