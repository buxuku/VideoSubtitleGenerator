import fs from 'fs';
import { config } from 'dotenv';
import { CambClient } from '@camb-ai/sdk';

config();

const apiKey = process.env.CAMB_API_KEY;

let _client;
function getClient() {
  if (!apiKey) throw new Error('CAMB_API_KEY is not set in environment');
  if (!_client) _client = new CambClient({ apiKey });
  return _client;
}

let _srcLangs, _tgtLangs;
async function getLanguages() {
  const c = getClient();
  if (!_srcLangs) _srcLangs = await c.languages.getSourceLanguages();
  if (!_tgtLangs) _tgtLangs = await c.languages.getTargetLanguages();
  return { src: _srcLangs, tgt: _tgtLangs };
}

function findLangId(list, code) {
  if (!code) return null;
  const low = code.toLowerCase();
  const base = low.split(/[-_]/)[0];
  const hit =
    list.find((l) => l.short_name?.toLowerCase() === low) ||
    list.find((l) => l.short_name?.toLowerCase() === base) ||
    list.find((l) => l.short_name?.toLowerCase().startsWith(base)) ||
    list.find((l) => l.language?.toLowerCase() === low) ||
    list.find((l) => l.language?.toLowerCase().startsWith(base));
  return hit?.id ?? null;
}

async function resolveSourceLang(code) {
  const { src } = await getLanguages();
  const id = findLangId(src, code);
  if (id == null) throw new Error(`Camb: source language "${code}" not found`);
  return id;
}

async function resolveTargetLang(code) {
  const { tgt } = await getLanguages();
  const id = findLangId(tgt, code);
  if (id == null) throw new Error(`Camb: target language "${code}" not found`);
  return id;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pollTask(statusFn, taskId, { intervalMs = 2000, timeoutMs = 600000 } = {}) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const res = await statusFn({ task_id: taskId });
    if (res.status === 'SUCCESS') return res.run_id;
    if (res.status === 'ERROR') {
      throw new Error(`Camb task ${taskId} failed: ${JSON.stringify(res.exception_reason || res.message || res)}`);
    }
    await sleep(intervalMs);
  }
  throw new Error(`Camb task ${taskId} timed out`);
}

function secondsToSrtTs(sec) {
  const ms = Math.max(0, Math.round(sec * 1000));
  const hh = String(Math.floor(ms / 3600000)).padStart(2, '0');
  const mm = String(Math.floor((ms % 3600000) / 60000)).padStart(2, '0');
  const ss = String(Math.floor((ms % 60000) / 1000)).padStart(2, '0');
  const mmm = String(ms % 1000).padStart(3, '0');
  return `${hh}:${mm}:${ss},${mmm}`;
}

function transcriptToSrt(segments) {
  return segments
    .map((s, i) => `${i + 1}\n${secondsToSrtTs(s.start)} --> ${secondsToSrtTs(s.end)}\n${(s.text || '').trim()}\n`)
    .join('\n');
}

export async function transcribe(audioPath, opts = {}) {
  const client = getClient();
  const language = await resolveSourceLang(opts.sourceLanguage || 'en');
  const mediaFile = fs.createReadStream(audioPath);
  const { task_id } = await client.transcription.createTranscription({ media_file: mediaFile, language });
  if (!task_id) throw new Error('Camb: createTranscription returned no task_id');
  const run_id = await pollTask(
    (req) => client.transcription.getTranscriptionTaskStatus(req),
    task_id,
    { intervalMs: 3000, timeoutMs: 900000 }
  );
  const result = await client.transcription.getTranscriptionResult({ run_id });
  const segments = result?.transcript || [];
  return transcriptToSrt(segments);
}

export async function translate(text, targetLang, opts = {}) {
  if (!text || !text.trim()) return '';
  try {
    const client = getClient();
    const source_language = await resolveSourceLang(opts.sourceLanguage || 'en');
    const target_language = await resolveTargetLang(targetLang);
    const created = await client.translation.createTranslation({
      texts: [text],
      source_language,
      target_language,
    });
    const task_id = created?.task_id;
    if (!task_id) {
      // Some API versions may respond with texts inline; fall back defensively.
      const inline = created?.texts?.[0] || created?.data?.texts?.[0];
      if (inline) return inline;
      throw new Error(`Camb: createTranslation missing task_id (got ${JSON.stringify(created)})`);
    }
    const run_id = await pollTask(
      (req) => client.translation.getTranslationTaskStatus(req),
      task_id,
      { intervalMs: 1500, timeoutMs: 120000 }
    );
    const result = await client.translation.getTranslationResult({ run_id });
    return result?.texts?.[0] || '';
  } catch (err) {
    console.error('Camb translate error:', err?.message || err);
    return 'error';
  }
}

export default { transcribe, translate };
