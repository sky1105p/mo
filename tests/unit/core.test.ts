import { describe, expect, it } from 'vitest';
import { buildTracks } from '../../src/core/tracker';
import { clusterTracks } from '../../src/core/cluster';
import { computeMasks, computeRisks, decideTrack, frameAt, newProject } from '../../src/core/project';
import { normalize } from '../../src/core/geometry';
import type { Detection, FrameInfo } from '../../src/core/types';

function emb(seed: number): Float32Array {
  const v = new Float32Array(128);
  let x = seed * 2654435761 >>> 0;
  for (let i = 0; i < 128; i++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    v[i] = x / 2 ** 32 - 0.5;
  }
  return normalize(v);
}

function det(x: number, y: number, s = 60, e?: Float32Array, score = 0.9): Detection {
  return { x, y, w: s, h: s, score, embedding: e };
}

/** Face A walks right across frames 0..99 but is missed on frames 40..49; face B appears 60..99. */
function scenario(): FrameInfo[] {
  const A = emb(1);
  const B = emb(2);
  const frames: FrameInfo[] = [];
  for (let i = 0; i < 100; i++) {
    const d: Detection[] = [];
    if (i < 40 || i >= 50) d.push(det(100 + i * 3, 200, 60, i % 5 === 0 ? A : undefined));
    if (i >= 60) d.push(det(600, 300, 50, i % 5 === 0 ? B : undefined));
    frames.push({ t: i / 30, d: 1 / 30, detections: d, sceneCut: i === 0 });
  }
  return frames;
}

function project() {
  const frames = scenario();
  const tracks = buildTracks(frames);
  const people = clusterTracks(tracks);
  return newProject({ key: 'k', fileName: 'f', width: 1080, height: 1920, frames, tracks, people });
}

describe('tracker', () => {
  it('keeps one identity across a 10-frame detector miss', () => {
    const p = project();
    expect(p.tracks.length).toBe(2);
    const a = p.tracks.find((t) => t.start === 0)!;
    expect(a.end).toBe(99);
  });

  it('never links across a scene cut', () => {
    const frames = scenario();
    frames[70].sceneCut = true;
    const tracks = buildTracks(frames);
    expect(tracks.every((t) => t.start >= 70 || t.end < 70)).toBe(true);
  });
});

describe('cluster', () => {
  it('re-identifies the same person after a scene cut', () => {
    const frames = scenario();
    frames[70].sceneCut = true;
    const tracks = buildTracks(frames);
    const people = clusterTracks(tracks);
    expect(people.length).toBe(2);
  });
});

describe('masks', () => {
  it('covers every frame of the missed interval and pads the box', () => {
    const p = project();
    const masks = computeMasks(p);
    for (let i = 0; i < 100; i++) expect(masks[i].length).toBeGreaterThanOrEqual(1);
    const m = masks[45][0];
    expect(m.synthetic).toBe(true);
    // Raw face is 60px wide; padded region must be larger.
    expect(m.w).toBeGreaterThan(60 * 1.3);
  });

  it('holds the mask before the face first appears (memory)', () => {
    const p = project();
    const masks = computeMasks(p);
    expect(masks[60 - 3].some((m) => m.x > 500)).toBe(true);
  });

  it('all-except mode shows only the selected person', () => {
    const p = project();
    const a = p.tracks.find((t) => t.start === 0)!;
    p.selected = [a.personId];
    expect(decideTrack(p, a).mask).toBe(false);
    const masks = computeMasks(p);
    expect(masks[10].length).toBe(0);
    expect(masks[80].length).toBe(1);
  });

  it('only-selected mode masks only that person', () => {
    const p = project();
    p.mode = 'only-selected';
    const b = p.tracks.find((t) => t.start === 60)!;
    p.selected = [b.personId];
    const masks = computeMasks(p);
    expect(masks[10].length).toBe(0);
    expect(masks[80].length).toBe(1);
  });

  it('manual keyframes interpolate', () => {
    const p = project();
    p.manual.push({ id: 1, keyframes: [{ frame: 0, box: { x: 0, y: 0, w: 10, h: 10 } }, { frame: 10, box: { x: 100, y: 0, w: 10, h: 10 } }] });
    const masks = computeMasks(p);
    const m = masks[5].find((r) => r.trackId === -1)!;
    expect(m.x).toBeCloseTo(50);
  });
});

describe('risks', () => {
  it('flags the interpolated gap for review', () => {
    const p = project();
    const r = computeRisks(p);
    expect(r.some((x) => x.kind === 'gap' && x.from <= 40 && x.to >= 49)).toBe(true);
  });
});

describe('frameAt', () => {
  it('maps VFR timestamps to frames', () => {
    const frames: FrameInfo[] = [0, 0.03, 0.07, 0.1, 0.2].map((t) => ({ t, d: 0.03, detections: [], sceneCut: false }));
    expect(frameAt(frames, 0.08)).toBe(2);
    expect(frameAt(frames, 0.2)).toBe(4);
    expect(frameAt(frames, 0)).toBe(0);
  });
});

import { findLeaks } from '../../src/video/verify';
describe('findLeaks', () => {
  it('flags a visible masked face, ignores intentionally shown faces and unrecognisable head shapes', () => {
    const p = project();
    const a = p.tracks.find((t) => t.start === 0)!;
    const b = p.tracks.find((t) => t.start === 60)!;
    // Output frame 80: A's face still recognisable inside its mask (embedding matches A) -> leak.
    // B's head shape is detected inside its mask but the identity does not match -> not a leak.
    const out = [{ t: 80 / 30, d: 1 / 30, sceneCut: false, detections: [
      { ...a.boxes.get(80)!, score: 0.9 },
      { ...b.boxes.get(80)!, score: 0.9, embedding: emb(99) },
    ] }];
    const leaks = findLeaks(p, out, p.width, p.height);
    expect(leaks.length).toBe(1);
    expect(leaks[0].reason).toBe('detected-through-mask');
    p.selected = [a.personId];
    expect(findLeaks(p, out, p.width, p.height).length).toBe(0);
  });
});
