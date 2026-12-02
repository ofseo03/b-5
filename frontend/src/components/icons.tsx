import type { ReactNode } from 'react';

/** 라인 아이콘 세트 (24px 그리드, currentColor). 이모지 대신 내비게이션·버튼에 쓴다 */
type IconProps = { size?: number; filled?: boolean };

function Svg({ size = 24, children, filled }: IconProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export const HomeIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 10.5 12 4l8 6.5V19a1.5 1.5 0 0 1-1.5 1.5H15v-5.5H9v5.5H5.5A1.5 1.5 0 0 1 4 19z" />
  </Svg>
);

export const HeartIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 20s-7.5-4.6-7.5-10.1A4.4 4.4 0 0 1 12 7.3a4.4 4.4 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z" />
  </Svg>
);

export const ChatIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M20 11.5a7.5 7 0 0 1-10.6 6.4L4.5 19.5l1.4-4A7 7 0 0 1 4.5 11.5 7.5 7 0 0 1 20 11.5z" />
  </Svg>
);

export const UserIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="8" r="3.8" />
    <path d="M4.5 20a7.5 7.5 0 0 1 15 0" />
  </Svg>
);

export const MoreIcon = (p: IconProps) => (
  <Svg {...p} filled>
    <circle cx="5.5" cy="12" r="1.6" stroke="none" />
    <circle cx="12" cy="12" r="1.6" stroke="none" />
    <circle cx="18.5" cy="12" r="1.6" stroke="none" />
  </Svg>
);

export const InfoIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 11v5M12 8h.01" />
  </Svg>
);

export const CloseIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6 6l12 12M18 6 6 18" />
  </Svg>
);

export const ThumbIcon = (p: IconProps) => (
  <Svg {...p} filled>
    <path
      stroke="none"
      d="M7 10h2.6l2.7-5.4a1.6 1.6 0 0 1 3 .9L14.8 9H19a1.8 1.8 0 0 1 1.8 2.1l-1.2 6.6A2 2 0 0 1 17.6 19H9a2 2 0 0 1-2-2zM3.5 10H5v9H3.5a.5.5 0 0 1-.5-.5v-8a.5.5 0 0 1 .5-.5z"
    />
  </Svg>
);

/** 로고 별 (B-Five의 다섯 꼭짓점) */
export function LogoStar({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="bfive-star" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#8ee6cf" />
          <stop offset="0.55" stopColor="#8f7bff" />
          <stop offset="1" stopColor="#6a4fe8" />
        </linearGradient>
      </defs>
      <path
        d="M16 3.2c.7 0 1.3.4 1.6 1l3 6.2 6.8 1c1.5.2 2 2 1 3l-4.9 4.8 1.2 6.8c.2 1.4-1.3 2.5-2.6 1.8L16 24.6l-6.1 3.2c-1.3.7-2.8-.4-2.6-1.8l1.2-6.8-4.9-4.8c-1-1-.5-2.8 1-3l6.8-1 3-6.2c.3-.6.9-1 1.6-1z"
        fill="url(#bfive-star)"
      />
    </svg>
  );
}
