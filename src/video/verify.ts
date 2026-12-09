import { ALL_FORMATS, BlobSource, CanvasSink, Input } from 'mediabunny';
import { cosine, iou } from '../core/geometry';
import { SAME_PERSON_SIM } from '../core/cluster';
import { computeMasks, decideTrack, frameAt, type Project } from '../core/project';
import type { Box, FrameInfo, MaskRegion } from '../core/types';

export interface Leak {
  frame: number;
  t: number;
  box: Box;
  reason: 'visible-face' | 'detected-through-mask';
}

/**
 * Compare a re-analysis of the exported video against the project:
 * any confidently detected face that should have been hidden is a leak.
 */
export function findLeaks(p: Project, outFrames: FrameInfo[], outW: number, outH: number, minScore = 0.7): Leak[] {
  const masks = computeMasks(p);
  const sx = p.width / outW;
  const sy = p.height / outH;
  const leaks: Leak[] = [];
  for (const of of outFrames) {
    const f = frameAt(p.frames, of.t + 1e-4);
    for (const d of of.detections) {
      if (d.score < minScore) continue;
      const box = { x: d.x * sx, y: d.y * sy, w: d.w * sx, h: d.h * sy };
      const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
      const mask = (masks[f] ?? []).find((m: MaskRegion) => cx > m.x && cx < m.x + m.w && cy > m.y && cy < m.y + m.h);
      if (mask) {
        // A head shape behind a mosaic is expected. It is a leak only if the identity is still recognisable.
        const t = p.tracks.find((x) => x.id === mask.trackId);
        const ref = t?.embedding ?? p.people.find((x) => x.id === mask.personId)?.embedding;
        if (d.embedding && ref && cosine(d.embedding, ref) >= SAME_PERSON_SIM) {
          leaks.push({ frame: f, t: of.t, box, reason: 'detected-through-mask' });
        }
        continue;
      }
      // Which source track is this face? If it is one we intended to show, it's fine.
      const track = p.tracks.find((t) => {
        const b = t.boxes.get(f);
        return b && iou(b, box) > 0.3;
      });
      if (track && !decideTrack(p, track).mask) continue;
      leaks.push({ frame: f, t: of.t, box, reason: 'visible-face' });
    }
  }
  return leaks;
}

export interface QualityReport {
  /** Mean PSNR (dB) outside masked regions over sampled frames. */
  psnr: number;
  samples: number;
  /** Mean colour shift per channel (output - source), useful to spot HDR/colour-range problems. */
  colorShift: [number, number, number];
}

/** Compare sampled frames of source vs output outside the masks. */
export async function qualityReport(source: File, output: File, p: Project, samples = 16): Promise<QualityReport> {
  const masks = computeMasks(p);
  const a = new Input({ source: new BlobSource(source), formats: ALL_FORMATS });
  const b = new Input({ source: new BlobSource(output), formats: ALL_FORMATS });
  const ta = (await a.getPrimaryVideoTrack())!;
  const tb = (await b.getPrimaryVideoTrack())!;
  const scale = Math.min(1, 540 / Math.min(p.width, p.height));
  const w = Math.round(p.width * scale), h = Math.round(p.height * scale);
  const sa = new CanvasSink(ta, { width: w, height: h, fit: 'fill' });
  const sb = new CanvasSink(tb, { width: w, height: h, fit: 'fill' });
  const n = p.frames.length;
  const idx = Array.from({ length: Math.min(samples, n) }, (_, i) => Math.floor(((i + 0.5) * n) / Math.min(samples, n)));
  let psnrSum = 0, count = 0;
  const shift: [number, number, number] = [0, 0, 0];
  for (const f of idx) {
    const t = p.frames[f].t + 1e-4;
    const [ca, cb] = await Promise.all([sa.getCanvas(t), sb.getCanvas(t)]);
    if (!ca || !cb) continue;
    const da = (ca.canvas as OffscreenCanvas).getContext('2d')!.getImageData(0, 0, w, h).data;
    const db = (cb.canvas as OffscreenCanvas).getContext('2d')!.getImageData(0, 0, w, h).data;
    const m = masks[f] ?? [];
    let se = 0, px = 0;
    const cs = [0, 0, 0];
    for (let y = 0; y < h; y += 2) {
      for (let x = 0; x < w; x += 2) {
        const X = x / scale, Y = y / scale;
        if (m.some((r) => X > r.x - r.w * 0.2 && X < r.x + r.w * 1.2 && Y > r.y - r.h * 0.2 && Y < r.y + r.h * 1.2)) continue;
        const i = (y * w + x) * 4;
        for (let c = 0; c < 3; c++) {
          const d = db[i + c] - da[i + c];
          se += d * d;
          cs[c] += d;
        }
        px++;
      }
    }
    if (!px) continue;
    const mse = se / (px * 3);
    psnrSum += mse === 0 ? 60 : 10 * Math.log10((255 * 255) / mse);
    for (let c = 0; c < 3; c++) shift[c] += cs[c] / px;
    count++;
  }
  a.dispose();
  b.dispose();
  return { psnr: count ? psnrSum / count : 0, samples: count, colorShift: shift.map((v) => v / (count || 1)) as [number, number, number] };
}
