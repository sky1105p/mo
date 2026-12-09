import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import * as ort from 'onnxruntime-web';
import { FaceEngine } from '../../src/ml/engine';
import { cosine } from '../../src/core/geometry';

const FACES = process.env.FACES_DIR ?? '';
const run = existsSync('public/models/yunet.onnx') && FACES && existsSync(`${FACES}/lena.jpg`);

/** Decode an image to RGBA with ffmpeg, optionally applying a filter. */
function load(file: string, vf = 'null'): { rgba: Uint8ClampedArray; w: number; h: number } {
  const probe = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', '-f', 'lavfi', `movie=${file},${vf}`]).toString().trim().split(',').map(Number);
  const [w, h] = probe;
  const buf = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', vf, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 28 });
  return { rgba: new Uint8ClampedArray(buf), w, h };
}

describe.runIf(run)('FaceEngine (real models)', () => {
  it('detects faces and separates identities', async () => {
    ort.env.wasm.numThreads = 1;
    const engine = await FaceEngine.create({ ort, yunet: readFileSync('public/models/yunet.onnx'), sface: readFileSync('public/models/sface.onnx') });

    const lena = load(`${FACES}/lena.jpg`);
    const d1 = await engine.detect(lena.rgba, lena.w, lena.h);
    expect(d1.length).toBe(1);
    const e1 = await engine.embed(lena.rgba, lena.w, lena.h, d1[0].landmarks!);

    const lena2 = load(`${FACES}/lena.jpg`, 'hflip,scale=380:-2,eq=brightness=0.08,pad=600:500:150:60');
    const d2 = await engine.detect(lena2.rgba, lena2.w, lena2.h);
    expect(d2.length).toBe(1);
    expect(d2[0].x).toBeGreaterThan(150);
    const e2 = await engine.embed(lena2.rgba, lena2.w, lena2.h, d2[0].landmarks!);

    const messi = load(`${FACES}/messi5.jpg`);
    const d3 = await engine.detect(messi.rgba, messi.w, messi.h);
    expect(d3.length).toBeGreaterThanOrEqual(1);
    const e3 = await engine.embed(messi.rgba, messi.w, messi.h, d3[0].landmarks!);

    const same = cosine(e1, e2);
    const diff = cosine(e1, e3);
    console.log({ same, diff, lenaBox: d1[0], messiBoxes: d3.length });
    expect(same).toBeGreaterThan(0.5);
    expect(diff).toBeLessThan(0.3);
  }, 60000);
});
