# 整视频爬取（yt-dlp + 转写）

将 B 站视频**整段**下载并转成带时间戳的文字，供插件按「当前这一分这一秒」做上下文问答。

## 方式一：Python 本地模型（推荐，无需 API Key）

使用 **faster-whisper** 在本地转写，不需要 OpenAI Key。

### 依赖

- **Python 3.9+**
- 本机已安装 **yt-dlp**、**ffmpeg**

### 安装并运行

```bash
cd crawler
pip install -r requirements.txt
python server_py.py
```

- 服务地址：`http://localhost:8765`
- 插件设置里「整视频处理服务 URL」填：`http://localhost:8765`
- 首次转写会下载 faster-whisper 的 `base` 模型（约 150MB），之后使用本地缓存
- **转写结果会存到 `cache/` 目录**，重启服务后直接复用，无需重新爬取

---

## 方式二：Node + OpenAI Whisper API

需要 OpenAI API Key，适合不想在本地跑模型的情况。

### 依赖

- **Node.js** 18+
- 本机已安装 **yt-dlp**、**ffmpeg**
- **OpenAI API Key**

### 运行

```bash
cd crawler
npm install
OPENAI_API_KEY=sk-xxx node server.js
```

---

## 接口

`GET /segments?bvid=BVxxx` → 返回 `{ segments: [{ from, to, content }], title? }`

- 首次请求某 BV 时会下载音频并转写，结果会**存到 `cache/BVxxx.json`**
- 再次请求同一视频时直接从本地加载，秒返
- 插件请求该接口后会把 segments 存到浏览器 IndexedDB，问 AI 时直接读缓存

## 目录说明

- `tmp/`：下载的音频文件（.wav），可定期清理
- `cache/`：转写结果 JSON（`BVxxx.json`），持久化存储，重启后复用
