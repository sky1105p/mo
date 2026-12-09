import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { computeMasks, computeRisks, decideTrack, sceneCutFrames, type Project } from '../core/project';
import { manualRegions } from '../core/safety';
import type { Box, MaskRegion, RiskKind, RiskSegment } from '../core/types';
import { makeRenderContext } from '../video/export';
import type { FrameSource } from '../video/player';
import { drawMasks } from '../video/render';

export const RISK_LABEL: Record<RiskKind, string> = {
  gap: '얼굴을 놓친 구간',
  'low-score': '인식이 약한 구간',
  jump: '위치가 급히 바뀐 구간',
  'scene-cut': '장면 전환',
  'uncertain-identity': '누구인지 애매한 얼굴',
  unassigned: '확인 안 된 얼굴',
  'short-track': '잠깐 나온 얼굴',
};

export type Selection = { kind: 'track'; id: number } | { kind: 'manual'; id: number } | null;

type SetProject = (p: Project | ((q: Project) => Project)) => void;

export function useReview(p: Project, setProject: SetProject, source: FrameSource | null) {
  const [cur, setCurRaw] = useState(() => {
    const j = sessionStorage.getItem('jumpFrame');
    sessionStorage.removeItem('jumpFrame');
    return j ? Math.min(p.frames.length - 1, +j) : 0;
  });
  const [playing, setPlaying] = useState(false);
  const [showBoxes, setShowBoxes] = useState(true);
  const [showOriginal, setShowOriginal] = useState(false);
  const [sel, setSel] = useState<Selection>(null);
  /** Increments when the user taps a box on the stage (not when navigation selects one). */
  const [tapSel, setTapSel] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const srcCanvas = useRef<HTMLCanvasElement | null>(null);
  const playToken = useRef(0);

  const masks = useMemo(() => computeMasks(p), [p]);
  const risks = useMemo(() => computeRisks(p), [p]);
  const cuts = useMemo(() => sceneCutFrames(p), [p]);
  const rc = useMemo(() => makeRenderContext(p, masks), [p, masks]);
  const reviewed = useMemo(() => new Set(p.reviewed), [p.reviewed]);
  const pending = risks.filter((r) => !reviewed.has(r.id));
  const n = p.frames.length;
  const duration = n ? p.frames[n - 1].t + p.frames[n - 1].d : 0;

  const setCur = useCallback((f: number) => setCurRaw(Math.max(0, Math.min(n - 1, Math.round(f)))), [n]);

  const draw = useCallback(
    (img: CanvasImageSource, f: number) => {
      const c = canvasRef.current;
      if (!c || !source) return;
      if (c.width !== source.w || c.height !== source.h) {
        c.width = source.w;
        c.height = source.h;
      }
      const ctx = c.getContext('2d')!;
      const s = (srcCanvas.current ??= document.createElement('canvas'));
      if (s.width !== source.w || s.height !== source.h) {
        s.width = source.w;
        s.height = source.h;
      }
      s.getContext('2d')!.drawImage(img, 0, 0);
      ctx.drawImage(img, 0, 0);
      const k = source.scale;
      const scaled: MaskRegion[] = (masks[f] ?? []).map((r) => ({ ...r, x: r.x * k, y: r.y * k, w: r.w * k, h: r.h * k }));
      if (!showOriginal) {
        const cell = new Map([...rc.cellSize].map(([id, v]) => [id, v * k]));
        drawMasks(ctx, s, scaled, { ...rc, cellSize: cell });
      }
      if (showBoxes) {
        ctx.save();
        ctx.lineWidth = Math.max(2, c.width / 400);
        for (const r of scaled) {
          const isSel = sel && ((sel.kind === 'track' && sel.id === r.trackId) || (sel.kind === 'manual' && -sel.id === r.trackId));
          ctx.strokeStyle = isSel ? '#ffffff' : r.synthetic ? '#ff4d4f' : '#FFDD00';
          ctx.setLineDash(r.synthetic ? [8, 6] : []);
          ctx.strokeRect(r.x, r.y, r.w, r.h);
        }
        // Faces that are intentionally visible: thin outline so the reviewer sees the decision.
        ctx.setLineDash([3, 5]);
        ctx.strokeStyle = 'rgba(255,255,255,0.7)';
        for (const t of p.tracks) {
          const b = t.boxes.get(f);
          if (b && !decideTrack(p, t).mask) ctx.strokeRect(b.x * k, b.y * k, b.w * k, b.h * k);
        }
        ctx.restore();
      }
    },
    [source, masks, rc, showBoxes, showOriginal, sel, p],
  );

  // Redraw on frame change (when not playing).
  useEffect(() => {
    if (!source || playing) return;
    let alive = true;
    source.frame(p.frames, cur).then((img) => alive && img && draw(img, cur));
    return () => {
      alive = false;
    };
  }, [source, cur, playing, draw, p.frames]);

  // Playback with real timestamps (VFR safe).
  useEffect(() => {
    if (!playing || !source) return;
    const token = ++playToken.current;
    (async () => {
      const t0 = performance.now();
      const start = p.frames[cur]?.t ?? 0;
      let f = cur;
      for await (const wc of source.play(p.frames, cur)) {
        if (token !== playToken.current) break;
        while (f + 1 < n && p.frames[f + 1].t <= wc.timestamp + 1e-4) f++;
        const wait = (wc.timestamp - start) * 1000 - (performance.now() - t0);
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        if (token !== playToken.current) break;
        draw(wc.canvas as CanvasImageSource, f);
        setCurRaw(f);
      }
      if (token === playToken.current) setPlaying(false);
    })();
    return () => {
      playToken.current++;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, source]);

  const riskAt = risks.find((r) => cur >= r.from && cur <= r.to && !reviewed.has(r.id)) ?? risks.find((r) => cur >= r.from && cur <= r.to);

  const goRisk = (dir: 1 | -1) => {
    const list = pending.length ? pending : risks;
    const r = dir > 0 ? list.find((x) => x.from > cur) ?? list[0] : [...list].reverse().find((x) => x.from < cur) ?? list[list.length - 1];
    if (r) {
      setPlaying(false);
      setCur(r.from);
      if (r.trackId) setSel({ kind: 'track', id: r.trackId });
    }
  };

  const markReviewed = (r?: RiskSegment) => {
    const target = r ?? riskAt;
    if (!target) return;
    setProject((q) => ({ ...q, reviewed: [...new Set([...q.reviewed, target.id])] }));
  };

  const markAllInView = () => {
    // Mark every pending risk overlapping the current frame.
    const ids = pending.filter((r) => cur >= r.from && cur <= r.to).map((r) => r.id);
    if (ids.length) setProject((q) => ({ ...q, reviewed: [...new Set([...q.reviewed, ...ids])] }));
  };

  /** Hit test in source pixel coordinates. */
  const hit = (x: number, y: number): Selection => {
    for (const r of [...(masks[cur] ?? [])].reverse()) {
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return r.trackId < 0 ? { kind: 'manual', id: -r.trackId } : { kind: 'track', id: r.trackId };
    }
    for (const t of p.tracks) {
      const b = t.boxes.get(cur);
      if (b && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return { kind: 'track', id: t.id };
    }
    return null;
  };

  const toSource = (clientX: number, clientY: number) => {
    const c = canvasRef.current!;
    const r = c.getBoundingClientRect();
    const k = source?.scale ?? 1;
    return [((clientX - r.left) / r.width) * c.width / k, ((clientY - r.top) / r.height) * c.height / k] as const;
  };

  const manualBoxAt = (id: number, f: number): Box | null => {
    const m = p.manual.find((x) => x.id === id);
    if (!m) return null;
    const reg = manualRegions(m).get(f);
    if (reg) return reg.box;
    const kf = [...m.keyframes].sort((a, b) => Math.abs(a.frame - f) - Math.abs(b.frame - f))[0];
    return kf ? kf.box : null;
  };

  const setKeyframe = (id: number, box: Box, f = cur) =>
    setProject((q) => ({
      ...q,
      manual: q.manual.map((m) => (m.id === id ? { ...m, keyframes: [...m.keyframes.filter((k) => k.frame !== f), { frame: f, box }] } : m)),
    }));

  const addBox = (at?: { x: number; y: number }) => {
    const size = Math.min(p.width, p.height) * 0.22;
    const box = { x: (at?.x ?? p.width / 2) - size / 2, y: (at?.y ?? p.height / 2) - size / 2, w: size, h: size };
    const id = Math.max(0, ...p.manual.map((m) => m.id)) + 1;
    setProject((q) => ({ ...q, manual: [...q.manual, { id, keyframes: [{ frame: cur, box }] }] }));
    setSel({ kind: 'manual', id });
  };

  /** Keep the selected manual box until the current frame (copy its nearest box as a keyframe). */
  const holdUntilHere = () => {
    if (sel?.kind !== 'manual') return;
    const b = manualBoxAt(sel.id, cur);
    if (b) setKeyframe(sel.id, b);
  };

  const deleteManual = () => {
    if (sel?.kind !== 'manual') return;
    setProject((q) => ({ ...q, manual: q.manual.filter((m) => m.id !== sel.id) }));
    setSel(null);
  };

  const setTrackOverride = (id: number, v: 'mask' | 'show' | null) =>
    setProject((q) => {
      const o = { ...q.trackOverrides };
      if (v) o[id] = v;
      else delete o[id];
      return { ...q, trackOverrides: o };
    });

  /** Pointer interaction on the stage: select, drag to move, drag the corner to resize (manual boxes). */
  const drag = useRef<{ id: number; mode: 'move' | 'resize'; sx: number; sy: number; box: Box } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    const [x, y] = toSource(e.clientX, e.clientY);
    const h = hit(x, y);
    setSel(h);
    if (h) setTapSel((v) => v + 1);
    if (h?.kind === 'manual') {
      const b = manualBoxAt(h.id, cur);
      if (!b) return;
      const corner = Math.hypot(x - (b.x + b.w), y - (b.y + b.h)) < Math.max(40, b.w * 0.3);
      drag.current = { id: h.id, mode: corner ? 'resize' : 'move', sx: x, sy: y, box: b };
      (e.target as Element).setPointerCapture(e.pointerId);
    }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const [x, y] = toSource(e.clientX, e.clientY);
    const dx = x - d.sx, dy = y - d.sy;
    const box = d.mode === 'move' ? { ...d.box, x: d.box.x + dx, y: d.box.y + dy } : { ...d.box, w: Math.max(20, d.box.w + dx), h: Math.max(20, d.box.h + dy) };
    setKeyframe(d.id, box);
  };
  const onPointerUp = () => {
    drag.current = null;
  };

  return {
    cur, setCur, playing, setPlaying, showBoxes, setShowBoxes, showOriginal, setShowOriginal,
    sel, setSel, tapSel, canvasRef, masks, risks, pending, reviewed, cuts, duration, n, riskAt,
    goRisk, markReviewed, markAllInView, addBox, holdUntilHere, deleteManual, setTrackOverride,
    onPointerDown, onPointerMove, onPointerUp, toSource,
  };
}

export type ReviewApi = ReturnType<typeof useReview>;
