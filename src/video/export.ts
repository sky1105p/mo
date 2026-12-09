import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  Conversion,
  Input,
  Mp4OutputFormat,
  Output,
  Quality,
  StreamTarget,
  canEncodeVideo,
} from 'mediabunny';
import { computeMasks, frameAt, type Project } from '../core/project';
import type { MaskRegion, StyleOptions } from '../core/types';
import { drawMasks, drawWatermark, trackCellSizes, type RenderContext } from './render';

export type ExportPreset = 'instagram' | 'original';

export interface ExportOptions {
  preset: ExportPreset;
  onProgress?: (p: number) => void;
  signal?: AbortSignal;
}

export interface ExportResult {
  file: File;
  width: number;
  height: number;
  codec: string;
  usedQuantizer: boolean;
}

export function makeRenderContext(p: Project, masks: MaskRegion[][]): RenderContext {
  const styleFor = (personId: number): StyleOptions => ({ ...p.style, ...(p.personStyles[personId] ?? {}) });
  return { styleFor, cellSize: trackCellSizes(masks, styleFor) };
}

/** Output size: Instagram preset keeps aspect, short side 1080 (never upscales). */
export function outputSize(w: number, h: number, preset: ExportPreset): [number, number] {
  if (preset === 'original') return [even(w), even(h)];
  const s = Math.min(1, 1080 / Math.min(w, h));
  return [even(w * s), even(h * s)];
}

function even(v: number) {
  return Math.max(2, Math.round(v / 2) * 2);
}

async function makeTarget(name: string): Promise<{ target: BufferTarget | StreamTarget; finish: () => Promise<File> }> {
  try {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle(`export-${Date.now()}.mp4`, { create: true });
    const writable = await handle.createWritable();
    const target = new StreamTarget(writable as unknown as WritableStream, { chunked: true });
    return {
      target,
      finish: async () => {
        const f = await handle.getFile();
        return new File([f], name, { type: 'video/mp4' });
      },
    };
  } catch {
    const target = new BufferTarget();
    return { target, finish: async () => new File([target.buffer!], name, { type: 'video/mp4' }) };
  }
}

/**
 * Re-encode the video once, with every frame masked. Keeps original per-frame timestamps (VFR safe),
 * copies audio without re-encoding when possible, strips metadata (e.g. GPS location).
 */
export async function exportVideo(file: File, p: Project, opts: ExportOptions): Promise<ExportResult> {
  const masks = computeMasks(p);
  const rc = makeRenderContext(p, masks);
  const [ow, oh] = outputSize(p.width, p.height, opts.preset);
  const sx = ow / p.width;
  const sy = oh / p.height;

  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  const vt = await input.getPrimaryVideoTrack();
  const srcBitrate = (await vt?.computePacketStats().catch(() => null))?.averageBitrate ?? 0;
  const pixels = ow * oh;
  const codec = (await canEncodeVideo('avc', { width: ow, height: oh })) ? 'avc' : 'hevc';
  // Constant-quality (quantizer) when the browser supports it, otherwise a generous bitrate.
  const fallbackBitrate = opts.preset === 'instagram'
    ? Math.round(12e6 * (pixels / (1080 * 1920)))
    : Math.max(Math.round(srcBitrate * 1.15), Math.round(16e6 * (pixels / (1080 * 1920))));
  const quality = new Quality({ quantizer: opts.preset === 'instagram' ? 20 : 18, bitrate: fallbackBitrate });

  const outName = file.name.replace(/\.[^.]+$/, '') + '_mosaic.mp4';
  const { target, finish } = await makeTarget(outName);
  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: target instanceof BufferTarget ? 'in-memory' : false }),
    target,
  });

  const frame = new OffscreenCanvas(p.width, p.height);
  const fctx = frame.getContext('2d')!;
  const src = new OffscreenCanvas(p.width, p.height);
  const sctx = src.getContext('2d')!;
  const out = new OffscreenCanvas(ow, oh);
  const octx = out.getContext('2d')!;
  octx.imageSmoothingEnabled = true;
  octx.imageSmoothingQuality = 'high';

  const conversion = await Conversion.init({
    input,
    output,
    tags: {},
    showWarnings: false,
    video: {
      codec: codec as 'avc',
      quality,
      allowTransformationMetadata: false,
      processedWidth: ow,
      processedHeight: oh,
      keyFrameInterval: 2,
      process: (sample) => {
        sctx.clearRect(0, 0, p.width, p.height);
        sample.draw(sctx, 0, 0, p.width, p.height);
        fctx.drawImage(src, 0, 0);
        const f = frameAt(p.frames, sample.timestamp);
        drawMasks(fctx, src, masks[f] ?? [], rc);
        if (sx === 1 && sy === 1) {
          drawWatermark(fctx, p.width, p.height, p.watermark);
          return frame;
        }
        octx.drawImage(frame, 0, 0, ow, oh);
        drawWatermark(octx, ow, oh, p.watermark);
        return out;
      },
    },
    audio: { codec: 'aac' },
  });
  if (!conversion.isValid) {
    throw new Error('이 영상은 변환할 수 없습니다: ' + conversion.discardedTracks.map((d) => d.reason).join(', '));
  }
  conversion.onProgress = (v) => opts.onProgress?.(v);
  opts.signal?.addEventListener('abort', () => void conversion.cancel());
  await conversion.execute();
  input.dispose();
  return { file: await finish(), width: ow, height: oh, codec, usedQuantizer: true };
}
