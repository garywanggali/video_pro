#!/usr/bin/env python3
"""
整视频爬取服务（Python 版）：yt-dlp 下载音频 + 本地 faster-whisper 转写，无需 OpenAI Key。
运行：pip install -r requirements.txt && python server_py.py
插件里「整视频处理服务 URL」填 http://localhost:8765
依赖：本机已安装 yt-dlp、ffmpeg（用于 yt-dlp 导出 wav）
"""

import re
import json
import subprocess
import urllib.request
import urllib.parse
from pathlib import Path

from flask import Flask, request, jsonify

app = Flask(__name__)
PORT = 8765
CACHE = {}
TMP_DIR = Path(__file__).resolve().parent / "tmp"
CACHE_DIR = Path(__file__).resolve().parent / "cache"
TMP_DIR.mkdir(exist_ok=True)
CACHE_DIR.mkdir(exist_ok=True)


def _safe_filename(name: str) -> str:
    return re.sub(r"[^\w\-]", "_", name)


def _cache_path(key: str) -> Path:
    return CACHE_DIR / f"{_safe_filename(key)}.json"


def _load_from_disk(key: str):
    p = _cache_path(key)
    if not p.exists():
        return None
    try:
        with open(p, "r", encoding="utf-8") as f:
            data = json.load(f)
        if data.get("segments"):
            return data
    except Exception:
        pass
    return None


def _save_to_disk(key: str, data: dict):
    p = _cache_path(key)
    try:
        with open(p, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=0)
        print("[crawler] 已存储到本地:", p, flush=True)
    except Exception as e:
        print("[crawler] 存储失败:", e, flush=True)


def get_video_title(bvid: str) -> str:
    try:
        url = f"https://api.bilibili.com/x/web-interface/view?bvid={urllib.parse.quote(bvid)}"
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=10) as r:
            data = json.loads(r.read().decode())
            return (data.get("data") or {}).get("title") or ""
    except Exception:
        return ""


def download_audio_bilibili(bvid: str) -> Path:
    out_path = TMP_DIR / f"{_safe_filename(bvid)}.wav"
    if out_path.exists():
        print("[crawler] 使用已存在音频:", out_path)
        return out_path
    url = f"https://www.bilibili.com/video/{bvid}"
    print("[crawler] 开始下载音频 (下方为 yt-dlp 进度):", bvid)
    print("-" * 50)
    subprocess.run(
        [
            "yt-dlp",
            "-x",
            "--audio-format", "wav",
            "--audio-quality", "0",
            "-o", str(out_path),
            "--no-check-certificate",
            "--progress",
            url,
        ],
        check=True,
        timeout=600,
    )
    print("-" * 50)
    print("[crawler] 下载完成:", out_path)
    return out_path


def download_audio_from_url(video_url: str, key: str) -> Path:
    out_path = TMP_DIR / f"{_safe_filename(key)}.wav"
    if out_path.exists():
        print("[crawler] 使用已存在音频:", out_path)
        return out_path
    print("[crawler] 开始下载音频 (下方为 yt-dlp 进度):", video_url)
    print("-" * 50)
    subprocess.run(
        [
            "yt-dlp",
            "-x",
            "--audio-format", "wav",
            "--audio-quality", "0",
            "-o", str(out_path),
            "--no-check-certificate",
            "--progress",
            video_url,
        ],
        check=True,
        timeout=600,
    )
    print("-" * 50)
    print("[crawler] 下载完成:", out_path)
    return out_path


def transcribe_local(wav_path: Path, model_size: str = "base"):
    from faster_whisper import WhisperModel
    print("[crawler] 加载 Whisper 模型 (首次会下载约 150MB，请稍候)...", flush=True)
    model = WhisperModel(model_size, device="cpu", compute_type="int8")
    print("[crawler] 模型就绪，开始转写 (可能需数分钟)...", flush=True)
    segments_iter, info = model.transcribe(str(wav_path), language="zh", vad_filter=True)
    segments = []
    for i, s in enumerate(segments_iter):
        text = (s.text or "").strip()
        if text:
            segments.append({"from": s.start, "to": s.end, "content": text})
        if (i + 1) % 30 == 0:
            print(f"[crawler] 转写进度: 已处理 {i + 1} 段...", flush=True)
    print("[crawler] 转写完成, 共", len(segments), "条", flush=True)
    return segments


