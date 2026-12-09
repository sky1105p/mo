import { clusterTracks, nearestPerson, SAME_PERSON_SIM } from './cluster';
import { meanEmbedding } from './geometry';
import type { Project } from './project';
import { buildTracks } from './tracker';
import type { FrameInfo, Person, Track } from './types';

export function analyzeFrames(frames: FrameInfo[], maxGap: number): { tracks: Track[]; people: Person[] } {
  const tracks = buildTracks(frames, { maxGap });
  const people = clusterTracks(tracks);
  return { tracks, people };
}

/** Merge person `b` into person `a`. */
export function mergePeople(p: Project, a: number, b: number): Project {
  const tracks = p.tracks.map((t) => (t.personId === b ? { ...t, personId: a } : t));
  const embs = tracks.filter((t) => t.personId === a && t.embedding).map((t) => t.embedding!);
  const people = p.people
    .filter((x) => x.id !== b)
    .map((x) => (x.id === a ? { ...x, embedding: meanEmbedding(embs), frameCount: x.frameCount + (p.people.find((y) => y.id === b)?.frameCount ?? 0) } : x));
  return { ...p, tracks, people, selected: p.selected.filter((s) => s !== b) };
}

/** People whose embedding matches a reference photo's face. */
export function matchReference(p: Project, emb: Float32Array): { personId: number; sim: number } | null {
  const { person, sim } = nearestPerson(emb, p.people);
  return person && sim >= SAME_PERSON_SIM ? { personId: person.id, sim } : null;
}
