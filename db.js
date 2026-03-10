/**
 * IndexedDB：按视频 bvid 存储「时间戳 -> 内容」索引
 * 结构：{ bvid, cid, title?, segments: [{ from, to, content }], summarySegments?, fetchedAt }
 */
const DB_NAME = 'VideoAIHelper';
const DB_VERSION = 1;
const STORE_VIDEOS = 'videos';

function openDB() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, DB_VERSION);
    r.onerror = () => reject(r.error);
    r.onsuccess = () => resolve(r.result);
    r.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE_VIDEOS)) {
        db.createObjectStore(STORE_VIDEOS, { keyPath: 'bvid' });
      }
    };
  });
}

async function clearAllVideos() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE_VIDEOS, 'readwrite');
    const req = t.objectStore(STORE_VIDEOS).clear();
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function getVideo(bvid) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE_VIDEOS, 'readonly');
    const req = t.objectStore(STORE_VIDEOS).get(bvid);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(req.error);
  });
}

async function putVideo(record) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE_VIDEOS, 'readwrite');
    const req = t.objectStore(STORE_VIDEOS).put(record);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

/**
 * 根据当前时间（秒）取该时间点附近的字幕上下文
 */
function getContextAtTime(segments, currentTimeSeconds, windowSeconds = 120) {
  if (!segments || !segments.length) return '';
  const start = Math.max(0, currentTimeSeconds - windowSeconds);
  const end = currentTimeSeconds + windowSeconds;
  const parts = [];
  for (const seg of segments) {
    if (seg.to < start || seg.from > end) continue;
    const t = Math.floor(seg.from / 60) + ':' + String(Math.floor(seg.from % 60)).padStart(2, '0');
    parts.push(`[${t}] ${seg.content}`);
  }
  return parts.join('\n');
}
