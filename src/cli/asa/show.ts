import {
  formatSubnetMask,
  ipv4ToUint32,
  type AsaInterface,
  type Ipv4Address,
  type Ipv4Cidr,
} from '../../model';
import { asaPortVlan, isAsaSwitchPort, isAsaVlanInterface, securityLevelOf } from '../../model/asa';
import type { AclHits, FirewallStatus, Route } from '../../engine/api';
import type { PortStates } from '../device/query';
import { formatEntry } from './acl';
import type { AsaDevice } from './context';

const IP_PROTOCOL_NAMES: Readonly<Record<number, string>> = { 1: 'ICMP', 6: 'TCP', 17: 'UDP' };

const network = ({ address, prefixLength }: Ipv4Cidr) =>
  `${address} ${formatSubnetMask(prefixLength)}`;

/** An ASA 5505 runs 8.4(2), a 5506-X 9.6(1), as in Packet Tracer. */
const versionOf = (device: AsaDevice) =>
  device.ports.some((port) => isAsaSwitchPort(port.id)) ? '8.4(2)' : '9.6(1)';

/** Ports in catalog order, then a 5505's VLAN interfaces by number. */
export function interfaceNames(device: AsaDevice): string[] {
  const vlans = Object.keys(device.config.interfaces)
    .filter(isAsaVlanInterface)
    .sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)));
  return [...device.ports.map((port) => port.id), ...vlans];
}

function interfaceBlock(name: string, entry: AsaInterface): string[] {
  const lines = [`interface ${name}`];
  if (isAsaSwitchPort(name)) {
    if (entry.accessVlan !== undefined && entry.accessVlan !== 1) {
      lines.push(` switchport access vlan ${entry.accessVlan}`);
    }
    if (entry.shutdown) lines.push(' shutdown');
    return lines;
  }
  if (entry.shutdown) lines.push(' shutdown');
  lines.push(entry.nameif ? ` nameif ${entry.nameif}` : ' no nameif');
  lines.push(
    entry.nameif || entry.securityLevel !== undefined
      ? ` security-level ${securityLevelOf(entry)}`
      : ' no security-level',
  );
  lines.push(entry.ipv4 ? ` ip address ${network(entry.ipv4)} ` : ' no ip address');
  return lines;
}

/** `show running-config`, in the order an ASA prints it. Lines it cannot set are left out. */
export function asaRunningConfig(device: AsaDevice): string[] {
  const { config } = device;
  const out = [': Saved', ':', `ASA Version ${versionOf(device)} `, '!'];
  out.push(`hostname ${config.hostname}`);
  out.push(`enable password ${config.enablePassword ?? '8Ry2YjIyt7RRXU24'} encrypted`);
  out.push('names', '!');
  for (const name of interfaceNames(device)) {
    const entry = config.interfaces[name as keyof typeof config.interfaces];
    if (!entry) continue;
    out.push(...interfaceBlock(name, entry), '!');
  }
  const objects = Object.entries(config.objects);
  for (const [name, object] of objects) {
    out.push(`object network ${name}`);
    if (object.address?.kind === 'host') out.push(` host ${object.address.address}`);
    if (object.address?.kind === 'subnet') out.push(` subnet ${network(object.address.network)}`);
  }
  for (const [name, list] of Object.entries(config.accessLists)) {
    if (list.type !== 'extended') continue;
    for (const entry of list.entries) out.push(`access-list ${name} ${formatEntry(entry)} `);
  }
  for (const name of interfaceNames(device)) {
    const nameif = config.interfaces[name as keyof typeof config.interfaces]?.nameif;
    if (nameif) out.push(`mtu ${nameif} 1500`);
  }
  const natted = objects.filter(([, object]) => object.nat);
  if (natted.length > 0) out.push('!');
  for (const [name, object] of natted) {
    const nat = object.nat!;
    const to = nat.to.kind === 'static' ? `static ${nat.to.address}` : 'dynamic interface';
    out.push(`object network ${name}`, ` nat (${nat.real},${nat.mapped}) ${to}`);
  }
  for (const group of config.accessGroups) {
    out.push(`access-group ${group.acl} ${group.direction} interface ${group.nameif}`);
  }
  for (const route of config.routes) {
    out.push(
      `route ${route.nameif} ${network(route.prefix)} ${route.nextHop} ${route.distance ?? 1}`,
    );
  }
  const { dhcpd } = config;
  if (dhcpd.dns.length > 0) out.push('!', `dhcpd dns ${dhcpd.dns.join(' ')}`);
  const pools = Object.entries(dhcpd.pools);
  if (pools.length > 0 || dhcpd.enabled.length > 0) out.push('!');
  for (const [nameif, range] of pools)
    out.push(`dhcpd address ${range.first}-${range.last} ${nameif}`);
  for (const nameif of dhcpd.enabled) out.push(`dhcpd enable ${nameif}`);
  for (const [name, map] of Object.entries(config.classMaps)) {
    out.push('!', `class-map ${name}`);
    if (map.match) out.push(` match ${map.match}`);
  }
  for (const [name, map] of Object.entries(config.policyMaps)) {
    out.push('!', `policy-map ${name}`);
    for (const entry of map.classes) {
      out.push(` class ${entry.className}`, ...entry.inspect.map((p) => `  inspect ${p} `));
    }
  }
  if (config.servicePolicy) out.push('!', `service-policy ${config.servicePolicy} global`);
  out.push(...config.unknownLines);
  out.push(': end');
  return out;
}

