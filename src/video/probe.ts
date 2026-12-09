import { ALL_FORMATS, BlobSource, Input } from 'mediabunny';

export interface VideoInfo {
  fileName: string;
  fileSize: number;
  container: string;
  codec: string | null;
  /** Display size after rotation metadata. */
  width: number;
  height: number;
  rotation: number;
  duration: number;
  frameCount: number;
  fps: number;
  /** True when no consistent frame rate exists (common on Galaxy phones). */
  vfr: boolean;
  minFps: number;
  maxFps: number;
  bitrate: number | null;
  hdr: boolean;
  transfer: string | null;
  primaries: string | null;
  fullRange: boolean | null;
  audioCodec: string | null;
  canDecode: boolean;
  warnings: string[];
}

export function videoKey(file: File): string {
  return `${file.name}|${file.size}|${file.lastModified}`;
}

export async function probe(file: File): Promise<VideoInfo> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const video = await input.getPrimaryVideoTrack();
    if (!video) throw new Error('영상 트랙을 찾을 수 없습니다.');
    const audio = await input.getPrimaryAudioTrack();
    const format = await input.getFormat();
    const [codec, rotation, color, duration, stats, canDecode] = await Promise.all([
      video.getCodec(),
      video.getRotation(),
      video.getColorSpace(),
      input.computeDuration(),
      video.computePacketStats(),
      video.canDecode(),
    ]);
    let fr = { underlyingFrameRate: stats.averagePacketRate as number | null, minFrameRate: stats.averagePacketRate, maxFrameRate: stats.averagePacketRate, bestGuessFrameRate: stats.averagePacketRate };
    try {
      fr = await video.computeFrameRateMetrics();
    } catch {
      /* older containers */
    }
    const w = await video.getSquarePixelWidth();
    const h = await video.getSquarePixelHeight();
    const rotated = rotation === 90 || rotation === 270;
    const transfer = (color.transfer as string | undefined) ?? null;
    const hdr = transfer === 'pq' || transfer === 'hlg';
    const vfr = fr.underlyingFrameRate === null || fr.maxFrameRate - fr.minFrameRate > 1;
    const warnings: string[] = [];
    if (!canDecode) warnings.push('이 브라우저에서 이 영상 코덱을 재생할 수 없습니다. 최신 Chrome/Edge(또는 삼성 인터넷)에서 열거나, 촬영 설정에서 HEVC(파일 크기 줄이기)를 꺼 주세요.');
    if (hdr) warnings.push('HDR 영상입니다. 일반(SDR) 영상으로 변환되면서 색감이 달라질 수 있습니다. 촬영 설정에서 HDR10+를 끄는 것을 권장합니다. 내보낸 뒤 색감 비교 화면으로 꼭 확인하세요.');
    if (vfr) warnings.push(`프레임 간격이 일정하지 않은 영상(VFR, ${fr.minFrameRate.toFixed(1)}~${fr.maxFrameRate.toFixed(1)}fps)입니다. 각 프레임의 실제 시간을 그대로 유지해 처리하므로 소리 싱크는 맞게 유지됩니다.`);
    if (duration > 30 * 60) warnings.push('30분 이상의 긴 영상입니다. 분석에 시간이 오래 걸릴 수 있으며, 중간에 멈춰도 이어서 진행할 수 있습니다.');
    return {
      fileName: file.name,
      fileSize: file.size,
      container: format.name,
      codec,
      width: rotated ? h : w,
      height: rotated ? w : h,
      rotation,
      duration,
      frameCount: stats.packetCount,
      fps: fr.bestGuessFrameRate,
      vfr,
      minFps: fr.minFrameRate,
      maxFps: fr.maxFrameRate,
      // Whole-file average (video + audio); the per-track packet sample can under-report.
      bitrate: duration > 0 ? (file.size * 8) / duration : null,
      hdr,
      transfer,
      primaries: color.primaries ?? null,
      fullRange: color.fullRange ?? null,
      audioCodec: audio ? await audio.getCodec() : null,
      canDecode,
      warnings,
    };
  } finally {
    input.dispose?.();
  }
}
