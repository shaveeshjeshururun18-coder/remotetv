export type IrProtocolName = 'nec' | 'samsung32' | 'sony_sirc12';

export type IrCommandName =
  | 'power'
  | 'mute'
  | 'vol_up'
  | 'vol_down'
  | 'input'
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'ok'
  | 'back'
  | 'home';

export interface IrSignalPayload {
  brand: string;
  brandLabel: string;
  command: IrCommandName;
  protocol: IrProtocolName;
  frequencyHz: number;
  hexCode: string;
  patternUs: number[];
  durationMs: number;
}

export interface IrBrandProfile {
  brand: string;
  label: string;
  protocol: IrProtocolName;
  frequencyHz: number;
  commands: Record<IrCommandName, number>;
}

/**
 * Standard 32-bit NEC IR pulse encoder (38 kHz).
 * Leading pulse: 9000 us mark, 4500 us space; 32 data bits MSB-first; 560 us trailer mark.
 */
export function encodeNecPattern(code32: number): number[] {
  const pulses: number[] = [9000, 4500];
  for (let bit = 31; bit >= 0; bit--) {
    const isOne = ((code32 >>> bit) & 1) === 1;
    pulses.push(560, isOne ? 1690 : 560);
  }
  pulses.push(560);
  return pulses;
}

/**
 * Standard Samsung 32-bit IR pulse encoder (38 kHz).
 * Leading pulse: 4500 us mark, 4500 us space; 32 data bits MSB-first; 560 us trailer mark.
 */
export function encodeSamsung32Pattern(code32: number): number[] {
  const pulses: number[] = [4500, 4500];
  for (let bit = 31; bit >= 0; bit--) {
    const isOne = ((code32 >>> bit) & 1) === 1;
    pulses.push(560, isOne ? 1690 : 560);
  }
  pulses.push(560);
  return pulses;
}

/**
 * Standard Sony SIRC 12-bit IR pulse encoder (40 kHz).
 * Leading pulse: 2400 us mark; 12 bits (7-bit command + 5-bit device) LSB-first; 600 us spaces.
 */
export function encodeSirc12Pattern(code12: number): number[] {
  const pulses: number[] = [2400];
  for (let bit = 0; bit < 12; bit++) {
    const isOne = ((code12 >>> bit) & 1) === 1;
    pulses.push(600, isOne ? 1200 : 600);
  }
  return pulses;
}

