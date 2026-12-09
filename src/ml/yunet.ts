import type { Detection } from '../core/types';

/** YuNet input must be a multiple of 32 on each side. */
export function paddedSize(w: number, h: number): [number, number] {
  return [Math.ceil(w / 32) * 32, Math.ceil(h / 32) * 32];
}

/**
 * RGBA pixels -> planar BGR float32 (0..255), zero padded to (pw, ph). YuNet expects BGR without normalisation.
 */
export function toYunetTensor(rgba: Uint8ClampedArray, w: number, h: number, pw: number, ph: number): Float32Array {
  const plane = pw * ph;
  const out = new Float32Array(3 * plane);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const o = y * pw + x;
      out[o] = rgba[i + 2];
      out[plane + o] = rgba[i + 1];
      out[2 * plane + o] = rgba[i];
    }
  }
  return out;
}

export type YunetOutputs = Record<string, { data: Float32Array | ArrayLike<number> }>;

/** Decode YuNet's per-stride heads (same as OpenCV's FaceDetectorYN). Coordinates are in input pixels. */
export function decodeYunet(out: YunetOutputs, pw: number, ph: number, scoreThreshold: number): Detection[] {
  const dets: Detection[] = [];
  for (const stride of [8, 16, 32]) {
    const cols = pw / stride;
    const rows = ph / stride;
    const cls = out[`cls_${stride}`].data;
    const obj = out[`obj_${stride}`].data;
    const bbox = out[`bbox_${stride}`].data;
    const kps = out[`kps_${stride}`].data;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const idx = r * cols + c;
        const cs = Math.min(1, Math.max(0, cls[idx]));
        const os = Math.min(1, Math.max(0, obj[idx]));
        const score = Math.sqrt(cs * os);
        if (score < scoreThreshold) continue;
        const cx = (c + bbox[idx * 4]) * stride;
        const cy = (r + bbox[idx * 4 + 1]) * stride;
        const w = Math.exp(bbox[idx * 4 + 2]) * stride;
        const h = Math.exp(bbox[idx * 4 + 3]) * stride;
        const lm: number[] = [];
        for (let k = 0; k < 5; k++) {
          lm.push((kps[idx * 10 + 2 * k] + c) * stride, (kps[idx * 10 + 2 * k + 1] + r) * stride);
        }
        dets.push({ x: cx - w / 2, y: cy - h / 2, w, h, score, landmarks: lm });
      }
    }
  }
  return dets;
}

function iou(a: Detection, b: Detection): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  return inter / (a.w * a.h + b.w * b.h - inter || 1);
}

export function nms(dets: Detection[], thr = 0.3): Detection[] {
  const s = [...dets].sort((a, b) => b.score - a.score);
  const keep: Detection[] = [];
  for (const d of s) if (keep.every((k) => iou(k, d) < thr)) keep.push(d);
  return keep;
}

/** Map detections from a scaled/offset tile back to source coordinates. */
export function remap(d: Detection, scale: number, ox: number, oy: number): Detection {
  return {
    ...d,
    x: d.x / scale + ox,
    y: d.y / scale + oy,
    w: d.w / scale,
    h: d.h / scale,
    landmarks: d.landmarks?.map((v, i) => v / scale + (i % 2 ? oy : ox)),
  };
}
