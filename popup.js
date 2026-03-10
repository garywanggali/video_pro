document.getElementById('save').addEventListener('click', async () => {
  const apiKey = document.getElementById('apiKey').value.trim();
  const baseUrl = document.getElementById('baseUrl').value.trim();
  const model = document.getElementById('model').value.trim();
  const processorUrl = document.getElementById('processorUrl').value.trim();
  await chrome.storage.sync.set({
    openai_api_key: apiKey || undefined,
    openai_base_url: baseUrl || undefined,
    openai_model: model || undefined,
    video_processor_url: processorUrl || undefined,
  });
  document.getElementById('status').textContent = '已保存';
  setTimeout(() => { document.getElementById('status').textContent = ''; }, 2000);
});

chrome.storage.sync.get(['openai_api_key', 'openai_base_url', 'openai_model', 'video_processor_url'], (o) => {
  if (o.openai_api_key) document.getElementById('apiKey').value = o.openai_api_key;
  if (o.openai_base_url) document.getElementById('baseUrl').value = o.openai_base_url;
  if (o.openai_model) document.getElementById('model').value = o.openai_model;
  if (o.video_processor_url) document.getElementById('processorUrl').value = o.video_processor_url;
});

document.getElementById('clearCache').addEventListener('click', async () => {
  try {
    const res = await chrome.runtime.sendMessage({ type: 'CLEAR_CACHE' });
    document.getElementById('status').textContent = res && res.ok ? '已清除' : '清除失败';
    document.getElementById('status').className = 'status';
  } catch (e) {
    document.getElementById('status').textContent = '清除失败';
    document.getElementById('status').className = 'status err';
  }
  setTimeout(() => { document.getElementById('status').textContent = ''; }, 2000);
});

document.getElementById('importBtn').addEventListener('click', async () => {
  const el = document.getElementById('importJson');
  const statusEl = document.getElementById('importStatus');
  const raw = el.value.trim();
  if (!raw) {
    statusEl.textContent = '请粘贴 JSON';
    statusEl.className = 'status err';
    return;
  }
  try {
    const data = JSON.parse(raw);
    const bvid = data.bvid && String(data.bvid).trim();
    if (!bvid || !/^BV[\w]+$/.test(bvid)) {
      statusEl.textContent = 'JSON 中需包含有效的 bvid（如 BV1xx411c7mD）';
      statusEl.className = 'status err';
      return;
    }
    const segments = Array.isArray(data.segments) ? data.segments.map((s) => ({
      from: Number(s.from) || 0,
      to: Number(s.to) || 0,
      content: String(s.content != null ? s.content : s.text || '').trim(),
    })) : [];
    const res = await chrome.runtime.sendMessage({
      type: 'IMPORT_SEGMENTS',
      payload: { bvid, segments, title: data.title ? String(data.title) : '' },
    });
    if (res && res.error) {
      statusEl.textContent = res.error;
      statusEl.className = 'status err';
      return;
    }
    statusEl.textContent = `已导入 ${bvid}，共 ${segments.length} 条`;
    statusEl.className = 'status';
    el.value = '';
    setTimeout(() => { statusEl.textContent = ''; }, 3000);
  } catch (e) {
    statusEl.textContent = 'JSON 格式错误: ' + (e.message || String(e));
    statusEl.className = 'status err';
  }
});