/** Whether an interface is up now: a port by its link, a VLAN interface by any port in it. */
function lineState(device: AsaDevice, name: string, ports: PortStates | undefined) {
  const entry = device.config.interfaces[name as keyof AsaDevice['config']['interfaces']];
  if (entry?.shutdown) return { status: 'administratively down', protocol: 'down' };
  let up: boolean;
  if (isAsaVlanInterface(name)) {
    const vlan = Number(name.slice(4));
    up = device.ports.some(
      (port) =>
        isAsaSwitchPort(port.id) &&
        asaPortVlan(device.config, port.id) === vlan &&
        ports?.[port.id] === true,
    );
  } else {
    up = ports?.[name as keyof PortStates] === true;
  }
  return up ? { status: 'up', protocol: 'up' } : { status: 'down', protocol: 'down' };
}

/** `show interface ip brief`. */
export function showInterfaceIpBrief(device: AsaDevice, ports: PortStates | undefined): string[] {
  const row = (cells: readonly string[]) =>
    `${cells[0]!.padEnd(27)}${cells[1]!.padEnd(16)}${cells[2]!.padEnd(4)}${cells[3]!.padEnd(7)}${cells[4]!.padEnd(22)}${cells[5]}`;
  const lines = [row(['Interface', 'IP-Address', 'OK?', 'Method', 'Status', 'Protocol'])];
  for (const name of interfaceNames(device)) {
    const entry = device.config.interfaces[name as keyof AsaDevice['config']['interfaces']];
    const { status, protocol } = lineState(device, name, ports);
    const address = entry?.ipv4?.address ?? 'unassigned';
    lines.push(row([name, address, 'YES', entry?.ipv4 ? 'manual' : 'unset', status, protocol]));
  }
  return lines;
}

/** `show nameif`. */
export function showNameif(device: AsaDevice): string[] {
  const lines = [`${'Interface'.padEnd(25)}${'Name'.padEnd(25)}Security`];
  for (const name of interfaceNames(device)) {
    const entry = device.config.interfaces[name as keyof AsaDevice['config']['interfaces']];
    if (!entry?.nameif) continue;
    lines.push(
      `${name.padEnd(25)}${entry.nameif.padEnd(25)}${String(securityLevelOf(entry)).padStart(3)}`,
    );
  }
  return lines;
}

const ROUTE_CODES = [
  'Codes: L - local, C - connected, S - static, R - RIP, M - mobile, B - BGP',
  '       D - EIGRP, EX - EIGRP external, O - OSPF, IA - OSPF inter area ',
  '       N1 - OSPF NSSA external type 1, N2 - OSPF NSSA external type 2',
  '       E1 - OSPF external type 1, E2 - OSPF external type 2, V - VPN',
  '       i - IS-IS, su - IS-IS summary, L1 - IS-IS level-1, L2 - IS-IS level-2',
  '       ia - IS-IS inter area, * - candidate default, U - per-user static route',
  '       o - ODR, P - periodic downloaded static route, + - replicated route',
];

