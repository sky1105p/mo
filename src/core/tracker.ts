import { centerDistance, cosine, iou, meanEmbedding } from './geometry';
import type { Box, Detection, FrameInfo, Track } from './types';

export interface TrackerOptions {
  /** Frames a track may go unmatched before it is closed. */
  maxGap: number;
  /** Below this cosine similarity two embeddings are never joined into one track. */
  minEmbeddingSim: number;
}

const DEFAULTS: TrackerOptions = { maxGap: 45, minEmbeddingSim: 0.15 };

interface Active {
  track: Track;
  last: Detection;
  lastFrame: number;
  vx: number;
  vy: number;
  lastEmb: Float32Array | null;
}

function predict(a: Active, frame: number): Box {
  const dt = frame - a.lastFrame;
  return { x: a.last.x + a.vx * dt, y: a.last.y + a.vy * dt, w: a.last.w, h: a.last.h };
}

function matchScore(a: Active, det: Detection, frame: number): number {
  const p = predict(a, frame);
  const gap = frame - a.lastFrame;
  const ratio = det.w / Math.max(1, p.w);
  if (ratio < 0.5 || ratio > 2) return -1;
  const ov = iou(p, det);
  const cd = centerDistance(p, det);
  const allowed = 0.6 + 0.04 * Math.min(gap, 30);
  if (ov < 0.1 && cd > allowed) return -1;
  let s = ov + (1 - Math.min(1, cd / allowed)) * 0.5;
  if (det.embedding && a.lastEmb) {
    const sim = cosine(det.embedding, a.lastEmb);
    if (sim < DEFAULTS.minEmbeddingSim && gap > 2) return -1;
    s += sim * 0.5;
  }
  return s;
}

/**
 * Offline greedy tracker. Links detections frame-to-frame using motion-predicted IoU,
 * centre distance and (when present) identity embeddings. Tracks never cross scene cuts.
 */
export function buildTracks(frames: FrameInfo[], opts: Partial<TrackerOptions> = {}): Track[] {
  const o = { ...DEFAULTS, ...opts };
  const tracks: Track[] = [];
  let active: Active[] = [];
  let nextId = 1;

  for (let f = 0; f < frames.length; f++) {
    const fr = frames[f];
    if (fr.sceneCut) active = [];
    active = active.filter((a) => f - a.lastFrame <= o.maxGap);

    const pairs: [number, number, number][] = [];
    for (let ai = 0; ai < active.length; ai++) {
      for (let di = 0; di < fr.detections.length; di++) {
        const s = matchScore(active[ai], fr.detections[di], f);
        if (s > 0) pairs.push([s, ai, di]);
      }
    }
    pairs.sort((a, b) => b[0] - a[0]);
    const usedA = new Set<number>();
    const usedD = new Set<number>();
    for (const [, ai, di] of pairs) {
      if (usedA.has(ai) || usedD.has(di)) continue;
      usedA.add(ai);
      usedD.add(di);
      const a = active[ai];
      const det = fr.detections[di];
      const dt = f - a.lastFrame;
      const nvx = (det.x - a.last.x) / dt;
      const nvy = (det.y - a.last.y) / dt;
      a.vx = a.vx * 0.5 + nvx * 0.5;
      a.vy = a.vy * 0.5 + nvy * 0.5;
      a.last = det;
      a.lastFrame = f;
      if (det.embedding) a.lastEmb = det.embedding;
      a.track.boxes.set(f, det);
      a.track.end = f;
    }
    fr.detections.forEach((det, di) => {
      if (usedD.has(di)) return;
      const track: Track = {
        id: nextId++,
        boxes: new Map([[f, det]]),
        start: f,
        end: f,
        embedding: null,
        personId: -1,
      };
      tracks.push(track);
      active.push({ track, last: det, lastFrame: f, vx: 0, vy: 0, lastEmb: det.embedding ?? null });
    });
  }

  for (const t of tracks) {
    const embs: Float32Array[] = [];
    for (const d of t.boxes.values()) if (d.embedding) embs.push(d.embedding);
    t.embedding = meanEmbedding(embs);
  }
  return tracks;
}
