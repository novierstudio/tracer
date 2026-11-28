import type { Device, Dlci, FrameRelayMap, Ipv4Address, PortId } from '@/model';
import type { SimTime } from '../core/time';
import type { LmiPvc } from '../frame';
import type { ModuleContext, SimModule } from '../module';
import { isMulticast, LIMITED_BROADCAST, type HdlcFrame, type Ipv4Packet } from '../pdu';

/**
 * Frame Relay on a router's serial ports: `encapsulation frame-relay` frames each packet with the
 * DLCI its static map names, and the switch's LMI messages say which circuits are up.
 */

/** A circuit's state as LMI last reported it. A mapped DLCI LMI never reported is deleted. */
export type PvcStatus = 'active' | 'inactive' | 'deleted';

/** One circuit on one port, for `show frame-relay pvc` and `show frame-relay map`. */
export type FrameRelayPvc = {
  readonly port: PortId;
  readonly dlci: Dlci;
  readonly status: PvcStatus;
  readonly inputPackets: number;
  readonly outputPackets: number;
  /** Copies of broadcasts and multicasts sent over the circuit, as a `broadcast` map sends them. */
  readonly broadcastPackets: number;
  readonly created: SimTime;
  /** When LMI last changed the circuit's status. */
  readonly changed: SimTime;
};

/** The router's circuits on its Frame Relay ports, in port then DLCI order, and the clock now. */
export type FrameRelayStatus = {
  readonly now: SimTime;
  readonly pvcs: readonly FrameRelayPvc[];
  /** Whether each port's link is up, for the line state the show commands print. */
  readonly ports: Readonly<Partial<Record<PortId, boolean>>>;
};

type Circuit = {
  port: PortId;
  dlci: Dlci;
  /** Whether the last LMI status listed it. */
  reported: boolean;
  active: boolean;
  inputPackets: number;
  outputPackets: number;
  broadcastPackets: number;
  created: SimTime;
  changed: SimTime;
};

/** Circuits by `circuitKey`. */
type FrameRelayState = Map<string, Circuit>;

const circuitKey = (port: PortId, dlci: Dlci) => `${port} ${dlci}`;

/** The port's Frame Relay maps when it runs `encapsulation frame-relay`, else undefined. */
export function frameRelayMaps(device: Device, port: PortId): readonly FrameRelayMap[] | undefined {
  return device.kind === 'router' ? device.config.interfaces[port]?.frameRelay?.maps : undefined;
}

const isBroadcast = (address: Ipv4Address) => address === LIMITED_BROADCAST || isMulticast(address);

/** Whether a frame goes to one neighbour, by its packet's destination, rather than to every one. */
const isUnicast = ({ payload }: HdlcFrame) => payload.kind === 'ipv4' && !isBroadcast(payload.dst);

/**
 * The frame that carries `packet` to the neighbour at `nextHop` out of a serial port: plain HDLC,
 * or on Frame Relay the DLCI of the map for that neighbour. Undefined when no map names it.
 */
export function serialFrame(
  device: Device,
  port: PortId,
  nextHop: Ipv4Address,
  packet: Ipv4Packet,
): HdlcFrame | undefined {
  const maps = frameRelayMaps(device, port);
  if (!maps) return { kind: 'hdlc', payload: packet };
  const map = maps.find((candidate) => candidate.address === nextHop);
  return map && { kind: 'hdlc', dlci: map.dlci, payload: packet };
}

/**
 * A serial frame with no DLCI yet, framed for Frame Relay: a unicast packet goes on the DLCI its
 * destination's map names, and a broadcast, a multicast or CDP once on each `broadcast` map.
 * Anything else, such as IPv6 with no map of its own, cannot be framed.
 */
function framesFor(maps: readonly FrameRelayMap[], frame: HdlcFrame): HdlcFrame[] {
  const { payload } = frame;
  if (isUnicast(frame)) {
    const map = maps.find(
      (candidate) => payload.kind === 'ipv4' && candidate.address === payload.dst,
    );
    return map ? [{ ...frame, dlci: map.dlci }] : [];
  }
  if (payload.kind === 'ipv6') return [];
  const dlcis = new Set(maps.filter((map) => map.broadcast).map((map) => map.dlci));
  return [...dlcis].map((dlci) => ({ ...frame, dlci }));
}

function circuit(state: FrameRelayState, now: SimTime, port: PortId, dlci: Dlci): Circuit {
  const key = circuitKey(port, dlci);
  let found = state.get(key);
  if (!found) {
    found = {
      port,
      dlci,
      reported: false,
      active: false,
      inputPackets: 0,
      outputPackets: 0,
      broadcastPackets: 0,
      created: now,
      changed: now,
    };
    state.set(key, found);
  }
  return found;
}

