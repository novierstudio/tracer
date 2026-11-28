import type { Device, PortId } from '@/model';
import { ms } from '../core/time';
import type { LmiPvc } from '../frame';
import type { DeviceContext, SimModule } from '../module';

/**
 * Packet Tracer's Cloud-PT as a provider's network. It switches Frame Relay frames between its
 * serial ports by DLCI, tells each router on a serial port which of its circuits are up by LMI,
 * and bridges each DSL or cable modem's line to the Ethernet port the config pairs it with.
 */

type Cloud = Extract<Device, { kind: 'cloud' }>;

const LMI_TIMER = 'lmi';

/** IOS and Packet Tracer send a keepalive every 10 seconds. */
const KEEPALIVE = ms(10_000);

const cloudOf = (ctx: DeviceContext): Cloud | undefined =>
  ctx.device.kind === 'cloud' ? ctx.device : undefined;

/**
 * The circuits on `port`, as its LMI status lists them: each DLCI the config switches there, up
 * while the port at the circuit's other end has its link up.
 */
function pvcsOn(ctx: DeviceContext, cloud: Cloud, port: PortId): LmiPvc[] {
  const found = new Map<number, LmiPvc>();
  for (const { a, b } of cloud.config.frameRelay) {
    for (const [near, far] of [
      [a, b],
      [b, a],
    ] as const) {
      if (near.port === port)
        found.set(near.dlci, { dlci: near.dlci, active: ctx.portUp(far.port) });
    }
  }
  return [...found.values()].sort((left, right) => left.dlci - right.dlci);
}

/** Sends an LMI full status out of each serial port whose link is up. */
function announce(ctx: DeviceContext) {
  const cloud = cloudOf(ctx);
  if (!cloud) return;
  for (const port of cloud.ports) {
    if (port.kind !== 'serial' || !ctx.portUp(port.id)) continue;
    ctx.send(port.id, { kind: 'lmi', pvcs: pvcsOn(ctx, cloud, port.id) });
  }
}

/**
 * The ports an Ethernet frame on `port` is bridged to: the other members of its Ethernet port's
 * group, that port and every modem or coaxial port paired with it.
 */
function bridgedFrom(cloud: Cloud, port: PortId): PortId[] {
  const ethernet = new Set(
    cloud.config.bridges.flatMap(({ from, to }) => (from === port || to === port ? [to] : [])),
  );
  const group = new Set<PortId>();
  for (const { from, to } of cloud.config.bridges) {
    if (!ethernet.has(to)) continue;
    group.add(from);
    group.add(to);
  }
  group.delete(port);
  return [...group];
}

export const cloudModule: SimModule<null> = {
  id: 'cloud',
  init(ctx) {
    ctx.setTimer(LMI_TIMER, ms(0));
    return null;
  },
  onTimer(ctx, key) {
    if (key !== LMI_TIMER) return;
    announce(ctx);
    ctx.setTimer(LMI_TIMER, KEEPALIVE);
  },
  onLinkChange: announce,
  onConfigChange: announce,
  onFrame(ctx, port, frame) {
    const cloud = cloudOf(ctx);
    if (!cloud) return;
    if (frame.kind === 'ethernet') {
      for (const out of bridgedFrom(cloud, port)) if (ctx.portUp(out)) ctx.send(out, frame);
      return;
    }
    if (frame.kind !== 'hdlc' || frame.dlci === undefined) return;
    for (const { a, b } of cloud.config.frameRelay) {
      for (const [near, far] of [
        [a, b],
        [b, a],
      ] as const) {
        if (near.port !== port || near.dlci !== frame.dlci) continue;
        if (ctx.portUp(far.port)) ctx.send(far.port, { ...frame, dlci: far.dlci });
        return;
      }
    }
  },
};