def crawl_bilibili(bvid: str):
    if bvid in CACHE:
        c = CACHE[bvid]
        print("[crawler] 命中内存缓存:", bvid, "segments=", len(c.get("segments") or []))
        return c
    disk_data = _load_from_disk(bvid)
    if disk_data:
        print("[crawler] 从本地加载:", bvid, "segments=", len(disk_data.get("segments") or []))
        CACHE[bvid] = disk_data
        return disk_data
    print("[crawler] 开始爬取 B 站视频:", bvid)
    title = get_video_title(bvid)
    wav_path = download_audio_bilibili(bvid)
    segments = transcribe_local(wav_path)
    result = {"segments": segments, "title": title}
    CACHE[bvid] = result
    _save_to_disk(bvid, result)
    print("[crawler] 爬取完成:", bvid, "segments=", len(segments))
    return result


def crawl_by_url(video_url: str, key: str):
    if key in CACHE:
        c = CACHE[key]
        print("[crawler] 命中内存缓存:", key, "segments=", len(c.get("segments") or []))
        return c
    disk_data = _load_from_disk(key)
    if disk_data:
        print("[crawler] 从本地加载:", key, "segments=", len(disk_data.get("segments") or []))
        CACHE[key] = disk_data
        return disk_data
    print("[crawler] 开始爬取视频 (URL):", video_url)
    wav_path = download_audio_from_url(video_url, key)
    segments = transcribe_local(wav_path)
    result = {"segments": segments, "title": ""}
    CACHE[key] = result
    _save_to_disk(key, result)
    print("[crawler] 爬取完成:", key, "segments=", len(segments))
    return result


@app.route("/segments")
def segments():
    bvid = request.args.get("bvid", "").strip()
    url = request.args.get("url", "").strip()
    key = request.args.get("key", "").strip()
    print("[crawler] 收到请求 /segments bvid=", bvid, "url=", url[:60] if url else None, "key=", key or None)
    if url and key:
        try:
            data = crawl_by_url(url, key)
            print("[crawler] 返回 /segments (url):", key, "segments=", len(data.get("segments") or []))
            return jsonify(data)
        except Exception as e:
            print("[crawler] /segments 错误 (url):", key, e)
            return jsonify({"error": str(e)}), 500
    if bvid and re.match(r"^BV[\w]+$", bvid):
        try:
            data = crawl_bilibili(bvid)
            print("[crawler] 返回 /segments:", bvid, "segments=", len(data.get("segments") or []))
            return jsonify(data)
        except Exception as e:
            print("[crawler] /segments 错误:", bvid, e)
            return jsonify({"error": str(e)}), 500
    return jsonify({"error": "缺少或无效的 bvid，或缺少 url+key"}), 400


@app.route("/")
def index():
    return f"""<!DOCTYPE html><html><head><meta charset="utf-8"><title>整视频爬取服务</title></head><body>
<h1>整视频爬取服务（Python 本地模型）</h1>
<p>yt-dlp + faster-whisper，无需 OpenAI Key。</p>
<p><strong>接口：</strong></p>
<ul>
  <li>B 站: <code>GET /segments?bvid=BVxxx</code></li>
  <li>YouTube: <code>GET /segments?url=https://www.youtube.com/watch?v=xxx&key=yt_xxx</code></li>
</ul>
<p>插件设置里「整视频处理服务 URL」填 <code>http://localhost:{PORT}</code></p>
</body></html>"""


if __name__ == "__main__":
    print(f"整视频爬取服务: http://localhost:{PORT}")
    print("GET /segments?bvid=BVxxx (B站) 或 ?url=...&key=yt_xxx (YouTube) 获取时间戳转写")
    app.run(host="0.0.0.0", port=PORT, threaded=True)
