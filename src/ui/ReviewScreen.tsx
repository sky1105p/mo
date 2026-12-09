import { useEffect, useRef, useState } from 'react';
import { decideTrack, type Project } from '../core/project';
import type { FrameSource } from '../video/player';
import { RISK_LABEL, useReview, type ReviewApi } from './useReview';
import { fmtTime, type Layout } from './useLayout';

type SetProject = (p: Project | ((q: Project) => Project)) => void;

interface Props {
  layout: Layout;
  project: Project;
  setProject: SetProject;
  source: FrameSource | null;
  onBack: () => void;
  onNext: () => void;
}

export function ReviewScreen(props: Props) {
  const api = useReview(props.project, props.setProject, props.source);
  useKeyboard(api, props.layout === 'desktop');
  return props.layout === 'mobile' ? <MobileReview {...props} api={api} /> : <DesktopReview {...props} api={api} />;
}

function useKeyboard(api: ReviewApi, enabled: boolean) {
  const ref = useRef(api);
  ref.current = api;
  useEffect(() => {
    if (!enabled) return;
    const on = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return;
      const a = ref.current;
      const step = e.shiftKey ? 10 : 1;
      const k = e.key.toLowerCase();
      if (e.key === 'ArrowRight') a.setCur(a.cur + step);
      else if (e.key === 'ArrowLeft') a.setCur(a.cur - step);
      else if (e.key === ' ') a.setPlaying(!a.playing);
      else if (k === 'n') a.goRisk(1);
      else if (k === 'p') a.goRisk(-1);
      else if (e.key === 'Enter') a.markAllInView();
      else if (k === 'k') a.holdUntilHere();
      else if (k === 'b') a.addBox();
      else if (k === 'o') a.setShowOriginal(!a.showOriginal);
      else if (e.key === 'Delete' || e.key === 'Backspace') a.deleteManual();
      else return;
      e.preventDefault();
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, [enabled]);
}

function Stage({ api }: { api: ReviewApi }) {
  const r = api.riskAt;
  return (
    <div className="stage" onPointerDown={api.onPointerDown} onPointerMove={api.onPointerMove} onPointerUp={api.onPointerUp}>
      <canvas ref={api.canvasRef} aria-label="미리보기" />
      {r && <span className={'tag' + (api.reviewed.has(r.id) ? '' : ' risk')}>{api.reviewed.has(r.id) ? '✓ 확인됨' : '⚠ ' + RISK_LABEL[r.kind]}</span>}
      {api.showOriginal && <span className="tag" style={{ top: 44 }}>원본 보기 중</span>}
    </div>
  );
}

function Timeline({ api, project }: { api: ReviewApi; project: Project }) {
  const ref = useRef<HTMLDivElement>(null);
  const pos = (f: number) => `${((project.frames[f]?.t ?? 0) / Math.max(0.001, api.duration)) * 100}%`;
  const seek = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    const t = ((clientX - r.left) / r.width) * api.duration;
    let lo = 0, hi = api.n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (project.frames[mid].t <= t) lo = mid;
      else hi = mid - 1;
    }
    api.setPlaying(false);
    api.setCur(lo);
  };
  // People lanes: when each masked person is on screen.
  const lanes = project.people.slice(0, 4);
  return (
    <div
      ref={ref}
      className="timeline"
      onPointerDown={(e) => { (e.target as Element).setPointerCapture(e.pointerId); seek(e.clientX); }}
      onPointerMove={(e) => e.buttons && seek(e.clientX)}
    >
      {lanes.map((person, i) => (
        <div key={person.id} className="lane" style={{ top: 18 + i * 9 }}>
          {project.tracks.filter((t) => t.personId === person.id).map((t) => (
            <div key={t.id} className="seg-bar" style={{ left: pos(t.start), width: `calc(${pos(t.end)} - ${pos(t.start)} + 2px)`, opacity: decideTrack(project, t).mask ? 0.95 : 0.3 }} />
          ))}
        </div>
      ))}
      {api.cuts.map((c) => <div key={c} className="cut" style={{ left: pos(c) }} />)}
      {api.risks.map((r) => (
        <div key={r.id} className={'risk' + (api.reviewed.has(r.id) ? ' done' : '')} style={{ left: pos(r.from), width: `max(4px, calc(${pos(r.to)} - ${pos(r.from)}))` }} />
      ))}
      <div className="head" style={{ left: pos(api.cur) }} />
    </div>
  );
}

