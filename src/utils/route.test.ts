import { describe, expect, it } from 'vitest';
import {
  formatRoute,
  navReducer,
  parseRoute,
  type Route,
} from './route';

describe('Route Pure Functions & navReducer', () => {
  it('parses empty, root hash, and unknown hash as home tab fallback', () => {
    expect(parseRoute('')).toEqual({ area: 'member', tab: 'home' });
    expect(parseRoute('#')).toEqual({ area: 'member', tab: 'home' });
    expect(parseRoute('#/')).toEqual({ area: 'member', tab: 'home' });
    expect(parseRoute('#/unknown_route')).toEqual({ area: 'member', tab: 'home' });
    expect(parseRoute('#/studio')).toEqual({ area: 'member', tab: 'studio' });
  });

  it('parses v3 home tab and legacy #/today, #/calendar routes to home tab', () => {
    expect(parseRoute('#/home')).toEqual({ area: 'member', tab: 'home' });
    expect(parseRoute('#/today')).toEqual({ area: 'member', tab: 'home' });
    expect(parseRoute('#/calendar')).toEqual({ area: 'member', tab: 'home' });

    expect(parseRoute('#/calendar?m=2026-11&d=2026-11-24&sheet=1&sid=sch_99')).toEqual({
      area: 'member',
      tab: 'home',
      month: '2026-11',
      overlay: {
        kind: 'scheduleSheet',
        date: '2026-11-24',
        scheduleId: 'sch_99',
      },
    });

    expect(parseRoute('#/today?qr=1&sid=sch_today_qr')).toEqual({
      area: 'member',
      tab: 'home',
      overlay: {
        kind: 'qr',
        scheduleId: 'sch_today_qr',
      },
    });
  });

  it('parses admin and super admin routes', () => {
    expect(parseRoute('#/admin')).toEqual({ area: 'admin' });
    expect(parseRoute('#/super')).toEqual({ area: 'superAdmin' });
    expect(parseRoute('#/superadmin')).toEqual({ area: 'superAdmin' });
  });

  it('parses member tabs and query parameters', () => {
    expect(parseRoute('#/home')).toEqual({ area: 'member', tab: 'home' });
    expect(parseRoute('#/studio')).toEqual({ area: 'member', tab: 'studio' });
    expect(parseRoute('#/profile')).toEqual({ area: 'member', tab: 'profile' });

    expect(parseRoute('#/home?m=2026-11')).toEqual({
      area: 'member',
      tab: 'home',
      month: '2026-11',
    });

    expect(parseRoute('#/home?m=2026-11&d=2026-11-20&sheet=1&sid=sch_1')).toEqual({
      area: 'member',
      tab: 'home',
      month: '2026-11',
      overlay: {
        kind: 'scheduleSheet',
        date: '2026-11-20',
        scheduleId: 'sch_1',
      },
    });

    expect(parseRoute('#/home?qr=1&sid=sch_today')).toEqual({
      area: 'member',
      tab: 'home',
      overlay: {
        kind: 'qr',
        scheduleId: 'sch_today',
      },
    });

    expect(parseRoute('#/home?rsvp=1&sid=sch_vote')).toEqual({
      area: 'member',
      tab: 'home',
      overlay: {
        kind: 'rsvp',
        scheduleId: 'sch_vote',
      },
    });

    expect(parseRoute('#/studio?score=1&pieceId=piece_123')).toEqual({
      area: 'member',
      tab: 'studio',
      overlay: {
        kind: 'score',
        pieceId: 'piece_123',
      },
    });

    expect(parseRoute('#/home?score=1&pieceId=piece_456&m=2026-11')).toEqual({
      area: 'member',
      tab: 'home',
      month: '2026-11',
      overlay: {
        kind: 'score',
        pieceId: 'piece_456',
      },
    });
  });

  it('ignores invalid dates and invalid month query formats', () => {
    // Invalid month
    expect(parseRoute('#/home?m=abc')).toEqual({ area: 'member', tab: 'home' });
    expect(parseRoute('#/home?m=2026-13')).toEqual({ area: 'member', tab: 'home' });

    // Invalid date for scheduleSheet
    expect(parseRoute('#/home?d=2026-13-40&sheet=1&sid=sch_1')).toEqual({
      area: 'member',
      tab: 'home',
    });
    expect(parseRoute('#/home?d=2026-02-30&sheet=1')).toEqual({
      area: 'member',
      tab: 'home',
    });
  });

  it('guarantees bidirectional roundtrip between parseRoute and formatRoute', () => {
    const testRoutes: Route[] = [
      { area: 'admin' },
      { area: 'superAdmin' },
      { area: 'member', tab: 'home' },
      { area: 'member', tab: 'studio' },
      { area: 'member', tab: 'profile' },
      { area: 'member', tab: 'home', month: '2026-11' },
      {
        area: 'member',
        tab: 'home',
        month: '2026-11',
        overlay: { kind: 'scheduleSheet', date: '2026-11-20', scheduleId: 'sch_1' },
      },
      {
        area: 'member',
        tab: 'home',
        overlay: { kind: 'qr', scheduleId: 'sch_qr' },
      },
      {
        area: 'member',
        tab: 'home',
        overlay: { kind: 'rsvp', scheduleId: 'sch_rsvp' },
      },
      {
        area: 'member',
        tab: 'studio',
        overlay: { kind: 'score', pieceId: 'piece_test' },
      },
      {
        area: 'member',
        tab: 'home',
        month: '2026-11',
        overlay: { kind: 'score', pieceId: 'piece_test2' },
      },
    ];

    for (const r of testRoutes) {
      const formatted = formatRoute(r);
      const parsed = parseRoute(formatted);
      expect(parsed).toEqual(r);
    }
  });

  it('reproduces spec navigation reducer transitions', () => {
    // 1) Starts at home
    let state: Route = { area: 'member', tab: 'home' };

    // 2) Move to studio tab: first navigation from home pushes history
    const toStudio = navReducer(state, { type: 'TAB', tab: 'studio' });
    expect(toStudio.history).toBe('push');
    expect(toStudio.route).toEqual({ area: 'member', tab: 'studio' });
    state = toStudio.route;

    // 3) Back to home with overlay -> pushes history
    const openSheet = navReducer(state, {
      type: 'OPEN',
      overlay: { kind: 'scheduleSheet', date: '2026-11-20', scheduleId: 'sch_1' },
    });
    expect(openSheet.history).toBe('push');
    expect(openSheet.route).toEqual({
      area: 'member',
      tab: 'studio',
      overlay: {
        kind: 'scheduleSheet',
        date: '2026-11-20',
        scheduleId: 'sch_1',
      },
    });
    state = openSheet.route;

    // 4) Close sheet action -> removes overlay with replace
    const closeSheet = navReducer(state, { type: 'CLOSE' });
    expect(closeSheet.history).toBe('replace');
    expect(closeSheet.route).toEqual({
      area: 'member',
      tab: 'studio',
    });
    state = closeSheet.route;

    // 5) Tab navigation between non-home tabs uses replace
    const toProfile = navReducer(state, { type: 'TAB', tab: 'profile' });
    expect(toProfile.history).toBe('replace');
    expect(toProfile.route).toEqual({ area: 'member', tab: 'profile' });

    // 6) Tab navigation back to home uses replace
    const backToHome = navReducer(toProfile.route, { type: 'TAB', tab: 'home' });
    expect(backToHome.history).toBe('replace');
    expect(backToHome.route).toEqual({ area: 'member', tab: 'home' });

    // 7) RESET action returns to #/home with replace
    const reset = navReducer({ area: 'admin' }, { type: 'RESET' });
    expect(reset.history).toBe('replace');
    expect(reset.route).toEqual({ area: 'member', tab: 'home' });
  });

  it('parses and formats studio piece detail and suite score overlays bidirectionally (T1/T3)', () => {
    const studioRoutes: Route[] = [
      { area: 'member', tab: 'studio', studioPieceId: 'piece_a' },
      {
        area: 'member',
        tab: 'studio',
        studioPieceId: 'piece_a',
        overlay: { kind: 'score', pieceId: 'piece_a' },
      },
      {
        area: 'member',
        tab: 'studio',
        studioPieceId: 'piece_a',
        overlay: { kind: 'score', pieceId: 'piece_a', performanceId: 'perf_1' },
      },
      {
        area: 'member',
        tab: 'studio',
        overlay: { kind: 'score', pieceId: 'piece_b', performanceId: 'perf_1' },
      },
    ];

    for (const r of studioRoutes) {
      const formatted = formatRoute(r);
      expect(parseRoute(formatted)).toEqual(r);
    }

    expect(formatRoute(studioRoutes[0])).toBe('#/studio?pieceId=piece_a');
    expect(parseRoute('#/studio?score=1&pieceId=piece_b&perf=perf_1&detail=piece_a')).toEqual({
      area: 'member',
      tab: 'studio',
      studioPieceId: 'piece_a',
      overlay: { kind: 'score', pieceId: 'piece_b', performanceId: 'perf_1' },
    });
  });

  it('handles STUDIO_PIECE, REPLACE_OVERLAY, and TAB(studio) transitions cleanly (T1/T3)', () => {
    const studioList: Route = { area: 'member', tab: 'studio' };

    // Enter piece detail -> push
    const toDetail = navReducer(studioList, { type: 'STUDIO_PIECE', pieceId: 'p1' });
    expect(toDetail.history).toBe('push');
    expect(toDetail.route).toEqual({ area: 'member', tab: 'studio', studioPieceId: 'p1' });

    // Selecting the same piece is a no-op
    const sameDetail = navReducer(toDetail.route, { type: 'STUDIO_PIECE', pieceId: 'p1' });
    expect(sameDetail.history).toBe('none');

    // Open score from piece detail -> push, preserving studioPieceId
    const openScore = navReducer(toDetail.route, {
      type: 'OPEN',
      overlay: { kind: 'score', pieceId: 'p1', performanceId: 'perf_1' },
    });
    expect(openScore.history).toBe('push');
    expect(openScore.route).toEqual({
      area: 'member',
      tab: 'studio',
      studioPieceId: 'p1',
      overlay: { kind: 'score', pieceId: 'p1', performanceId: 'perf_1' },
    });

    // Switch piece inside continuous suite -> replace (keeps studioPieceId)
    const nextSuitePiece = navReducer(openScore.route, {
      type: 'REPLACE_OVERLAY',
      overlay: { kind: 'score', pieceId: 'p2', performanceId: 'perf_1' },
    });
    expect(nextSuitePiece.history).toBe('replace');
    expect(nextSuitePiece.route).toEqual({
      area: 'member',
      tab: 'studio',
      studioPieceId: 'p1',
      overlay: { kind: 'score', pieceId: 'p2', performanceId: 'perf_1' },
    });

    // Tapping Studio tab while on piece detail clears studioPieceId
    const backToList = navReducer(toDetail.route, { type: 'TAB', tab: 'studio' });
    expect(backToList.history).toBe('replace');
    expect(backToList.route).toEqual({ area: 'member', tab: 'studio' });
  });

  it('parses and formats qr and rsvp overlays symmetrically on studio and profile tabs (A-1)', () => {
    const nonHomeOverlayRoutes: Route[] = [
      { area: 'member', tab: 'studio', overlay: { kind: 'qr', scheduleId: 'sch_s1' } },
      { area: 'member', tab: 'studio', overlay: { kind: 'rsvp', scheduleId: 'sch_s2' } },
      { area: 'member', tab: 'profile', overlay: { kind: 'qr', scheduleId: 'sch_p1' } },
      { area: 'member', tab: 'profile', overlay: { kind: 'rsvp', scheduleId: 'sch_p2' } },
    ];

    for (const r of nonHomeOverlayRoutes) {
      const formatted = formatRoute(r);
      expect(parseRoute(formatted)).toEqual(r);
    }

    // studio -> OPEN(scheduleSheet) -> REPLACE_OVERLAY(qr) -> CLOSE returns to studio
    const openSheet = navReducer(
      { area: 'member', tab: 'studio' },
      { type: 'OPEN', overlay: { kind: 'scheduleSheet', date: '2026-12-18', scheduleId: 'sch_s1' } }
    );
    const replaceWithQr = navReducer(openSheet.route, {
      type: 'REPLACE_OVERLAY',
      overlay: { kind: 'qr', scheduleId: 'sch_s1' },
    });
    expect(replaceWithQr.history).toBe('replace');
    expect(replaceWithQr.route).toEqual({
      area: 'member',
      tab: 'studio',
      overlay: { kind: 'qr', scheduleId: 'sch_s1' },
    });
    expect(parseRoute(formatRoute(replaceWithQr.route))).toEqual(replaceWithQr.route);

    const closed = navReducer(replaceWithQr.route, { type: 'CLOSE' });
    expect(closed.route).toEqual({ area: 'member', tab: 'studio' });
  });
});

