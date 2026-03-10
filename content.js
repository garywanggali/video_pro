/**
 * 视频 AI 助手 - Content Script
 * 支持 B 站 + YouTube：获取当前播放时间、视频 ID，展示「问 AI」面板并发送问答请求
 */
(function () {
  'use strict';

  const STATE = {
    platform: null,
    videoId: null,
    bvid: null,
    cid: null,
    panelOpen: false,
    currentTime: 0,
    videoEl: null,
    container: null,
  };

  function detectPlatform() {
    const host = location.host;
    if (host.includes('bilibili.com')) return 'bilibili';
    if (host.includes('youtube.com')) return 'youtube';
    return 'unknown';
  }

  function getBvid() {
    const m = location.pathname.match(/\/video\/(BV[\w]+)/);
    return m ? m[1] : null;
  }

  function getYoutubeId() {
    try {
      const url = new URL(location.href);
      return url.searchParams.get('v');
    } catch (_) {
      return null;
    }
  }

  function findVideoElement() {
    return (
      document.querySelector('.bilibili-player-video video') ||
      document.querySelector('#bilibiliPlayer video') ||
      document.querySelector('video')
    );
  }

  function createUI() {
    if (STATE.container) return STATE.container;

    const wrap = document.createElement('div');
    wrap.id = 'video-ai-helper-root';
    wrap.innerHTML = `
      <button type="button" id="video-ai-helper-btn" title="在此时间点问 AI">问 AI</button>
      <div id="video-ai-helper-panel" class="video-ai-helper-panel hidden">
        <div class="video-ai-helper-header">
          <span class="video-ai-helper-time"></span>
          <span class="video-ai-helper-crawl-status" title="当前视频爬取状态"></span>
          <button type="button" class="video-ai-helper-retry-crawl" style="display:none">重新爬取</button>
          <button type="button" class="video-ai-helper-close">×</button>
        </div>
        <div class="video-ai-helper-body">
          <textarea placeholder="输入你不懂的内容或问题..." rows="3"></textarea>
          <div class="video-ai-helper-actions">
            <button type="button" class="video-ai-helper-submit">提问</button>
            <button type="button" class="video-ai-helper-context" title="查看当前时间点会发给 AI 的上下文">查看本次上下文</button>
          </div>
          <div class="video-ai-helper-answer"></div>
        </div>
      </div>
    `;
    document.body.appendChild(wrap);
    STATE.container = wrap;

    const btn = wrap.querySelector('#video-ai-helper-btn');
    const panel = wrap.querySelector('#video-ai-helper-panel');
    const closeBtn = wrap.querySelector('.video-ai-helper-close');
    const timeEl = wrap.querySelector('.video-ai-helper-time');
    const crawlStatusEl = wrap.querySelector('.video-ai-helper-crawl-status');
    const retryCrawlBtn = wrap.querySelector('.video-ai-helper-retry-crawl');
    const textarea = wrap.querySelector('textarea');
    const submitBtn = wrap.querySelector('.video-ai-helper-submit');
    const contextBtn = wrap.querySelector('.video-ai-helper-context');
    const answerEl = wrap.querySelector('.video-ai-helper-answer');

    function updateTime() {
      const t = STATE.currentTime;
      const m = Math.floor(t / 60);
      const s = Math.floor(t % 60);
      timeEl.textContent = `当前: ${m}:${String(s).padStart(2, '0')}`;
    }

    function openPanel() {
      STATE.panelOpen = true;
      panel.classList.remove('hidden');
      updateTime();
      updateCrawlStatus();
    }

    function setCrawlStatus(text, done) {
      if (!crawlStatusEl) return;
      crawlStatusEl.textContent = text;
      crawlStatusEl.className = 'video-ai-helper-crawl-status ' + (done ? 'done' : 'crawling');
      if (retryCrawlBtn) {
        const showRetry =
          done &&
          (text === '未爬取' || text.startsWith('爬取完成（0'));
        retryCrawlBtn.style.display = showRetry ? 'inline-block' : 'none';
      }
    }

    async function updateCrawlStatus() {
      if (!STATE.bvid) {
        setCrawlStatus('', true);
        return;
      }
      try {
        const res = await chrome.runtime.sendMessage({
          type: 'GET_CACHE_INFO',
          payload: {
            bvid: STATE.bvid,
            cid: STATE.cid,
            currentTimeSeconds: STATE.currentTime,
            platform: STATE.platform,
            videoId: STATE.videoId,
          },
        });
        if (res && res.error) {
          setCrawlStatus('', true);
          return;
        }
        if (res.crawling) {
          setCrawlStatus('爬取中…', false);
          return;
        }
        const n = res.segmentCount ?? 0;
        setCrawlStatus(n > 0 ? `已就绪（共 ${n} 条）` : '未爬取', true);
      } catch (_) {
        setCrawlStatus('', true);
      }
    }

    function closePanel() {
      STATE.panelOpen = false;
      panel.classList.add('hidden');
    }

    btn.addEventListener('click', () => {
      STATE.currentTime = STATE.videoEl ? STATE.videoEl.currentTime : 0;
      if (STATE.panelOpen) closePanel();
      else openPanel();
    });
    closeBtn.addEventListener('click', closePanel);

    retryCrawlBtn.addEventListener('click', () => {
      if (!STATE.bvid) return;
      setCrawlStatus('爬取中…', false);
      chrome.runtime.sendMessage({
        type: 'START_CRAWL',
        payload: {
          bvid: STATE.bvid,
          platform: STATE.platform,
          videoId: STATE.videoId,
        },
      }).catch(() => {});
    });

    submitBtn.addEventListener('click', async () => {
      const question = textarea.value.trim();
      if (!question) return;
      answerEl.textContent = '正在思考…';
      answerEl.classList.add('loading');
      const timeoutMs = 90000;
      let done = false;
      const timeoutId = setTimeout(() => {
        if (done) return;
        done = true;
        answerEl.classList.remove('loading');
        answerEl.textContent =
          '请求超时（约 90 秒）。\n\n查看报错：打开 chrome://extensions/ → 找到「视频AI助手」→ 点击「Service Worker」→ 在 Console 里看红色报错。';
      }, timeoutMs);
      try {
        const res = await chrome.runtime.sendMessage({
          type: 'ASK_AI',
          payload: {
            bvid: STATE.bvid,
            cid: STATE.cid,
            currentTimeSeconds: STATE.currentTime,
            question,
            platform: STATE.platform,
            videoId: STATE.videoId,
          },
        });
        if (done) return;
        done = true;
        clearTimeout(timeoutId);
        if (res && res.error) {
          answerEl.textContent = '错误: ' + res.error;
        } else {
          answerEl.textContent = res?.answer ?? '未获取到回复';
        }
      } catch (e) {
        if (done) return;
        done = true;
        clearTimeout(timeoutId);
        const msg = e && (e.message || String(e));
        if (msg && msg.includes('Extension context invalidated')) {
          answerEl.textContent = '插件已重新加载或更新，请刷新本页面（F5）后再试。';
        } else {
          answerEl.textContent = '请求失败: ' + msg;
        }
      }
      answerEl.classList.remove('loading');
    });

    contextBtn.addEventListener('click', async () => {
      answerEl.textContent = '正在获取…';
      answerEl.classList.add('loading');
      try {
        const res = await chrome.runtime.sendMessage({
          type: 'GET_CACHE_INFO',
          payload: {
            bvid: STATE.bvid,
            cid: STATE.cid,
            currentTimeSeconds: STATE.videoEl ? STATE.videoEl.currentTime : STATE.currentTime,
            platform: STATE.platform,
            videoId: STATE.videoId,
          },
        });
        if (res && res.error) {
          answerEl.textContent = '错误: ' + res.error;
        } else {
          const s = res.source || '未知';
          const n = res.segmentCount ?? 0;
          const preview = (res.contextPreview || '').trim() || '(当前时间点附近无内容)';
          const title = res.title ? `《${res.title}》\n\n` : '';
          answerEl.textContent =
            title + `来源: ${s}，共 ${n} 条。\n当前时间点附近发给 AI 的上下文：\n\n${preview}`;
          if (n === 0) {
            answerEl.textContent +=
              '\n\n👉 该视频尚未爬取完成。打开视频页时会自动开始爬取，请确保整视频处理服务已启动（crawler），并在扩展设置中填写服务 URL。爬取完成后刷新本页再试。';
          }
        }
      } catch (e) {
        answerEl.textContent = '请求失败: ' + (e.message || String(e));
      }
      answerEl.classList.remove('loading');
    });

    chrome.runtime.onMessage.addListener((msg) => {
      if (msg.type === 'CRAWL_DONE' && msg.bvid === STATE.bvid && crawlStatusEl) {
        if (msg.segmentCount > 0) {
          setCrawlStatus(`已就绪（共 ${msg.segmentCount} 条）`, true);
        } else {
          setCrawlStatus('爬取完成（0 条）', true);
        }
      }
    });

    return wrap;
  }

  function attachVideo() {
    STATE.videoEl = findVideoElement();
    if (!STATE.videoEl) return;
    STATE.videoEl.addEventListener('timeupdate', () => {
      STATE.currentTime = STATE.videoEl.currentTime;
    });
    STATE.videoEl.addEventListener('pause', () => {
      STATE.currentTime = STATE.videoEl.currentTime;
    });
  }

  async function ensureVideoIds() {
    STATE.platform = detectPlatform();
    if (STATE.platform === 'bilibili') {
      const bvid = getBvid();
      STATE.videoId = bvid;
      STATE.bvid = bvid;
      if (!STATE.bvid) return;
      try {
        const res = await chrome.runtime.sendMessage({
          type: 'GET_VIDEO_INFO',
          payload: { bvid: STATE.bvid },
        });
        if (res && res.cid) STATE.cid = res.cid;
      } catch (_) {}
      if (!STATE.cid) {
        try {
          const r = await fetch(
            `https://api.bilibili.com/x/player/pagelist?bvid=${encodeURIComponent(STATE.bvid)}`
          );
          const data = await r.json();
          if (data.code === 0 && data.data && data.data[0]) {
            STATE.cid = data.data[0].cid;
          }
        } catch (_) {}
      }
    } else if (STATE.platform === 'youtube') {
      const vid = getYoutubeId();
      STATE.videoId = vid;
      STATE.bvid = vid ? 'yt_' + vid : null;
    }
  }

  function init() {
    createUI();
    let tries = 0;
    const t = setInterval(() => {
      attachVideo();
      if (STATE.videoEl || ++tries > 50) clearInterval(t);
    }, 500);
    ensureVideoIds().then(() => {
      if (STATE.bvid) {
        chrome.runtime.sendMessage({
          type: 'START_CRAWL',
          payload: {
            bvid: STATE.bvid,
            platform: STATE.platform,
            videoId: STATE.videoId,
          },
        }).catch(() => {});
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
