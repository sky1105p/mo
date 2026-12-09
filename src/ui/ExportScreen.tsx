import { useEffect, useMemo, useRef, useState } from 'react';
import type { Project } from '../core/project';
import type { FrameInfo } from '../core/types';
import type { Analyzer } from '../video/analyzer';
import { exportVideo, outputSize, type ExportPreset, type ExportResult } from '../video/export';
import type { FrameSource } from '../video/player';
import { findLeaks, qualityReport, type Leak, type QualityReport } from '../video/verify';
import type { Session } from './App';
import { StylePanel, WatermarkPanel } from './StylePanel';
import { fmtTime, useWakeLock, type Layout } from './useLayout';

type Phase = 'setup' | 'encoding' | 'verifying' | 'done' | 'error';

export function ExportScreen({ layout, project: p, setProject, session, analyzer, onBack, goToFrame }: {
  layout: Layout;
  project: Project;
  setProject: (p: Project | ((q: Project) => Project)) => void;
  session: Session;
  analyzer: Analyzer;
  source: FrameSource | null;
  onBack: () => void;
  goToFrame: (f: number) => void;
}) {
  const [preset, setPreset] = useState<ExportPreset>('instagram');
  const [phase, setPhase] = useState<Phase>('setup');
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<ExportResult | null>(null);
  const [leaks, setLeaks] = useState<Leak[] | null>(null);
  const [quality, setQuality] = useState<QualityReport | null>(null);
  const [err, setErr] = useState('');
  const abort = useRef<AbortController | null>(null);
  useWakeLock(phase === 'encoding' || phase === 'verifying');
  const url = useMemo(() => (result ? URL.createObjectURL(result.file) : ''), [result]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);

  const [ow, oh] = outputSize(p.width, p.height, preset);

  const run = async () => {
    setErr('');
    setLeaks(null);
    setQuality(null);
    setPhase('encoding');
    setProgress(0);
    abort.current = new AbortController();
    try {
      const r = await exportVideo(session.file, p, { preset, onProgress: setProgress, signal: abort.current.signal });
      setResult(r);
      setPhase('verifying');
      setProgress(0);
      // Final safety check: run the face detector again on the exported video.
      const out: FrameInfo[] = [];
      await analyzer.analyze(r.file, 'balanced', 0, (fs) => out.push(...fs), (pr) => setProgress(pr.t / Math.max(0.001, pr.duration)));
      setLeaks(findLeaks(p, out, r.width, r.height));
      setQuality(await qualityReport(session.file, r.file, p).catch(() => null));
      setPhase('done');
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setPhase('error');
    }
  };

  const share = async () => {
    if (!result) return;
    const data = { files: [result.file], title: result.file.name };
    if (navigator.canShare?.(data)) await navigator.share(data).catch(() => {});
    else download();
  };
  const download = () => {
    const a = document.createElement('a');
    a.href = url;
    a.download = result!.file.name;
    a.click();
  };

  const wide = layout === 'desktop';
  return (
    <main className={'page' + (wide ? ' wide' : '')}>
      <h1 className="title">{phase === 'done' ? (leaks?.length ? '확인이 필요한 장면이 있어요' : '완성됐어요!') : '내보내기'}</h1>

      {(phase === 'setup' || phase === 'error') && (
        <div style={wide ? { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 } : undefined}>
          <div>
            <section className="card">
              <h3>화질</h3>
              <div className="seg">
                <button className={preset === 'instagram' ? 'on' : ''} onClick={() => setPreset('instagram')}>인스타그램 최적</button>
                <button className={preset === 'original' ? 'on' : ''} onClick={() => setPreset('original')}>원본 화질 유지</button>
              </div>
              <p className="muted mt">
                {preset === 'instagram'
                  ? `${ow}×${oh} · H.264 고화질 · MP4. 인스타그램 권장 규격에 맞춰 화질 손실을 줄여요.`
                  : `${ow}×${oh} · 원본 해상도 그대로, 높은 비트레이트로 저장해요.`}
                {' '}소리는 다시 압축하지 않고 그대로 옮기며, 위치 정보 등 메타데이터는 지워요.
              </p>
            </section>
            <section className="card">
              <h3>계정 표시 (워터마크)</h3>
              <WatermarkPanel value={p.watermark} onChange={(w) => setProject((q) => ({ ...q, watermark: w }))} />
            </section>
          </div>
          <section className="card">
            <h3>기본 가림 스타일</h3>
            <StylePanel value={p.style} onChange={(s) => setProject((q) => ({ ...q, style: s }))} />
          </section>
        </div>
      )}

      {(phase === 'encoding' || phase === 'verifying') && (
        <section className="card bracket">
          <div className="muted">{phase === 'encoding' ? '1/2 · 영상 만드는 중' : '2/2 · 가려지지 않은 얼굴이 없는지 다시 검사하는 중'}</div>
          <div className="big-num">{Math.round(progress * 100)}%</div>
          <div className="progress mt"><div style={{ width: `${progress * 100}%` }} /></div>
          <p className="muted mt">화면을 켜 둔 채로 기다려 주세요.</p>
        </section>
      )}

      {err && <div className="notice danger">오류: {err}</div>}

      {phase === 'done' && result && (
        <div style={wide ? { display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: 14, alignItems: 'start' } : undefined}>
          <section className="card">
            <video className="result-video" src={url} controls playsInline />
            <div className="row mt">
              <button className="btn primary grow" onClick={share}>{layout === 'mobile' ? '공유 (인스타그램)' : '공유'}</button>
              <button className="btn grow" onClick={download}>저장</button>
            </div>
            <p className="muted mt">{result.width}×{result.height} · {result.codec === 'avc' ? 'H.264' : 'HEVC'} · {(result.file.size / 1e6).toFixed(1)}MB</p>
          </section>
          <section className="card">
            <h3>최종 검사</h3>
            {leaks && leaks.length === 0 && <div className="notice">✓ 다시 검사한 결과, 가려야 할 얼굴이 보이는 장면은 발견되지 않았어요.</div>}
            {leaks && leaks.length > 0 && (
              <>
                <div className="notice danger">⚠ {leaks.length}개 장면에서 얼굴이 보일 수 있어요. 눌러서 확인하고 박스를 추가해 주세요.</div>
                <div className="risk-list mt">
                  {dedupe(leaks).slice(0, 50).map((l) => (
                    <div key={l.frame + ':' + l.box.x} className="risk-item" onClick={() => goToFrame(l.frame)}>
                      <span className="dot" />
                      <span className="grow">{l.reason === 'visible-face' ? '가려지지 않은 얼굴' : '가림 사이로 신원이 식별됨'}</span>
                      <span className="time">{fmtTime(l.t)}</span>
                    </div>
                  ))}
                </div>
              </>
            )}
            {quality && (
              <dl className="kv mt">
                <dt>화질 보존</dt>
                <dd>{quality.psnr >= 40 ? '매우 좋음' : quality.psnr >= 35 ? '좋음' : quality.psnr >= 30 ? '보통' : '낮음'} ({quality.psnr.toFixed(1)} dB)</dd>
                <dt>색 변화</dt>
                <dd>{Math.max(...quality.colorShift.map(Math.abs)) < 3 ? '거의 없음' : `있음 (R${quality.colorShift[0].toFixed(1)} G${quality.colorShift[1].toFixed(1)} B${quality.colorShift[2].toFixed(1)})`}</dd>
              </dl>
            )}
          </section>
        </div>
      )}

      <div className="bottom-bar" style={wide ? { position: 'static', background: 'none', border: 'none', padding: 0 } : undefined}>
        {(phase === 'setup' || phase === 'error') && (
          <>
            <button className="btn" onClick={onBack}>← 검수</button>
            <button className="btn primary" onClick={run}>영상 만들기</button>
          </>
        )}
        {phase === 'encoding' && <button className="btn block" onClick={() => { abort.current?.abort(); setPhase('setup'); }}>취소</button>}
        {phase === 'done' && (
          <>
            <button className="btn" onClick={onBack}>← 검수로</button>
            <button className="btn" onClick={() => setPhase('setup')}>설정 바꿔 다시 만들기</button>
          </>
        )}
      </div>
    </main>
  );
}

function dedupe(leaks: Leak[]): Leak[] {
  const out: Leak[] = [];
  for (const l of leaks) if (!out.some((o) => Math.abs(o.frame - l.frame) < 15 && Math.abs(o.box.x - l.box.x) < l.box.w)) out.push(l);
  return out;
}
