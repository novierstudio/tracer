import type { AsaConfig, Device, Ipv4Address } from '@/model';
import { inspectsIcmp, securityLevelOf } from '@/model/asa';
import { ms, type SimDuration, type SimTime } from '../core/time';
import { IP_PROTOCOL, type Ipv4Packet } from '../pdu';
import { flowOf, permits } from '../l3/acl';
import type { IpContext } from '../l3/context';
import { dhcpBindings, type DhcpBindingEntry } from '../l3/dhcpServer';
import type { IpInterface } from '../l3/interfaces';

/**
 * One connection through the firewall, by its initiator and responder as the ASA sees them before
 * NAT on the inside and after it on the way back: real addresses. An ICMP echo's identifier
 * stands in for the initiator's port, and the responder's port is 0.
 */
export type AsaConn = {
  readonly protocol: number;
  readonly initiator: { readonly address: Ipv4Address; readonly port: number };
  readonly responder: { readonly address: Ipv4Address; readonly port: number };
  /** The `nameif` of the interface the first packet arrived on, and of the one it left by. */
  readonly from: string;
  readonly to: string;
  /** TCP connections that have seen a SYN from the initiator and data both ways. */
  readonly openedAt: SimTime;
  lastUsed: SimTime;
  bytes: number;
};

/** The ASA's idle timeouts: an hour for TCP, 2 minutes for UDP and 2 seconds for ICMP. */
export const CONN_TIMEOUTS: Readonly<Record<number, SimDuration>> = {
  [IP_PROTOCOL.tcp]: ms(3_600_000),
  [IP_PROTOCOL.udp]: ms(120_000),
  [IP_PROTOCOL.icmp]: ms(2_000),
};

const timeoutOf = (protocol: number) => CONN_TIMEOUTS[protocol] ?? ms(3_600_000);

type Firewall = Extract<Device, { kind: 'firewall' }>;

/** A packet's ends as the connection table keys them. Undefined for what it never tracks. */
function endsOf(packet: Ipv4Packet) {
  const { payload } = packet;
  switch (payload.kind) {
    case 'tcp':
    case 'udp':
      return {
        src: { address: packet.src, port: payload.srcPort },
        dst: { address: packet.dst, port: payload.dstPort },
      };
    case 'icmp':
      if (payload.type === 'echo-request') {
        return {
          src: { address: packet.src, port: payload.id },
          dst: { address: packet.dst, port: 0 },
        };
      }
      if (payload.type === 'echo-reply') {
        return {
          src: { address: packet.src, port: 0 },
          dst: { address: packet.dst, port: payload.id },
        };
      }
      return undefined;
    default:
      return undefined;
  }
}

const sameEnd = (a: AsaConn['initiator'], b: AsaConn['initiator']) =>
  a.address === b.address && a.port === b.port;

/** A rough size on the wire, for `show conn`'s byte counts. */
function sizeOf(packet: Ipv4Packet): number {
  const { payload } = packet;
  if (payload.kind === 'icmp') return 32;
  if (payload.kind === 'udp' || payload.kind === 'tcp') return 20 + JSON.stringify(payload).length;
  return 20;
}

/** Drops the connections whose idle time ran out. */
export function expireConns(ctx: IpContext) {
  const now = ctx.now;
  ctx.state.conns = ctx.state.conns.filter(
    (conn) => now - conn.lastUsed < timeoutOf(conn.protocol),
  );
}

const nameifOf = (config: AsaConfig, iface: IpInterface) => config.interfaces[iface.name]?.nameif;

/** The access list `access-group` binds to the interface in `direction`, if any. */
const groupOn = (config: AsaConfig, nameif: string, direction: 'in' | 'out') =>
  config.accessGroups.find((group) => group.nameif === nameif && group.direction === direction)
    ?.acl;

/** Why the ASA dropped a packet, or undefined when it passes. */
export type AsaVerdict = undefined | { readonly reason: string };

