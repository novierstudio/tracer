// No runtime imports: the simulation worker uses these, and must not pull in zod.
import type { Device, Topology } from './topology';

/** The catalog's switches whose ports give Power over Ethernet, as their `PS` model names say. */
export const POE_MODELS: ReadonlySet<string> = new Set(['switch-l3-24', 'switch-3650-24ps']);

/**
 * Whether `device` lacks power for its links, though switched on: an IP phone or VoIP adapter
 * with no power adapter, unless `peer`, the device across the link, is a PoE switch.
 */
export const unpoweredBy = (device: Device | undefined, peer: Device | undefined): boolean =>
  device?.kind === 'ipPhone' && !device.config.powerAdapter && !POE_MODELS.has(peer?.model ?? '');

/** Whether a phone has power now: from its adapter, or from a PoE switch on its first port. */
export function phonePowered(topology: Topology, phone: Device): boolean {
  if (phone.kind !== 'ipPhone') return phone.powered;
  if (!phone.powered) return false;
  if (phone.config.powerAdapter) return true;
  const port = phone.ports[0]?.id;
  const link = Object.values(topology.links).find((candidate) =>
    [candidate.a, candidate.b].some((end) => end.device === phone.id && end.port === port),
  );
  const far = link && (link.a.device === phone.id ? link.b : link.a);
  return !unpoweredBy(phone, far && topology.devices[far.device]);
}
