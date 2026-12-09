import { useEffect, useMemo, useRef, useState } from 'react';
import type { Project } from '../core/project';
import { saveProject } from '../storage/db';
import { Analyzer } from '../video/analyzer';
import type { VideoInfo } from '../video/probe';
import { FrameSource } from '../video/player';
import { AnalyzeScreen } from './AnalyzeScreen';
import { ExportScreen } from './ExportScreen';
import { HomeScreen, type StartOptions } from './HomeScreen';
import { PeopleScreen } from './PeopleScreen';
import { ReviewScreen } from './ReviewScreen';
import { useLayout, type Layout } from './useLayout';

export type Step = 'home' | 'analyze' | 'people' | 'review' | 'export';

export interface Session {
  file: File;
  info: VideoInfo;
  start: StartOptions;
}

const STEPS: [Step, string][] = [
  ['home', '영상'],
  ['analyze', '분석'],
  ['people', '인물'],
  ['review', '검수'],
  ['export', '내보내기'],
];

export function App() {
  const [layout, setLayout] = useLayout();
  const [step, setStep] = useState<Step>('home');
  const [session, setSession] = useState<Session | null>(null);
  const [project, setProjectState] = useState<Project | null>(null);
  const [source, setSource] = useState<FrameSource | null>(null);
  const analyzerRef = useRef<Analyzer | null>(null);
  const analyzer = useMemo(() => (analyzerRef.current ??= new Analyzer()), []);

  // Debounced autosave so a long review can be resumed later.
  const saveTimer = useRef<number>(0);
  const setProject = (p: Project | ((q: Project) => Project)) => {
    setProjectState((prev) => {
      const next = typeof p === 'function' ? (prev ? p(prev) : prev) : p;
      if (next) {
        clearTimeout(saveTimer.current);
        saveTimer.current = window.setTimeout(() => saveProject(next).catch(console.error), 800);
      }
      return next;
    });
  };

  useEffect(() => {
    if (!session || !project) return;
    const maxSide = layout === 'mobile' ? 1280 : 1920;
    const s = new FrameSource(session.file);
    let alive = true;
    s.init(project.width, project.height, maxSide).then(() => alive && setSource(s));
    return () => {
      alive = false;
      s.dispose();
      setSource(null);
    };
    // Re-open only when the file or dimensions change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.file, project?.width, project?.height, layout]);

  const idx = STEPS.findIndex(([s]) => s === step);
  const fullBleed = step === 'review' && layout === 'mobile';

  return (
    <div className="app" data-layout={layout}>
      {!fullBleed && (
        <header className="topbar">
          <div className="logo" onClick={() => step !== 'analyze' && setStep('home')} role="button">
            <span className="logo-mark">▦</span>얼굴 모자이크
          </div>
          <div className="spacer" />
          <nav className="steps" aria-label="진행 단계">
            {STEPS.map(([s, label], i) => (
              <span key={s} className="row" style={{ gap: 4 }}>
                <span className={'dot' + (i <= idx ? ' on' : '')} />
                {layout === 'desktop' && <span className={i === idx ? 'on' : ''}>{label}</span>}
              </span>
            ))}
          </nav>
          <LayoutSwitch layout={layout} set={setLayout} />
        </header>
      )}
      {step === 'home' && (
        <HomeScreen
          layout={layout}
          onStart={(s, resumed) => {
            setSession(s);
            if (resumed) {
              setProject(resumed);
              setStep('review');
            } else setStep('analyze');
          }}
        />
      )}
      {step === 'analyze' && session && (
        <AnalyzeScreen
          analyzer={analyzer}
          session={session}
          onCancel={() => setStep('home')}
          onDone={(p) => {
            setProject(p);
            setStep('people');
          }}
        />
      )}
      {step === 'people' && project && session && (
        <PeopleScreen layout={layout} project={project} setProject={setProject} source={source} analyzer={analyzer} onNext={() => setStep('review')} />
      )}
      {step === 'review' && project && session && (
        <ReviewScreen
          layout={layout}
          project={project}
          setProject={setProject}
          source={source}
          onBack={() => setStep('people')}
          onNext={() => setStep('export')}
        />
      )}
      {step === 'export' && project && session && (
        <ExportScreen layout={layout} project={project} setProject={setProject} session={session} analyzer={analyzer} source={source} onBack={() => setStep('review')} goToFrame={(f) => {
          sessionStorage.setItem('jumpFrame', String(f));
          setStep('review');
        }} />
      )}
    </div>
  );
}

function LayoutSwitch({ layout, set }: { layout: Layout; set: (l: Layout | 'auto') => void }) {
  return (
    <button className="btn ghost sm" onClick={() => set(layout === 'mobile' ? 'desktop' : 'mobile')} title="화면 전환">
      {layout === 'mobile' ? '🖥️' : '📱'}
    </button>
  );
}
