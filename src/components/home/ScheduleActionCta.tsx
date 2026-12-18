import React from 'react';
import type { Schedule } from '../../types/rollbook';
import type { TodayCtaState } from '../../utils/todayCta';
import { IconQrScan, IconVote } from '../Icons';

export interface ScheduleActionCtaProps {
  schedule: Schedule;
  cta: TodayCtaState;
  onOpenQRScanner?: (scheduleId: string) => void;
  onOpenRSVP?: (schedule: Schedule) => void;
}

function bannerToneClass(kind: TodayCtaState['kind']): 'checked-in' | 'late' | 'absent' | 'muted' {
  if (kind === 'ATTENDED' || kind === 'MANUAL_OK') return 'checked-in';
  if (kind === 'LATE') return 'late';
  if (kind === 'MANUAL_ABSENT' || kind === 'CLOSED_ABSENT') return 'absent';
  return 'muted';
}

function dotToneClass(kind: TodayCtaState['kind']): 'checked' | 'late' | 'absent' | 'muted' {
  if (kind === 'ATTENDED' || kind === 'MANUAL_OK') return 'checked';
  if (kind === 'LATE') return 'late';
  if (kind === 'MANUAL_ABSENT' || kind === 'CLOSED_ABSENT') return 'absent';
  return 'muted';
}

export const ScheduleActionCta: React.FC<ScheduleActionCtaProps> = ({
  schedule,
  cta,
  onOpenQRScanner,
  onOpenRSVP,
}) => {
  return (
    <div className="action-buttons-stack">
      {cta.isButton ? (
        cta.kind === 'CHECKIN_OPEN' ? (
          <button
            type="button"
            className="btn-qr-scan-primary"
            style={{ minHeight: '44px' }}
            onClick={() => onOpenQRScanner?.(schedule.id)}
          >
            <IconQrScan size={20} className="btn-icon" />
            <div className="btn-text-block">
              <span className="btn-main-label">{cta.label}</span>
            </div>
          </button>
        ) : cta.kind === 'RSVP_NEW' || cta.kind === 'RSVP_EDIT' ? (
          <button
            type="button"
            className="btn-rsvp-primary"
            style={{ minHeight: '44px' }}
            onClick={() => onOpenRSVP?.(schedule)}
          >
            <IconVote size={20} className="btn-icon" />
            <div className="btn-text-block">
              <span className="btn-main-label">{cta.label}</span>
            </div>
          </button>
        ) : (
          <button
            type="button"
            className="btn-qr-scan-primary btn-cta-offline"
            style={{ minHeight: '44px' }}
            disabled
          >
            <span className="btn-main-label">{cta.label}</span>
          </button>
        )
      ) : (
        <div
          className={`my-status-banner ${bannerToneClass(cta.kind)}`}
          style={{ minHeight: '44px' }}
        >
          <span className={`status-indicator-dot ${dotToneClass(cta.kind)}`} />
          <div>
            <strong>{cta.label}</strong>
          </div>
        </div>
      )}
    </div>
  );
};
