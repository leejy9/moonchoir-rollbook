/**
 * QR Code payload utility for Moonchoir Rollbook
 */

import type { Schedule } from '../types/rollbook';
import { getKSTDateString } from './date';
import { getCheckInWindowState, parseScheduleKST } from './timeWindow';

export interface ParsedQRPayload {
  scheduleId?: string;
  masterToken?: string;
  timestamp?: number;
  type?: string;
}

/**
 * Creates the permanent wall-mounted Master QR text payload.
 */
export function generateMasterWallQRPayload(masterToken: string): string {
  return JSON.stringify({
    app: 'moonchoir',
    type: 'MASTER_WALL_QR',
    token: masterToken,
  });
}

/**
 * Creates the standard text payload encoded into a specific session's QR code.
 */
export function generateRehearsalQRPayload(scheduleId: string): string {
  return JSON.stringify({
    app: 'moonchoir',
    scheduleId,
    type: 'PAPER_QR',
  });
}

/**
 * Finds the most appropriate active or upcoming schedule when scanning a Master Wall QR.
 * Priority (KST, excluding archived/cancelled schedules):
 * 1. Currently open check-in window (closest startTime to referenceDate, tie-break startTime asc)
 * 2. Today's non-closed schedule (earliest startTime)
 * 3. Today's already-closed schedule (latest endTime)
 * 4. Nearest upcoming schedule after today (earliest date, then startTime); never falls back to past schedules.
 */
export function findActiveScheduleForMasterQR(
  schedules: Schedule[],
  referenceDate = new Date()
): Schedule | null {
  const active = schedules.filter((s) => !s.isArchived && !s.isCancelled);
  if (active.length === 0) return null;

  const refMs = referenceDate.getTime();
  const windowStates = new Map(active.map((s) => [s, getCheckInWindowState(s, referenceDate)]));

  // 1. Open check-in window (WINDOW_OPEN), closest startTime to referenceDate
  const openSchedules = active.filter((s) => windowStates.get(s)?.isOpen === true);
  if (openSchedules.length > 0) {
    return [...openSchedules].sort((a, b) => {
      const startA = parseScheduleKST(a.date, a.startTime)?.getTime() ?? Number.POSITIVE_INFINITY;
      const startB = parseScheduleKST(b.date, b.startTime)?.getTime() ?? Number.POSITIVE_INFINITY;
      const diff = Math.abs(startA - refMs) - Math.abs(startB - refMs);
      if (diff !== 0) return diff;
      return a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime);
    })[0];
  }

  const todayStr = getKSTDateString(referenceDate);
  const todaySchedules = active.filter((s) => s.date === todayStr);

  // 2. Today's non-closed schedule (earliest startTime)
  const todayNotClosed = todaySchedules.filter(
    (s) => windowStates.get(s)?.status !== 'WINDOW_CLOSED'
  );
  if (todayNotClosed.length > 0) {
    return [...todayNotClosed].sort((a, b) => a.startTime.localeCompare(b.startTime))[0];
  }

  // 3. Today's already-closed schedule (latest endTime)
  if (todaySchedules.length > 0) {
    return [...todaySchedules].sort((a, b) => b.endTime.localeCompare(a.endTime))[0];
  }

  // 4. Nearest upcoming schedule after today; never fall back to past schedules
  const upcoming = active
    .filter((s) => s.date > todayStr)
    .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));

  return upcoming[0] ?? null;
}

/**
 * Verifies the current choir-wide on-site PIN. Per-schedule and legacy defaults are not accepted.
 */
export function verifySchedulePin(
  _schedule: import('../types/rollbook').Schedule,
  inputPin: string,
  activeMasterPin?: string
): boolean {
  return Boolean(activeMasterPin && activeMasterPin.trim() === inputPin.trim());
}

/**
 * Parses raw text from a scanned QR code (supports JSON or URL params or raw scheduleId)
 */
export function parseQRPayload(rawText: string): ParsedQRPayload {
  const trimmed = rawText.trim();

  // 1. Try parsing JSON format
  try {
    const data = JSON.parse(trimmed);
    if (data.token || data.type === 'MASTER_WALL_QR') {
      return {
        masterToken: data.token,
        type: 'MASTER_WALL_QR',
      };
    }
    if (data.scheduleId) {
      return {
        scheduleId: String(data.scheduleId),
        timestamp: data.timestamp,
        type: data.type,
      };
    }
  } catch {
    // Not a JSON string, continue to URL or raw
  }

  // 2. Try parsing URL query parameters
  try {
    const url = new URL(trimmed);
    const masterToken = url.searchParams.get('master');
    if (masterToken) {
      return { masterToken, type: 'MASTER_WALL_QR' };
    }
    const scheduleId = url.searchParams.get('scheduleId') || url.searchParams.get('checkin');
    if (scheduleId) {
      return { scheduleId };
    }
  } catch {
    // Not a valid URL, treat as raw text
  }

  // 3. Fallback: treat as raw schedule ID directly
  return {
    scheduleId: trimmed,
  };
}

/**
 * Zero-dependency Web Audio beep generator for instant scan feedback
 */
export function playScanSuccessSound(): void {
  try {
    const AudioContextClass = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime); // A5 note
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.15);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start();
    osc.stop(ctx.currentTime + 0.15);
  } catch {
    // Ignore audio context errors if browser blocks autoplay
  }
}
