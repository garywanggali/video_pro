/**
 * 视频 AI 助手 - Background Service Worker
 * 仅用整视频爬取（processor）：打开视频即开始爬，问 AI 时直接读缓存
 */
importScripts('db.js');

const DEFAULT_WINDOW_SECONDS = 180;

const crawlingBvids = new Set();

// ---------- 启动时清空旧缓存（字幕时代的数据） ----------
chrome.runtime.onInstalled.addListener(() => {
  clearAllVideos().catch(() => {});
});

// ---------- B 站 API（仅取 cid） ----------
async function getPagelist(bvid) {
  const url = `https://api.bilibili.com/x/player/pagelist?bvid=${encodeURIComponent(bvid)}`;
  const r = await fetch(url);
  const data = await r.json();
  if (data.code !== 0 || !data.data || !data.data.length) return null;
  return data.data[0];
}

// ---------- 整视频处理（唯一数据源） ----------
async function fetchSegmentsFromProcessor(processorUrl, bvid, platform, videoId) {
  const base = processorUrl.replace(/\/$/, '');
  let url;
  if (platform === 'youtube' && videoId) {
    const videoUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
    url = `${base}/segments?url=${encodeURIComponent(videoUrl)}&key=${encodeURIComponent(bvid)}`;
  } else {
    url = `${base}/segments?bvid=${encodeURIComponent(bvid)}`;
  }
  console.log('[视频AI助手] 请求爬取:', url);
  const res = await fetch(url, { method: 'GET' });
  console.log('[视频AI助手] 响应 status:', res.status, res.statusText);
  if (!res.ok) {
    const text = await res.text();
    console.warn('[视频AI助手] 响应 body:', text.slice(0, 300));
    return null;
  }
  const data = await res.json();
  const segCount = data.segments && Array.isArray(data.segments) ? data.segments.length : 0;
  console.log('[视频AI助手] segments 条数:', segCount, 'title:', data.title || '(无)');
  if (!data.segments || !Array.isArray(data.segments)) return null;
  return {
    segments: data.segments.map((s) => ({ from: s.from, to: s.to, content: s.content || s.text || '' })),
    title: data.title || '',
  };
}

async function ensureVideoSegments(bvid, cid, platform, videoId) {
  const cached = await getVideo(bvid);
  if (cached && cached.segments && cached.segments.length > 0) return cached;

  const processorUrl = await getStorage('video_processor_url');
  const plat = platform || 'bilibili';
  if (!processorUrl) {
    let page = null;
    if (plat === 'bilibili') page = await getPagelist(bvid);
    const record = { bvid, cid: page?.cid || cid, title: '', segments: [], fetchedAt: Date.now(), source: 'processor' };
    await putVideo(record);
    return record;
  }

  try {
    const data = await fetchSegmentsFromProcessor(processorUrl, bvid, plat, videoId);
    if (data && data.segments.length > 0) {
      let page = null;
      if (plat === 'bilibili') page = await getPagelist(bvid);
      const record = {
        bvid,
        cid: page?.cid || cid,
        title: data.title,
        segments: data.segments,
        fetchedAt: Date.now(),
        source: 'processor',
      };
      await putVideo(record);
      return record;
    }
  } catch (_) {}

  let page = null;
  if (plat === 'bilibili') page = await getPagelist(bvid);
  const record = { bvid, cid: page?.cid || cid, title: '', segments: [], fetchedAt: Date.now(), source: 'processor' };
  await putVideo(record);
  return record;
}

