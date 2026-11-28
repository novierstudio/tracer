import { PortId, type PortKind, type PortSpec } from '@/model';
import type { DeviceModel } from '../catalog';
import { ports } from '../ports';

const port = (kind: PortKind, name: string): PortSpec => ({ kind, id: PortId.parse(name) });

/** A coaxial port, which takes a coaxial cable only, as a cell tower's does. */
const coaxial = (name: string): PortSpec => ({ ...port('fastEthernet', name), coaxial: true });

/** An ASA 5505's switch ports, `Ethernet0/0` to `Ethernet0/7`: 10/100 ports named Ethernet. */
const asaSwitchPorts = Array.from({ length: 8 }, (_, i) => port('fastEthernet', `Ethernet0/${i}`));

/** Packet Tracer's firewalls, its WAN cloud, and the modems and splitter that reach it. */
export const SECURITY_WAN_MODELS = [
  {
    id: 'asa-5505',
    name: 'ASA 5505',
    category: 'security',
    kind: 'firewall',
    hostnamePrefix: 'ASA',
    icon: 'firewall',
    // Eight switch ports; the addresses and policies live on VLAN interfaces.
    ports: asaSwitchPorts,
  },
  {
    id: 'asa-5506-x',
    name: 'ASA 5506-X',
    category: 'security',
    kind: 'firewall',
    hostnamePrefix: 'ASA',
    icon: 'firewall',
    ports: [...ports('gigabitEthernet', '1/', 1, 8), port('gigabitEthernet', 'Management1/1')],
  },
  {
    id: 'cloud-pt',
    name: 'Cloud-PT',
    category: 'wan-emulation',
    kind: 'cloud',
    hostnamePrefix: 'Cloud',
    icon: 'cloud',
    ports: [
      ...ports('serial', '', 0, 4),
      port('phone', 'Modem4'),
      port('phone', 'Modem5'),
      port('fastEthernet', 'Ethernet6'),
      coaxial('Coaxial7'),
    ],
  },
  {
    id: 'dsl-modem-pt',
    name: 'DSL-Modem-PT',
    category: 'wan-emulation',
    kind: 'modem',
    hostnamePrefix: 'DSLModem',
    icon: 'dsl-modem',
    ports: [port('fastEthernet', 'Port0'), port('phone', 'Port1')],
  },
  {
    id: 'cable-modem-pt',
    name: 'Cable-Modem-PT',
    category: 'wan-emulation',
    kind: 'modem',
    hostnamePrefix: 'CableModem',
    icon: 'cable-modem',
    ports: [port('fastEthernet', 'Port0'), coaxial('Port1')],
  },
  {
    id: 'coaxial-splitter-pt',
    name: 'CoAxialSplitter-PT',
    category: 'hubs',
    kind: 'splitter',
    hostnamePrefix: 'CoaxialSplitter',
    icon: 'coaxial-splitter',
    ports: [0, 1, 2].map((n) => coaxial(`Coaxial${n}`)),
  },
] as const satisfies readonly DeviceModel[];
