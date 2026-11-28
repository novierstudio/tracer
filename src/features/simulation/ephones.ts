import type { SimClient } from '@/engine/client';
import type { EphoneLearnedEvent } from '@/engine/events';
import type { EditorStore } from '@/model/store';

/**
 * The router's config with the ephone CME created for a registering phone, as auto-registration
 * writes it into the running-config. Undefined when the config has that ephone already.
 */
export function withLearnedEphone(store: EditorStore, event: EphoneLearnedEvent) {
  const device = store.getState().topology.devices[event.device];
  if (device?.kind !== 'router' || device.config.ephones?.[event.tag]) return undefined;
  return { ...device.config, ephones: { ...device.config.ephones, [event.tag]: event.ephone } };
}

/**
 * Writes each ephone CME learns into its router's config, so the running-config lists it and it
 * saves with the lab. One the config has already is left alone, so a step back that replays the
 * event is harmless. Returns a function that stops it.
 */
export function trackLearnedEphones(client: Pick<SimClient, 'onBatch'>, store: EditorStore) {
  return client.onBatch((batch) => {
    for (const event of batch.events) {
      if (event.kind !== 'ephone-learned') continue;
      const config = withLearnedEphone(store, event);
      if (config) store.getState().updateConfig({ device: event.device, kind: 'router', config });
    }
  });
}
