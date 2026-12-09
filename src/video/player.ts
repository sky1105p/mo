import { ALL_FORMATS, BlobSource, CanvasSink, Input, type InputVideoTrack } from 'mediabunny';
import type { FrameInfo } from '../core/types';
import type { Box } from '../core/types';

/** Frame-accurate preview source. Decodes at a preview resolution suited to the screen. */
export class FrameSource {
  private input: Input;
  private sink!: CanvasSink;
  private track!: InputVideoTrack;
  w = 0;
  h = 0;
  scale = 1;

  constructor(file: File) {
    this.input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  }

  async init(displayW: number, displayH: number, maxSide: number) {
    this.track = (await this.input.getPrimaryVideoTrack())!;
    this.scale = Math.min(1, maxSide / Math.max(displayW, displayH));
    this.w = Math.round(displayW * this.scale);
    this.h = Math.round(displayH * this.scale);
    this.sink = new CanvasSink(this.track, { width: this.w, height: this.h, fit: 'fill', poolSize: 3 });
  }

  async frame(frames: FrameInfo[], i: number): Promise<CanvasImageSource | null> {
    const f = frames[i];
    if (!f) return null;
    const wc = await this.sink.getCanvas(f.t + 1e-4);
    return (wc?.canvas as CanvasImageSource) ?? null;
  }

  /** Sequential playback iterator starting at frame i. */
  async *play(frames: FrameInfo[], i: number) {
    for await (const wc of this.sink.canvases(frames[i]?.t ?? 0)) yield wc;
  }

  /** Face crop thumbnail as data URL. */
  async thumb(frames: FrameInfo[], i: number, box: Box, size = 160): Promise<string | undefined> {
    const img = await this.frame(frames, i);
    if (!img) return undefined;
    const s = this.scale;
    const side = Math.max(box.w, box.h) * 1.5;
    const cx = (box.x + box.w / 2) * s, cy = (box.y + box.h / 2) * s;
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, cx - (side * s) / 2, cy - (side * s) / 2, side * s, side * s, 0, 0, size, size);
    return c.toDataURL('image/jpeg', 0.85);
  }

  dispose() {
    this.input.dispose();
  }
}
