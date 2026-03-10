# 视频 AI 助手 - 哔哩哔哩

浏览器扩展：在 B 站看视频时，结合**当前播放时间点**的视频内容（整视频转写或字幕），用 **DeepSeek** 等 AI 精准回答你的问题。  
看到哪里不懂就暂停、点「问 AI」输入问题即可。

## 功能概览

- **时间点上下文**：自动获取当前进度**前后约 3 分钟**的内容（转写或字幕），作为 AI 的上下文。
- **整视频 vs 字幕**：  
  - **整视频**：若配置了「整视频处理服务」，会先请求该服务拉取**整段视频的音频转写**（真实音画内容），再按时间点回答。  
  - **字幕回退**：未配置或服务不可用时，使用 B 站字幕按「分:秒 → 内容」索引。
- **按视频索引**：每个视频的 segments 会存入本地 IndexedDB；同一视频再次打开直接复用。
- **未爬过的视频**：若当前视频尚未有缓存，会现场拉取（整视频服务或 B 站字幕），写入数据库再回答。

## 安装

1. 克隆或下载本项目到本地。
2. 打开 Chrome：`chrome://extensions/` → 开启「开发者模式」→「加载已解压的扩展程序」→ 选择本项目**根目录**（含 `manifest.json` 的目录）。
3. 点击扩展图标，在弹出页中填写 **DeepSeek API Key**（必填），可选填写 API 基础地址、模型、**整视频处理服务 URL**，保存。

## 使用

1. 打开任意 B 站视频页，例如：`https://www.bilibili.com/video/BVxxxxx`。
2. 播放到有疑问的时间点，可暂停。
3. 点击页面右下角 **「问 AI」** 按钮，输入问题，点击「提问」。
4. 插件会把当前时间附近的内容发给 DeepSeek（或你配置的模型），并展示回复。

**若 AI 说「没有具体内容」**：点「问 AI」面板里的 **「查看本次上下文」**，可看到当前时间点实际发给 AI 的文本。若为空或与预期不符，多半是当前用的**字幕/转写**里该时间段没有对应内容（例如 B 站字幕不全、或未用整视频爬取）。

## 爬取数据存在哪里？

- **位置**：浏览器本地 **IndexedDB**，数据库名 `VideoAIHelper`，表 `videos`，按视频 `bvid` 存。
- **内容**：每个视频一条记录，含 `segments: [{ from, to, content }]`（时间戳 + 文本）、`title`、`source`（subtitle / processor / import）。
- **查看**：在视频页点「问 AI」→「查看本次上下文」，可看当前时间点用的内容来源和预览；或在 Chrome 开发者工具 → Application → IndexedDB → VideoAIHelper → videos 里查看原始数据。

## 整视频爬取（可选）

若要使用**整段视频资源**转写（而非仅 B 站字幕），需自建本地爬取服务：

1. 进入 `crawler/` 目录，安装依赖并启动服务：
   ```bash
   cd crawler && npm install
   OPENAI_API_KEY=sk-xxx node server.js
   ```
2. 本机需已安装 **yt-dlp**、**ffmpeg**。转写使用 **OpenAI Whisper API**（需 OpenAI API Key，仅用于语音转文字）。
3. 在插件设置里将「整视频处理服务 URL」填为 `http://localhost:8765`。
4. 之后打开任意 B 站视频并点击「问 AI」时，若该视频尚未被爬过，插件会请求 `GET http://localhost:8765/segments?bvid=BVxxx`，服务端会下载该视频音频、用 Whisper 转写并返回时间戳 segments，插件缓存后用于回答。

单条爬取（不启动服务，只输出 JSON）：
```bash
cd crawler && OPENAI_API_KEY=sk-xxx node crawl-one.js BV1xx411c7mD
```

## 项目结构

```
video_pro/
├── manifest.json
├── background.js     # 拉取字幕/整视频 segments、调 DeepSeek
├── db.js
├── content.js / content.css
├── popup.html / popup.js
├── crawler/          # 整视频爬取（yt-dlp + Whisper）
│   ├── package.json
│   ├── server.js    # GET /segments?bvid=xxx
│   └── crawl-one.js # 单条爬取并输出 JSON
└── README.md
```

## 数据与隐私

- 字幕/转写数据：插件侧仅保存在浏览器本地 IndexedDB；若使用本地爬虫服务，音频与转写均在本地完成。
- 提问时只会把「当前时间点附近的文本」和你的问题发给配置的 AI 接口（默认 DeepSeek）。

## 依赖与兼容

- **DeepSeek API Key**（必填）：用于对话回答；默认接口为 `https://api.deepseek.com/v1`，模型 `deepseek-chat`。
- 若使用自建或第三方 API 地址，需在 `manifest.json` 的 `host_permissions` 中加入该域名。
- 整视频转写需自建 crawler 服务（yt-dlp + Whisper）；不配置则回退到 B 站字幕（仅支持有字幕的视频）。
