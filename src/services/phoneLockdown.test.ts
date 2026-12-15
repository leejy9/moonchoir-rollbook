import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SheetsService } from './sheets';
import { STORAGE_KEYS } from './sheetsStorage';
import { clearAllAdminTokens, setAdminToken } from './adminSession';
import type { BackendActionResult, RemoteBackend, RemoteSnapshot } from './backend/types';
import type { Member } from '../types/rollbook';

function createMemoryLocalStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  };
}

function makeMember(index: number, overrides: Partial<Member> = {}): Member {
  const suffix = String(1000 + index);
  return {
    id: `m_${index}`,
    name: `단원${index}`,
    part: '소프라노',
    phoneLast4: suffix,
    phone: `010-5555-${suffix}`,
    role: 'MEMBER',
    status: 'ACTIVE',
    joinedAt: '2026-01-01',
    memberStatus: '정단원',
    boundDeviceId: `dev-${index}`,
    createdAt: '2026-01-01T00:00:00+09:00',
    ...overrides,
  };
}

function createFakeBackend(options: {
  snapshotMembers: Member[];
  privateMembers?: Member[] | null;
  memberAuthEnforced?: 'true' | 'false';
}): { backend: RemoteBackend; calls: Array<{ action: string; payload: unknown }> } {
  const calls: Array<{ action: string; payload: unknown }> = [];
  const backend: RemoteBackend = {
    kind: 'supabase',
    isActive: () => true,
    requestSnapshot: async (): Promise<RemoteSnapshot> => ({
      members: options.snapshotMembers,
      schedules: [],
      rsvpVotes: [],
      logs: [],
      locations: [],
      config: { memberAuthEnforced: options.memberAuthEnforced ?? 'false' },
    }),
    callAction: async (action: string, payload: unknown): Promise<BackendActionResult> => {
      calls.push({ action, payload });
      if (action === 'VERIFY_ADMIN_PIN') {
        return {
          success: true,
          data: { token: 'a'.repeat(64), tier: 'admin' },
        };
      }
      if (action === 'GET_ADMIN_MEMBERS_PRIVATE') {
        if (options.privateMembers === null) {
          return { success: false, message: 'unavailable' };
        }
        return { success: true, data: options.privateMembers ?? [] };
      }
      if (action === 'BIND_EXISTING_MEMBER') {
        return { success: true, boundDeviceId: 'dev-bound-1' };
      }
      return { success: true };
    },
  };
  return { backend, calls };
}

