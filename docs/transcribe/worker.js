// Runs Whisper in the visitor's browser. Audio never leaves their device.
import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.min.js';

env.allowLocalModels = false;

const MODELS = {
  tiny: 'onnx-community/whisper-tiny',
  base: 'onnx-community/whisper-base',
  small: 'onnx-community/whisper-small',
};

const SR = 16000;
const BLOCK_S = 60; // feed the model one minute at a time so progress and text arrive steadily

let asr = null;
let loadedKey = '';
let usedDevice = 'wasm';

function post(type, extra) {
  self.postMessage({ type, ...extra });
}

async function load(model, wantGpu) {
  const key = `${model}|${wantGpu}`;
  if (asr && loadedKey === key) return;
  if (asr) {
    await asr.dispose?.();
    asr = null;
  }
  const files = new Map();
  const progress_callback = (p) => {
    if (p.status === 'progress' && p.total) {
      files.set(p.file, { loaded: p.loaded, total: p.total });
      let loaded = 0;
      let total = 0;
      for (const f of files.values()) {
        loaded += f.loaded;
        total += f.total;
      }
      post('download', { loaded, total });
    }
  };
  // Only ask for the graphics card when the browser can really give us one.
  // If it still fails, the page restarts this worker on the processor.
  let gpu = false;
  if (wantGpu && self.navigator?.gpu) {
    try {
      gpu = !!(await navigator.gpu.requestAdapter());
    } catch {}
  }
  const opts = gpu
    ? { device: 'webgpu', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' } }
    : { device: 'wasm', dtype: 'q8' };
  asr = await pipeline('automatic-speech-recognition', MODELS[model], { ...opts, progress_callback });
  usedDevice = opts.device;
  loadedKey = key;
}

// Cut near each minute mark at the quietest moment, so a block rarely splits a word.
function blocks(audio) {
  const out = [];
  const win = Math.round(SR * 0.1);
  let start = 0;
  while (start < audio.length) {
    let end = start + BLOCK_S * SR;
    if (end >= audio.length - 5 * SR) {
      out.push([start, audio.length]);
      break;
    }
    let best = end;
    let bestE = Infinity;
    for (let s = end - 4 * SR; s + win <= end; s += win) {
      let e = 0;
      for (let i = s; i < s + win; i++) e += audio[i] * audio[i];
      if (e < bestE) {
        bestE = e;
        best = s + (win >> 1);
      }
    }
    out.push([start, best]);
    start = best;
  }
  return out;
}

async function run({ id, audio, language, task }) {
  const parts = blocks(audio);
  const segments = [];
  const t0 = performance.now();
  for (let i = 0; i < parts.length; i++) {
    const [a, b] = parts[i];
    const offset = a / SR;
    const blockEnd = b / SR;
    const res = await asr(audio.subarray(a, b), {
      chunk_length_s: 30,
      stride_length_s: 5,
      return_timestamps: true,
      language: language || null,
      task,
    });
    const fresh = [];
    for (const c of res.chunks || [{ text: res.text, timestamp: [0, blockEnd - offset] }]) {
      const text = (c.text || '').trim();
      if (!text) continue;
      const s = Math.min(offset + (c.timestamp?.[0] ?? 0), blockEnd);
      const e = Math.min(c.timestamp?.[1] != null ? offset + c.timestamp[1] : blockEnd, blockEnd);
      fresh.push({ start: s, end: Math.max(e, s), text });
    }
    segments.push(...fresh);
    post('progress', {
      id,
      done: blockEnd,
      total: audio.length / SR,
      elapsed: (performance.now() - t0) / 1000,
      segments: fresh,
    });
  }
  post('done', { id, segments, device: usedDevice });
}

self.onmessage = async ({ data }) => {
  if (data.type !== 'run') return;
  try {
    post('stage', { id: data.id, stage: 'loading' });
    await load(data.model, data.gpu);
    post('stage', { id: data.id, stage: 'transcribing', device: usedDevice });
    await run(data);
  } catch (e) {
    post('error', { id: data.id, message: String(e?.message || e), gpu: usedDevice === 'webgpu' || !!data.gpu });
  }
};