/**
 * The ASA's policy for a packet routed from `arrival` to `exit`, in real addresses. A packet of a
 * connection already in the table passes, either way. A new one passes when the arrival
 * interface's inbound access list permits it, or with no list when it goes from a higher security
 * level to a lower one; the exit interface's outbound list must permit it too. A new TCP or UDP
 * flow that passes opens a connection, and so does an echo request when ICMP is inspected.
 * Without that, the echo reply meets the policy as new traffic, as on a real ASA.
 */
export function asaPolicy(
  ctx: IpContext,
  device: Firewall,
  packet: Ipv4Packet,
  arrival: IpInterface,
  exit: IpInterface,
): AsaVerdict {
  const { config } = device;
  const from = nameifOf(config, arrival);
  const to = nameifOf(config, exit);
  if (!from || !to) return { reason: 'the interface has no nameif' };
  expireConns(ctx);
  const protocol = IP_PROTOCOL[packet.payload.kind];
  const ends = endsOf(packet);
  if (ends) {
    const conn = ctx.state.conns.find(
      (candidate) =>
        candidate.protocol === protocol &&
        ((sameEnd(candidate.initiator, ends.src) && sameEnd(candidate.responder, ends.dst)) ||
          (sameEnd(candidate.responder, ends.src) && sameEnd(candidate.initiator, ends.dst))),
    );
    if (conn) {
      conn.lastUsed = ctx.now;
      conn.bytes += sizeOf(packet);
      return undefined;
    }
  }
  const flow = flowOf(packet);
  const inbound = groupOn(config, from, 'in');
  if (inbound !== undefined) {
    if (!permits(ctx, inbound, flow)) return { reason: `access-group "${inbound}" denied it` };
  } else {
    const fromLevel = securityLevelOf(config.interfaces[arrival.name]);
    const toLevel = securityLevelOf(config.interfaces[exit.name]);
    if (fromLevel <= toLevel) {
      return {
        reason: `it goes from ${from} (security level ${fromLevel}) to ${to} (${toLevel}) with no access list to permit it`,
      };
    }
  }
  const outbound = groupOn(config, to, 'out');
  if (outbound !== undefined && !permits(ctx, outbound, flow)) {
    return { reason: `access-group "${outbound}" denied it` };
  }
  const tracked =
    ends &&
    (protocol !== IP_PROTOCOL.icmp ||
      (packet.payload.kind === 'icmp' &&
        packet.payload.type === 'echo-request' &&
        inspectsIcmp(config)));
  if (tracked) {
    ctx.state.conns.push({
      protocol,
      initiator: ends.src,
      responder: ends.dst,
      from,
      to,
      openedAt: ctx.now,
      lastUsed: ctx.now,
      bytes: sizeOf(packet),
    });
  }
  return undefined;
}

/** One line of `show conn`. */
export type AsaConnEntry = Omit<AsaConn, 'lastUsed'> & { readonly idleMs: number };

/** One line of `show xlate`: a PAT translation, with how long it has been idle. */
export type AsaXlateEntry = {
  readonly protocol: number;
  readonly local: { readonly address: Ipv4Address; readonly port?: number };
  readonly global: { readonly address: Ipv4Address; readonly port?: number };
  readonly idleMs: number;
};

/** What `show conn`, `show xlate` and `show dhcpd binding` read. */
export type FirewallStatus = {
  readonly conns: readonly AsaConnEntry[];
  readonly xlates: readonly AsaXlateEntry[];
  /** The DHCP server's leases, with the time now to count their seconds left from. */
  readonly bindings: readonly DhcpBindingEntry[];
  readonly now: SimTime;
};

export function firewallStatus(ctx: IpContext): FirewallStatus {
  expireConns(ctx);
  const now = ctx.now;
  const conns = ctx.state.conns.map(({ lastUsed, ...conn }) => ({
    ...conn,
    idleMs: now - lastUsed,
  }));
  const xlates = ctx.state.nat.flows.map((flow) => ({
    protocol: flow.protocol,
    local: flow.inside,
    global: flow.global,
    idleMs: now - flow.lastUsed,
  }));
  return { conns, xlates, bindings: dhcpBindings(ctx), now };
}

/** `clear conn`: forgets every connection. */
export function clearConns(ctx: IpContext): number {
  const count = ctx.state.conns.length;
  ctx.state.conns = [];
  return count;
}
