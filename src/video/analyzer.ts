import type { FrameInfo } from '../core/types';
import type { WireFrame, WorkerIn, WorkerOut } from '../ml/worker';

export type DetectPreset = 'fast' | 'balanced' | 'precise';
export const DETECT_SIDE: Record<DetectPreset, number> = { fast: 640, balanced: 960, precise: 1440 };

export interface AnalyzeProgress {
  t: number;
  duration: number;
  speed: number;
}

/** Owns the ML worker. One instance per app. */
export class Analyzer {
  private worker: Worker;
  private ready: Promise<string>;
  private listeners = new Set<(m: WorkerOut) => void>();
  private nextId = 1;

  constructor() {
    this.worker = new Worker(new URL('../ml/worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<WorkerOut>) => this.listeners.forEach((l) => l(e.data));
    this.ready = new Promise((res, rej) => {
      const l = (m: WorkerOut) => {
        if (m.type === 'ready') { this.listeners.delete(l); res(m.provider); }
        if (m.type === 'error') { this.listeners.delete(l); rej(new Error(m.message)); }
      };
      this.listeners.add(l);
    });
    this.send({ type: 'init', base: new URL(import.meta.env.BASE_URL, location.href).href });
  }

  whenReady() {
    return this.ready;
  }

  private send(m: WorkerIn, transfer: Transferable[] = []) {
    this.worker.postMessage(m, transfer);
  }

  cancel() {
    this.send({ type: 'cancel' });
  }

  /** Analyse from `startTime`, streaming frames to `onFrames`. Resolves with display size. */
  async analyze(
    file: Blob,
    preset: DetectPreset,
    startTime: number,
    onFrames: (f: FrameInfo[]) => void,
    onProgress: (p: AnalyzeProgress) => void,
  ): Promise<{ width: number; height: number }> {
    await this.ready;
    return new Promise((res, rej) => {
      const l = (m: WorkerOut) => {
        if (m.type === 'frames') onFrames(m.frames.map(fromWire));
        else if (m.type === 'progress') onProgress(m);
        else if (m.type === 'done') { this.listeners.delete(l); res({ width: m.width, height: m.height }); }
        else if (m.type === 'error') { this.listeners.delete(l); rej(new Error(m.message)); }
      };
      this.listeners.add(l);
      this.send({ type: 'analyze', file, detectSide: DETECT_SIDE[preset], startTime, embedEvery: 3, threshold: 0.5 });
    });
  }

  /** Detect + embed faces in a still image (reference photo). */
  async embedImage(image: ImageBitmap) {
    await this.ready;
    const id = this.nextId++;
    return new Promise<{ box: { x: number; y: number; w: number; h: number }; embedding: Float32Array }[]>((res, rej) => {
      const l = (m: WorkerOut) => {
        if (m.type === 'embedResult' && m.id === id) {
          this.listeners.delete(l);
          res(m.faces.filter((f) => f.embedding).map((f) => ({ box: { x: f.x, y: f.y, w: f.w, h: f.h }, embedding: f.embedding! })));
        } else if (m.type === 'error') { this.listeners.delete(l); rej(new Error(m.message)); }
      };
      this.listeners.add(l);
      this.send({ type: 'embedImage', id, image }, [image]);
    });
  }
}

function fromWire(w: WireFrame): FrameInfo {
  return { t: w.t, d: w.d, sceneCut: w.sceneCut, detections: w.detections };
}
