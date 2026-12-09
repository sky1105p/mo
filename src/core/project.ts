import { SAME_PERSON_SIM, trackPersonSim } from './cluster';
import { centerDistance, cosine } from './geometry';
import { manualRegions, shotBounds, trackRegions } from './safety';
import type {
  FrameInfo,
  ManualTrack,
  MaskMode,
  MaskRegion,
  Person,
  RiskKind,
  RiskSegment,
  SafetyOptions,
  StyleOptions,
  Suppression,
  Track,
} from './types';
import { DEFAULT_SAFETY, DEFAULT_STYLE } from './types';

export interface WatermarkOptions {
  enabled: boolean;
  text: string;
  position: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'bottom-center';
  /** Font size as a fraction of the video's short side. */
  size: number;
  opacity: number;
}

export const DEFAULT_WATERMARK: WatermarkOptions = {
  enabled: false,
  text: '@yeoni_ot',
  position: 'bottom-right',
  size: 0.045,
  opacity: 0.85,
};

export interface Project {
  key: string;
  fileName: string;
  width: number;
  height: number;
  frames: FrameInfo[];
  tracks: Track[];
  people: Person[];
  mode: MaskMode;
  /** all-except: people to show (not mask). only-selected: people to mask. */
  selected: number[];
  trackOverrides: Record<number, 'mask' | 'show'>;
  suppressions: Suppression[];
  manual: ManualTrack[];
  style: StyleOptions;
  personStyles: Record<number, Partial<StyleOptions>>;
  safety: SafetyOptions;
  reviewed: string[];
  watermark: WatermarkOptions;
}

export function newProject(init: Pick<Project, 'key' | 'fileName' | 'width' | 'height' | 'frames' | 'tracks' | 'people'>): Project {
  return {
    ...init,
    mode: 'all-except',
    selected: [],
    trackOverrides: {},
    suppressions: [],
    manual: [],
    style: { ...DEFAULT_STYLE },
    personStyles: {},
    safety: { ...DEFAULT_SAFETY },
    reviewed: [],
    watermark: { ...DEFAULT_WATERMARK },
  };
}

/** Similarity band in which identity decisions are not trusted. */
const UNCERTAIN_LOW = 0.22;

export type TrackDecision = { mask: boolean; uncertain: boolean };

/** Decide, per track, whether it is masked. Errs on the side of masking. */
export function decideTrack(p: Project, t: Track): TrackDecision {
  const o = p.trackOverrides[t.id];
  if (o) return { mask: o === 'mask', uncertain: false };
  const sel = new Set(p.selected);
  const person = p.people.find((x) => x.id === t.personId);
  const selectedPeople = p.people.filter((x) => sel.has(x.id));

  // How sure are we that this track really is its assigned person (vs. a selected one)?
  let uncertain = false;
  if (t.embedding && person?.embedding) {
    const own = cosine(t.embedding, person.embedding);
    if (own < SAME_PERSON_SIM && t.end - t.start > 10) uncertain = true;
    for (const sp of selectedPeople) {
      if (sp.id === t.personId) continue;
      const s = trackPersonSim(t, sp);
      if (s !== null && s > UNCERTAIN_LOW) uncertain = true;
    }
  }

  if (p.mode === 'all-except') {
    const shown = sel.has(t.personId);
    // Showing a face requires confidence; if unsure, keep it hidden.
    return { mask: !shown || uncertain, uncertain };
  }
  const masked = sel.has(t.personId);
  const noIdentity = !t.embedding;
  return { mask: masked || uncertain || noIdentity, uncertain: uncertain || (noIdentity && !masked) };
}

function suppressed(p: Project, trackId: number, f: number): boolean {
  return p.suppressions.some((s) => s.trackId === trackId && f >= s.from && f <= s.to);
}