describe('Plan 26b T2 — phone lockdown in SheetsService (R1-3, R1-5, R1-7, R1-8)', () => {
  let storage: Storage;

  beforeEach(() => {
    storage = createMemoryLocalStorage();
    vi.stubGlobal('window', { localStorage: storage });
    vi.stubGlobal('localStorage', storage);
    clearAllAdminTokens();
  });

  afterEach(() => {
    clearAllAdminTokens();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('R1-5(load): strips phone from 26 legacy cached members on startup and re-persists empty phones', () => {
    const legacy26 = Array.from({ length: 26 }, (_, i) => makeMember(i + 1));
    storage.setItem(STORAGE_KEYS.MEMBERS, JSON.stringify(legacy26));

    const { backend } = createFakeBackend({ snapshotMembers: [] });
    const service = new SheetsService(backend);

    const memMembers = service.getMembers(true);
    expect(memMembers).toHaveLength(26);
    expect(memMembers.every((m) => m.phone === '')).toBe(true);
    expect(memMembers[0].phoneLast4).toBe('1001');
    expect(memMembers[0].boundDeviceId).toBe('dev-1');

    const storedAfter = JSON.parse(storage.getItem(STORAGE_KEYS.MEMBERS) || '[]') as Member[];
    expect(storedAfter).toHaveLength(26);
    expect(storedAfter.every((m) => m.phone === '')).toBe(true);
  });

  it('R1-3 & R1-5(edit/logout): overlays private phone regardless of switch, never writes phone to storage, strips phone on logout', async () => {
    const publicMember = makeMember(1, { phone: '', phoneLast4: '1111', boundDeviceId: 'dev-secret-1' });
    const privateMember = makeMember(1, { phone: '010-5555-1111', phoneLast4: '1111', boundDeviceId: 'dev-secret-1' });
    const { backend } = createFakeBackend({
      snapshotMembers: [publicMember],
      privateMembers: [privateMember],
      memberAuthEnforced: 'false',
    });

    const service = new SheetsService(backend);
    await service.fetchRemoteData();
    expect(service.getMembers(true)[0].phone).toBe('');

    // Admin login with switch OFF still overlays private phones in memory
    await service.verifyAdminPin('123456');
    expect(service.getMembers(true)[0].phone).toBe('010-5555-1111');

    // Editing 1 member keeps phone in memory, but localStorage has no phone
    await service.updateMember('m_1', { part: '알토' });
    expect(service.getMembers(true)[0].phone).toBe('010-5555-1111');
    const storedAfterEdit = JSON.parse(storage.getItem(STORAGE_KEYS.MEMBERS) || '[]') as Member[];
    expect(storedAfterEdit[0].phone).toBe('');

    // Admin logout clears phone from memory even when switch is OFF (boundDeviceId stays while switch OFF)
    service.logoutAdminSession('admin');
    expect(service.getMembers(true)[0].phone).toBe('');
    expect(service.getMembers(true)[0].boundDeviceId).toBe('dev-secret-1');
  });

  it('R1-8: bindExistingMember keeps phone in memory only and strips it from localStorage', async () => {
    const publicMember = makeMember(1, { phone: '', phoneLast4: '1111', boundDeviceId: '' });
    const { backend } = createFakeBackend({
      snapshotMembers: [publicMember],
      memberAuthEnforced: 'false',
    });

    const service = new SheetsService(backend);
    await service.fetchRemoteData();

    await service.bindExistingMember('m_1', 'dev-bound-1', '010-5555-1111', '1111');
    expect(service.getMembers(true)[0].phone).toBe('010-5555-1111');

    const storedAfterBind = JSON.parse(storage.getItem(STORAGE_KEYS.MEMBERS) || '[]') as Member[];
    expect(storedAfterBind[0].phone).toBe('');
  });

  it('R1-7: mergeDuplicateMembers leaves phone empty when both masked members have blank phone', async () => {
    const rep = makeMember(1, { id: 'rep_m', phone: '', phoneLast4: '0000', boundDeviceId: '' });
    const sec = makeMember(2, { id: 'sec_m', phone: '', phoneLast4: '2222', boundDeviceId: 'dev-sec' });
    const { backend } = createFakeBackend({ snapshotMembers: [rep, sec], memberAuthEnforced: 'false' });

    const service = new SheetsService(backend);
    await service.fetchRemoteData();

    await service.mergeDuplicateMembers('rep_m', 'sec_m');
    const updatedRep = service.getMembers(true).find((m) => m.id === 'rep_m')!;
    expect(updatedRep.phone).toBe('');
    expect(updatedRep.phoneLast4).toBe('2222');
  });

  it('R1-3(failure guard): when admin token exists but private fetch fails, updateMember keeps blank phone safely', async () => {
    const publicMember = makeMember(1, { phone: '', phoneLast4: '1111' });
    const { backend, calls } = createFakeBackend({
      snapshotMembers: [publicMember],
      privateMembers: null,
      memberAuthEnforced: 'false',
    });

    const service = new SheetsService(backend);
    setAdminToken('admin', 'a'.repeat(64));
    await service.fetchRemoteData();
    expect(service.getMembers(true)[0].phone).toBe('');

    await service.updateMember('m_1', { note: '메모 수정' });
    const updateCall = calls.find((c) => c.action === 'UPDATE_MEMBER');
    expect(updateCall).toBeDefined();
    expect((updateCall?.payload as { phone?: string }).phone).toBe('');
  });
});
