#!/usr/bin/env node
/**
 * 单次爬取：命令行指定 BV 号，下载音频并用 Whisper 转写，输出 segments JSON 到 stdout
 * 用法：OPENAI_API_KEY=sk-xxx node crawl-one.js BV1xx411c7mD
 */

import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import OpenAI from 'openai';

const execFileAsync = promisify(execFile);

async function downloadAudio(bvid) {
  const url = `https://www.bilibili.com/video/${bvid}`;
  const outDir = path.join(process.cwd(), 'tmp');
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, `${bvid}.wav`);
  if (fs.existsSync(outPath)) return outPath;
  await execFileAsync('yt-dlp', [
    '-x', '--audio-format', 'wav', '--audio-quality', '0',
    '-o', outPath, '--no-check-certificate', url,
  ], { maxBuffer: 10 * 1024 * 1024 });
  return outPath;
}

async function transcribe(filePath) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('请设置 OPENAI_API_KEY');
  const openai = new OpenAI({ apiKey });
  const stream = fs.createReadStream(filePath);
  const resp = await openai.audio.transcriptions.create({
    file: stream,
    model: 'whisper-1',
    response_format: 'verbose_json',
    timestamp_granularities: ['segment'],
  });
  return (resp.segments || []).map((s) => ({
    from: s.start,
    to: s.end,
    content: (s.text || '').trim(),
  })).filter((s) => s.content);
}

async function main() {
  const bvid = process.argv[2];
  if (!bvid || !/^BV[\w]+$/.test(bvid)) {
    console.error('用法: OPENAI_API_KEY=sk-xxx node crawl-one.js <BV号>');
    process.exit(1);
  }
  const audioPath = await downloadAudio(bvid);
  const segments = await transcribe(audioPath);
  console.log(JSON.stringify({ bvid, segments }, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
