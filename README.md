# Lycheei chat

单文件 Galgame 风格 AI 对话应用。浏览器打开 `index.html` 即可使用，也可下载 Release 中的 APK 安装到安卓手机。

## 功能

- 接入任意 OpenAI 兼容 API（DeepSeek / Gemini / OpenAI 等），填 Key 即用
- Galgame 演出：立绘表情联动、打字机台词、内置 4 套背景场景
- 形象工作台：立绘上传（按文件名绑定表情）+ 背景图上传与切换，集中在一个中央面板
- 故事剧场：把对话存为故事，用角色的语音和当时的场景背景从头回放
- 语音：Fish Audio 云端 TTS（S2.1 Pro Free）或浏览器内置 TTS，内置音色库试听选用
- 好感度系统、3 个角色预设、夜间/日间模式、字号与打字机效果调节
- 检查版本更新：自动读取本仓库最新 Release
- 所有数据本地存储，不上传任何服务器

## 使用

1. 打开应用，进入设置，填写 API 地址、Key、模型名
2. 语音建议使用 Fish Audio：在 fish.audio 创建 API Key，粘贴后通过音色库选音色
3. 开始对话；聊过的内容可在「讲故事」面板保存为故事并语音回放

## APK 构建

```bash
npm i @capacitor/core@6 @capacitor/cli@6 @capacitor/android@6
npx cap init "Lycheei chat" "com.lcz.shinsekailite" --web-dir www
# 将 index.html 放入 www/
npx cap add android && npx cap sync android
cd android && ./gradlew assembleDebug
```

注意：`MainActivity.java` 中已调用 `setMediaPlaybackRequiresUserGesture(false)`，否则安卓 WebView 会拦截 TTS 自动播放。

## 检查更新机制

应用内「设置 - 检查版本更新」请求 `api.github.com/repos/Lycheeiii/Lycheei/releases/latest`，与内置版本号比较后提示下载。发新版流程：改 `APP_VERSION` 与更新日志 - 提交推送 - 打 tag 并上传 APK 资产。

## 更新日志

- v1.5.0 形象工作台（立绘+背景中央面板）、自定义背景上传、故事剧场语音回放、底部操作栏、界面去 emoji
- v1.4.3 修复安卓 TTS 自动播放被拦截导致静音；新增测试语音与播放兜底按钮
- v1.4.2 更换启动图标，网页版新增 favicon
- v1.4.1 应用更名 Lycheei chat，更换透明底启动图标
- v1.4.0 夜间/日间模式、字号调节、检查更新、内置更新日志
- v1.3.0 接入 Fish Audio 云端语音与音色库
- v1.2.0 自定义立绘导入
- v1.1.0 好感度系统、角色预设、背景场景、历史面板
- v1.0.0 首发
