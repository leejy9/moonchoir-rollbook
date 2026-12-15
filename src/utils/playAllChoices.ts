import type { PracticeCatalog, PracticeTrack } from '../types/rollbook';
import { filterPlayableAudioTracks, type PlayableTrackItem } from './audioQueue';
import { resolveTrackPlayback } from './practiceMedia';
import { filterPiecesByScope } from './practiceScope';

export interface PlayAllTrackOption {
  track: PracticeTrack;
  playbackUrl: string;
}

export interface PlayAllChoice {
  pieceId: string;
  pieceTitle: string;
  /** 공연 안에서의 곡 번호(공연 목록과 같은 번호) */
  orderNumber: number;
  /** 앱에서 바로 재생할 수 있는 음원(유튜브·드라이브 제외), 음원 순서 번호 순 */
  options: PlayAllTrackOption[];
  /** 기본으로 고를 음원: MR 우선, 없으면 순서 번호가 가장 낮은 것. 음원이 없으면 null */
  defaultTrackId: string | null;
}

function isMrTrack(track: PracticeTrack): boolean {
  const kind = (track.kind || '').trim().toLowerCase();
  if (kind === 'mr') return true;
  return /(^|[^a-z])mr([^a-z]|$)/i.test(track.label || '');
}

/**
 * "전체 재생" 전에 보여 줄 선택 목록을 만든다: 공연의 곡을 공연 목록 순서대로,
 * 곡마다 재생 가능한 음원 후보와 기본 음원을 담는다. 음원이 없는 곡도 목록에 넣는다(재생 불가로 표시).
 */
export function buildPlayAllChoices(
  performanceId: string,
  catalog: PracticeCatalog,
  config?: { mediaPublicBaseUrl?: string }
): PlayAllChoice[] {
  const scoped = filterPiecesByScope(catalog.pieces, catalog.performancePieces || [], performanceId);

  return scoped.map((item, idx) => {
    const pieceTracks = catalog.tracks.filter((t) => t.pieceId === item.piece.id);
    const playable = filterPlayableAudioTracks(pieceTracks, config).sort(
      (a, b) => (a.orderIndex ?? 0) - (b.orderIndex ?? 0)
    );
    const options: PlayAllTrackOption[] = playable.map((track) => ({
      track,
      playbackUrl: resolveTrackPlayback(track, config).src || '',
    }));
    const preferred = playable.find(isMrTrack) ?? playable[0];
    return {
      pieceId: item.piece.id,
      pieceTitle: item.piece.title,
      orderNumber: item.orderNumber ?? idx + 1,
      options,
      defaultTrackId: preferred ? preferred.id : null,
    };
  });
}

/**
 * 선택 결과를 재생 목록으로 바꾼다. selection: 곡 id → 고른 음원 id(체크 안 한 곡은 키가 없다).
 * 순서는 공연 목록 순서를 따른다.
 */
export function choicesToQueue(
  choices: PlayAllChoice[],
  selection: Record<string, string>
): PlayableTrackItem[] {
  const items: PlayableTrackItem[] = [];
  for (const choice of choices) {
    const trackId = selection[choice.pieceId];
    if (!trackId) continue;
    const option = choice.options.find((o) => o.track.id === trackId);
    if (!option) continue;
    items.push({ track: option.track, pieceTitle: choice.pieceTitle, playbackUrl: option.playbackUrl });
  }
  return items;
}

/** 처음 열었을 때의 선택: 음원이 있는 곡은 모두 체크하고 기본 음원을 고른다. */
export function defaultSelection(choices: PlayAllChoice[]): Record<string, string> {
  const selection: Record<string, string> = {};
  for (const c of choices) {
    if (c.defaultTrackId) selection[c.pieceId] = c.defaultTrackId;
  }
  return selection;
}
