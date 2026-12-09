import { expand, lerpBox, union } from './geometry';
import type { Box, FrameInfo, ManualTrack, SafetyOptions, Track } from './types';

export interface RegionFrame {
  box: Box;
  synthetic: boolean;
}

/** Index of shot boundaries so that memory never spills into a different shot. */
export function shotBounds(frames: FrameInfo[]): { start: Int32Array; end: Int32Array } {
  const n = frames.length;
  const start = new Int32Array(n);
  const end = new Int32Array(n);
  let s = 0;
  for (let i = 0; i < n; i++) {
    if (frames[i].sceneCut) s = i;
    start[i] = s;
  }
  let e = n - 1;
  for (let i = n - 1; i >= 0; i--) {
    end[i] = e;
    if (frames[i].sceneCut) e = i - 1;
  }
  return { start, end };
}

/**
 * Turn a track's sparse sightings into a dense, safe per-frame mask:
 *  - interpolate gaps up to `maxGap`
 *  - hold (and slowly grow) for `memoryFrames` before the first and after the last sighting
 *  - smooth for visual quality, but always keep the union with the raw box (never shrink coverage)
 *  - pad by `padding`
 */
export function trackRegions(
  track: Track,
  bounds: { start: Int32Array; end: Int32Array },
  opt: SafetyOptions,
): Map<number, RegionFrame> {
  const raw = new Map<number, RegionFrame>();
  const seen = [...track.boxes.keys()].sort((a, b) => a - b);
  const n = bounds.start.length;

  const hold = (from: number, dir: 1 | -1, box: Box) => {
    const limit = dir > 0 ? bounds.end[from] : bounds.start[from];
    for (let k = 1; k <= opt.memoryFrames; k++) {
      const f = from + dir * k;
      if (f < 0 || f >= n || (dir > 0 ? f > limit : f < limit)) break;
      if (raw.has(f) && !raw.get(f)!.synthetic) break;
      const grown = expand(box, 1 + 0.04 * k);
      const prev = raw.get(f);
      raw.set(f, { box: prev ? union(prev.box, grown) : grown, synthetic: true });
    }
  };

  for (let i = 0; i < seen.length; i++) {
    const f = seen[i];
    raw.set(f, { box: track.boxes.get(f)!, synthetic: false });
  }
  for (let i = 0; i < seen.length; i++) {
    const f = seen[i];
    const b = track.boxes.get(f)!;
    if (i === 0) hold(f, -1, b);
    if (i === seen.length - 1) {
      hold(f, 1, b);
      continue;
    }
    const g = seen[i + 1];
    const nb = track.boxes.get(g)!;
    if (g - f - 1 <= opt.maxGap) {
      for (let k = f + 1; k < g; k++) {
        const t = (k - f) / (g - f);
        // Interpolate, then union with both ends' neighbourhood growth for safety.
        const lb = expand(lerpBox(b, nb, t), 1.08);
        raw.set(k, { box: lb, synthetic: true });
      }
    } else {
      hold(f, 1, b);
      hold(g, -1, nb);
    }
  }

  // Temporal smoothing (for a calm, non-jittery look) unioned with the raw box (for safety).
  const keys = [...raw.keys()].sort((a, b) => a - b);
  const out = new Map<number, RegionFrame>();
  const r = opt.smoothRadius;
  for (const f of keys) {
    const cur = raw.get(f)!;
    let sx = 0, sy = 0, sw = 0, sh = 0, c = 0;
    for (let k = f - r; k <= f + r; k++) {
      const v = raw.get(k);
      if (!v) continue;
      sx += v.box.x + v.box.w / 2;
      sy += v.box.y + v.box.h / 2;
      sw += v.box.w;
      sh += v.box.h;
      c++;
    }
    const sm = { x: sx / c - sw / c / 2, y: sy / c - sh / c / 2, w: sw / c, h: sh / c };
    out.set(f, { box: expand(union(sm, cur.box), opt.padding), synthetic: cur.synthetic });
  }
  return out;
}

/** Manual track: linear interpolation between keyframes, inclusive. */
export function manualRegions(m: ManualTrack): Map<number, RegionFrame> {
  const out = new Map<number, RegionFrame>();
  const kf = [...m.keyframes].sort((a, b) => a.frame - b.frame);
  if (kf.length === 1) out.set(kf[0].frame, { box: kf[0].box, synthetic: true });
  for (let i = 0; i + 1 < kf.length; i++) {
    const a = kf[i];
    const b = kf[i + 1];
    for (let f = a.frame; f <= b.frame; f++) {
      out.set(f, { box: lerpBox(a.box, b.box, (f - a.frame) / Math.max(1, b.frame - a.frame)), synthetic: true });
    }
  }
  return out;
}
