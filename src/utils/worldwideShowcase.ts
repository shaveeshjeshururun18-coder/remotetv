export type RelayDisplayMode = 'local' | 'home_bridge' | 'global_remote';

export interface PreviewCommand {
  id: string;
  label: string;
  tvBadge: string;
  tvDetail: string;
  latencyMs: number;
  tvPowerOn: boolean;
}

export const WORLDWIDE_PREVIEW_COMMANDS: readonly PreviewCommand[] = [
  {
    id: 'power_off',
    label: 'Turn Off TV',
    tvBadge: 'POWER OFF',
    tvDetail: 'Living Room TV · Standby',
    latencyMs: 112,
    tvPowerOn: false,
  },
  {
    id: 'vol_25',
    label: 'Set Volume 25%',
    tvBadge: 'VOL 25%',
    tvDetail: 'Cinema Sound · Balanced',
    latencyMs: 96,
    tvPowerOn: true,
  },
  {
    id: 'mute',
    label: 'Mute Living Room',
    tvBadge: 'MUTED',
    tvDetail: 'Audio silenced remotely',
    latencyMs: 104,
    tvPowerOn: true,
  },
  {
    id: 'tv_msg',
    label: 'Send TV Message',
    tvBadge: 'MESSAGE',
    tvDetail: '"Home in 10 mins!"',
    latencyMs: 118,
    tvPowerOn: true,
  },
] as const;

export function getNextPreviewCommand(currentIndex: number): {
  nextIndex: number;
  command: PreviewCommand;
} {
  const len = WORLDWIDE_PREVIEW_COMMANDS.length;
  const safeCurrent = Number.isFinite(currentIndex) ? Math.floor(currentIndex) : -1;
  const nextIndex = ((safeCurrent + 1) % len + len) % len;
  return {
    nextIndex,
    command: WORLDWIDE_PREVIEW_COMMANDS[nextIndex],
  };
}

export interface MobileRelayBadgeState {
  label: string;
  ariaLabel: string;
  tone: 'idle' | 'bridge' | 'global';
}

export function getMobileRelayBadgeState(
  relayMode: RelayDisplayMode,
  homeBridgeActive: boolean,
  hasSelectedBridge: boolean
): MobileRelayBadgeState {
  if (relayMode === 'home_bridge' && homeBridgeActive) {
    return {
      label: 'Bridge',
      ariaLabel: 'Home Bridge Relay Active — Manage Worldwide Control',
      tone: 'bridge',
    };
  }
  if (relayMode === 'global_remote' && hasSelectedBridge) {
    return {
      label: 'Global',
      ariaLabel: 'Worldwide Cloud Remote Active — Manage Connection',
      tone: 'global',
    };
  }
  return {
    label: 'Anywhere',
    ariaLabel: 'Control TV From Anywhere — Set up 4G/5G Cloud Relay',
    tone: 'idle',
  };
}
