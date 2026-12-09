import { cosine, meanEmbedding } from './geometry';
import type { Person, Track } from './types';

/** SFace's published same-identity cosine threshold is 0.363. */
export const SAME_PERSON_SIM = 0.363;

function overlaps(a: Track[], b: Track[]): boolean {
  for (const x of a) for (const y of b) if (x.start <= y.end && y.start <= x.end) {
    // Tracks that are visible in the same frame are different people.
    for (const f of x.boxes.keys()) if (y.boxes.has(f)) return true;
  }
  return false;
}

/**
 * Average-linkage agglomerative clustering of tracks into people, with a cannot-link
 * constraint: two tracks seen in the same frame are never the same person.
 * Tracks without embeddings become their own person.
 */
export function clusterTracks(tracks: Track[], threshold = SAME_PERSON_SIM): Person[] {
  type C = { tracks: Track[]; emb: Float32Array | null };
  let clusters: C[] = tracks.map((t) => ({ tracks: [t], emb: t.embedding }));

  for (;;) {
    let best = threshold;
    let bi = -1;
    let bj = -1;
    for (let i = 0; i < clusters.length; i++) {
      const a = clusters[i];
      if (!a.emb) continue;
      for (let j = i + 1; j < clusters.length; j++) {
        const b = clusters[j];
        if (!b.emb) continue;
        const s = cosine(a.emb, b.emb);
        if (s > best && !overlaps(a.tracks, b.tracks)) {
          best = s;
          bi = i;
          bj = j;
        }
      }
    }
    if (bi < 0) break;
    const merged = [...clusters[bi].tracks, ...clusters[bj].tracks];
    const embs = merged.map((t) => t.embedding).filter((e): e is Float32Array => !!e);
    clusters[bi] = { tracks: merged, emb: meanEmbedding(embs) };
    clusters = clusters.filter((_, k) => k !== bj);
  }

  clusters.sort((a, b) => frameCount(b.tracks) - frameCount(a.tracks));
  return clusters.map((c, idx) => {
    const id = idx + 1;
    for (const t of c.tracks) t.personId = id;
    const rep = representative(c.tracks);
    return {
      id,
      name: `인물 ${id}`,
      embedding: c.emb,
      thumbFrame: rep.frame,
      thumbBox: rep.box,
      frameCount: frameCount(c.tracks),
    };
  });
}

function frameCount(ts: Track[]): number {
  return ts.reduce((n, t) => n + (t.end - t.start + 1), 0);
}

/** Largest, highest-score detection: the best face thumbnail. */
function representative(ts: Track[]) {
  let best = { frame: 0, box: { x: 0, y: 0, w: 0, h: 0 }, s: -1 };
  for (const t of ts) for (const [f, d] of t.boxes) {
    const s = d.score * Math.sqrt(d.w * d.h);
    if (s > best.s) best = { frame: f, box: { x: d.x, y: d.y, w: d.w, h: d.h }, s };
  }
  return best;
}

/** Similarity of a track to a person (used for uncertainty flags). */
export function trackPersonSim(t: Track, p: Person): number | null {
  if (!t.embedding || !p.embedding) return null;
  return cosine(t.embedding, p.embedding);
}

/** Re-assign every track to its nearest person (after a merge/split or reference photo). */
export function nearestPerson(emb: Float32Array, people: Person[]): { person: Person | null; sim: number } {
  let best: Person | null = null;
  let sim = -1;
  for (const p of people) {
    if (!p.embedding) continue;
    const s = cosine(emb, p.embedding);
    if (s > sim) {
      sim = s;
      best = p;
    }
  }
  return { person: best, sim };
}
