/**
 * 整视频爬取服务
 * 1. GET /segments?bvid=BVxxx → 返回该视频的时间戳转写（有则缓存返回，无则先爬再返回）
 * 2. 使用 yt-dlp 下载 B 站视频音频，再用 OpenAI Whisper 转写得到 segments
 *
 * 依赖：本机已安装 yt-dlp、ffmpeg；环境变量 OPENAI_API_KEY（用于 Whisper）
 * 运行：npm install && OPENAI_API_KEY=sk-xxx node server.js
 * 插件里「整视频处理服务 URL」填 http://localhost:8765
 */

import http from 'http';
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import OpenAI from 'openai';

const execFileAsync = promisify(execFile);
const PORT = 8765;
const cache = new Map(); // bvid -> { segments, title }

function getBvidFromUrl(url) {
  const m = url.match(/BV[\w]+/);
  return m ? m[0] : null;
}

async function downloadAudio(bvid) {
  const url = `https://www.bilibili.com/video/${bvid}`;
  const outDir = path.join(process.cwd(), 'tmp');
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, `${bvid}.wav`);
  if (fs.existsSync(outPath)) {
    console.log('[crawler] 使用已存在音频:', outPath);
    return outPath;
  }
  console.log('[crawler] 下载音频:', bvid);
  await execFileAsync('yt-dlp', [
    '-x',
    '--audio-format', 'wav',
    '--audio-quality', '0',
    '-o', outPath,
    '--no-check-certificate',
    url,
  ], { maxBuffer: 10 * 1024 * 1024 });
  console.log('[crawler] 下载完成:', outPath);
  return outPath;
}

async function transcribeWithWhisper(filePath) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('请设置环境变量 OPENAI_API_KEY（用于 Whisper 转写）');
  console.log('[crawler] Whisper 转写中...');
  const openai = new OpenAI({ apiKey });
  const stream = fs.createReadStream(filePath);
  const resp = await openai.audio.transcriptions.create({
    file: stream,
    model: 'whisper-1',
    response_format: 'verbose_json',
    timestamp_granularities: ['segment'],
  });
  const segments = (resp.segments || []).map((s) => ({
    from: s.start,
    to: s.end,
    content: (s.text || '').trim(),
  })).filter((s) => s.content);
  console.log('[crawler] 转写完成, segments 条数:', segments.length);
  return { segments, text: resp.text || '' };
}

async function getVideoTitle(bvid) {
  try {
    const res = await fetch(
      `https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`
    );
    const data = await res.json();
    return (data.data && data.data.title) ? data.data.title : '';
  } catch {
    return '';
  }
}

async function crawlVideo(bvid) {
  if (cache.has(bvid)) {
    const c = cache.get(bvid);
    console.log('[crawler] 命中缓存:', bvid, 'segments=', c.segments?.length ?? 0);
    return c;
  }
  console.log('[crawler] 开始爬取视频:', bvid);
  const title = await getVideoTitle(bvid);
  const audioPath = await downloadAudio(bvid);
  const { segments } = await transcribeWithWhisper(audioPath);
  const result = { segments, title };
  cache.set(bvid, result);
  console.log('[crawler] 爬取完成:', bvid, 'segments=', segments.length);
  return result;
}

const server = http.createServer(async (req, res) => {
  console.log('[crawler] 请求:', req.method, req.url);
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.url && req.url.startsWith('/segments')) {
    const u = new URL(req.url, `http://localhost:${PORT}`);
    const bvid = u.searchParams.get('bvid') || '';
    console.log('[crawler] 收到请求 /segments bvid=', bvid);
    if (!bvid || !/^BV[\w]+$/.test(bvid)) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: '缺少或无效的 bvid' }));
      return;
    }
    try {
      const data = await crawlVideo(bvid);
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(data));
      console.log('[crawler] 返回 /segments:', bvid, 'segments=', data.segments?.length ?? 0);
    } catch (e) {
      console.error('[crawler] /segments 错误:', bvid, e.message || e);
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: e.message || String(e) }));
    }
    return;
  }

  if (req.url === '/' || req.url === '') {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.statusCode = 200;
    res.end(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>整视频爬取服务</title></head><body>
<h1>整视频爬取服务</h1>
<p>供「视频AI助手」插件拉取 B 站视频转写。</p>
<p><strong>接口：</strong> <code>GET /segments?bvid=BVxxx</code></p>
<p>示例：<a href="/segments?bvid=BV1xx411c7mD">/segments?bvid=BV1xx411c7mD</a></p>
<p>插件设置里「整视频处理服务 URL」填 <code>http://localhost:${PORT}</code> 即可。</p>
<h2>何时开始爬取？</h2>
<ul>
<li><strong>方式一（推荐）</strong>：在浏览器打开任意 B 站视频页，点击右下角「问 AI」并提问。插件会请求本服务的 <code>/segments?bvid=当前视频</code>，此时才会对该视频下载音频并转写（即开始爬取），完成后即可按时间点回答。</li>
<li><strong>方式二</strong>：在浏览器访问下面链接（或把 BV 号改成你想预爬的视频），会立即触发该视频的下载+转写，之后在看该视频时可直接用缓存。
<ul><li><a href="/segments?bvid=BV1xx411c7mD">/segments?bvid=BV1xx411c7mD</a></li></ul>
</li>
</ul>
</body></html>`);
    return;
  }

  res.statusCode = 404;
  res.end('Not Found');
});

server.listen(PORT, () => {
  console.log(`整视频爬取服务: http://localhost:${PORT}`);
  console.log('GET /segments?bvid=BVxxx 获取该视频时间戳转写（无则先下载+转写再返回）');
  if (!process.env.OPENAI_API_KEY) {
    console.warn('未设置 OPENAI_API_KEY，转写将失败。请用于 Whisper API。');
  }
});