/** Sets a circuit's status as LMI reports it, noting when it changed. */
function report(ctx: ModuleContext<FrameRelayState>, entry: Circuit, pvc: LmiPvc | undefined) {
  const reported = pvc !== undefined;
  const active = pvc?.active ?? false;
  if (entry.reported === reported && entry.active === active) return;
  entry.reported = reported;
  entry.active = active;
  entry.changed = ctx.now;
}

/**
 * Keeps a circuit for each mapped DLCI, and drops those of ports that left Frame Relay and those
 * neither mapped nor reported by LMI.
 */
function tidy(state: FrameRelayState, device: Device, now: SimTime) {
  for (const [key, entry] of state) {
    const maps = frameRelayMaps(device, entry.port);
    const mapped = maps?.some((map) => map.dlci === entry.dlci) ?? false;
    if (!maps || (!mapped && !entry.reported)) state.delete(key);
  }
  for (const port of device.ports) {
    for (const map of frameRelayMaps(device, port.id) ?? []) circuit(state, now, port.id, map.dlci);
  }
}

const on = (ctx: ModuleContext<FrameRelayState>, port: PortId, dlci: Dlci) =>
  circuit(ctx.state, ctx.now, port, dlci);

/** Takes a switch's LMI full status: what it lists is active or inactive, the rest deleted. */
function learn(ctx: ModuleContext<FrameRelayState>, port: PortId, pvcs: readonly LmiPvc[]) {
  for (const pvc of pvcs) report(ctx, on(ctx, port, pvc.dlci), pvc);
  for (const entry of ctx.state.values()) {
    if (entry.port === port && !pvcs.some((pvc) => pvc.dlci === entry.dlci)) {
      report(ctx, entry, undefined);
    }
  }
  tidy(ctx.state, ctx.device, ctx.now);
}

export const frameRelayModule: SimModule<FrameRelayState> = {
  id: 'frame-relay',
  init: (ctx) => {
    const state: FrameRelayState = new Map();
    tidy(state, ctx.device, ctx.now);
    return state;
  },
  onConfigChange: (ctx) => tidy(ctx.state, ctx.device, ctx.now),
  encapsulate(ctx, port, frame) {
    const maps = frameRelayMaps(ctx.device, port);
    if (!maps || frame.kind !== 'hdlc') return [frame];
    if (frame.dlci !== undefined) {
      on(ctx, port, frame.dlci).outputPackets++;
      return [frame];
    }
    const frames = framesFor(maps, frame);
    for (const out of frames) {
      const entry = on(ctx, port, out.dlci!);
      entry.outputPackets++;
      if (!isUnicast(out)) entry.broadcastPackets++;
    }
    return frames;
  },
  admits(ctx, port, frame) {
    if (frame.kind !== 'hdlc') return true;
    // Each end must frame alike: HDLC and Frame Relay frames do not mix.
    return (frameRelayMaps(ctx.device, port) !== undefined) === (frame.dlci !== undefined);
  },
  onFrame(ctx, port, frame) {
    if (frameRelayMaps(ctx.device, port) === undefined) return;
    if (frame.kind === 'lmi') learn(ctx, port, frame.pvcs);
    else if (frame.kind === 'hdlc' && frame.dlci !== undefined) {
      on(ctx, port, frame.dlci).inputPackets++;
    }
  },
  onLinkChange(ctx, port, up) {
    if (up) return;
    for (const entry of ctx.state.values()) {
      if (entry.port === port && entry.reported)
        report(ctx, entry, { dlci: entry.dlci, active: false });
    }
  },
};

/** The router's circuits now, for the show commands. */
export function frameRelayStatus(ctx: ModuleContext<FrameRelayState>): FrameRelayStatus {
  const order = new Map(ctx.device.ports.map((port, index) => [port.id, index]));
  const pvcs = [...ctx.state.values()]
    .sort((a, b) => (order.get(a.port) ?? 0) - (order.get(b.port) ?? 0) || a.dlci - b.dlci)
    .map(({ reported, active, ...rest }): FrameRelayPvc => ({
      ...rest,
      status: !reported ? 'deleted' : active ? 'active' : 'inactive',
    }));
  const ports = Object.fromEntries(ctx.device.ports.map((port) => [port.id, ctx.portUp(port.id)]));
  return { now: ctx.now, pvcs, ports };
}
