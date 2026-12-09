/** ArcFace 112x112 landmark template used by SFace. */
const TEMPLATE = [38.2946, 51.6963, 73.5318, 51.5014, 56.0252, 71.7366, 41.5493, 92.3655, 70.7299, 92.2041];

/**
 * Least-squares similarity transform (scale+rotation+translation) mapping src landmarks to the template.
 * Returns [a, b, tx, ty] for x' = a*x - b*y + tx, y' = b*x + a*y + ty.
 */
export function similarity(src: number[]): [number, number, number, number] {
  const n = 5;
  let mx = 0, my = 0, tx = 0, ty = 0;
  for (let i = 0; i < n; i++) {
    mx += src[2 * i]; my += src[2 * i + 1];
    tx += TEMPLATE[2 * i]; ty += TEMPLATE[2 * i + 1];
  }
  mx /= n; my /= n; tx /= n; ty /= n;
  let sxx = 0, sxy = 0, ss = 0;
  for (let i = 0; i < n; i++) {
    const x = src[2 * i] - mx, y = src[2 * i + 1] - my;
    const u = TEMPLATE[2 * i] - tx, v = TEMPLATE[2 * i + 1] - ty;
    sxx += x * u + y * v;
    sxy += x * v - y * u;
    ss += x * x + y * y;
  }
  const a = sxx / (ss || 1);
  const b = sxy / (ss || 1);
  return [a, b, tx - (a * mx - b * my), ty - (b * mx + a * my)];
}

/**
 * Warp the face into a 112x112 aligned crop (bilinear) and return SFace's input tensor:
 * planar RGB float32 0..255 (OpenCV swapRB=true from BGR).
 */
export function alignedTensor(rgba: Uint8ClampedArray, w: number, h: number, landmarks: number[]): Float32Array {
  const [a, b, tx, ty] = similarity(landmarks);
  // Inverse transform: dest -> src.
  const det = a * a + b * b || 1;
  const ia = a / det, ib = -b / det;
  const out = new Float32Array(3 * 112 * 112);
  const plane = 112 * 112;
  for (let y = 0; y < 112; y++) {
    for (let x = 0; x < 112; x++) {
      const dx = x - tx, dy = y - ty;
      const sx = ia * dx - ib * dy;
      const sy = ib * dx + ia * dy;
      const x0 = Math.floor(sx), y0 = Math.floor(sy);
      const fx = sx - x0, fy = sy - y0;
      const o = y * 112 + x;
      for (let ch = 0; ch < 3; ch++) {
        let v = 0;
        for (let k = 0; k < 4; k++) {
          const xx = x0 + (k & 1), yy = y0 + (k >> 1);
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const wgt = (k & 1 ? fx : 1 - fx) * (k >> 1 ? fy : 1 - fy);
          v += rgba[(yy * w + xx) * 4 + ch] * wgt;
        }
        out[ch * plane + o] = v;
      }
    }
  }
  return out;
}
