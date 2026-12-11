export type RemoteNavMode = 'dpad' | 'trackpad' | 'numpad';

export interface NavTabLayoutInput {
  requestedMode: RemoteNavMode | string;
  isMobileViewport: boolean;
  supportsTrackpad: boolean;
}

export interface NavTabLayoutResult {
  visibleTabs: RemoteNavMode[];
  activeMode: RemoteNavMode;
  activeIndex: number;
  tabCount: number;
  sliderTranslatePercent: number;
}

/**
 * Computes the active navigation tab and segmented slider geometry across
 * desktop and mobile (Keypad | Trackpad | 123).
 */
export function computeNavTabLayout(input: NavTabLayoutInput): NavTabLayoutResult {
  const visibleTabs: RemoteNavMode[] = ['dpad'];
  if (input.supportsTrackpad) {
    visibleTabs.push('trackpad');
  }
  visibleTabs.push('numpad');

  const candidate = input.requestedMode as RemoteNavMode;
  const activeMode: RemoteNavMode = visibleTabs.includes(candidate) ? candidate : 'dpad';
  const activeIndex = Math.max(0, visibleTabs.indexOf(activeMode));

  return {
    visibleTabs,
    activeMode,
    activeIndex,
    tabCount: visibleTabs.length,
    sliderTranslatePercent: activeIndex * 100,
  };
}
