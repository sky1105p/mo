import { useRef, useState } from 'react';
import type { Project } from '../core/project';
import { loadCheckpoint, loadProject } from '../storage/db';
import type { DetectPreset } from '../video/analyzer';
import { probe, videoKey, type VideoInfo } from '../video/probe';
import type { Session } from './App';
import type { Layout } from './useLayout';

export interface StartOptions {
  preset: DetectPreset;
  key: string;
}

const PRESETS: [DetectPreset, string, string][] = [
  ['fast', '빠르게', '가까이 찍은 얼굴 위주'],
  ['balanced', '균형', '대부분의 영상에 권장'],
  ['precise', '정밀', '멀리 있는 작은 얼굴까지'],
];

export function HomeScreen({ layout, onStart }: { layout: Layout; onStart: (s: Session, resumed?: Project) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [info, setInfo] = useState<VideoInfo | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [preset, setPreset] = useState<DetectPreset>(layout === 'desktop' ? 'precise' : 'balanced');
  const [saved, setSaved] = useState<Project | null>(null);
  const [ckpt, setCkpt] = useState(0);

  const pick = async (f: File | undefined) => {
    if (!f) return;
    setErr('');
    setInfo(null);
    setFile(f);
    setBusy(true);
    try {
      const i = await probe(f);
      setInfo(i);
      const key = videoKey(f);
      setSaved(await loadProject(key).catch(() => null));
      setCkpt((await loadCheckpoint(key).catch(() => null))?.length ?? 0);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const start = (resume?: Project) => {
    if (!file || !info) return;
    onStart({ file, info, start: { preset, key: videoKey(file) } }, resume);
  };

  return (
    <main className="page">
      <h1 className="title">영상 속 얼굴,<br />빈틈없이 가려 드려요</h1>
      <p className="sub">영상은 이 기기 밖으로 전송되지 않아요. 모든 처리는 브라우저 안에서만 이루어집니다.</p>

      <div
        className="card dropzone bracket"
        onClick={() => input.current?.click()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          pick(e.dataTransfer.files[0]);
        }}
      >
        <span className="big">{file ? file.name : '영상 선택하기'}</span>
        <span className="muted">{busy ? '영상 정보를 읽는 중…' : layout === 'mobile' ? '탭해서 갤러리에서 영상 고르기' : '클릭하거나 파일을 끌어다 놓으세요'}</span>
        <input ref={input} type="file" accept="video/*" hidden onChange={(e) => pick(e.target.files?.[0])} />
      </div>

      {err && <div className="notice danger">{err}</div>}

      {info && (
        <>
          <section className="card">
            <h3>영상 정보</h3>
            <dl className="kv">
              <dt>해상도</dt><dd>{info.width}×{info.height}{info.rotation ? ` (회전 ${info.rotation}°)` : ''}</dd>
              <dt>길이</dt><dd>{Math.floor(info.duration / 60)}분 {Math.round(info.duration % 60)}초 · {info.frameCount.toLocaleString()}프레임</dd>
              <dt>프레임</dt><dd>{info.fps.toFixed(2)}fps {info.vfr ? '· 가변(VFR)' : '· 고정'}</dd>
              <dt>코덱</dt><dd>{(info.codec ?? '?').toUpperCase()} / {info.container}{info.audioCodec ? ` · 오디오 ${info.audioCodec.toUpperCase()}` : ' · 오디오 없음'}</dd>
              <dt>색</dt><dd>{info.hdr ? `HDR (${info.transfer})` : 'SDR'}{info.primaries ? ` · ${info.primaries}` : ''}</dd>
              {info.bitrate ? (<><dt>비트레이트</dt><dd>{(info.bitrate / 1e6).toFixed(1)} Mbps</dd></>) : null}
            </dl>
            {info.warnings.map((w) => (
              <div key={w} className={'notice' + (info.canDecode ? '' : ' danger')}>{w}</div>
            ))}
          </section>

          {saved && (
            <section className="card">
              <h3>이어서 하기</h3>
              <p className="muted">이 영상의 작업 기록이 있어요. 검수 {saved.reviewed.length}건 완료 상태에서 이어서 할 수 있어요.</p>
              <button className="btn primary block" onClick={() => start(saved)}>이어서 검수하기</button>
            </section>
          )}

          <section className="card">
            <h3>얼굴 찾기 정밀도</h3>
            <div className="seg" role="radiogroup">
              {PRESETS.map(([k, label]) => (
                <button key={k} className={preset === k ? 'on' : ''} onClick={() => setPreset(k)} role="radio" aria-checked={preset === k}>{label}</button>
              ))}
            </div>
            <p className="muted mt">{PRESETS.find((p) => p[0] === preset)![2]}. 정밀할수록 오래 걸리지만 놓치는 얼굴이 줄어요.</p>
            {ckpt > 0 && <div className="notice">지난번 분석이 {ckpt.toLocaleString()}프레임까지 진행됐어요. 시작하면 그 지점부터 이어서 분석합니다.</div>}
          </section>
        </>
      )}

      <div className="bottom-bar" style={layout === 'desktop' ? { position: 'static', background: 'none', border: 'none', padding: 0 } : undefined}>
        <button className="btn primary block" disabled={!info || !info.canDecode} onClick={() => start()}>
          {saved ? '처음부터 다시 분석' : '얼굴 분석 시작'}
        </button>
      </div>
    </main>
  );
}
