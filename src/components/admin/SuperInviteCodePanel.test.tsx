import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clickEl,
  collectByTag,
  getTextContent,
  mountMockDom,
  submitForm,
  type MountedTestRoot,
} from '../../__tests__/mockDom';
import type { InviteCodeRecord } from '../../services/memberAuth';
import { sheetsService } from '../../services/sheets';
import { SuperInviteCodePanel } from './SuperInviteCodePanel';

describe('SuperInviteCodePanel', () => {
  let mounted: MountedTestRoot;

  beforeEach(() => {
    vi.restoreAllMocks();
    mounted = mountMockDom();
  });

  afterEach(() => {
    mounted.cleanup();
  });

  it('issues a default 1-time invite code, reveals it once, and reloads the list after revoke', async () => {
    const activeInvite: InviteCodeRecord = {
      id: 'inv_1',
      codeHint: 'K7******',
      maxUses: 1,
      usedCount: 0,
      defaultMemberStatus: '준단원',
      note: '',
      expiresAt: '2099-12-31T00:00:00Z',
      revokedAt: null,
      createdAt: '2026-12-13T16:00:00Z',
    };
    const revokedInvite: InviteCodeRecord = {
      ...activeInvite,
      revokedAt: '2026-12-13T16:05:00Z',
    };

    const listSpy = vi
      .spyOn(sheetsService, 'superListInviteCodes')
      .mockResolvedValueOnce({ success: true, invites: [] })
      .mockResolvedValueOnce({ success: true, invites: [activeInvite] })
      .mockResolvedValueOnce({ success: true, invites: [revokedInvite] });

    const createSpy = vi.spyOn(sheetsService, 'superCreateInviteCode').mockResolvedValue({
      success: true,
      inviteCode: 'K7M3P9Q2',
      invite: activeInvite,
    });

    const revokeSpy = vi.spyOn(sheetsService, 'superRevokeInviteCode').mockResolvedValue({
      success: true,
      id: 'inv_1',
    });

    await act(async () => {
      mounted.root.render(<SuperInviteCodePanel />);
      await Promise.resolve();
    });

    expect(listSpy).toHaveBeenCalledTimes(1);

    // Submit default form (maxUses=1, expiresInDays=7, defaultMemberStatus='준단원')
    const form = collectByTag(mounted.container, 'form')[0];
    await act(async () => {
      submitForm(form);
      await Promise.resolve();
    });

    expect(createSpy).toHaveBeenCalledWith({
      maxUses: 1,
      expiresInDays: 7,
      defaultMemberStatus: '준단원',
      note: '',
    });
    expect(listSpy).toHaveBeenCalledTimes(2);
    expect(getTextContent(mounted.container)).toContain('K7M3P9Q2');
    expect(getTextContent(mounted.container)).toContain('K7******');

    // Click revoke button
    const revokeBtn = collectByTag(mounted.container, 'button').find((b) =>
      getTextContent(b).includes('즉시 폐기')
    );
    expect(revokeBtn).toBeTruthy();

    await act(async () => {
      clickEl(revokeBtn!);
      await Promise.resolve();
    });

    expect(revokeSpy).toHaveBeenCalledWith('inv_1');
    expect(listSpy).toHaveBeenCalledTimes(3);
    expect(getTextContent(mounted.container)).toContain('폐기');
  });
});
