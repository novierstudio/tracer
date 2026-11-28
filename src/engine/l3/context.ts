import type { AclName, InterfaceId, Ipv4Address, MacAddress, PortId } from '@/model';
import type { AppState } from './appState';
import type { SimTime } from '../core/time';
import type { ModuleContext } from '../module';
import type { Ipv4Packet } from '../pdu';
import type { DhcpClient, DhcpListener } from './dhcpClient';
import type { DhcpBinding } from './dhcpServer';
import { addressedPort, hostAddressing, type HostAddressing } from './hostAddress';
import { ipInterfaces, type IpInterface } from './interfaces';
import type { PingSession } from './ping';
import type { NatTable } from './nat';
import { routingTable, type Route } from './routes';
import type { TraceSession } from './traceroute';
import type { Transport } from './transport';
import type { AsaConn } from '../security/policy';

export type ArpEntry = {
  readonly mac: MacAddress;
  /** The interface whose subnet the neighbour is on. */
  readonly interface: InterfaceId;
  /** The port the neighbour was heard on. A switch's VLAN interface sends to it there. */
  readonly port: PortId;
  readonly learnedAt: SimTime;
};

/** An address being resolved: the packets waiting for it and how many requests went out. */
export type Resolution = {
  readonly interface: InterfaceId;
  tries: number;
  readonly waiting: Ipv4Packet[];
};

/** One device's IP stack. Its interfaces and routes are not kept: they derive from config and links. */
export type IpState = {
  readonly arp: Map<Ipv4Address, ArpEntry>;
  readonly resolving: Map<Ipv4Address, Resolution>;
  /** Pings and traceroutes in flight, by the identifier their echo requests carry. */
  readonly probes: Map<number, Probe>;
  /** Packets the device sent to one of its own addresses, delivered on the next tick. */
  readonly loopback: Ipv4Packet[];
  nextPacketId: number;
  nextProbeId: number;
  /** A host's DHCP client. It stays stopped unless the host's config asks for DHCP. */
  dhcp: DhcpClient;
  /** What waits on the client's next lease or failure, as `ipconfig /renew` does. */
  readonly dhcpWaiters: DhcpListener[];
  /** A router's DHCP server: the addresses it has offered or leased, by client MAC. */
  readonly bindings: Map<MacAddress, DhcpBinding>;
  /** TCP connections, DNS queries and page loads in flight. */
  readonly transport: Transport;
  /** How many packets each entry of each access list has matched, by list then entry index. */
  readonly aclHits: Map<AclName, number[]>;
  /** A router's dynamic NAT translations. */
  nat: NatTable;
  /** An ASA's connection table: the flows its policy let through, whose replies pass back. */
  conns: AsaConn[];
  /** TFTP, FTP, email, NTP and syslog, as servers and as clients. */
  readonly apps: AppState;
};

/** Something that sends echo requests and waits on their answers. */
export type Probe = PingSession | TraceSession;

export type IpContext = ModuleContext<IpState>;

/** The timers an IP stack sets, one key per pending thing. */
export type IpTimer =
  | { readonly kind: 'arp'; readonly address: Ipv4Address }
  | { readonly kind: 'probe'; readonly id: number }
  | { readonly kind: 'loopback' }
  /** The DHCP client's one pending step: a retry, a renewal, or the lease running out. */
  | { readonly kind: 'dhcp' }
  /** A TCP connection that has heard nothing for too long. */
  | { readonly kind: 'tcp'; readonly id: number }
  /** A DNS query, by the port it went from, that has had no answer. */
  | { readonly kind: 'dns'; readonly port: number }
  /** An application's own timer, such as a TFTP transfer's or the NTP client's next poll. */
  | { readonly kind: 'app'; readonly name: string };

export function timerKey(timer: IpTimer): string {
  switch (timer.kind) {
    case 'arp':
      return `arp ${timer.address}`;
    case 'probe':
    case 'tcp':
      return `${timer.kind} ${timer.id}`;
    case 'dns':
      return `dns ${timer.port}`;
    case 'app':
      return `app ${timer.name}`;
    case 'loopback':
    case 'dhcp':
      return timer.kind;
  }
}

export function parseTimer(key: string): IpTimer | undefined {
  const [kind, value = ''] = key.split(' ');
  switch (kind) {
    case 'arp':
      return { kind, address: value as Ipv4Address };
    case 'probe':
    case 'tcp':
      return { kind, id: Number(value) };
    case 'dns':
      return { kind, port: Number(value) };
    case 'app':
      return { kind, name: value };
    case 'loopback':
    case 'dhcp':
      return { kind };
    default:
      return undefined;
  }
}

/**
 * A host's live IPv4 settings, or a home router's on its Internet port. Undefined for a router or
 * a switch.
 */
export function hostAddressingOf(ctx: IpContext): HostAddressing | undefined {
  const own = addressedPort(ctx.device);
  return own && hostAddressing(own.ipv4, ctx.state.dhcp);
}

export const interfacesOf = (ctx: IpContext): IpInterface[] =>
  ipInterfaces(ctx.device, ctx, hostAddressingOf(ctx), ctx.state.apps.phone.voiceVlan);

export function routesOf(ctx: IpContext): { interfaces: IpInterface[]; routes: Route[] } {
  const host = hostAddressingOf(ctx);
  const interfaces = ipInterfaces(ctx.device, ctx, host, ctx.state.apps.phone.voiceVlan);
  const routes = routingTable(ctx.device, interfaces, host, ctx.learnedRoutes());
  return { interfaces, routes };
}