const inSubnet = (subnet: Ipv4Cidr, address: Ipv4Address) => {
  const mask = subnet.prefixLength === 0 ? 0 : (0xffffffff << (32 - subnet.prefixLength)) >>> 0;
  return ((ipv4ToUint32(subnet.address) ^ ipv4ToUint32(address)) & mask) === 0;
};

/** The routes as the config alone gives them: connected subnets of addressed interfaces, and statics. */
function configRoutes(device: AsaDevice): Route[] {
  const found: Route[] = [];
  for (const [name, entry] of Object.entries(device.config.interfaces)) {
    if (!entry?.nameif || !entry.ipv4 || entry.shutdown) continue;
    const { address, prefixLength } = entry.ipv4;
    const mask = prefixLength === 0 ? 0 : (0xffffffff << (32 - prefixLength)) >>> 0;
    const net = (ipv4ToUint32(address) & mask) >>> 0;
    const subnet = [24, 16, 8, 0].map((s) => (net >>> s) & 0xff).join('.') as Ipv4Address;
    const iface = name as Route extends { interface: infer I } ? I : never;
    found.push({
      source: 'connected',
      prefix: { address: subnet, prefixLength },
      interface: iface,
    });
  }
  for (const route of device.config.routes) {
    found.push({
      source: 'static',
      prefix: route.prefix,
      distance: route.distance ?? 1,
      nextHop: { kind: 'address', address: route.nextHop },
    });
  }
  return found;
}

/** `show route`: the routing table with each interface by its nameif, in address order. */
export function showRoute(device: AsaDevice, routes: readonly Route[] | undefined): string[] {
  const table = routes ?? configRoutes(device);
  const nameifOf = (name: string) =>
    device.config.interfaces[name as keyof AsaDevice['config']['interfaces']]?.nameif ?? name;
  const connected = table.filter((route) => route.source === 'connected');
  const sorted = [...table].sort(
    (a, b) =>
      ipv4ToUint32(a.prefix.address) - ipv4ToUint32(b.prefix.address) ||
      a.prefix.prefixLength - b.prefix.prefixLength,
  );
  const defaultRoute = sorted.find(
    (route) => route.source === 'static' && route.prefix.prefixLength === 0,
  );
  const gateway =
    defaultRoute?.source === 'static' && defaultRoute.nextHop.kind === 'address'
      ? `Gateway of last resort is ${defaultRoute.nextHop.address} to network 0.0.0.0`
      : 'Gateway of last resort is not set';
  const lines = [...ROUTE_CODES, gateway, ''];
  for (const route of sorted) {
    const prefix = network(route.prefix);
    if (route.source === 'connected' || route.source === 'local') {
      const code = route.source === 'connected' ? 'C' : 'L';
      lines.push(`${code.padEnd(9)}${prefix} is directly connected, ${nameifOf(route.interface)}`);
    } else if (route.source === 'static' && route.nextHop.kind === 'address') {
      const via = route.nextHop.address;
      const out =
        device.config.routes.find(
          (r) => r.nextHop === via && r.prefix.address === route.prefix.address,
        )?.nameif ??
        connected.find((c) => inSubnet(c.prefix, via))?.interface ??
        '';
      const code = route.prefix.prefixLength === 0 ? 'S*' : 'S';
      lines.push(`${code.padEnd(9)}${prefix} [${route.distance}/0] via ${via}, ${nameifOf(out)}`);
    }
  }
  return lines;
}

