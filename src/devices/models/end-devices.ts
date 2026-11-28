import { PortId, type PortKind, type PortSpec } from '@/model';
import type { DeviceModel } from '../catalog';
import { single, WIRELESS_NIC } from '../ports';
import { CELLULAR_NIC } from './wireless-iot';

/** A port Packet Tracer names without a slot number, such as an IP phone's `Switch`. */
const port = (kind: PortKind, name: string): PortSpec => ({ kind, id: PortId.parse(name) });

const ETHERNET = single('fastEthernet');
const RADIO = WIRELESS_NIC;

/** What a tablet and a smartphone run, as Packet Tracer's Desktop gives them. */
const HANDHELD_APPS = ['ip', 'wireless', 'browser', 'prompt', 'email'] as const;

/**
 * Packet Tracer's other end devices and its IP telephony, each with its ports and the desktop
 * apps it ships with. The printer, tablet, smartphone, TV and generic end devices are hosts.
 */
export const END_DEVICE_MODELS = [
  {
    id: 'printer',
    name: 'Printer-PT',
    category: 'end-devices',
    kind: 'pc',
    hostnamePrefix: 'Printer',
    icon: 'printer',
    ports: ETHERNET,
    apps: ['ip'],
  },
  {
    id: 'tablet',
    name: 'TabletPC-PT',
    category: 'end-devices',
    kind: 'pc',
    hostnamePrefix: 'TabletPC',
    icon: 'tablet',
    // Wi-Fi carries its address; its 3G/4G radio joins the nearest cell tower.
    ports: [RADIO, CELLULAR_NIC],
    apps: HANDHELD_APPS,
  },
  {
    id: 'smartphone',
    name: 'SMARTPHONE-PT',
    category: 'end-devices',
    kind: 'pc',
    hostnamePrefix: 'Smartphone',
    icon: 'smartphone',
    // Wi-Fi carries its address; its 3G/4G radio joins the nearest cell tower.
    ports: [RADIO, CELLULAR_NIC],
    apps: HANDHELD_APPS,
  },
  {
    id: 'tv',
    name: 'TV-PT',
    category: 'end-devices',
    kind: 'pc',
    hostnamePrefix: 'TV',
    icon: 'tv',
    ports: ETHERNET,
    apps: ['ip', 'browser'],
  },
  {
    id: 'wired-end-device',
    name: 'Wired End Device',
    category: 'end-devices',
    kind: 'pc',
    hostnamePrefix: 'WiredEndDevice',
    icon: 'pc',
    ports: ETHERNET,
    apps: ['ip', 'prompt', 'browser'],
  },
  {
    id: 'wireless-end-device',
    name: 'Wireless End Device',
    category: 'end-devices',
    kind: 'pc',
    hostnamePrefix: 'WirelessEndDevice',
    icon: 'laptop',
    ports: [RADIO],
    apps: ['ip', 'wireless', 'prompt', 'browser'],
  },
  {
    id: 'sniffer',
    name: 'Sniffer',
    category: 'end-devices',
    kind: 'sniffer',
    hostnamePrefix: 'Sniffer',
    icon: 'sniffer',
    // It sits in the middle of a link and passes frames between its two ports.
    ports: [port('fastEthernet', 'Ethernet0'), port('fastEthernet', 'Ethernet1')],
  },
  {
    id: 'ip-phone-7960',
    name: '7960',
    category: 'end-devices',
    kind: 'ipPhone',
    hostnamePrefix: 'IPPhone',
    icon: 'ip-phone',
    // The Switch port faces the network; the PC port passes a desk PC's frames through.
    ports: [port('fastEthernet', 'Switch'), port('fastEthernet', 'PC')],
  },
  {
    id: 'home-voip',
    name: 'Home-VoIP-PT',
    category: 'end-devices',
    kind: 'ipPhone',
    hostnamePrefix: 'HomeVoIP',
    icon: 'voip-adapter',
    // It registers as a phone on its Ethernet port, for the analog phone on its Phone port.
    ports: [port('fastEthernet', 'Ethernet'), port('phone', 'Phone')],
  },
  {
    id: 'analog-phone',
    name: 'Analog-Phone-PT',
    category: 'end-devices',
    kind: 'analogPhone',
    hostnamePrefix: 'AnalogPhone',
    icon: 'analog-phone',
    ports: [port('phone', 'Phone')],
  },
] as const satisfies readonly DeviceModel[];