export const IR_BRAND_PROFILES: Record<string, IrBrandProfile> = {
  lg: {
    brand: 'lg',
    label: 'LG TV (NEC)',
    protocol: 'nec',
    frequencyHz: 38000,
    commands: {
      power: 0x20df10ef,
      mute: 0x20df906f,
      vol_up: 0x20df40bf,
      vol_down: 0x20dfc03f,
      input: 0x20dfd02f,
      up: 0x20df02fd,
      down: 0x20df827d,
      left: 0x20dfe01f,
      right: 0x20df609f,
      ok: 0x20df22dd,
      back: 0x20df14eb,
      home: 0x20df3ec1,
    },
  },
  samsung: {
    brand: 'samsung',
    label: 'Samsung TV (Samsung32)',
    protocol: 'samsung32',
    frequencyHz: 38000,
    commands: {
      power: 0xe0e040bf,
      mute: 0xe0e0f00f,
      vol_up: 0xe0e0e01f,
      vol_down: 0xe0e0d02f,
      input: 0xe0e0807f,
      up: 0xe0e006f9,
      down: 0xe0e08679,
      left: 0xe0e0a659,
      right: 0xe0e046b9,
      ok: 0xe0e016e9,
      back: 0xe0e01ae5,
      home: 0xe0e09e61,
    },
  },
  sony: {
    brand: 'sony',
    label: 'Sony Bravia (SIRC-12)',
    protocol: 'sony_sirc12',
    frequencyHz: 40000,
    commands: {
      power: 0x095,
      mute: 0x094,
      vol_up: 0x092,
      vol_down: 0x093,
      input: 0x0a5,
      up: 0x0f4,
      down: 0x0f5,
      left: 0x0b4,
      right: 0x0b3,
      ok: 0x0e5,
      back: 0x0e3,
      home: 0x0e0,
    },
  },
  roku: {
    brand: 'roku',
    label: 'Roku / TCL TV (NEC)',
    protocol: 'nec',
    frequencyHz: 38000,
    commands: {
      power: 0x5743e817,
      mute: 0x574304fb,
      vol_up: 0x5743f00f,
      vol_down: 0x574308f7,
      input: 0x57436897,
      up: 0x57439867,
      down: 0x5743cc33,
      left: 0x57437887,
      right: 0x5743b44b,
      ok: 0x574354ab,
      back: 0x57436699,
      home: 0x5743c03f,
    },
  },
  hisense: {
    brand: 'hisense',
    label: 'Hisense TV (NEC)',
    protocol: 'nec',
    frequencyHz: 38000,
    commands: {
      power: 0x00bf0df2,
      mute: 0x00bf0ef1,
      vol_up: 0x00bf44bb,
      vol_down: 0x00bf43bc,
      input: 0x00bf12ed,
      up: 0x00bf16e9,
      down: 0x00bf17e8,
      left: 0x00bf19e6,
      right: 0x00bf18e7,
      ok: 0x00bf15ea,
      back: 0x00bf48b7,
      home: 0x00bf4ab5,
    },
  },
  soundbar: {
    brand: 'soundbar',
    label: 'Universal Soundbar (NEC)',
    protocol: 'nec',
    frequencyHz: 38000,
    commands: {
      power: 0x00ff00ff,
      mute: 0x00ff40bf,
      vol_up: 0x00ff807f,
      vol_down: 0x00ff906f,
      input: 0x00ff20df,
      up: 0x00ff807f,
      down: 0x00ff906f,
      left: 0x00ffa05f,
      right: 0x00ff609f,
      ok: 0x00ff50af,
      back: 0x00ff30cf,
      home: 0x00ff10ef,
    },
  },
};

export function resolveIrBrandKey(brand: string): string {
  const b = String(brand || 'lg').trim().toLowerCase();
  if (b === 'tcl') return 'roku';
  if (b === 'vizio' || b === 'philips') return 'lg';
  if (b in IR_BRAND_PROFILES) return b;
  return 'lg';
}

export function buildIrSignal(brand: string, command: string): IrSignalPayload | null {
  const key = resolveIrBrandKey(brand);
  const profile = IR_BRAND_PROFILES[key];
  const cmd = String(command || '').trim().toLowerCase() as IrCommandName;
  if (!profile || !(cmd in profile.commands)) return null;

  const code = profile.commands[cmd];
  let patternUs: number[];
  if (profile.protocol === 'samsung32') {
    patternUs = encodeSamsung32Pattern(code);
  } else if (profile.protocol === 'sony_sirc12') {
    patternUs = encodeSirc12Pattern(code);
  } else {
    patternUs = encodeNecPattern(code);
  }

  const totalUs = patternUs.reduce((acc, v) => acc + v, 0);
  const hexWidth = profile.protocol === 'sony_sirc12' ? 3 : 8;

  return {
    brand: profile.brand,
    brandLabel: profile.label,
    command: cmd,
    protocol: profile.protocol,
    frequencyHz: profile.frequencyHz,
    hexCode: `0x${code.toString(16).toUpperCase().padStart(hexWidth, '0')}`,
    patternUs,
    durationMs: Math.round((totalUs / 1000) * 10) / 10,
  };
}

export function listIrBrandSummaries(): Array<{
  brand: string;
  label: string;
  protocol: IrProtocolName;
  frequencyHz: number;
  commands: IrCommandName[];
}> {
  return Object.values(IR_BRAND_PROFILES).map((p) => ({
    brand: p.brand,
    label: p.label,
    protocol: p.protocol,
    frequencyHz: p.frequencyHz,
    commands: Object.keys(p.commands) as IrCommandName[],
  }));
}
