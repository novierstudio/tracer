// No runtime imports: the simulation worker uses these, and must not pull in zod.
import { md5 } from './md5';
import type {
  AccessList,
  AclName,
  AsaConfig,
  AsaInterface,
  AsaNameif,
  DhcpLease,
  DhcpServerConfig,
  InterfaceId,
  NatConfig,
  Port,
  PortId,
} from './topology';
import type { Hostname, Ipv4Address, Ipv4Cidr, PrefixLength, VlanId } from './values';

/** An ASA 5505's ports are switch ports, `Ethernet0/0` to `Ethernet0/7`. A 5506-X's are routed. */
export const isAsaSwitchPort = (port: string): boolean => /^Ethernet\d+\/\d+$/.test(port);

export const isAsaVlanInterface = (name: string): boolean => /^Vlan\d+$/.test(name);

/** The VLAN a 5505 switch port is an access port in: VLAN 1 unless `switchport access vlan`. */
export const asaPortVlan = (config: AsaConfig, port: PortId): VlanId =>
  config.interfaces[port]?.accessVlan ?? (1 as VlanId);

const CRYPT64 = './0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

/**
 * The PIX-MD5 hash an ASA keeps for `enable password`: MD5 over the password padded with zeros to
 * 16 bytes, then the first three bytes of each 4-byte group in crypt's base 64. No password at all
 * hashes to `8Ry2YjIyt7RRXU24`, as a factory ASA prints.
 */
export function pixHash(password: string): string {
  const bytes = new Uint8Array(16);
  bytes.set(new TextEncoder().encode(password).slice(0, 16));
  const digest = md5(bytes);
  let out = '';
  for (let group = 0; group < 4; group++) {
    const at = group * 4;
    let value = digest[at]! | (digest[at + 1]! << 8) | (digest[at + 2]! << 16);
    for (let i = 0; i < 4; i++) {
      out += CRYPT64[value & 0x3f];
      value >>>= 6;
    }
  }
  return out;
}

const cidr = (address: string, prefixLength: number): Ipv4Cidr => ({
  address: address as Ipv4Address,
  prefixLength: prefixLength as PrefixLength,
});

/**
 * An ASA as it ships. A 5505 has its factory default, as Packet Tracer's does: `inside` on VLAN 1
 * at 192.168.1.1/24 with a DHCP pool, `outside` on VLAN 2 with Ethernet0/0 in it, and PAT from any
 * inside address to the outside interface's. A 5506-X ships blank, every port shut down.
 */
export function factoryAsaConfig(
  hostname: Hostname,
  ports: readonly Pick<Port, 'id'>[],
): AsaConfig {
  const blank: AsaConfig = {
    hostname,
    interfaces: {},
    routes: [],
    objects: {},
    accessLists: {},
    accessGroups: [],
    dhcpd: { pools: {}, dns: [], enabled: [] },
    classMaps: {},
    policyMaps: {},
    unknownLines: [],
  };
  const is5505 = ports.some((port) => isAsaSwitchPort(port.id));
  if (!is5505) {
    const interfaces = Object.fromEntries(ports.map((port) => [port.id, { shutdown: true }]));
    return { ...blank, interfaces };
  }
  const interfaces: Record<string, AsaInterface> = Object.fromEntries(
    ports.map((port) => [port.id, { shutdown: false }]),
  );
  interfaces['Ethernet0/0'] = { shutdown: false, accessVlan: 2 as VlanId };
  interfaces.Vlan1 = {
    shutdown: false,
    nameif: 'inside',
    securityLevel: 100,
    ipv4: cidr('192.168.1.1', 24),
  };
  interfaces.Vlan2 = { shutdown: false, nameif: 'outside', securityLevel: 0 };
  return {
    ...blank,
    interfaces: interfaces as AsaConfig['interfaces'],
    objects: {
      obj_any: {
        address: { kind: 'subnet', network: cidr('0.0.0.0', 0) },
        nat: { real: 'inside', mapped: 'outside', to: { kind: 'dynamic-interface' } },
      },
    },
    dhcpd: {
      pools: {
        inside: { first: '192.168.1.5' as Ipv4Address, last: '192.168.1.36' as Ipv4Address },
      },
      dns: [],
      enabled: ['inside'],
    },
  };
}

/** The interface whose `nameif` is `nameif`, if any. */
export function interfaceNamed(config: AsaConfig, nameif: AsaNameif): InterfaceId | undefined {
  const found = Object.entries(config.interfaces).find(([, entry]) => entry?.nameif === nameif);
  return found?.[0] as InterfaceId | undefined;
}

/** The security level an interface has: its `security-level`, else 100 for `inside`, else 0. */
export function securityLevelOf(entry: AsaInterface | undefined): number {
  if (entry?.securityLevel !== undefined) return entry.securityLevel;
  return entry?.nameif === 'inside' ? 100 : 0;
}

/** The access list an object's dynamic NAT translates by: every address the object names. */
export const natListName = (object: string) => `nat-object:${object}` as AclName;