async function startCrawl(bvid, platform, videoId) {
  const processorUrl = await getStorage('video_processor_url');
  if (!processorUrl) {
    console.log('[视频AI助手] 未配置 processorUrl，跳过爬取');
    return;
  }
  const cached = await getVideo(bvid);
  if (cached && cached.segments && cached.segments.length > 0) {
    console.log('[视频AI助手] 已有缓存，跳过:', bvid);
    return;
  }
  const plat = platform || 'bilibili';
  console.log('[视频AI助手] 开始爬取:', bvid, plat);
  crawlingBvids.add(bvid);
  try {
    const data = await fetchSegmentsFromProcessor(processorUrl, bvid, plat, videoId);
    const segmentCount = data && data.segments ? data.segments.length : 0;
    console.log('[视频AI助手] 爬取结束:', bvid, 'segmentCount=', segmentCount);
    if (segmentCount > 0) {
      let page = null;
      if (plat === 'bilibili') page = await getPagelist(bvid);
      const record = {
        bvid,
        cid: page?.cid,
        title: data.title,
        segments: data.segments,
        fetchedAt: Date.now(),
        source: 'processor',
      };
      await putVideo(record);
    }
    try {
      const tabs = await chrome.tabs.query({ url: ['*://www.bilibili.com/video/*', '*://www.youtube.com/watch*'] });
      tabs.forEach((tab) => {
        chrome.tabs.sendMessage(tab.id, { type: 'CRAWL_DONE', bvid, segmentCount }).catch(() => {});
      });
    } catch (_) {}
  } catch (e) {
    console.warn('[视频AI助手] startCrawl 异常:', bvid, e.message || e);
  }
  crawlingBvids.delete(bvid);
}

// ---------- AI 调用 ----------
async function getStorage(key) {
  return new Promise((resolve) => {
    chrome.storage.sync.get([key], (o) => resolve(o[key]));
  });
}

function buildAIUrl(baseUrl) {
  const defaultUrl = 'https://api.deepseek.com/v1/chat/completions';
  if (!baseUrl || !String(baseUrl).trim()) return defaultUrl;
  const base = String(baseUrl).trim().replace(/\/$/, '');
  if (/\/chat\/completions$/i.test(base)) return base;
  return `${base}/chat/completions`;
}

// 转写常见同音错误纠正（语音识别易错，喂给 AI 前统一修正）
const TRANSCRIPTION_FIXES = [
  ['黄马', '皇马'],   // 皇马 Real Madrid（同音：黄/皇）
  ['巴撒', '巴萨'],   // 巴萨 Barcelona
];

function correctTranscriptionErrors(text) {
  if (!text || typeof text !== 'string') return text;
  let out = text;
  for (const [wrong, correct] of TRANSCRIPTION_FIXES) {
    out = out.split(wrong).join(correct);
  }
  return out;
}

async function callAI(contextText, question, apiKey, baseUrl, model) {
  const url = buildAIUrl(baseUrl);
  const body = {
    model: model || 'deepseek-chat',
    messages: [
      {
        role: 'system',
        content:
          '你是视频学习助手。用户会提供当前时间点附近的转写作为上下文；转写已做过同音纠错，请按正常表述理解，回答时不要提及任何“转写错误”“误写”“视频中称”等。\n\n只回答用户问的问题，不要复述视频内容。若上下文有相关信息就据此回答；若没有，也要基于常识或背景知识尝试回答用户问题，不要只说“视频未提及”就结束。直接、简洁。',
      },
      {
        role: 'user',
        content: `【当前视频时间点附近的内容】\n${contextText || '(暂无该时间点内容)'}\n\n【用户问题】\n${question}`,
      },
    ],
    max_tokens: 800,
  };

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`AI 接口错误 ${res.status}: ${err}`);
  }

  const data = await res.json();
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error('AI 返回内容为空');
  return content.trim();
}

