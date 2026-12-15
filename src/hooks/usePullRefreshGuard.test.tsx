import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountMockDom, type MountedTestRoot } from '../__tests__/mockDom';
import { usePullRefreshGuard } from './usePullRefreshGuard';

const Guard: React.FC<{ on: boolean }> = ({ on }) => {
  usePullRefreshGuard(on);
  return null;
};

describe('usePullRefreshGuard', () => {
  let mounted: MountedTestRoot;

  beforeEach(() => {
    mounted = mountMockDom();
  });

  afterEach(() => {
    mounted.cleanup();
  });

  const attr = () => mounted.doc.documentElement.getAttribute('data-no-pull-refresh');

  it('켜져 있는 동안만 html에 표시하고, 둘 이상 켰다면 모두 꺼질 때 지운다', () => {
    act(() => {
      mounted.root.render(
        <>
          <Guard on />
          <Guard on />
        </>
      );
    });
    expect(attr()).toBe('true');
    act(() => {
      mounted.root.render(
        <>
          <Guard on />
          <Guard on={false} />
        </>
      );
    });
    expect(attr()).toBe('true');
    act(() => {
      mounted.root.render(
        <>
          <Guard on={false} />
          <Guard on={false} />
        </>
      );
    });
    expect(attr()).toBeNull();
  });
});