const toNumber = (address: string) =>
  address.split('.').reduce((acc, octet) => acc * 256 + Number(octet), 0);

const toAddress = (value: number) =>
  [24, 16, 8, 0].map((shift) => (value >>> shift) & 0xff).join('.') as Ipv4Address;

const maskOf = (prefixLength: number) =>
  prefixLength === 0 ? 0 : (0xffffffff << (32 - prefixLength)) >>> 0;

/** What an ASA's config means in the IOS terms the NAT, access list and DHCP engines run on. */
export type AsaIos = {
  readonly nat: NatConfig;
  /** The config's access lists, and one per object with dynamic NAT. */
  readonly accessLists: Readonly<Record<AclName, AccessList>>;
  /** Each interface's NAT role, by name: the real side of an object's NAT is inside. */
  readonly interfaces: Readonly<Record<string, { readonly nat: 'inside' | 'outside' }>>;
  readonly dhcp: DhcpServerConfig | undefined;
};

/**
 * An ASA's object NAT, access lists and DHCP server as the IOS config that does the same. Object
 * NAT's real interface is inside and its mapped one outside; `dynamic interface` is PAT to the
 * mapped interface's address, and `static` a one-to-one mapping. Each `dhcpd enable` interface
 * with an address and a `dhcpd address` range gets a pool for its subnet that lends only that
 * range, with the ASA as gateway.
 */
export function asaIos(config: AsaConfig): AsaIos {
  const interfaces: Record<string, { nat: 'inside' | 'outside' }> = {};
  const accessLists: Record<AclName, AccessList> = { ...config.accessLists };
  const nat: {
    pools: NatConfig['pools'];
    statics: NatConfig['statics'][number][];
    dynamic: NatConfig['dynamic'][number][];
  } = {
    pools: {},
    statics: [],
    dynamic: [],
  };
  for (const [name, object] of Object.entries(config.objects)) {
    const rule = object?.nat;
    const address = object?.address;
    if (!rule || !address) continue;
    const real = interfaceNamed(config, rule.real);
    const mapped = interfaceNamed(config, rule.mapped);
    if (!real || !mapped) continue;
    interfaces[real] ??= { nat: 'inside' };
    interfaces[mapped] ??= { nat: 'outside' };
    if (rule.to.kind === 'static') {
      if (address.kind === 'host')
        nat.statics.push({ local: address.address, global: rule.to.address });
      continue;
    }
    const network = address.kind === 'host' ? cidr(address.address, 32) : address.network;
    const acl = natListName(name);
    accessLists[acl] = {
      type: 'standard',
      entries: [
        {
          kind: 'rule',
          action: 'permit',
          source: {
            address: network.address,
            wildcard: toAddress(~maskOf(network.prefixLength) >>> 0),
          },
        },
      ],
    };
    nat.dynamic.push({ acl, to: { kind: 'interface', interface: mapped }, overload: true });
  }
  return { nat, accessLists, interfaces, dhcp: asaDhcp(config) };
}

function asaDhcp(config: AsaConfig): DhcpServerConfig | undefined {
  const pools: DhcpServerConfig['pools'] = {};
  const excluded: { first: Ipv4Address; last: Ipv4Address }[] = [];
  for (const nameif of config.dhcpd.enabled) {
    const range = config.dhcpd.pools[nameif];
    const name = interfaceNamed(config, nameif);
    const ipv4 = name && config.interfaces[name]?.ipv4;
    if (!range || !ipv4) continue;
    const mask = maskOf(ipv4.prefixLength);
    const first = (toNumber(ipv4.address) & mask) >>> 0;
    const broadcast = (first | (~mask >>> 0)) >>> 0;
    const start = toNumber(range.first);
    const last = toNumber(range.last);
    if (start > first + 1)
      excluded.push({ first: toAddress(first + 1), last: toAddress(start - 1) });
    if (last < broadcast - 1) {
      excluded.push({ first: toAddress(last + 1), last: toAddress(broadcast - 1) });
    }
    pools[nameif] = {
      network: cidr(toAddress(first), ipv4.prefixLength),
      defaultRouters: [ipv4.address],
      // `dhcpd lease` defaults to 3600 seconds.
      lease: 60 as DhcpLease,
      ...(config.dhcpd.dns.length > 0 && { dnsServers: [...config.dhcpd.dns] }),
    };
  }
  return Object.keys(pools).length > 0 ? { pools, excluded } : undefined;
}

/**
 * Whether the global service policy inspects ICMP: `service-policy <map> global`, whose policy
 * map has a class that matches traffic and `inspect icmp`. Without it, an ASA tracks no ICMP, so
 * echo replies coming back from outside meet the interface's policy as new traffic.
 */
export function inspectsIcmp(config: AsaConfig): boolean {
  const policy = config.servicePolicy && config.policyMaps[config.servicePolicy];
  if (!policy) return false;
  return policy.classes.some(
    (entry) =>
      config.classMaps[entry.className]?.match !== undefined && entry.inspect.includes('icmp'),
  );
}
