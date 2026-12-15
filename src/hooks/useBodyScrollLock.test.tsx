import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountMockDom, type MountedTestRoot } from '../__tests__/mockDom';
import { useBodyScrollLock } from './useBodyScrollLock';

const Locker: React.FC<{ on: boolean }> = ({ on }) => {
  useBodyScrollLock(on);
  return null;
};

describe('useBodyScrollLock', () => {
  let mounted: MountedTestRoot;

  beforeEach(() => {
    mounted = mountMockDom();
  });

  afterEach(() => {
    mounted.cleanup();
  });

  it('잠그고, 두 곳이 겹쳐도 마지막이 닫힐 때만 푼다', () => {
    const body = mounted.doc.body;
    act(() => {
      mounted.root.render(
        <>
          <Locker on />
          <Locker on />
        </>
      );
    });
    expect(body.style.overflow).toBe('hidden');
    act(() => {
      mounted.root.render(
        <>
          <Locker on />
          <Locker on={false} />
        </>
      );
    });
    expect(body.style.overflow).toBe('hidden');
    act(() => {
      mounted.root.render(
        <>
          <Locker on={false} />
          <Locker on={false} />
        </>
      );
    });
    expect(body.style.overflow || '').toBe('');
  });
});
