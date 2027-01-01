import { useMemo, type CSSProperties } from 'react';

/* 겨울 바다 배경. 첫 화면은 진한 판(Onboarding이 그린다), 그 밖의 화면은 App이 한 번만 까는 옅은 판(Ambience)을 쓴다.
   모든 레이어는 pointer-events: none 이고 색은 CSS 토큰에서만 가져온다. */

/** 첫 화면 배경 1: 아래로 갈수록 짙어지는 겨울 바다 + 흐린 색 동그라미 8개 */
type Blob = { left: number; top: number; size: number; color: string; mix: number; blur: number };

const BLUSH_BLOBS: Blob[] = [
  { left: 18, top: 8, size: 120, color: 'var(--point)', mix: 46, blur: 42 },
  { left: 62, top: 14, size: 90, color: 'var(--point)', mix: 38, blur: 38 },
  { left: 12, top: 24, size: 70, color: 'var(--brand)', mix: 42, blur: 32 },
  { left: 70, top: 40, size: 110, color: 'var(--ai)', mix: 34, blur: 48 },
  { left: 8, top: 62, size: 100, color: 'var(--point)', mix: 44, blur: 42 },
  { left: 34, top: 70, size: 80, color: 'var(--ai)', mix: 38, blur: 38 },
  { left: 74, top: 78, size: 90, color: 'var(--brand)', mix: 42, blur: 38 },
  { left: 48, top: 30, size: 60, color: 'var(--point)', mix: 32, blur: 35 },
];

export function BlushLayer({ blobs = BLUSH_BLOBS }: { blobs?: Blob[] }) {
  return (
    <div className="blush-layer" aria-hidden>
      {blobs.map((b, i) => (
        <span
          key={i}
          className="blush"
          style={
            {
              left: `${b.left}%`,
              top: `${b.top}%`,
              width: b.size,
              height: b.size,
              '--c': b.color,
              '--mix': `${b.mix}%`,
              '--b': `${b.blur}px`,
              '--d': `${10 + i * 1.7}s`,
              '--delay': `${-i * 1.3}s`,
              '--dx': `${(i % 2 === 0 ? -1 : 1) * (10 + i * 2)}px`,
              '--dy': `${(i % 3 === 0 ? 1 : -1) * (8 + i * 1.5)}px`,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

/** 눈송이 3단(먼/중간/가까운)의 층별 규칙 */
type SnowRule = {
  count: number;
  minSize: number;
  maxSize: number;
  minDur: number;
  maxDur: number;
  minO: number;
  maxO: number;
  blur: number;
  sway: number;
};

const SNOW_LAYERS: SnowRule[] = [
  { count: 16, minSize: 1.2, maxSize: 2, minDur: 24, maxDur: 32, minO: 0.28, maxO: 0.45, blur: 0.6, sway: 8 },
  { count: 10, minSize: 2.2, maxSize: 3.2, minDur: 16, maxDur: 22, minO: 0.5, maxO: 0.7, blur: 0, sway: 14 },
  { count: 5, minSize: 3.6, maxSize: 5, minDur: 10, maxDur: 14, minO: 0.75, maxO: 0.95, blur: 0, sway: 22 },
];

/** 씨앗을 고정해 난수를 만든다 — 서버와 브라우저가 같은 눈송이를 그린다 (하이드레이션 어긋남 방지) */
function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Flake = { left: number; size: number; dur: number; opacity: number; blur: number; sway: number; delay: number };

function makeFlakes(layers: SnowRule[], seed: number): Flake[] {
  const rand = seededRandom(seed);
  const flakes: Flake[] = [];
  for (const layer of layers) {
    for (let i = 0; i < layer.count; i++) {
      const dur = layer.minDur + rand() * (layer.maxDur - layer.minDur);
      flakes.push({
        left: -2 + rand() * 102,
        size: layer.minSize + rand() * (layer.maxSize - layer.minSize),
        dur,
        opacity: layer.minO + rand() * (layer.maxO - layer.minO),
        blur: layer.blur,
        sway: (rand() < 0.5 ? -1 : 1) * layer.sway,
        delay: -rand() * dur,
      });
    }
  }
  return flakes;
}

/** 첫 화면 배경 2: 거리별로 크기와 속도가 다른 눈 31개. 위치는 한 번만 만든다 */
export function SnowLayer({ layers = SNOW_LAYERS, seed = 20261215 }: { layers?: SnowRule[]; seed?: number }) {
  const flakes = useMemo(() => makeFlakes(layers, seed), [layers, seed]);
  return (
    <div className="snow-layer" aria-hidden>
      {flakes.map((f, i) => (
        <span
          key={i}
          className="snow-flake"
          style={
            {
              left: `${f.left.toFixed(2)}%`,
              width: `${f.size.toFixed(2)}px`,
              height: `${f.size.toFixed(2)}px`,
              '--d': `${f.dur.toFixed(2)}s`,
              '--delay': `${f.delay.toFixed(2)}s`,
              '--o': f.opacity.toFixed(3),
              '--fb': `${f.blur}px`,
              '--sway': `${f.sway}px`,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

/** 앱 안쪽 화면용 옅은 판: 동그라미 5개, 먼 눈과 중간 눈만 */
const SOFT_BLOBS: Blob[] = [
  { left: 58, top: 4, size: 150, color: 'var(--point)', mix: 40, blur: 54 },
  { left: -8, top: 20, size: 120, color: 'var(--ai)', mix: 32, blur: 50 },
  { left: 66, top: 46, size: 130, color: 'var(--brand)', mix: 30, blur: 56 },
  { left: 4, top: 66, size: 140, color: 'var(--point)', mix: 38, blur: 54 },
  { left: 52, top: 84, size: 110, color: 'var(--ai)', mix: 30, blur: 48 },
];

const SOFT_SNOW: SnowRule[] = [
  { count: 10, minSize: 1.2, maxSize: 2, minDur: 26, maxDur: 34, minO: 0.22, maxO: 0.38, blur: 0.6, sway: 8 },
  { count: 5, minSize: 2.2, maxSize: 3, minDur: 18, maxDur: 24, minO: 0.35, maxO: 0.5, blur: 0, sway: 14 },
];

/** 첫 화면이 아닌 모든 화면 뒤에 깔리는 배경. 화면이 스크롤돼도 제자리에 있다 */
export function Ambience() {
  return (
    <div className="ambience" aria-hidden>
      <BlushLayer blobs={SOFT_BLOBS} />
      <SnowLayer layers={SOFT_SNOW} seed={20261216} />
    </div>
  );
}
