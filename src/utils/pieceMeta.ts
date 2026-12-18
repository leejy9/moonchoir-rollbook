import type { PracticePiece, PracticeTrack } from '../types/rollbook';
import { addDaysKST } from './date';
import { isVideoTrack } from './youtubeUrl';

export type PieceScoreKind = 'pdf' | 'external' | 'none';

export interface PieceMeta {
  audioCount: number;
  videoCount: number;
  scoreKind: PieceScoreKind;
  hasNewTrack: boolean;
  subLine: string;
}

export function computePieceMeta(
  piece: PracticePiece,
  tracks: PracticeTrack[],
  todayStr: string
): PieceMeta {
  const activeTracks = tracks.filter((track) => !track.isArchived);
  const audioTracks = activeTracks.filter((track) => !isVideoTrack(track));
  const videoTracks = activeTracks.filter(isVideoTrack);
  const sevenDaysAgo = addDaysKST(todayStr, -7);

  return {
    audioCount: audioTracks.length,
    videoCount: videoTracks.length,
    scoreKind: piece.scoreStorageKey ? 'pdf' : piece.scoreUrl ? 'external' : 'none',
    hasNewTrack: audioTracks.some((track) => (track.createdAt || '') >= sevenDaysAgo),
    subLine: [
      piece.composer && `작곡: ${piece.composer}`,
      piece.arranger && `편곡: ${piece.arranger}`,
    ]
      .filter(Boolean)
      .join(' · '),
  };
}
