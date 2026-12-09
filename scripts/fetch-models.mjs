// Downloads the face models from OpenCV Model Zoo into public/models.
// YuNet: MIT License. SFace: Apache-2.0 License.
import { mkdir, writeFile, stat } from 'node:fs/promises';

const BASE = 'https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models';
const MODELS = [
  ['face_detection_yunet/face_detection_yunet_2026may.onnx', 'yunet.onnx'],
  ['face_recognition_sface/face_recognition_sface_2021dec.onnx', 'sface.onnx'],
];

await mkdir('public/models', { recursive: true });
for (const [src, dst] of MODELS) {
  const path = `public/models/${dst}`;
  try {
    if ((await stat(path)).size > 100000) { console.log(`skip ${dst}`); continue; }
  } catch {}
  const res = await fetch(`${BASE}/${src}`);
  if (!res.ok) throw new Error(`${src}: HTTP ${res.status}`);
  await writeFile(path, Buffer.from(await res.arrayBuffer()));
  console.log(`saved ${dst}`);
}