const clock = (ms: number) => {
  const seconds = Math.floor(ms / 1000);
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return `${h}:${String(m).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
};

/** The nameifs an object's NAT translates between, for the inside address `local`. */
function natSides(device: AsaDevice, local: Ipv4Address): { real: string; mapped: string } {
  for (const object of Object.values(device.config.objects)) {
    const { address, nat } = object;
    if (!nat || !address) continue;
    const subnet =
      address.kind === 'host' ? { address: address.address, prefixLength: 32 } : address.network;
    if (inSubnet(subnet as Ipv4Cidr, local)) return nat;
  }
  return { real: 'inside', mapped: 'outside' };
}

/** `show xlate`: static NAT from the config, then the PAT translations in force. */
export function showXlate(device: AsaDevice, status: FirewallStatus | undefined): string[] {
  const statics = Object.values(device.config.objects).flatMap((object) =>
    object.nat?.to.kind === 'static' && object.address?.kind === 'host'
      ? [
          `NAT from ${object.nat.real}:${object.address.address} to ${object.nat.mapped}:${object.nat.to.address}`,
          '    flags s idle 0:00:00 timeout 0:00:00',
        ]
      : [],
  );
  const dynamic = (status?.xlates ?? []).flatMap((xlate) => {
    const sides = natSides(device, xlate.local.address);
    const protocol = IP_PROTOCOL_NAMES[xlate.protocol] ?? String(xlate.protocol);
    return [
      `${protocol} PAT from ${sides.real}:${xlate.local.address}/${xlate.local.port ?? 0} to ${sides.mapped}:${xlate.global.address}/${xlate.global.port ?? 0} flags ri idle ${clock(xlate.idleMs)} timeout 0:00:30`,
    ];
  });
  const count = statics.length / 2 + dynamic.length;
  return [
    `${count} in use, ${count} most used`,
    'Flags: D - DNS, e - extended, I - identity, i - dynamic, r - portmap,',
    '       s - static, T - twice, N - net-to-net',
    ...statics,
    ...dynamic,
  ];
}

const CONN_FLAGS: Readonly<Record<number, string>> = { 6: 'UIO', 17: '-', 1: '' };

/** `show conn`: the connections through the firewall, responder side first. */
export function showConn(status: FirewallStatus | undefined): string[] {
  const conns = status?.conns ?? [];
  return [
    `${conns.length} in use, ${conns.length} most used`,
    ...conns.map((conn) => {
      const protocol = IP_PROTOCOL_NAMES[conn.protocol] ?? String(conn.protocol);
      const far = `${conn.to} ${conn.responder.address}:${conn.responder.port}`;
      const near = `${conn.from} ${conn.initiator.address}:${conn.initiator.port}`;
      return `${protocol} ${far} ${near}, idle ${clock(conn.idleMs)}, bytes ${conn.bytes}, flags ${CONN_FLAGS[conn.protocol] ?? ''}`;
    }),
  ];
}

/** A stable 32-bit hash for the hex tags `show access-list` prints. */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `0x${h.toString(16).padStart(8, '0')}`;
}

/** `show access-list`, with each entry's hit count. */
export function showAccessList(device: AsaDevice, hits: AclHits | undefined): string[] {
  const lines = [
    'access-list cached ACL log flows: total 0, denied 0 (deny-flow-max 4096)',
    '            alert-interval 300',
  ];
  for (const [name, list] of Object.entries(device.config.accessLists)) {
    const rules = list.entries.filter((entry) => entry.kind === 'rule');
    lines.push(`access-list ${name}; ${rules.length} elements; name hash: ${hash(name)}`);
    list.entries.forEach((entry, index) => {
      const text = `access-list ${name} line ${index + 1} ${formatEntry(entry as never)}`;
      if (entry.kind === 'remark') lines.push(text);
      else lines.push(`${text} (hitcnt=${hits?.[name]?.[index] ?? 0}) ${hash(text)}`);
    });
  }
  return lines;
}

const clientId = (mac: string) => {
  const hex = `01${mac.replaceAll(':', '').toLowerCase()}`;
  return hex.match(/.{1,4}/g)!.join('.');
};

/** `show dhcpd binding`. */
export function showDhcpdBinding(status: FirewallStatus | undefined): string[] {
  const lines = [
    `${'IP address'.padEnd(17)}${'Client Identifier'.padEnd(25)}${'Lease expiration'.padEnd(24)}Type`,
  ];
  for (const binding of status?.bindings ?? []) {
    const left =
      binding.expiresAt === undefined
        ? 'Infinite'
        : `${Math.max(0, Math.floor((binding.expiresAt - status!.now) / 1000))} seconds`;
    lines.push(
      `${binding.address.padEnd(17)}${clientId(binding.mac).padEnd(25)}${left.padEnd(24)}Automatic`,
    );
  }
  return lines;
}
