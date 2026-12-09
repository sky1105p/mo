import type { WatermarkOptions } from '../core/project';
import type { MaskRegion, StyleOptions } from '../core/types';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Canvas = HTMLCanvasElement | OffscreenCanvas;

function makeCanvas(w: number, h: number): Canvas {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

export interface RenderContext {
  /** Per track mosaic cell size, fixed for the whole track so blocks never shimmer. */
  cellSize: Map<number, number>;
  styleFor: (personId: number) => StyleOptions;
}

/** Fixed mosaic cell per track (median region width / blocks), quantised in 1/4-octave steps. */
export function trackCellSizes(masks: MaskRegion[][], styleFor: (p: number) => StyleOptions): Map<number, number> {
  const widths = new Map<number, number[]>();
  const person = new Map<number, number>();
  for (const frame of masks) for (const r of frame) {
    let a = widths.get(r.trackId);
    if (!a) widths.set(r.trackId, (a = []));
    if (a.length < 400) a.push(r.w);
    person.set(r.trackId, r.personId);
  }
  const out = new Map<number, number>();
  for (const [id, a] of widths) {
    a.sort((x, y) => x - y);
    const med = a[a.length >> 1];
    const blocks = styleFor(person.get(id)!).mosaicBlocks;
    const raw = Math.max(4, med / blocks);
    out.set(id, Math.pow(2, Math.round(Math.log2(raw) * 4) / 4));
  }
  return out;
}

const scratch: { c?: Canvas } = {};

function shapePath(ctx: Ctx, r: MaskRegion, style: StyleOptions, grow = 1) {
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  ctx.beginPath();
  if (style.shape === 'ellipse') {
    // Ellipse slightly larger than the padded box so the face box corners stay covered.
    ctx.ellipse(cx, cy, (r.w / 2) * 1.1 * grow, (r.h / 2) * 1.1 * grow, 0, 0, Math.PI * 2);
  } else {
    const w = r.w * grow, h = r.h * grow;
    ctx.roundRect(cx - w / 2, cy - h / 2, w, h, Math.min(w, h) * 0.22);
  }
}

function mosaic(ctx: Ctx, src: Canvas, r: MaskRegion, style: StyleOptions, cell: number) {
  const g = 1.12;
  const bx = r.x + r.w / 2 - (r.w / 2) * 1.1 * g;
  const by = r.y + r.h / 2 - (r.h / 2) * 1.1 * g;
  // Grid anchored to video coordinates.
  const x0 = Math.floor(bx / cell) * cell;
  const y0 = Math.floor(by / cell) * cell;
  const cols = Math.ceil((r.x + r.w / 2 + (r.w / 2) * 1.1 * g - x0) / cell);
  const rows = Math.ceil((r.y + r.h / 2 + (r.h / 2) * 1.1 * g - y0) / cell);
  if (cols <= 0 || rows <= 0) return;
  const c = (scratch.c ??= makeCanvas(cols, rows));
  if (c.width < cols || c.height < rows) {
    c.width = Math.max(c.width, cols);
    c.height = Math.max(c.height, rows);
  }
  const sctx = c.getContext('2d', { willReadFrequently: true }) as Ctx;
  sctx.imageSmoothingEnabled = true;
  sctx.imageSmoothingQuality = 'high';
  sctx.clearRect(0, 0, cols, rows);
  sctx.drawImage(src as CanvasImageSource, x0, y0, cols * cell, rows * cell, 0, 0, cols, rows);
  if (style.mosaicNoise) {
    const id = sctx.getImageData(0, 0, cols, rows);
    for (let i = 0; i < id.data.length; i += 4) {
      const n = (Math.random() - 0.5) * 36;
      id.data[i] += n;
      id.data[i + 1] += n;
      id.data[i + 2] += n;
    }
    sctx.putImageData(id, 0, 0);
  }
  ctx.save();
  shapePath(ctx, r, style, g);
  ctx.clip();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(c as CanvasImageSource, 0, 0, cols, rows, x0, y0, cols * cell, rows * cell);
  ctx.restore();
}

function blur(ctx: Ctx, src: Canvas, r: MaskRegion, style: StyleOptions) {
  // Downscale hard first (destroys detail irreversibly), then blur on the way back up.
  const g = 1.12;
  const w = r.w * 1.1 * g, h = r.h * 1.1 * g;
  const x = r.x + r.w / 2 - w / 2, y = r.y + r.h / 2 - h / 2;
  const sw = Math.max(2, Math.round(w / Math.max(6, r.w * style.blurStrength * 0.25)));
  const sh = Math.max(2, Math.round((sw * h) / w));
  const c = (scratch.c ??= makeCanvas(sw, sh));
  if (c.width < sw || c.height < sh) {
    c.width = Math.max(c.width, sw);
    c.height = Math.max(c.height, sh);
  }
  const sctx = c.getContext('2d', { willReadFrequently: true }) as Ctx;
  sctx.imageSmoothingQuality = 'high';
  sctx.clearRect(0, 0, sw, sh);
  sctx.drawImage(src as CanvasImageSource, x, y, w, h, 0, 0, sw, sh);
  ctx.save();
  shapePath(ctx, r, style, g);
  ctx.clip();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.filter = `blur(${Math.max(2, r.w * style.blurStrength * 0.12)}px)`;
  ctx.drawImage(c as CanvasImageSource, 0, 0, sw, sh, x, y, w, h);
  ctx.restore();
}

function solid(ctx: Ctx, r: MaskRegion, style: StyleOptions) {
  ctx.save();
  shapePath(ctx, r, style, 1.08);
  ctx.fillStyle = style.solidColor;
  ctx.fill();
  ctx.restore();
}

function sticker(ctx: Ctx, r: MaskRegion, style: StyleOptions) {
  ctx.save();
  shapePath(ctx, r, { ...style, shape: 'ellipse' }, 1.08);
  ctx.fillStyle = style.stickerBg;
  ctx.fill();
  const size = Math.min(r.w, r.h) * 1.05;
  ctx.font = `${size}px "Apple Color Emoji","Noto Color Emoji","Segoe UI Emoji",sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(style.sticker, r.x + r.w / 2, r.y + r.h / 2 + size * 0.05);
  ctx.restore();
}

/**
 * Draw masks onto `ctx`, which already contains the frame. `src` is an untouched copy of the frame
 * (used as the pixel source so overlapping masks never sample other masks).
 */
export function drawMasks(ctx: Ctx, src: Canvas, regions: MaskRegion[], rc: RenderContext) {
  for (const r of regions) {
    const style = rc.styleFor(r.personId);
    if (style.style === 'mosaic') mosaic(ctx, src, r, style, rc.cellSize.get(r.trackId) ?? Math.max(4, r.w / style.mosaicBlocks));
    else if (style.style === 'blur') blur(ctx, src, r, style);
    else if (style.style === 'solid') solid(ctx, r, style);
    else sticker(ctx, r, style);
  }
}

export function drawWatermark(ctx: Ctx, w: number, h: number, wm: WatermarkOptions) {
  if (!wm.enabled || !wm.text.trim()) return;
  const fs = Math.round(Math.min(w, h) * wm.size);
  ctx.save();
  ctx.globalAlpha = wm.opacity;
  ctx.font = `800 ${fs}px Pretendard, "Noto Sans KR", system-ui, sans-serif`;
  ctx.textBaseline = 'middle';
  const tw = ctx.measureText(wm.text).width;
  const padX = fs * 0.6, padY = fs * 0.38;
  const bw = tw + padX * 2, bh = fs + padY * 2;
  const m = Math.min(w, h) * 0.04;
  let x = m, y = m;
  if (wm.position.endsWith('right')) x = w - bw - m;
  if (wm.position === 'bottom-center') x = (w - bw) / 2;
  if (wm.position.startsWith('bottom')) y = h - bh - m * 1.6;
  ctx.fillStyle = '#FFDD00';
  ctx.beginPath();
  ctx.roundRect(x, y, bw, bh, bh / 2);
  ctx.fill();
  ctx.fillStyle = '#111111';
  ctx.fillText(wm.text, x + padX, y + bh / 2 + fs * 0.04);
  ctx.restore();
}
