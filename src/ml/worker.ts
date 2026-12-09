/// <reference lib="webworker" />
import * as ort from 'onnxruntime-web/webgpu';
import { ALL_FORMATS, BlobSource, CanvasSink, Input } from 'mediabunny';
import { FaceEngine } from './engine';
import type { Detection } from '../core/types';

export interface AnalyzeRequest {
  type: 'analyze';
  file: Blob;
  /** Long side (px) used for detection. Output coordinates are in display pixels. */
  detectSide: number;
  startTime: number;
  embedEvery: number;
  threshold: number;
}

export interface WireDetection {
  x: number; y: number; w: number; h: number; score: number;
  landmarks?: number[];
  embedding?: Float32Array;
}

export interface WireFrame {
  t: number;
  d: number;
  detections: WireDetection[];
  sceneCut: boolean;
}

export type WorkerIn =
  | { type: 'init'; base: string }
  | AnalyzeRequest
  | { type: 'cancel' }
  | { type: 'embedImage'; id: number; image: ImageBitmap };

export type WorkerOut =
  | { type: 'ready'; provider: string }
  | { type: 'frames'; frames: WireFrame[] }
  | { type: 'progress'; t: number; duration: number; speed: number }
  | { type: 'done'; width: number; height: number }
  | { type: 'error'; message: string }
  | { type: 'embedResult'; id: number; faces: WireDetection[] };

let engine: FaceEngine | null = null;
let cancelled = false;
const post = (m: WorkerOut, transfer: Transferable[] = []) => (self as DedicatedWorkerGlobalScope).postMessage(m, transfer);

async function init(base: string) {
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
  ort.env.logLevel = 'error';
  const [y, s] = await Promise.all([
    fetch(`${base}models/yunet.onnx`).then((r) => r.arrayBuffer()),
    fetch(`${base}models/sface.onnx`).then((r) => r.arrayBuffer()),
  ]);
  const providers = 'gpu' in navigator ? ['webgpu', 'wasm'] : ['wasm'];
  engine = await FaceEngine.create({ ort, yunet: y, sface: s, providers });
  post({ type: 'ready', provider: engine.provider });
}

/** 16-bin luma histogram for scene-cut detection. */
function lumaHist(px: Uint8ClampedArray): Float32Array {
  const h = new Float32Array(16);
  let n = 0;
  for (let i = 0; i < px.length; i += 4 * 7) {
    const l = (px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114) | 0;
    h[l >> 4]++;
    n++;
  }
  for (let i = 0; i < 16; i++) h[i] /= n || 1;
  return h;
}

async function analyze(req: AnalyzeRequest) {
  if (!engine) throw new Error('engine not ready');
  cancelled = false;
  const input = new Input({ source: new BlobSource(req.file), formats: ALL_FORMATS });
  const track = await input.getPrimaryVideoTrack();
  if (!track) throw new Error('영상 트랙이 없습니다.');
  const duration = await input.computeDuration();
  const rot = await track.getRotation();
  const sw = await track.getSquarePixelWidth();
  const sh = await track.getSquarePixelHeight();
  const [dispW, dispH] = rot === 90 || rot === 270 ? [sh, sw] : [sw, sh];
  const scale = Math.min(1, req.detectSide / Math.max(dispW, dispH));
  const w = Math.round(dispW * scale);
  const h = Math.round(dispH * scale);
  const sink = new CanvasSink(track, { width: w, height: h, fit: 'fill', poolSize: 2 });

  let prevHist: Float32Array | null = null;
  let batch: WireFrame[] = [];
  let idx = 0;
  const t0 = performance.now();
  let lastPost = 0;
  for await (const wc of sink.canvases(req.startTime)) {
    if (cancelled) break;
    const ctx = (wc.canvas as OffscreenCanvas).getContext('2d', { willReadFrequently: true })!;
    const img = ctx.getImageData(0, 0, w, h);
    const hist = lumaHist(img.data);
    let diff = 0;
    if (prevHist) for (let i = 0; i < 16; i++) diff += Math.abs(hist[i] - prevHist[i]);
    const sceneCut = !prevHist || diff > 0.55;
    prevHist = hist;

    const raw = await engine.detect(img.data, w, h, req.threshold);
    const dets: WireDetection[] = [];
    for (const d of raw) {
      let embedding: Float32Array | undefined;
      if ((idx % req.embedEvery === 0 || sceneCut) && d.landmarks && d.w >= 20) {
        embedding = await engine.embed(img.data, w, h, d.landmarks);
      }
      dets.push(toDisplay(d, scale, embedding));
    }
    batch.push({ t: wc.timestamp, d: wc.duration, detections: dets, sceneCut });
    idx++;
    const now = performance.now();
    if (batch.length >= 30 || now - lastPost > 500) {
      post({ type: 'frames', frames: batch });
      post({ type: 'progress', t: wc.timestamp + wc.duration, duration, speed: idx / ((now - t0) / 1000) });
      batch = [];
      lastPost = now;
    }
  }
  if (batch.length) post({ type: 'frames', frames: batch });
  input.dispose();
  post({ type: 'done', width: dispW, height: dispH });
}

function toDisplay(d: Detection, scale: number, embedding?: Float32Array): WireDetection {
  return {
    x: d.x / scale,
    y: d.y / scale,
    w: d.w / scale,
    h: d.h / scale,
    score: d.score,
    landmarks: d.landmarks?.map((v) => v / scale),
    embedding,
  };
}

async function embedImage(id: number, image: ImageBitmap) {
  if (!engine) throw new Error('engine not ready');
  const scale = Math.min(1, 1280 / Math.max(image.width, image.height));
  const w = Math.round(image.width * scale);
  const h = Math.round(image.height * scale);
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(image, 0, 0, w, h);
  const img = ctx.getImageData(0, 0, w, h);
  const raw = await engine.detect(img.data, w, h, 0.6);
  const faces: WireDetection[] = [];
  for (const d of raw) if (d.landmarks) faces.push(toDisplay(d, scale, await engine.embed(img.data, w, h, d.landmarks)));
  post({ type: 'embedResult', id, faces });
}

self.onmessage = async (e: MessageEvent<WorkerIn>) => {
  const m = e.data;
  try {
    if (m.type === 'init') await init(m.base);
    else if (m.type === 'analyze') await analyze(m);
    else if (m.type === 'cancel') cancelled = true;
    else if (m.type === 'embedImage') await embedImage(m.id, m.image);
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
