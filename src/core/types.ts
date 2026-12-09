/** Axis-aligned box in source-video display pixels. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A raw face detection on one frame. */
export interface Detection extends Box {
  score: number;
  /** 5 landmarks (x,y pairs): right eye, left eye, nose, right mouth, left mouth (image-left first). */
  landmarks?: number[];
  /** L2-normalised identity embedding, if computed for this detection. */
  embedding?: Float32Array;
}

/** One decoded frame of analysis data. Frames are addressed by index; `t` is the real timestamp (VFR safe). */
export interface FrameInfo {
  t: number;
  /** Duration of the frame in seconds. */
  d: number;
  detections: Detection[];
  /** True if this frame starts a new shot (scene cut). */
  sceneCut: boolean;
}

/** A track: the same face followed across consecutive frames. */
export interface Track {
  id: number;
  /** frame index -> detection (only frames where the detector fired). */
  boxes: Map<number, Detection>;
  start: number;
  end: number;
  /** Mean L2-normalised embedding of the track, or null if none computed. */
  embedding: Float32Array | null;
  /** Person this track belongs to. */
  personId: number;
}

export interface Person {
  id: number;
  name: string;
  /** Mean embedding over all tracks of the person. */
  embedding: Float32Array | null;
  /** Data URL of a representative face thumbnail. */
  thumb?: string;
  /** Representative frame index for the thumbnail. */
  thumbFrame: number;
  thumbBox: Box;
  /** Number of frames in which this person is visible. */
  frameCount: number;
}

export type MaskStyle = 'mosaic' | 'blur' | 'solid' | 'sticker';

export interface StyleOptions {
  style: MaskStyle;
  /** Mosaic: number of blocks across the face width (lower = coarser = safer). */
  mosaicBlocks: number;
  /** Mosaic: add random per-block noise to destroy recoverable detail. */
  mosaicNoise: boolean;
  /** Blur radius as a fraction of the face size. */
  blurStrength: number;
  solidColor: string;
  /** Emoji or text drawn as a sticker. */
  sticker: string;
  stickerBg: string;
  shape: 'ellipse' | 'rounded';
}

export type MaskMode = 'all-except' | 'only-selected';

export interface ManualKeyframe {
  frame: number;
  box: Box;
}

/** A manual object added by the reviewer; boxes are linearly interpolated between keyframes. */
export interface ManualTrack {
  id: number;
  keyframes: ManualKeyframe[];
  /** If true the region is hidden (masked); manual tracks always mask. */
  personId?: number;
}

/** A detector track region the reviewer explicitly removed on a frame range (false positive). */
export interface Suppression {
  trackId: number;
  from: number;
  to: number;
}

export interface SafetyOptions {
  /** Expand boxes by this factor (1.3 = +30%). */
  padding: number;
  /** Bidirectional frame memory: keep masking n frames before first and after last sighting. */
  memoryFrames: number;
  /** Interpolate gaps up to this many frames inside a track. */
  maxGap: number;
  /** Temporal smoothing radius (frames). Output is the union of smoothed and raw boxes. */
  smoothRadius: number;
}

export const DEFAULT_SAFETY: SafetyOptions = {
  padding: 1.35,
  memoryFrames: 6,
  maxGap: 45,
  smoothRadius: 3,
};

export const DEFAULT_STYLE: StyleOptions = {
  style: 'mosaic',
  mosaicBlocks: 7,
  mosaicNoise: false,
  blurStrength: 0.35,
  solidColor: '#FFDD00',
  sticker: '😊',
  stickerBg: '#FFDD00',
  shape: 'ellipse',
};

export type RiskKind =
  | 'gap' // detector lost the face and we interpolated/held
  | 'low-score' // weak detection
  | 'jump' // sudden large movement
  | 'scene-cut'
  | 'uncertain-identity' // embedding is close to the decision boundary
  | 'unassigned' // face not yet confirmed as target (only-selected mode)
  | 'short-track'; // very short sighting, often a missed detection elsewhere

export interface RiskSegment {
  id: string;
  kind: RiskKind;
  from: number;
  to: number;
  trackId?: number;
  personId?: number;
}

/** The final per-frame region to hide. */
export interface MaskRegion extends Box {
  personId: number;
  trackId: number;
  /** True if this region comes from interpolation, memory or manual keyframes rather than a detection. */
  synthetic: boolean;
}
