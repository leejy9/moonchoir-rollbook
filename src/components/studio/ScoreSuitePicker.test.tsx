import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { ScoreSuitePicker } from './ScoreSuitePicker';
import type { ScoreSuite } from '../../utils/scoreSuite';

describe('ScoreSuitePicker', () => {
  it('marks the currently playing piece separately from the selected piece', () => {
    const suite: ScoreSuite = {
      performanceId: 'perf_1',
      performanceTitle: '정기연주회',
      items: [
        {
          piece: {
            id: 'piece_1',
            title: '첫 곡',
            isArchived: false,
            createdAt: '2026-01-01',
            updatedAt: '2026-01-01',
          },
          orderNumber: 1,
          hasPdf: false,
          hasExternalScore: false,
        },
        {
          piece: {
            id: 'piece_2',
            title: '재생 중인 곡',
            isArchived: false,
            createdAt: '2026-01-01',
            updatedAt: '2026-01-01',
          },
          orderNumber: 2,
          hasPdf: true,
          hasExternalScore: false,
        },
      ],
    };

    const html = renderToString(
      <ScoreSuitePicker
        suite={suite}
        currentPieceId="piece_1"
        playingPieceId="piece_2"
        onSelectPiece={() => {}}
        onClose={() => {}}
      />
    );

    expect(html).toContain('aria-current="true"');
    expect(html).toContain('재생 중');
    expect(html).toContain('<svg');
  });
});
