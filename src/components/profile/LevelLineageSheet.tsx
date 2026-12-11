import React from 'react';
import { LEVEL_TIERS, type MemberLevelInfo } from '../../utils/memberProgress';
import { LevelTierEmblem } from './LevelTierEmblem';

export interface LevelLineageSheetProps {
  levelInfo: MemberLevelInfo;
  part?: string;
  onClose: () => void;
}

export const LevelLineageSheet: React.FC<LevelLineageSheetProps> = ({
  levelInfo,
  part,
  onClose,
}) => {
  const partText = (part || '').trim() || '단원';
  const totalTiers = LEVEL_TIERS.length;
  const isMaxLevel = levelInfo.nextMin === null;
  const rangeLabel = isMaxLevel
    ? `${levelInfo.minAttendance}회 이상`
    : `${levelInfo.minAttendance}회 ~ ${levelInfo.nextMin}회`;

  return (
    <div
      className="profile-sheet-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="level-lineage-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="profile-sheet-content level-lineage-sheet">
        <div className="profile-sheet-header">
          <h2 id="level-lineage-title" className="profile-sheet-title">
            내 레벨 계보
          </h2>
          <button
            type="button"
            className="profile-sheet-close-btn"
            onClick={onClose}
            aria-label="닫기"
          >
            ×
          </button>
        </div>

        {/* Current Level Hero Box */}
        <div className={`level-lineage-current-box${isMaxLevel ? ' is-max' : ''}`}>
          <div className="level-lineage-hero-top">
            <div className={`level-lineage-hero-emblem${isMaxLevel ? ' is-max' : ''}`}>
              <LevelTierEmblem level={levelInfo.level} size={24} />
            </div>
            <div className="level-lineage-hero-meta">
              <div className="level-lineage-current-header">
                <span className="level-lineage-step-label">
                  {`현재 단계 · ${levelInfo.level}/${totalTiers}`}
                </span>
                <span className={`level-lineage-remaining-pill${isMaxLevel ? ' is-max' : ''}`}>
                  {levelInfo.summaryText || '최고 단계 달성'}
                </span>
              </div>
              <div className="level-lineage-current-title">
                {`Lv.${levelInfo.level} ${levelInfo.name}`}
              </div>
            </div>
          </div>

          <div className="level-lineage-progress-block">
            <div
              className="level-lineage-progress-track"
              role="progressbar"
              aria-valuenow={levelInfo.progressPercent}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="현재 레벨 진행률"
            >
              <div
                className={`level-lineage-progress-fill${isMaxLevel ? ' is-max' : ''}`}
                style={{ width: `${levelInfo.progressPercent}%` }}
              />
            </div>
            <div className="level-lineage-progress-meta">
              <span>{rangeLabel}</span>
              <span className="level-lineage-progress-pct">{`${levelInfo.progressPercent}%`}</span>
            </div>
          </div>
        </div>

        {/* 6 Tiers Vertical Growth Timeline */}
        <ol className="level-lineage-timeline" aria-label="레벨 성장 단계">
          {LEVEL_TIERS.map((tier, idx) => {
            const isDone = levelInfo.level > tier.level;
            const isCurrent = levelInfo.level === tier.level;
            const state = isDone ? 'done' : isCurrent ? 'current' : 'locked';
            const isMaxTier = tier.nextMin === null;
            const hasNext = idx < totalTiers - 1;
            const tierTitle = tier.titleTemplate.replace('{파트}', partText);
            const conditionText =
              tier.nextMin !== null
                ? `${tier.min}~${tier.nextMin - 1}회 출석`
                : `${tier.min}회 이상 출석`;

            return (
              <li key={tier.level} className={`level-lineage-row ${state}`}>
                <div className="level-lineage-rail" aria-hidden="true">
                  <div
                    className={`level-lineage-node ${state}${isMaxTier ? ' is-max' : ''}`}
                  >
                    <LevelTierEmblem level={tier.level} size={20} />
                  </div>
                  {hasNext && (
                    <div
                      className={`level-lineage-connector ${isDone ? 'is-done' : 'is-locked'}`}
                    />
                  )}
                </div>

                <div
                  className={`level-lineage-item ${state}${isMaxTier ? ' is-max' : ''}`}
                >
                  <div className="level-lineage-item-top">
                    <div className="level-lineage-item-title">
                      {`Lv.${tier.level} ${tierTitle}`}
                    </div>
                    <span
                      className={`level-lineage-badge ${state}${isMaxTier && !isDone ? ' is-max' : ''}`}
                    >
                      {isDone ? '달성' : isCurrent ? '지금' : '예정'}
                    </span>
                  </div>

                  <div className="level-lineage-item-sub">
                    <span>{conditionText}</span>
                    {isCurrent && levelInfo.summaryText && (
                      <span className="level-lineage-item-hint">
                        {levelInfo.summaryText}
                      </span>
                    )}
                    {isCurrent && isMaxTier && (
                      <span className="level-lineage-item-hint is-max">
                        최고 단계
                      </span>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
};