/** Thumb-friendly frame-by-frame scrubbing: drag left/right like a dial. */
function Jog({ api }: { api: ReviewApi }) {
  const start = useRef<{ x: number; f: number } | null>(null);
  return (
    <div
      className="jog"
      aria-label="프레임 조그"
      onPointerDown={(e) => { (e.target as Element).setPointerCapture(e.pointerId); api.setPlaying(false); start.current = { x: e.clientX, f: api.cur }; }}
      onPointerMove={(e) => { if (start.current) api.setCur(start.current.f + Math.round((e.clientX - start.current.x) / 14)); }}
      onPointerUp={() => (start.current = null)}
    />
  );
}

function SelectionActions({ api, project }: { api: ReviewApi; project: Project }) {
  const s = api.sel;
  if (!s) return <p className="muted">영상 속 박스를 누르면 선택돼요. 빠진 얼굴은 ‘박스 추가’로 직접 가릴 수 있어요.</p>;
  if (s.kind === 'manual') {
    return (
      <div className="risk-list">
        <p className="muted">직접 추가한 박스예요. 끌어서 옮기고, 오른쪽 아래 모서리를 끌어 크기를 바꿔요. 다른 프레임으로 이동해 위치를 맞추면 그 사이는 자동으로 이어져요.</p>
        <button className="btn sm" onClick={api.holdUntilHere}>📌 이 프레임까지 유지</button>
        <button className="btn sm danger" onClick={api.deleteManual}>박스 삭제</button>
      </div>
    );
  }
  const t = project.tracks.find((x) => x.id === s.id);
  if (!t) return null;
  const d = decideTrack(project, t);
  const person = project.people.find((x) => x.id === t.personId);
  const o = project.trackOverrides[t.id];
  return (
    <div className="risk-list">
      <p className="muted">{person?.name ?? '인물'} · {t.end - t.start + 1}프레임 등장 · 지금 {d.mask ? '가림' : '보임'}{o ? ' (직접 지정)' : ''}</p>
      <button className="btn sm primary" onClick={() => api.setTrackOverride(t.id, 'mask')}>이 얼굴 가리기</button>
      <button className="btn sm" onClick={() => api.setTrackOverride(t.id, 'show')}>가리지 않기 (얼굴 아님/보여도 됨)</button>
      {o && <button className="btn sm ghost" onClick={() => api.setTrackOverride(t.id, null)}>자동 판단으로 되돌리기</button>}
    </div>
  );
}

function RiskList({ api, onPick }: { api: ReviewApi; onPick?: () => void }) {
  if (!api.risks.length) return <p className="muted">자동 점검에서 위험 구간이 발견되지 않았어요. 그래도 한 번 재생해서 확인해 주세요.</p>;
  return (
    <div className="risk-list">
      {api.risks.map((r) => (
        <div
          key={r.id}
          className={'risk-item' + (api.reviewed.has(r.id) ? ' done' : '') + (api.cur >= r.from && api.cur <= r.to ? ' cur' : '')}
          onClick={() => { api.setPlaying(false); api.setCur(r.from); onPick?.(); }}
        >
          <span className="dot" />
          <span className="grow">{RISK_LABEL[r.kind]}</span>
          <span className="time">{r.from}–{r.to}</span>
        </div>
      ))}
    </div>
  );
}

