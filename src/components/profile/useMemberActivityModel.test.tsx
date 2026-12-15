import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountMockDom, type MountedTestRoot } from '../../__tests__/mockDom';
import type { BoundDeviceProfile, MemberActivity } from '../../types/rollbook';
import { sheetsService } from '../../services/sheets';
import { useMemberActivityModel, type MemberActivityModel } from './useMemberActivityModel';

const profile = (id: string, name: string): BoundDeviceProfile => ({
  memberId: id,
  name,
  part: '소프라노',
  phoneLast4: '1111',
  boundAt: '2026-12-15 10:00:00',
});

const activityOf = (seconds: number): MemberActivity =>
  ({
    listen: { daily: [{ date: '2026-12-01', seconds }], firstAt: '2026-12-01T10:00:00+09:00', perPiece: [], totalSeconds: seconds },
    rsvpEvents: [],
  }) as unknown as MemberActivity;

describe('useMemberActivityModel — 계정 전환 시 이전 단원의 활동을 쓰지 않는다', () => {
  let mounted: MountedTestRoot;

  beforeEach(() => {
    vi.restoreAllMocks();
    mounted = mountMockDom();
  });

  afterEach(() => {
    mounted.cleanup();
  });

  it('활동이 아직 오지 않은 새 단원은 activity가 null이고, 도착하면 그 단원 것으로 바뀐다', async () => {
    let resolveSecond: (a: MemberActivity | null) => void = () => {};
    vi.spyOn(sheetsService, 'getMemberActivity').mockImplementation(async (ids) => {
      const first = Array.isArray(ids) ? ids[0] : ids;
      if (first === 'mem_a') return activityOf(7200);
      return new Promise<MemberActivity | null>((resolve) => {
        resolveSecond = resolve;
      });
    });

    let model: MemberActivityModel | null = null;
    const Probe: React.FC<{ p: BoundDeviceProfile }> = ({ p }) => {
      model = useMemberActivityModel(p, 0);
      return null;
    };

    await act(async () => {
      mounted.root.render(<Probe p={profile('mem_a', '가')} />);
      await Promise.resolve();
    });
    expect(model!.activity?.listen?.firstAt).toBeTruthy();

    await act(async () => {
      mounted.root.render(<Probe p={profile('mem_b', '나')} />);
      await Promise.resolve();
    });
    // 새 단원의 응답 전에는 이전 단원의 활동이 보이면 안 된다
    expect(model!.activity).toBeNull();

    await act(async () => {
      resolveSecond(activityOf(0));
      await Promise.resolve();
    });
    expect(model!.activity?.listen?.totalSeconds).toBe(0);
  });
});
