import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import type { CapturedFrame } from '@/engine/api';
import type { SimClient, TopologySource } from '@/engine/client';
import type { DeviceId } from '@/model';
import { trackLiveState } from './liveState';

/** The frames each sniffer has captured, as its GUI lists them. */
export const snifferCaptures = createStore<Partial<Record<DeviceId, CapturedFrame[]>>>(() => ({}));

/** A sniffer's capture, or undefined for any other device or before it is known. */
export function useSnifferCapture(device: DeviceId): CapturedFrame[] | undefined {
  return useStore(snifferCaptures, (captures) => captures[device]);
}

/** Keeps every sniffer's capture in `snifferCaptures`. Returns a function that stops it. */
export function trackSnifferCaptures(
  client: Pick<SimClient, 'sim' | 'onBatch'>,
  source: TopologySource,
): () => void {
  return trackLiveState(
    client,
    source,
    snifferCaptures,
    (device) => device.kind === 'sniffer',
    (sniffer) => client.sim.snifferCapture(sniffer),
  );
}
