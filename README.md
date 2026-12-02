# Lycheei chat

Galgame 风格 AI 对话应用（Vite 多文件工程）。支持普通立绘与 Live2D 立绘、多角色、多主角、Fish Audio 语音合成与故事剧场。

- 网页版：`pnpm install && pnpm build --mode single`，产物 `dist-single/lycheei.html` 单文件可直接打开
- APK：`pnpm build` 后用 Capacitor 打包（webDir: dist），Release 里有现成 APK
- 源码结构：`src/config.js`（常量/预设/更新日志）、`src/assets.js`（内置图片）、`src/store.js`（状态与持久化）、`src/stage.js`（舞台表现）、`src/live2d.js`（Live2D 引擎）、`src/lipsync.js`（口型）、`src/tts.js`（语音）、`src/story.js`（故事剧场）、`src/main.js`（入口与交互绑定）
- 旧版单文件源码在 `legacy/`

## 功能

- 接入任意 OpenAI 兼容 API（DeepSeek / Gemini / OpenAI 等），填 Key 即用
- 多角色系统：多个角色各自的人设/音色/立绘，AI 可让配角插话并分声朗读
- 多主角系统：可切换/新建/删除主角，独立人设写入系统提示词；每个对话可单独设定背景故事情景
- Galgame 演出：立绘表情、情绪徽标、打字机台词、内置背景 + 风景背景，对话框可一键收起
- Live2D 立绘：导入 Cubism 4 模型（ZIP / 多文件），按角色分开保存，多模型管理、表情/动作联动、大小位置可调
- 说话口型：Live2D 说话时嘴随语音开合，节奏按台词字数自适应，可开关
- 模型下载入口：内置官方示例 / 模之屋 / BOOTH / B站 / GitHub 跳转与压缩包打包教程
- 形象工作台：立绘上传自动去白底、表情绑定、背景上传，多角色分开编辑
- 故事剧场：打帧标记、有声小说式播放器（逐句高亮、点击任意行跳转进度）、整段语音下载
- 语音：Fish Audio S2.1 Pro Free 原生流式合成（分句流水线兜底）、上下文情绪、旁白音色
- 好感度系统、夜间/日间模式、字号调节、设置分区、检查更新（读取本仓库最新 Release）
- 所有数据本地存储，不上传任何服务器

## 截图

| 对话界面 | Live2D 设置 |
| :---: | :---: |
| ![对话界面](screenshots/01-chat.jpg) | ![Live2D 设置](screenshots/02-settings-live2d.jpg) |

| 故事剧场 | 场景立绘 |
| :---: | :---: |
| ![故事剧场](screenshots/03-story.jpg) | ![场景立绘](screenshots/04-scene.jpg) |

| 对话历史 |
| :---: |
| ![对话历史](screenshots/05-history.jpg) |
