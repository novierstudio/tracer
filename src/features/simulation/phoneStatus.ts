import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import type { PhoneStatus } from '@/engine/api';
import type { SimClient, TopologySource } from '@/engine/client';
import type { DeviceId } from '@/model';
import { trackLiveState } from './liveState';

/** What each IP phone's screen shows: its registration, number and call. */
export const phoneStatuses = createStore<Partial<Record<DeviceId, PhoneStatus>>>(() => ({}));

/** A phone's live status, or undefined for any other device or before it is known. */
export function usePhoneStatus(device: DeviceId | undefined): PhoneStatus | undefined {
  return useStore(phoneStatuses, (statuses) => (device ? statuses[device] : undefined));
}

/** Keeps every phone's status in `phoneStatuses`. Returns a function that stops it. */
export function trackPhoneStatus(
  client: Pick<SimClient, 'sim' | 'onBatch'>,
  source: TopologySource,
): () => void {
  return trackLiveState(
    client,
    source,
    phoneStatuses,
    (device) => device.kind === 'ipPhone',
    (phone) => client.sim.phoneStatus(phone),
  );
}