// ---------- 消息处理 ----------
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const tabId = sender.tab && sender.tab.id ? sender.tab.id : null;

  if (msg.type === 'START_CRAWL') {
    const payload = msg.payload || {};
    const bvid = payload.bvid || msg.bvid;
    const platform = payload.platform || 'bilibili';
    const videoId = payload.videoId || (platform === 'bilibili' ? bvid : null);
    const validBvid = bvid && (platform === 'youtube' ? /^yt_[\w-]+$/.test(bvid) : /^BV[\w]+$/.test(bvid));
    if (validBvid) {
      startCrawl(bvid, platform, videoId).then(() => sendResponse({ ok: true })).catch(() => sendResponse({ ok: false }));
    } else {
      sendResponse({ ok: false });
    }
    return true;
  }

  if (msg.type === 'CLEAR_CACHE') {
    clearAllVideos()
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (msg.type === 'GET_VIDEO_INFO') {
    const { bvid } = msg.payload || {};
    if (!bvid) {
      sendResponse({ error: '缺少 bvid' });
      return true;
    }
    getPagelist(bvid).then((page) => sendResponse(page ? { cid: page.cid } : {})).catch(() => sendResponse({}));
    return true;
  }

  if (msg.type === 'GET_CACHE_INFO') {
    const payload = msg.payload || {};
    const { bvid, cid, currentTimeSeconds } = payload;
    const platform = payload.platform || 'bilibili';
    const videoId = payload.videoId || (platform === 'bilibili' ? bvid : null);
    if (!bvid) {
      sendResponse({ error: '缺少 bvid' });
      return true;
    }
    (async () => {
      try {
        const record = await ensureVideoSegments(bvid, cid, platform, videoId);
        if (!record) return { error: '无法获取该视频数据' };
        const t = currentTimeSeconds ?? 0;
        let contextText = getContextAtTime(record.segments, t, DEFAULT_WINDOW_SECONDS);
        contextText = correctTranscriptionErrors(contextText);
        const preview = contextText.length > 1500 ? contextText.slice(0, 1500) + '…' : contextText;
        return {
          source: record.source || 'processor',
          segmentCount: record.segments ? record.segments.length : 0,
          title: record.title || '',
          contextPreview: preview,
          crawling: crawlingBvids.has(bvid),
        };
      } catch (e) {
        return { error: e.message || String(e) };
      }
    })().then(sendResponse);
    return true;
  }

  if (msg.type === 'ASK_AI') {
    const payload = msg.payload || {};
    const { bvid, cid, currentTimeSeconds, question } = payload;
    const platform = payload.platform || 'bilibili';
    const videoId = payload.videoId || (platform === 'bilibili' ? bvid : null);
    if (!bvid || question == null) {
      sendResponse({ error: '缺少 bvid 或问题' });
      return true;
    }
    (async () => {
      try {
        const apiKey = await getStorage('openai_api_key');
        if (!apiKey) {
          return { error: '请先在插件设置中填写 DeepSeek API Key' };
        }
        const processorUrl = await getStorage('video_processor_url');
        if (!processorUrl) {
          return { error: '请先在插件设置中填写「整视频处理服务 URL」（必填）' };
        }
        const baseUrl = (await getStorage('openai_base_url')) || undefined;
        const model = (await getStorage('openai_model')) || 'deepseek-chat';
        const record = await ensureVideoSegments(bvid, cid, platform, videoId);
        let contextText = record
          ? getContextAtTime(record.segments, currentTimeSeconds || 0, DEFAULT_WINDOW_SECONDS)
          : '';
        contextText = correctTranscriptionErrors(contextText);
        const answer = await callAI(contextText, question, apiKey, baseUrl, model);
        return { answer };
      } catch (e) {
        console.error('[视频AI助手] ASK_AI 报错:', e);
        return { error: e.message || String(e) };
      }
    })().then(sendResponse);
    return true;
  }

  if (msg.type === 'IMPORT_SEGMENTS') {
    const { bvid, segments, title } = msg.payload || {};
    if (!bvid || !/^BV[\w]+$/.test(bvid) || !Array.isArray(segments)) {
      sendResponse({ error: '缺少或无效的 bvid / segments' });
      return true;
    }
    (async () => {
      try {
        const page = await getPagelist(bvid);
        const record = {
          bvid,
          cid: page?.cid || null,
          title: title ? String(title) : '',
          segments: segments.map((s) => ({
            from: Number(s.from) || 0,
            to: Number(s.to) || 0,
            content: String(s.content != null ? s.content : s.text || '').trim(),
          })),
          fetchedAt: Date.now(),
          source: 'import',
        };
        await putVideo(record);
        return {};
      } catch (e) {
        return { error: e.message || String(e) };
      }
    })().then(sendResponse);
    return true;
  }

  return false;
});
