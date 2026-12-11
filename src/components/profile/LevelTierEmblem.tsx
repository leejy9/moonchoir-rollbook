import React from 'react';

export interface LevelTierEmblemProps {
  level: number;
  size?: number;
}

/**
 * 6단계 단원 레벨별 단색/듀오톤 SVG 엠블럼 (Plan 24 T4).
 * Raw hex 미사용: 부모 color(currentColor)와 fillOpacity만 사용해 라이트·다크 모드 및 토큰 가드 준수.
 */
export const LevelTierEmblem: React.FC<LevelTierEmblemProps> = ({ level, size = 22 }) => {
  switch (level) {
    case 1:
      // Lv.1 새내기: 여린 새싹
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M12 20V11"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <path
            d="M12 13C12 8.5 15.2 6 19 6C19 10.2 16.2 13 12 13Z"
            fill="currentColor"
            fillOpacity="0.22"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <path
            d="M12 15C12 11.2 9.4 9 6 9C6 12.6 8.4 15 12 15Z"
            fill="currentColor"
            fillOpacity="0.16"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 2:
      // Lv.2 첫걸음: 8분 음표
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M11 17V6L18 4.5V15"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <ellipse
            cx="8.5"
            cy="17.5"
            rx="2.8"
            ry="2.2"
            fill="currentColor"
            fillOpacity="0.24"
            stroke="currentColor"
            strokeWidth="1.8"
          />
          <ellipse
            cx="15.5"
            cy="15.5"
            rx="2.8"
            ry="2.2"
            fill="currentColor"
            fillOpacity="0.24"
            stroke="currentColor"
            strokeWidth="1.8"
          />
        </svg>
      );
    case 3:
      // Lv.3 꾸준한: 메트로놈 박자
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M7.5 19.5L10.5 5.5H13.5L16.5 19.5H7.5Z"
            fill="currentColor"
            fillOpacity="0.16"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <path
            d="M12 16L17.5 8.5"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <circle cx="15.6" cy="11.1" r="1.4" fill="currentColor" />
          <path d="M6 19.5H18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    case 4:
      // Lv.4 든든한: 3화음 파형
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="8.5" fill="currentColor" fillOpacity="0.14" stroke="currentColor" strokeWidth="1.6" />
          <path
            d="M8 14V10M12 16.5V7.5M16 14V10"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
          />
        </svg>
      );
    case 5:
      // Lv.5 기둥: 클래식 홀 기둥
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M5 7H19M6.5 19H17.5" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
          <rect
            x="7.5"
            y="7"
            width="9"
            height="12"
            rx="1"
            fill="currentColor"
            fillOpacity="0.18"
            stroke="currentColor"
            strokeWidth="1.6"
          />
          <path d="M10.5 9.5V16.5M13.5 9.5V16.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          <path d="M6 5L12 3L18 5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    default:
      // Lv.6 문콰이어의 목소리: 달빛과 별 엠블럼
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M15.8 16.6A6.8 6.8 0 0 1 8.4 6.2A7.2 7.2 0 1 0 18.2 15.9A6.9 6.9 0 0 1 15.8 16.6Z"
            fill="currentColor"
            fillOpacity="0.25"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <path
            d="M16.5 5.2L17.2 7.1L19.1 7.8L17.2 8.5L16.5 10.4L15.8 8.5L13.9 7.8L15.8 7.1L16.5 5.2Z"
            fill="currentColor"
          />
        </svg>
      );
  }
};
