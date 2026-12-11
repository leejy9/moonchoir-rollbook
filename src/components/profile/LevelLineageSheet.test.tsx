import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { computeMemberLevel } from '../../utils/memberProgress';
import { LevelLineageSheet } from './LevelLineageSheet';

describe('LevelLineageSheet Component (Plan 24 T4)', () => {
  it('renders Lv.1 (0 attendance) with 1 current tier, 5 locked tiers, and 5 dashed connectors', () => {
    const levelInfo = computeMemberLevel(0, 'Soprano');
    const html = renderToString(
      <LevelLineageSheet levelInfo={levelInfo} part="Soprano" onClose={vi.fn()} />
    ).replace(/<!-- -->/g, '');

    expect(html).toContain('내 레벨 계보');
    expect(html).toContain('현재 단계 · 1/6');
    expect(html).toContain('Lv.1 새내기 Soprano');
    expect(html).toContain('Lv.2까지 10회');
    expect(html).toContain('0%');
    // Hero emblem + 6 timeline tier emblems = 7 SVGs
    expect(html.match(/<svg /g)).toHaveLength(7);
    expect(html.match(/level-lineage-connector is-done/g)).toBeNull();
    expect(html.match(/level-lineage-connector is-locked/g)).toHaveLength(5);
  });

  it('renders Lv.2 (15 attendance) with 1 achieved solid connector and 4 locked dashed connectors', () => {
    const levelInfo = computeMemberLevel(15, 'Tenor');
    const html = renderToString(
      <LevelLineageSheet levelInfo={levelInfo} part="Tenor" onClose={vi.fn()} />
    ).replace(/<!-- -->/g, '');

    expect(html).toContain('현재 단계 · 2/6');
    expect(html).toContain('Lv.2 첫걸음 Tenor');
    expect(html).toContain('Lv.3까지 5회');
    expect(html).toContain('50%');
    expect(html.match(/level-lineage-connector is-done/g)).toHaveLength(1);
    expect(html.match(/level-lineage-connector is-locked/g)).toHaveLength(4);
    expect(html).toContain('달성');
    expect(html).toContain('지금');
    expect(html).toContain('예정');
  });

  it('renders Lv.6 max tier (120 attendance) with max styling, all 5 solid connectors, and fallback part text', () => {
    const levelInfo = computeMemberLevel(120, '');
    const html = renderToString(
      <LevelLineageSheet levelInfo={levelInfo} part="" onClose={vi.fn()} />
    ).replace(/<!-- -->/g, '');

    expect(html).toContain('현재 단계 · 6/6');
    expect(html).toContain('Lv.6 문콰이어의 목소리');
    expect(html).toContain('최고 단계 달성');
    expect(html).toContain('100%');
    expect(html).toContain('Lv.1 새내기 단원');
    expect(html.match(/level-lineage-connector is-done/g)).toHaveLength(5);
    expect(html.match(/level-lineage-connector is-locked/g)).toBeNull();
  });

  it('contains zero emoji characters and zero inline rgba dark-mode hacks', () => {
    const levelInfo = computeMemberLevel(25, 'Alto');
    const html = renderToString(
      <LevelLineageSheet levelInfo={levelInfo} part="Alto" onClose={vi.fn()} />
    );

    const emojiRegex = /\p{Extended_Pictographic}/u;
    expect(emojiRegex.test(html)).toBe(false);
    expect(html).not.toContain('rgba(0,0,0,0.08)');
  });
});
