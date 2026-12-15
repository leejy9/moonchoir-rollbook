import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clickEl,
  collectByTag,
  getTextContent,
  mountMockDom,
  toggleCheckbox,
  type MountedTestRoot,
} from '../../__tests__/mockDom';
import type { PracticeTrack } from '../../types/rollbook';
import type { PlayAllChoice } from '../../utils/playAllChoices';
import { PlayAllPickerSheet } from './PlayAllPickerSheet';

const track = (id: string, kind: string, label: string): PracticeTrack =>
  ({ id, pieceId: 'x', kind, label, orderIndex: 0, source: 'r2', isArchived: false }) as PracticeTrack;

const choices: PlayAllChoice[] = [
  { pieceId: 'p1', pieceTitle: '징글벨', orderNumber: 1, options: [], defaultTrackId: null },
  {
    pieceId: 'p2',
    pieceTitle: 'Joyful',
    orderNumber: 2,
    options: [
      { track: track('t_guide', '가이드', '소프라노 가이드'), playbackUrl: 'https://m/g.mp3' },
      { track: track('t_mr', 'MR', 'Joyful MR'), playbackUrl: 'https://m/mr.mp3' },
    ],
    defaultTrackId: 't_mr',
  },
  {
    pieceId: 'p3',
    pieceTitle: 'Nyon',
    orderNumber: 3,
    options: [{ track: track('t_ref', '참고영상', 'Nyon'), playbackUrl: 'https://m/n.mp3' }],
    defaultTrackId: 't_ref',
  },
];

describe('PlayAllPickerSheet', () => {
  let mounted: MountedTestRoot;
  const onStart = vi.fn();
  const onClose = vi.fn();

  beforeEach(() => {
    onStart.mockReset();
    onClose.mockReset();
    mounted = mountMockDom();
    act(() => {
      mounted.root.render(
        <PlayAllPickerSheet performanceTitle="송년회" choices={choices} onClose={onClose} onStart={onStart} />
      );
    });
  });

  afterEach(() => {
    mounted.cleanup();
  });

  const btn = (text: string) =>
    collectByTag(mounted.container, 'button').find((b) => getTextContent(b).includes(text))!;

  it('음원 없는 곡은 "음원 없음"으로 선택 불가, 있는 곡은 기본으로 체크되고 개수가 보인다', () => {
    const text = getTextContent(mounted.container);
    expect(text).toContain('재생할 곡 고르기');
    expect(text).toContain('송년회');
    expect(text).toContain('음원 없음');
    expect(text).toContain('2곡 선택');
    const boxes = collectByTag(mounted.container, 'input');
    expect(boxes[0].disabled).toBe(true);
    expect(boxes[1].disabled).toBe(false);
  });

  it('시작하면 공연 목록 순서대로, 기본(MR) 음원으로 재생 목록이 만들어진다', () => {
    act(() => clickEl(btn('2곡 재생')));
    expect(onStart).toHaveBeenCalledTimes(1);
    const queue = onStart.mock.calls[0][0];
    expect(queue.map((q: { pieceTitle: string; track: { id: string } }) => [q.pieceTitle, q.track.id])).toEqual([
      ['Joyful', 't_mr'],
      ['Nyon', 't_ref'],
    ]);
  });

  it('음원을 바꾸고 곡을 해제하면 그대로 반영된다', () => {
    act(() => clickEl(btn('소프라노 가이드')));
    const boxes = collectByTag(mounted.container, 'input');
    act(() => toggleCheckbox(boxes[2], false));
    expect(getTextContent(mounted.container)).toContain('1곡 선택');
    act(() => clickEl(btn('1곡 재생')));
    const queue = onStart.mock.calls[0][0];
    expect(queue.map((q: { track: { id: string } }) => q.track.id)).toEqual(['t_guide']);
  });

  it('전체 해제하면 시작 버튼이 비활성이고, 전체 선택으로 되돌린다', () => {
    act(() => clickEl(btn('전체 해제')));
    expect(btn('곡을 선택해 주세요').disabled).toBe(true);
    act(() => clickEl(btn('전체 선택')));
    expect(getTextContent(mounted.container)).toContain('2곡 선택');
  });

  it('닫기 버튼은 onClose를 부른다', () => {
    act(() => clickEl(collectByTag(mounted.container, 'button').find((b) => b.getAttribute('aria-label') === '닫기')!));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
