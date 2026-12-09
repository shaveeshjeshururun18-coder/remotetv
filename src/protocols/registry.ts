import { ActionPayload } from '../tvState.ts';
import {
  EncodedProtocolFrame,
  ProtocolDispatchResult,
  ProtocolSendOptions,
  TvCommand,
  TvDeviceTarget,
  TvProtocolAdapter,
  TvProtocolCredentials,
  TvProtocolDescriptor,
  normalizeActionToTvCommand,
} from './types.ts';
import { LgWebOsProtocolAdapter } from './lgWebOsAdapter.ts';
import { SamsungTizenProtocolAdapter } from './samsungTizenAdapter.ts';
import { SonyBraviaProtocolAdapter } from './sonyBraviaAdapter.ts';
import { RokuEcpProtocolAdapter } from './rokuEcpAdapter.ts';
import { AndroidAdbProtocolAdapter } from './androidAdbAdapter.ts';
import { HisenseVidaaProtocolAdapter } from './hisenseVidaaAdapter.ts';
import { VizioSmartCastProtocolAdapter } from './vizioSmartCastAdapter.ts';
import { PhilipsJointSpaceProtocolAdapter } from './philipsJointSpaceAdapter.ts';

/**
 * Pluggable registry of TV manufacturer communication protocol adapters.
 * Provides a single standardized interface for resolving adapters, inspecting
 * capabilities, encoding frames, and sending commands across any Smart TV brand.
 */
export class TvProtocolRegistry {
  private adapters = new Map<string, TvProtocolAdapter>();
  private fallbackAdapterId: string | null = null;

  constructor(initialAdapters: TvProtocolAdapter[] = [], fallbackAdapterId?: string) {
    for (const adapter of initialAdapters) {
      this.register(adapter);
    }
    if (fallbackAdapterId && this.adapters.has(fallbackAdapterId)) {
      this.fallbackAdapterId = fallbackAdapterId;
    } else if (initialAdapters.length > 0) {
      this.fallbackAdapterId = initialAdapters[0].id;
    }
  }

  public register(adapter: TvProtocolAdapter, options?: { asFallback?: boolean }): this {
    this.adapters.set(adapter.id, adapter);
    if (options?.asFallback || !this.fallbackAdapterId) {
      this.fallbackAdapterId = adapter.id;
    }
    return this;
  }

  public unregister(adapterId: string): boolean {
    const removed = this.adapters.delete(adapterId);
    if (removed && this.fallbackAdapterId === adapterId) {
      const first = this.adapters.keys().next();
      this.fallbackAdapterId = first.done ? null : first.value;
    }
    return removed;
  }

  public getById(adapterId: string): TvProtocolAdapter | null {
    return this.adapters.get(adapterId) || null;
  }

  public resolve(brand: string): TvProtocolAdapter {
    const clean = String(brand || '').trim().toLowerCase();
    for (const adapter of this.adapters.values()) {
      if (adapter.supports(clean)) {
        return adapter;
      }
    }
    if (this.fallbackAdapterId && this.adapters.has(this.fallbackAdapterId)) {
      return this.adapters.get(this.fallbackAdapterId)!;
    }
    throw new Error(`No TV protocol adapter registered for brand "${brand}".`);
  }

  public hasBrand(brand: string): boolean {
    const clean = String(brand || '').trim().toLowerCase();
    for (const adapter of this.adapters.values()) {
      if (adapter.supports(clean)) return true;
    }
    return false;
  }

  public listAdapters(): TvProtocolDescriptor[] {
    return Array.from(this.adapters.values()).map((a) => ({
      id: a.id,
      name: a.name,
      protocol: a.protocol,
      transport: a.transport,
      defaultPort: a.defaultPort,
      authMode: a.authMode,
      supportedBrands: [...a.supportedBrands],
      capabilities: { ...a.capabilities },
      description: a.description,
    }));
  }

  public listSupportedBrands(): string[] {
    const seen = new Set<string>();
    for (const adapter of this.adapters.values()) {
      for (const brand of adapter.supportedBrands) {
        seen.add(brand);
      }
    }
    return Array.from(seen);
  }

  public encodeCommand(
    brand: string,
    commandOrAction: TvCommand | ActionPayload,
    target: TvDeviceTarget,
    credentials?: TvProtocolCredentials
  ): EncodedProtocolFrame {
    const adapter = this.resolve(brand);
    const command = normalizeActionToTvCommand(commandOrAction);
    return adapter.encode(command, target, credentials, String(brand || '').trim().toLowerCase());
  }

  public async sendCommand(
    brand: string,
    commandOrAction: TvCommand | ActionPayload,
    target: TvDeviceTarget,
    options?: ProtocolSendOptions
  ): Promise<ProtocolDispatchResult> {
    const adapter = this.resolve(brand);
    const command = normalizeActionToTvCommand(commandOrAction);
    return adapter.send(command, target, options, String(brand || '').trim().toLowerCase());
  }
}

export function createDefaultProtocolRegistry(): TvProtocolRegistry {
  return new TvProtocolRegistry(
    [
      new LgWebOsProtocolAdapter(),
      new SamsungTizenProtocolAdapter(),
      new SonyBraviaProtocolAdapter(),
      new RokuEcpProtocolAdapter(),
      new AndroidAdbProtocolAdapter(),
      new HisenseVidaaProtocolAdapter(),
      new VizioSmartCastProtocolAdapter(),
      new PhilipsJointSpaceProtocolAdapter(),
    ],
    'lg-webos-ssap'
  );
}