function MobileReview({ project, api, onBack, onNext }: Props & { api: ReviewApi }) {
  const [sheet, setSheet] = useState<null | 'list' | 'box'>(null);
  const done = api.risks.length - api.pending.length;
  useEffect(() => {
    if (api.tapSel) setSheet('box');
  }, [api.tapSel]);
  return (
    <div className="m-review">
      <div className="row" style={{ padding: '8px 10px', paddingTop: 'calc(8px + env(safe-area-inset-top))', background: 'var(--surface)' }}>
        <button className="icon-btn" onClick={onBack} aria-label="뒤로">←</button>
        <div className="grow" style={{ fontWeight: 800 }}>검수 {done}/{api.risks.length}</div>
        <button className="btn sm" onClick={() => api.setShowOriginal(!api.showOriginal)}>{api.showOriginal ? '결과' : '원본'}</button>
        <button className="btn sm primary" disabled={api.pending.length > 0} onClick={onNext}>다음</button>
      </div>
      <Stage api={api} />
      <div className="panel">
        <div className="row">
          <button className="icon-btn" onClick={() => api.setPlaying(!api.playing)} aria-label="재생">{api.playing ? '❚❚' : '▶'}</button>
          <span className="time">{fmtTime(project.frames[api.cur]?.t ?? 0)}<br />#{api.cur}</span>
          <div className="grow"><Jog api={api} /></div>
        </div>
        <Timeline api={api} project={project} />
        <div className="row">
          <button className="btn sm" onClick={() => api.goRisk(-1)}>◀ 이전</button>
          <button className="btn primary grow" disabled={!api.riskAt || api.reviewed.has(api.riskAt.id)} onClick={api.markAllInView}>✓ 확인 완료</button>
          <button className="btn sm" onClick={() => api.goRisk(1)}>다음 ▶</button>
        </div>
        <div className="row">
          <button className="btn sm grow" onClick={() => api.addBox()}>＋ 박스 추가</button>
          <button className="btn sm grow" onClick={() => setSheet('list')}>위험 목록 ({api.pending.length})</button>
          <button className="btn sm" onClick={() => api.setShowBoxes(!api.showBoxes)}>{api.showBoxes ? '테두리 끄기' : '테두리'}</button>
        </div>
      </div>
      {sheet && (
        <>
          <div className="sheet-backdrop" onClick={() => { setSheet(null); if (sheet === 'box') api.setSel(null); }} />
          <div className="sheet" role="dialog">
            <div className="grab" />
            {sheet === 'list' ? (
              <>
                <h3>위험 구간 ({done}/{api.risks.length} 확인)</h3>
                <RiskList api={api} onPick={() => setSheet(null)} />
              </>
            ) : (
              <>
                <h3>선택한 얼굴</h3>
                <SelectionActions api={api} project={project} />
                <button className="btn block mt" onClick={() => { setSheet(null); api.setSel(null); }}>닫기</button>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function DesktopReview({ project, api, onBack, onNext }: Props & { api: ReviewApi }) {
  const done = api.risks.length - api.pending.length;
  return (
    <div className="d-review">
      <aside className="left">
        <h3>위험 구간 {done}/{api.risks.length}</h3>
        <div className="progress"><div style={{ width: `${api.risks.length ? (done / api.risks.length) * 100 : 100}%` }} /></div>
        <div className="mt"><RiskList api={api} /></div>
      </aside>
      <Stage api={api} />
      <aside className="right">
        <h3>선택</h3>
        <SelectionActions api={api} project={project} />
        <div className="mt risk-list">
          <button className="btn sm" onClick={() => api.addBox()}>＋ 박스 추가 (B)</button>
          <label className="switch">테두리 표시<input type="checkbox" checked={api.showBoxes} onChange={(e) => api.setShowBoxes(e.target.checked)} /></label>
          <label className="switch">원본 보기 (O)<input type="checkbox" checked={api.showOriginal} onChange={(e) => api.setShowOriginal(e.target.checked)} /></label>
        </div>
        <div className="mt kbd">
          <div><b>←</b><b>→</b> 프레임 이동 (Shift: 10프레임)</div>
          <div><b>Space</b> 재생/정지</div>
          <div><b>N</b><b>P</b> 다음/이전 위험 구간</div>
          <div><b>Enter</b> 확인 완료</div>
          <div><b>B</b> 박스 추가 · <b>K</b> 여기까지 유지 · <b>Del</b> 삭제</div>
        </div>
        <div className="mt risk-list">
          <button className="btn" onClick={onBack}>← 인물 선택</button>
          <button className="btn primary" disabled={api.pending.length > 0} onClick={onNext}>
            {api.pending.length ? `위험 구간 ${api.pending.length}개 남음` : '내보내기 →'}
          </button>
        </div>
      </aside>
      <div className="bottom">
        <div className="row">
          <button className="icon-btn primary" onClick={() => api.setPlaying(!api.playing)}>{api.playing ? '❚❚' : '▶'}</button>
          <button className="btn sm" onClick={() => api.setCur(api.cur - 1)}>◀ 1프레임</button>
          <button className="btn sm" onClick={() => api.setCur(api.cur + 1)}>1프레임 ▶</button>
          <span className="time">{fmtTime(project.frames[api.cur]?.t ?? 0)} · #{api.cur}/{api.n - 1}</span>
          <div className="grow" />
          <button className="btn sm" onClick={() => api.goRisk(-1)}>◀ 이전 위험</button>
          <button className="btn sm primary" disabled={!api.riskAt || api.reviewed.has(api.riskAt.id)} onClick={api.markAllInView}>✓ 확인 완료</button>
          <button className="btn sm" onClick={() => api.goRisk(1)}>다음 위험 ▶</button>
        </div>
        <Timeline api={api} project={project} />
        <Jog api={api} />
      </div>
    </div>
  );
}
