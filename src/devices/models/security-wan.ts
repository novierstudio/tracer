import { PortId, type PortKind, type PortSpec } from '@/model';
import type { DeviceModel } from '../catalog';

const port = (kind: PortKind, name: string): PortSpec => ({ kind, id: PortId.parse(name) });

const range = (kind: PortKind, prefix: string, first: number, count: number): PortSpec[] =>
  Array.from({ length: count }, (_, i) => port(kind, `${prefix}${first + i}`));

/** Packet Tracer's firewalls, its WAN cloud, and the modems that reach it over DSL or cable. */
export const SECURITY_WAN_MODELS = [
  {
    id: 'asa-5505',
    name: 'ASA 5505',
    category: 'security',
    kind: 'firewall',
    hostnamePrefix: 'ASA',
    icon: 'firewall',
    // Eight switch ports; the addresses and policies live on VLAN interfaces.
    ports: range('fastEthernet', 'Ethernet0/', 0, 8),
  },
  {
    id: 'asa-5506-x',
    name: 'ASA 5506-X',
    category: 'security',
    kind: 'firewall',
    hostnamePrefix: 'ASA',
    icon: 'firewall',
    ports: [
      ...range('gigabitEthernet', 'GigabitEthernet1/', 1, 8),
      port('gigabitEthernet', 'Management1/1'),
    ],
  },
  {
    id: 'cloud-pt',
    name: 'Cloud-PT',
    category: 'wan-emulation',
    kind: 'cloud',
    hostnamePrefix: 'Cloud',
    icon: 'cloud',
    ports: [
      ...range('serial', 'Serial', 0, 4),
      ...range('modem', 'Modem', 4, 2),
      port('fastEthernet', 'Ethernet6'),
      port('coaxial', 'Coaxial7'),
    ],
  },
  {
    id: 'dsl-modem-pt',
    name: 'DSL-Modem-PT',
    category: 'wan-emulation',
    kind: 'modem',
    hostnamePrefix: 'DSLModem',
    icon: 'dsl-modem',
    ports: [port('fastEthernet', 'Port0'), port('modem', 'Port1')],
  },
  {
    id: 'cable-modem-pt',
    name: 'Cable-Modem-PT',
    category: 'wan-emulation',
    kind: 'modem',
    hostnamePrefix: 'CableModem',
    icon: 'cable-modem',
    ports: [port('fastEthernet', 'Port0'), port('coaxial', 'Port1')],
  },
] as const satisfies readonly DeviceModel[];
