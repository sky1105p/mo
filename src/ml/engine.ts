import type * as OrtNS from 'onnxruntime-web';
import { normalize } from '../core/geometry';
import type { Detection } from '../core/types';
import { alignedTensor } from './sface';
import { decodeYunet, nms, paddedSize, toYunetTensor } from './yunet';

type Ort = typeof OrtNS;

export interface EngineInit {
  ort: Ort;
  yunet: ArrayBuffer | Uint8Array;
  sface: ArrayBuffer | Uint8Array;
  providers?: string[];
}

/** Face detection (YuNet) + identity embedding (SFace). Environment-agnostic: works in a Worker and in Node tests. */
export class FaceEngine {
  private constructor(
    private ort: Ort,
    private det: OrtNS.InferenceSession,
    private rec: OrtNS.InferenceSession,
    readonly provider: string,
  ) {}

  static async create(init: EngineInit): Promise<FaceEngine> {
    const providers = init.providers ?? ['wasm'];
    let lastErr: unknown;
    for (const p of providers) {
      try {
        const opts = { executionProviders: [p], graphOptimizationLevel: 'all' as const, logSeverityLevel: 3 as const };
        const det = await init.ort.InferenceSession.create(toU8(init.yunet), opts);
        const rec = await init.ort.InferenceSession.create(toU8(init.sface), opts);
        return new FaceEngine(init.ort, det, rec, p);
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr;
  }

  /** Detect faces in an RGBA image. Coordinates are in the image's pixels. */
  async detect(rgba: Uint8ClampedArray, w: number, h: number, threshold = 0.5): Promise<Detection[]> {
    const [pw, ph] = paddedSize(w, h);
    const input = new this.ort.Tensor('float32', toYunetTensor(rgba, w, h, pw, ph), [1, 3, ph, pw]);
    const out = await this.det.run({ [this.det.inputNames[0]]: input });
    const dets = decodeYunet(out as never, pw, ph, threshold);
    return nms(dets, 0.3).filter((d) => d.x < w && d.y < h && d.w > 2);
  }

  /** 128-d L2-normalised identity embedding from a face with 5 landmarks. */
  async embed(rgba: Uint8ClampedArray, w: number, h: number, landmarks: number[]): Promise<Float32Array> {
    const t = new this.ort.Tensor('float32', alignedTensor(rgba, w, h, landmarks), [1, 3, 112, 112]);
    const out = await this.rec.run({ [this.rec.inputNames[0]]: t });
    const v = out[this.rec.outputNames[0]].data as Float32Array;
    return normalize(new Float32Array(v));
  }
}

function toU8(b: ArrayBuffer | Uint8Array): Uint8Array {
  return b instanceof Uint8Array ? b : new Uint8Array(b);
}
