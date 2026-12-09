import type { Box } from './types';

export function area(b: Box): number {
  return Math.max(0, b.w) * Math.max(0, b.h);
}

export function iou(a: Box, b: Box): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const u = area(a) + area(b) - inter;
  return u <= 0 ? 0 : inter / u;
}

export function center(b: Box): [number, number] {
  return [b.x + b.w / 2, b.y + b.h / 2];
}

/** Scale a box about its centre. */
export function expand(b: Box, factor: number): Box {
  const [cx, cy] = center(b);
  const w = b.w * factor;
  const h = b.h * factor;
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

export function union(a: Box, b: Box): Box {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

export function lerpBox(a: Box, b: Box, t: number): Box {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    w: a.w + (b.w - a.w) * t,
    h: a.h + (b.h - a.h) * t,
  };
}

export function clampBox(b: Box, width: number, height: number): Box {
  const x = Math.max(0, b.x);
  const y = Math.max(0, b.y);
  return { x, y, w: Math.max(0, Math.min(width, b.x + b.w) - x), h: Math.max(0, Math.min(height, b.y + b.h) - y) };
}

/** Normalised centre distance relative to the larger box size. */
export function centerDistance(a: Box, b: Box): number {
  const [ax, ay] = center(a);
  const [bx, by] = center(b);
  const s = Math.max(a.w, a.h, b.w, b.h, 1);
  return Math.hypot(ax - bx, ay - by) / s;
}

export function cosine(a: Float32Array, b: Float32Array): number {
  let d = 0;
  for (let i = 0; i < a.length; i++) d += a[i] * b[i];
  return d;
}

export function normalize(v: Float32Array): Float32Array {
  let n = 0;
  for (let i = 0; i < v.length; i++) n += v[i] * v[i];
  n = Math.sqrt(n) || 1;
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] / n;
  return out;
}

export function meanEmbedding(list: Float32Array[]): Float32Array | null {
  if (!list.length) return null;
  const out = new Float32Array(list[0].length);
  for (const v of list) for (let i = 0; i < v.length; i++) out[i] += v[i];
  return normalize(out);
}
