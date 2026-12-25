export type FullscreenStageTab = 'now-playing' | 'lyrics' | 'queue' | 'effects';

export function resolveFullscreenStageLayout(tab: FullscreenStageTab): {
  hasSidePanel: boolean;
  activePanel: 'lyrics' | 'queue' | 'effects' | null;
} {
  if (tab === 'now-playing') {
    return { hasSidePanel: false, activePanel: null };
  }
  return { hasSidePanel: true, activePanel: tab };
}

export type EqPresetCategory = 'all' | 'atmosphere' | 'energy' | 'vintage';

export type SleepTimerMode = 'off' | 'end-of-track' | 'timed';

export type SleepTimerOption = 'off' | 'end-of-track' | 15 | 30 | 45 | 60;

export type ArtworkStageViewMode = 'cover' | 'turntable' | 'spectrum';