/** Final per-frame regions to hide. */
export function computeMasks(p: Project): MaskRegion[][] {
  const out: MaskRegion[][] = p.frames.map(() => []);
  const bounds = shotBounds(p.frames);
  for (const t of p.tracks) {
    if (!decideTrack(p, t).mask) continue;
    for (const [f, r] of trackRegions(t, bounds, p.safety)) {
      if (f < 0 || f >= out.length || suppressed(p, t.id, f)) continue;
      out[f].push({ ...r.box, personId: t.personId, trackId: t.id, synthetic: r.synthetic });
    }
  }
  for (const m of p.manual) {
    for (const [f, r] of manualRegions(m)) {
      if (f < 0 || f >= out.length) continue;
      out[f].push({ ...r.box, personId: m.personId ?? 0, trackId: -m.id, synthetic: true });
    }
  }
  return out;
}

function runs(frames: number[]): [number, number][] {
  const s = [...frames].sort((a, b) => a - b);
  const out: [number, number][] = [];
  for (const f of s) {
    const last = out[out.length - 1];
    if (last && f <= last[1] + 1) last[1] = f;
    else out.push([f, f]);
  }
  return out;
}

const EDGE = 0.02;

/** Frames that need a human look. */
export function computeRisks(p: Project): RiskSegment[] {
  const risks: RiskSegment[] = [];
  const bounds = shotBounds(p.frames);
  const n = p.frames.length;
  const add = (kind: RiskKind, from: number, to: number, t?: Track) =>
    risks.push({
      id: `${kind}:${t?.id ?? 0}:${from}`,
      kind,
      from: Math.max(0, from),
      to: Math.min(n - 1, to),
      trackId: t?.id,
      personId: t?.personId,
    });

  const nearEdge = (b: { x: number; y: number; w: number; h: number }) =>
    b.x < p.width * EDGE || b.y < p.height * EDGE || b.x + b.w > p.width * (1 - EDGE) || b.y + b.h > p.height * (1 - EDGE);

  for (const t of p.tracks) {
    const dec = decideTrack(p, t);
    const seen = [...t.boxes.keys()].sort((a, b) => a - b);
    // Short sightings: either a false positive or a face we mostly missed.
    if (t.end - t.start < 8) add('short-track', t.start, t.end, t);
    if (dec.uncertain) add(p.mode === 'only-selected' && !t.embedding ? 'unassigned' : 'uncertain-identity', t.start, t.end, t);
    if (!dec.mask) continue;

    // Interior gaps where we interpolated.
    const gapFrames: number[] = [];
    const weak: number[] = [];
    for (let i = 0; i < seen.length; i++) {
      const d = t.boxes.get(seen[i])!;
      if (d.score < 0.6) weak.push(seen[i]);
      if (i + 1 < seen.length) {
        const g = seen[i + 1];
        if (g - seen[i] > 2) for (let k = seen[i] + 1; k < g; k++) gapFrames.push(k);
        if (centerDistance(d, t.boxes.get(g)!) > 0.6) add('jump', seen[i], g, t);
      }
    }
    for (const [a, b] of runs(gapFrames)) add('gap', a, b, t);
    for (const [a, b] of runs(weak)) if (b - a >= 2) add('low-score', a, b, t);

    // Track ends where the face did not leave the frame or the shot: it may still be visible but undetected.
    const first = t.boxes.get(seen[0])!;
    const last = t.boxes.get(seen[seen.length - 1])!;
    if (t.start > bounds.start[t.start] && !nearEdge(first)) add('gap', t.start - p.safety.memoryFrames - 15, t.start, t);
    if (t.end < bounds.end[t.end] && !nearEdge(last)) add('gap', t.end, t.end + p.safety.memoryFrames + 15, t);
  }
  risks.sort((a, b) => a.from - b.from || a.to - b.to);
  return risks;
}

export function sceneCutFrames(p: Project): number[] {
  const out: number[] = [];
  p.frames.forEach((f, i) => f.sceneCut && i > 0 && out.push(i));
  return out;
}

/** Frame index whose timestamp is the last one <= t. */
export function frameAt(frames: FrameInfo[], t: number): number {
  let lo = 0;
  let hi = frames.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (frames[mid].t <= t + 1e-6) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}
