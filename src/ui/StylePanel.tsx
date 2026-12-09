import type { WatermarkOptions } from '../core/project';
import type { MaskStyle, StyleOptions } from '../core/types';

const STYLES: [MaskStyle, string, string][] = [
  ['sticker', '😊', '스티커'],
  ['mosaic', '▦', '모자이크'],
  ['blur', '◍', '블러'],
  ['solid', '●', '단색'],
];
const EMOJIS = ['😊', '🙂', '😎', '🐣', '🌼', '⭐', '💛', '🐻', '🐰', '🍀'];

export function StylePanel({ value, onChange, compact }: { value: StyleOptions; onChange: (s: StyleOptions) => void; compact?: boolean }) {
  const set = (p: Partial<StyleOptions>) => onChange({ ...value, ...p });
  return (
    <div>
      <div className="style-grid">
        {STYLES.map(([k, ico, label]) => (
          <button key={k} className={'style-opt' + (value.style === k ? ' on' : '')} onClick={() => set({ style: k })}>
            <span className="ico">{ico}</span>
            {label}
          </button>
        ))}
      </div>
      {value.style === 'sticker' && (
        <div className="field">
          스티커 고르기
          <div className="emoji-row">
            {EMOJIS.map((e) => (
              <button key={e} className={value.sticker === e ? 'on' : ''} onClick={() => set({ sticker: e })}>{e}</button>
            ))}
          </div>
        </div>
      )}
      {value.style === 'mosaic' && (
        <>
          <label className="field">
            모자이크 굵기 (얼굴 폭에 칸 {value.mosaicBlocks}개 · 적을수록 안전)
            <input type="range" min={4} max={12} value={value.mosaicBlocks} onChange={(e) => set({ mosaicBlocks: +e.target.value })} />
          </label>
          {!compact && (
            <label className="switch">
              복원 방지 잡음 추가 (조금 거칠어 보여요)
              <input type="checkbox" checked={value.mosaicNoise} onChange={(e) => set({ mosaicNoise: e.target.checked })} />
            </label>
          )}
        </>
      )}
      {value.style === 'blur' && (
        <label className="field">
          흐림 강도
          <input type="range" min={0.2} max={0.6} step={0.05} value={value.blurStrength} onChange={(e) => set({ blurStrength: +e.target.value })} />
        </label>
      )}
      {value.style === 'solid' && (
        <label className="field">
          색상
          <input type="color" value={value.solidColor} onChange={(e) => set({ solidColor: e.target.value })} />
        </label>
      )}
      {value.style !== 'sticker' && (
        <div className="field">
          모양
          <div className="seg">
            <button className={value.shape === 'ellipse' ? 'on' : ''} onClick={() => set({ shape: 'ellipse' })}>타원</button>
            <button className={value.shape === 'rounded' ? 'on' : ''} onClick={() => set({ shape: 'rounded' })}>둥근 사각형</button>
          </div>
        </div>
      )}
      {value.style === 'blur' && <p className="muted">블러는 모자이크·스티커보다 복원 위험이 높아요. 민감한 영상은 스티커나 단색을 권장해요.</p>}
    </div>
  );
}

export function WatermarkPanel({ value, onChange }: { value: WatermarkOptions; onChange: (w: WatermarkOptions) => void }) {
  const set = (p: Partial<WatermarkOptions>) => onChange({ ...value, ...p });
  return (
    <div>
      <label className="switch">
        계정 표시 넣기
        <input type="checkbox" checked={value.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
      </label>
      {value.enabled && (
        <>
          <label className="field">
            표시할 글자
            <input type="text" value={value.text} onChange={(e) => set({ text: e.target.value })} />
          </label>
          <div className="field">
            위치
            <div className="seg">
              {([['top-left', '↖'], ['top-right', '↗'], ['bottom-left', '↙'], ['bottom-center', '↓'], ['bottom-right', '↘']] as const).map(([k, l]) => (
                <button key={k} className={value.position === k ? 'on' : ''} onClick={() => set({ position: k })}>{l}</button>
              ))}
            </div>
          </div>
          <label className="field">
            크기
            <input type="range" min={0.025} max={0.08} step={0.005} value={value.size} onChange={(e) => set({ size: +e.target.value })} />
          </label>
          <label className="field">
            불투명도
            <input type="range" min={0.3} max={1} step={0.05} value={value.opacity} onChange={(e) => set({ opacity: +e.target.value })} />
          </label>
        </>
      )}
    </div>
  );
}
