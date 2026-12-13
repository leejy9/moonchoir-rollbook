import { describe, expect, it } from 'vitest';
import {
  findActiveScheduleForMasterQR,
  generateMasterWallQRPayload,
  parseQRPayload,
  verifySchedulePin,
} from './qr';
import type { Schedule } from '../types/rollbook';

describe('QR and PIN utilities', () => {
  it('encodes and parses Master Wall QR payload', () => {
    const payload = generateMasterWallQRPayload('token_abc123');
    const parsed = parseQRPayload(payload);

    expect(parsed.type).toBe('MASTER_WALL_QR');
    expect(parsed.masterToken).toBe('token_abc123');
  });

  it('matches today schedule when scanning Master QR', () => {
    const schedules: Schedule[] = [
      {
        id: 'sch_today',
        title: '오늘 연습',
        date: '2026-10-16',
        startTime: '19:30',
        endTime: '21:30',
        locationName: '제1연습실',
        category: '정기연습',
      },
      {
        id: 'sch_next_week',
        title: '다음주 연습',
        date: '2026-10-23',
        startTime: '19:30',
        endTime: '21:30',
        locationName: '제1연습실',
        category: '정기연습',
      },
    ];

    const match = findActiveScheduleForMasterQR(schedules, new Date('2026-10-16T15:00:00+09:00'));
    expect(match?.id).toBe('sch_today');
  });

  it('prefers the currently open check-in window when multiple schedules exist on the same day', () => {
    const schedules: Schedule[] = [
      {
        id: 'sch_afternoon',
        title: '오후 연습',
        date: '2026-10-16',
        startTime: '14:00',
        endTime: '16:00',
        locationName: '제1연습실',
        category: '추가연습',
      },
      {
        id: 'sch_evening',
        title: '저녁 정기연습',
        date: '2026-10-16',
        startTime: '19:30',
        endTime: '21:30',
        locationName: '제1연습실',
        category: '정기연습',
      },
    ];

    // 2026-10-16 19:00 KST (10:00 UTC) -> evening window is open (18:30~21:30)
    const match = findActiveScheduleForMasterQR(schedules, new Date('2026-10-16T10:00:00Z'));
    expect(match?.id).toBe('sch_evening');
  });

  it('excludes cancelled and archived schedules on today', () => {
    const schedules: Schedule[] = [
      {
        id: 'sch_cancelled',
        title: '취소된 연습',
        date: '2026-10-16',
        startTime: '19:30',
        endTime: '21:30',
        locationName: '제1연습실',
        category: '정기연습',
        isCancelled: true,
      },
      {
        id: 'sch_archived',
        title: '보관된 연습',
        date: '2026-10-16',
        startTime: '19:30',
        endTime: '21:30',
        locationName: '제1연습실',
        category: '정기연습',
        isArchived: true,
      },
      {
        id: 'sch_active',
        title: '정상 연습',
        date: '2026-10-16',
        startTime: '20:00',
        endTime: '22:00',
        locationName: '제1연습실',
        category: '정기연습',
      },
    ];

    const match = findActiveScheduleForMasterQR(schedules, new Date('2026-10-16T19:15:00+09:00'));
    expect(match?.id).toBe('sch_active');
  });

  it('uses KST date across UTC midnight boundary', () => {
    const schedules: Schedule[] = [
      {
        id: 'sch_oct16',
        title: '16일 연습',
        date: '2026-10-16',
        startTime: '19:30',
        endTime: '21:30',
        locationName: '제1연습실',
        category: '정기연습',
      },
      {
        id: 'sch_oct17',
        title: '17일 연습',
        date: '2026-10-17',
        startTime: '14:00',
        endTime: '16:00',
        locationName: '제1연습실',
        category: '정기연습',
      },
    ];

    // 2026-10-16T16:00:00Z === 2026-10-17 01:00 KST
    const match = findActiveScheduleForMasterQR(schedules, new Date('2026-10-16T16:00:00Z'));
    expect(match?.id).toBe('sch_oct17');
  });

  it('returns null when only past schedules exist (never falls back to past)', () => {
    const schedules: Schedule[] = [
      {
        id: 'sch_past',
        title: '지난 연습',
        date: '2026-10-01',
        startTime: '19:30',
        endTime: '21:30',
        locationName: '제1연습실',
        category: '정기연습',
      },
    ];

    const match = findActiveScheduleForMasterQR(schedules, new Date('2026-10-16T19:00:00+09:00'));
    expect(match).toBeNull();
  });

  it('returns the latest endTime schedule when all today schedules are already closed', () => {
    const schedules: Schedule[] = [
      {
        id: 'sch_early',
        title: '오전 연습',
        date: '2026-10-16',
        startTime: '10:00',
        endTime: '12:00',
        locationName: '제1연습실',
        category: '추가연습',
      },
      {
        id: 'sch_late',
        title: '오후 연습',
        date: '2026-10-16',
        startTime: '14:00',
        endTime: '17:00',
        locationName: '제1연습실',
        category: '정기연습',
      },
    ];

    const match = findActiveScheduleForMasterQR(schedules, new Date('2026-10-16T22:00:00+09:00'));
    expect(match?.id).toBe('sch_late');
  });

  it('accepts only the current choir-wide PIN, not stale schedule PINs or defaults', () => {
    const schedule: Schedule = {
      id: 'sch_pinned',
      title: '외부 연습',
      date: '2026-10-25',
      startTime: '14:00',
      endTime: '17:00',
      locationName: '예술의전당',
      category: '추가연습',
      checkInPin: '8899',
    };

    expect(verifySchedulePin(schedule, '5027', '5027')).toBe(true);
    expect(verifySchedulePin(schedule, '8899', '5027')).toBe(false);
    expect(verifySchedulePin(schedule, '1234')).toBe(false);
  });
});
