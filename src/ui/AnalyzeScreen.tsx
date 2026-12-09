import { useEffect, useRef, useState } from 'react';
import { analyzeFrames } from '../core/build';
import { newProject, type Project } from '../core/project';
import type { FrameInfo } from '../core/types';
import { clearCheckpoint, loadCheckpoint, saveCheckpoint, saveProject } from '../storage/db';
import type { Analyzer, AnalyzeProgress } from '../video/analyzer';
import { FrameSource } from '../video/player';
import type { Session } from './App';
import { useWakeLock } from './useLayout';

export function AnalyzeScreen({ analyzer, session, onDone, onCancel }: {
  analyzer: Analyzer;
  session: Session;
  onDone: (p: Project) => void;
  onCancel: () => void;
}) {
  const [prog, setProg] = useState<AnalyzeProgress>({ t: 0, duration: session.info.duration, speed: 0 });
  const [phase, setPhase] = useState('AI 모델 준비 중…');
  const [provider, setProvider] = useState('');
  const [faces, setFaces] = useState(0);
  const [err, setErr] = useState('');
  const started = useRef(false);
  const cancelled = useRef(false);
  useWakeLock(true);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const key = session.start.key;
    (async () => {
      try {
        setProvider(await analyzer.whenReady());
        const frames: FrameInfo[] = (await loadCheckpoint(key)) ?? [];
        const resumeFrom = frames.length ? frames[frames.length - 1].t + frames[frames.length - 1].d / 2 : 0;
        let lastSave = frames.length;
        let first = frames.length > 0;
        setPhase('얼굴을 찾는 중…');
        const { width, height } = await analyzer.analyze(
          session.file,
          session.start.preset,
          resumeFrom,
          (fs) => {
            if (first && fs.length) {
              // Resumed: the first new frame is not a real scene cut.
              fs[0].sceneCut = false;
              first = false;
            }
            for (const f of fs) frames.push(f);
            setFaces((n) => n + fs.reduce((a, f) => a + f.detections.length, 0));
            if (frames.length - lastSave > 300) {
              lastSave = frames.length;
              saveCheckpoint(key, frames).catch(() => {});
            }
          },
          setProg,
        );
        if (cancelled.current) {
          await saveCheckpoint(key, frames).catch(() => {});
          return;
        }
        setPhase('같은 사람끼리 묶는 중…');
        await new Promise((r) => setTimeout(r, 30));
        const { tracks, people } = analyzeFrames(frames, 45);
        const p = newProject({ key, fileName: session.file.name, width, height, frames, tracks, people });
        setPhase('인물 사진 만드는 중…');
        const src = new FrameSource(session.file);
        await src.init(width, height, 1280);
        for (const person of p.people.slice(0, 60)) person.thumb = await src.thumb(frames, person.thumbFrame, person.thumbBox);
        src.dispose();
        await saveProject(p);
        await clearCheckpoint(key);
        onDone(p);
      } catch (e) {
        setErr(e instanceof Error ? e.message : String(e));
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pct = Math.min(100, (prog.t / Math.max(0.001, prog.duration)) * 100);
  const fps = session.info.fps || 30;
  const remain = prog.speed > 0 ? ((prog.duration - prog.t) * fps) / prog.speed : 0;

  return (
    <main className="page">
      <h1 className="title">{phase}</h1>
      <p className="sub">화면을 켜 둔 채로 기다려 주세요. 중간에 앱을 닫아도 다음에 이어서 분석할 수 있어요.</p>
      <section className="card bracket">
        <div className="big-num">{pct.toFixed(0)}%</div>
        <div className="progress mt"><div style={{ width: `${pct}%` }} /></div>
        <dl className="kv mt">
          <dt>처리 속도</dt><dd>{prog.speed ? `${prog.speed.toFixed(1)} 프레임/초` : '-'}</dd>
          <dt>남은 시간</dt><dd>{remain ? `약 ${Math.ceil(remain / 60)}분` : '계산 중'}</dd>
          <dt>찾은 얼굴</dt><dd>{faces.toLocaleString()}회</dd>
          <dt>가속</dt><dd>{provider === 'webgpu' ? 'GPU 가속' : provider ? 'CPU' : '-'}</dd>
        </dl>
      </section>
      {err && <div className="notice danger">분석 중 오류: {err}</div>}
      <div className="bottom-bar">
        <button className="btn block" onClick={() => { cancelled.current = true; analyzer.cancel(); onCancel(); }}>중단 (나중에 이어서)</button>
      </div>
    </main>
  );
}
