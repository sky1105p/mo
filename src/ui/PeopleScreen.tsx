import { useState } from 'react';
import { matchReference, mergePeople } from '../core/build';
import type { Project } from '../core/project';
import type { Analyzer } from '../video/analyzer';
import type { FrameSource } from '../video/player';
import { StylePanel } from './StylePanel';
import type { Layout } from './useLayout';

export function PeopleScreen({ layout, project: p, setProject, analyzer, onNext }: {
  layout: Layout;
  project: Project;
  setProject: (p: Project | ((q: Project) => Project)) => void;
  source: FrameSource | null;
  analyzer: Analyzer;
  onNext: () => void;
}) {
  const [mergeFrom, setMergeFrom] = useState<number | null>(null);
  const [msg, setMsg] = useState('');
  const [styleFor, setStyleFor] = useState<number | null>(null);
  const sel = new Set(p.selected);
  const last = p.frames[p.frames.length - 1];
  const spf = last ? (last.t + last.d) / p.frames.length : 1 / 30;
  const masked = (id: number) => (p.mode === 'all-except' ? !sel.has(id) : sel.has(id));

  const toggle = (id: number) => {
    if (mergeFrom !== null) {
      if (mergeFrom !== id) setProject((q) => mergePeople(q, mergeFrom, id));
      setMergeFrom(null);
      setMsg('두 인물을 하나로 합쳤어요.');
      return;
    }
    setProject((q) => ({ ...q, selected: sel.has(id) ? q.selected.filter((x) => x !== id) : [...q.selected, id] }));
  };

  const addReference = async (files: FileList | null) => {
    if (!files?.length) return;
    let hits = 0;
    const next = new Set(p.selected);
    for (const f of files) {
      const faces = await analyzer.embedImage(await createImageBitmap(f));
      for (const face of faces) {
        const m = matchReference(p, face.embedding);
        if (m) {
          next.add(m.personId);
          hits++;
        }
      }
    }
    setProject((q) => ({ ...q, selected: [...next] }));
    setMsg(hits ? `기준 사진과 같은 인물 ${hits}명을 찾아 선택했어요.` : '기준 사진의 얼굴과 일치하는 인물을 찾지 못했어요.');
  };

  return (
    <main className={'page' + (layout === 'desktop' ? ' wide' : '')}>
      <h1 className="title">누구를 가릴까요?</h1>
      <p className="sub">영상에서 {p.people.length}명을 찾았어요. 같은 사람이 둘로 나뉘었으면 ‘합치기’를 눌러 주세요.</p>

      <section className="card">
        <div className="seg">
          <button className={p.mode === 'all-except' ? 'on' : ''} onClick={() => setProject((q) => ({ ...q, mode: 'all-except', selected: [] }))}>모두 가리기 (일부 제외)</button>
          <button className={p.mode === 'only-selected' ? 'on' : ''} onClick={() => setProject((q) => ({ ...q, mode: 'only-selected', selected: [] }))}>고른 사람만 가리기</button>
        </div>
        <p className="muted mt">
          {p.mode === 'all-except'
            ? '모든 얼굴을 가려요. 보여도 되는 사람(예: 본인)을 눌러 선택하세요. 확신이 없는 얼굴은 안전하게 가려 둡니다.'
            : '선택한 사람만 가려요. 판정이 애매한 얼굴은 안전하게 가린 뒤 검수 단계에서 확인하도록 표시해요.'}
        </p>
        <div className="row mt" style={{ flexWrap: 'wrap' }}>
          <label className="btn sm">
            📷 기준 사진으로 찾기
            <input type="file" accept="image/*" multiple hidden onChange={(e) => addReference(e.target.files)} />
          </label>
          <button className={'btn sm' + (mergeFrom !== null ? ' primary' : '')} onClick={() => { setMergeFrom(mergeFrom === null ? -1 : null); setMsg(''); }}>
            {mergeFrom === null ? '🔗 합치기' : '합칠 인물을 차례로 누르세요 (취소)'}
          </button>
        </div>
        {msg && <div className="notice">{msg}</div>}
      </section>

      <div className="people">
        {p.people.map((person) => (
          <div
            key={person.id}
            className={'person' + (masked(person.id) ? ' masked' : '') + (mergeFrom === person.id ? ' merge-pick' : '')}
            onClick={() => (mergeFrom === -1 ? setMergeFrom(person.id) : toggle(person.id))}
          >
            <span className={'badge' + (masked(person.id) ? '' : ' show')}>{masked(person.id) ? '가림' : '보임'}</span>
            {person.thumb ? <img src={person.thumb} alt={person.name} /> : <div className="ph" />}
            <div className="name">{person.name}</div>
            <div className="meta">{(person.frameCount * spf).toFixed(1)}초 등장</div>
            <button className="btn ghost sm" onClick={(e) => { e.stopPropagation(); setStyleFor(styleFor === person.id ? null : person.id); }}>스타일</button>
          </div>
        ))}
      </div>

      <section className="card mt">
        <h3>{styleFor ? `${p.people.find((x) => x.id === styleFor)?.name} 가림 스타일` : '기본 가림 스타일'}</h3>
        <StylePanel
          value={styleFor ? { ...p.style, ...(p.personStyles[styleFor] ?? {}) } : p.style}
          onChange={(s) =>
            setProject((q) => (styleFor ? { ...q, personStyles: { ...q.personStyles, [styleFor]: s } } : { ...q, style: s }))
          }
        />
        {styleFor && <button className="btn sm mt" onClick={() => setStyleFor(null)}>기본 스타일 편집으로</button>}
      </section>

      <div className="bottom-bar" style={layout === 'desktop' ? { position: 'static', background: 'none', border: 'none', padding: 0 } : undefined}>
        <button className="btn primary block" onClick={onNext}>검수 시작</button>
      </div>
    </main>
  );
}
