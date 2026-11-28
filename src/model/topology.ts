import { z } from 'zod';
import { AnnotationId, DeviceId, LinkId } from './ids';
import { CABLE_MEDIUM, portMedium, type JackKind } from './cabling';
import { consolePortOf, portOf } from './remote';
import { MAX_DNS, MAX_EPHONES } from './telephony';
import {
  Hostname,
  Ipv4Address,
  Ipv4Cidr,
  ipv4ToUint32,
  Ipv6Address,
  Ipv6Cidr,
  MacAddress,
  PrefixLength,
  VlanId,
} from './values';

/**
 * Version 2 ended auto-MDIX: a copper link works only on the right cable for its ends. Version 1
 * files load with each copper link on the cable that works, as it did then.
 */
export const TOPOLOGY_VERSION = 2;

export const Point = z.object({ x: z.number(), y: z.number() });
export type Point = z.infer<typeof Point>;

/**
 * How each kind of port may be named. IOS devices number theirs by slot, such as
 * `FastEthernet0/1`. Packet Tracer names a hub's and an access point's ports `Port 0`, a home
 * router's `Internet`, `Ethernet 1` and `Wireless`, and a host's radio `Wireless0`; Tracer drops
 * the spaces. A lightweight AP's radios are `Dot11Radio0` and `Dot11Radio1`, a cell tower's and a
 * phone's 3G/4G radios `Cell0` and `Cell1`, and a central office server's ports `Backbone` and
 * `Coaxial0` to `Coaxial5`. An IP phone's are `Switch` and `PC`, and a VoIP adapter's `Ethernet`
 * and `Phone`.
 */
const PORT_NAMES = {
  fastEthernet: String.raw`FastEthernet\d+(?:/\d+)*|Port\d+|Ethernet(?:\d+(?:/\d+)*)?|Internet|Backbone|Coaxial\d+|Switch|PC`,
  gigabitEthernet: String.raw`GigabitEthernet\d+(?:/\d+)*|Management\d+(?:/\d+)*`,
  serial: String.raw`Serial\d+(?:/\d+)*`,
  wireless: String.raw`Wireless\d*|Port\d+|Dot11Radio\d+|Cell\d+`,
  phone: String.raw`Phone\d*|Modem\d+|Port\d+`,
} as const;

const PORT_NAME_PATTERNS = Object.fromEntries(
  Object.entries(PORT_NAMES).map(([kind, names]) => [kind, new RegExp(`^(?:${names})$`)]),
) as Record<keyof typeof PORT_NAMES, RegExp>;

export const PortId = z
  .string()
  .regex(
    // `Console` and `RS232` are the management ports a console cable plugs into.
    new RegExp(`^(?:${Object.values(PORT_NAMES).join('|')}|Console|RS232)$`),
    'Invalid interface name',
  )
  .brand<'PortId'>();
export type PortId = z.infer<typeof PortId>;

const VIRTUAL_INTERFACE_LIMIT = { Loopback: 2147483647, Vlan: 4094 } as const;

/** A config-only interface: it exists because the config creates it, not because of hardware. */
export const VirtualInterfaceId = z
  .string()
  .regex(/^(?:Loopback(?:0|[1-9]\d*)|Vlan[1-9]\d*)$/, 'Invalid interface name')
  .refine((name) => {
    const [, type = '', number = ''] = /^([A-Za-z]+)(\d+)$/.exec(name) ?? [];
    return Number(number) <= VIRTUAL_INTERFACE_LIMIT[type as keyof typeof VIRTUAL_INTERFACE_LIMIT];
  }, 'Interface number out of range')
  .brand<'VirtualInterfaceId'>();
export type VirtualInterfaceId = z.infer<typeof VirtualInterfaceId>;

const SUBINTERFACE_LIMIT = 4294967295;

/** A router's 802.1Q subinterface on an Ethernet port, such as `GigabitEthernet0/0.10`. */
export const SubinterfaceId = z
  .string()
  .regex(/^(?:FastEthernet|GigabitEthernet)\d+(?:\/\d+)*\.[1-9]\d*$/, 'Invalid interface name')
  .refine(
    (name) => Number(name.slice(name.lastIndexOf('.') + 1)) <= SUBINTERFACE_LIMIT,
    'Subinterface number out of range',
  )
  .brand<'SubinterfaceId'>();
export type SubinterfaceId = z.infer<typeof SubinterfaceId>;

/** The most EtherChannel groups a switch has, and so the highest `Port-channel` number. */
export const MAX_CHANNEL_GROUP = 48;

/** A switch's EtherChannel, `Port-channel1` to `Port-channel48`: the bundle a channel group forms. */
export const PortChannelId = z
  .string()
  .regex(/^Port-channel[1-9]\d*$/, 'Invalid interface name')
  .refine(
    (name) => Number(name.slice('Port-channel'.length)) <= MAX_CHANNEL_GROUP,
    'Interface number out of range',
  )
  .brand<'PortChannelId'>();
export type PortChannelId = z.infer<typeof PortChannelId>;

export const InterfaceId = z.union([PortId, VirtualInterfaceId, SubinterfaceId, PortChannelId]);
export type InterfaceId = z.infer<typeof InterfaceId>;

/** Every interface type name, in the order IOS lists interfaces in a running-config. */
export const INTERFACE_TYPES = [
  'Loopback',
  'Port-channel',
  'FastEthernet',
  'GigabitEthernet',
  'Serial',
  'Vlan',
] as const satisfies readonly (
  | 'FastEthernet'
  | 'GigabitEthernet'
  | 'Serial'
  | keyof typeof VIRTUAL_INTERFACE_LIMIT
  | 'Port-channel'
)[];
export type InterfaceType = (typeof INTERFACE_TYPES)[number];

export const Port = z.discriminatedUnion('kind', [
  z.object({
    kind: z.enum(['fastEthernet', 'gigabitEthernet']),
    id: PortId,
    mac: MacAddress,
    /** A fiber port, which takes a fiber cable only. Absent means copper. */
    fiber: z.literal(true).optional(),
    /** A coaxial port, as a cell tower's, which takes a coaxial cable only. */
    coaxial: z.literal(true).optional(),
  }),
  z.object({ kind: z.literal('serial'), id: PortId }),
  /** A radio: a host's wireless NIC, or an access point's or home router's. It takes no cable. */
  z.object({
    kind: z.literal('wireless'),
    id: PortId,
    mac: MacAddress,
    /** A 3G/4G radio, a phone's or a cell tower's, in place of Wi-Fi. */
    cellular: z.literal(true).optional(),
  }),
  /**
   * An RJ-11 jack for a phone line: an analog phone's, or a DSL modem's line to a Cloud-PT's
   * Modem port. It takes a phone cable. Voice crosses it as calls; DSL carries Ethernet frames.
   */
  z.object({ kind: z.literal('phone'), id: PortId }),
]);
export type Port = z.infer<typeof Port>;
export type PortKind = Port['kind'];

/** Per-interface CDP and LLDP. Absent means on, where the protocol runs at all. */
const discoveryInterfaceFields = {
  /** `no cdp enable`: CDP neither sends nor listens on the interface. */
  cdpEnable: z.literal(false).optional(),
  /** `no lldp transmit`. */
  lldpTransmit: z.literal(false).optional(),
  /** `no lldp receive`. */
  lldpReceive: z.literal(false).optional(),
};

const interfaceFields = {
  shutdown: z.boolean(),
  description: z.string().optional(),
  /** Mbit/s on an Ethernet port. Absent means auto. */
  speed: z.union([z.literal(10), z.literal(100), z.literal(1000)]).optional(),
  /** On an Ethernet port. Absent means auto. */
  duplex: z.enum(['full', 'half']).optional(),
  ...discoveryInterfaceFields,
};

/** `ip helper-address`: where a router relays the DHCP broadcasts it hears on an interface. */
const helperAddresses = z.array(Ipv4Address).min(1).optional();

/** `ip ospf cost`: what sending out of the interface adds to an OSPF path, 1 to 65535. */
export const OspfCost = z.int().min(1).max(65535);

/** `ip ospf priority`: who becomes DR on a multi-access network. 0 never does. */
export const OspfPriority = z.int().min(0).max(255);

/** Interface settings that OSPF reads. Absent means the defaults. */
const ospfInterfaceFields = {
  /** Absent means the cost of the interface's bandwidth: 100 Mbit/s divided by it, at least 1. */
  ospfCost: OspfCost.optional(),
  /** Absent means 1. */
  ospfPriority: OspfPriority.optional(),
};

/**
 * What an interface tells routing protocols about itself. Absent means the defaults for its
 * kind and speed. Neither changes how fast frames actually go.
 */
const metricInterfaceFields = {
  /** `bandwidth`, in kbit/s, 1 to 10000000. EIGRP and OSPF derive their metrics from it. */
  bandwidth: z.int().min(1).max(10_000_000).optional(),
  /** `delay`, in tens of microseconds, 1 to 16777215. EIGRP adds it up along a path. */
  delay: z.int().min(1).max(16_777_215).optional(),
};

/** A numbered access list, 1 to 99 standard or 100 to 199 extended, or a named one. */
export const AclName = z
  .string()
  .regex(/^(?:[1-9]\d?|1\d\d|[A-Za-z][!-~]*)$/, 'Invalid access list name');
export type AclName = z.infer<typeof AclName>;

/** `ip access-group`: the lists that filter an interface's packets. Absent means none. */
const accessGroupFields = {
  /** `ip access-group <acl> in`: the list that filters packets arriving on the interface. */
  accessGroupIn: AclName.optional(),
  /** `ip access-group <acl> out`: the list that filters packets the interface forwards out. */
  accessGroupOut: AclName.optional(),
};

/** Interface settings for packet filtering and NAT. Absent means none. */
const filterInterfaceFields = {
  ...accessGroupFields,
  /** `ip nat inside` or `ip nat outside`. */
  nat: z.enum(['inside', 'outside']).optional(),
};

/** One `ipv6 address` line: `X/len`, or `X/64 eui-64`, whose host bits come from the MAC. */
export const Ipv6InterfaceAddress = z.object({ cidr: Ipv6Cidr, eui64: z.boolean() });
export type Ipv6InterfaceAddress = z.infer<typeof Ipv6InterfaceAddress>;

/**
 * An interface's IPv6 settings. IPv6 runs on it, with a link-local address, once any of them is
 * set: an address, `ipv6 enable` or `ipv6 address autoconfig`.
 */
export const Ipv6InterfaceConfig = z.object({
  /** `ipv6 enable`: a link-local address with no global one. */
  enabled: z.literal(true).optional(),
  /** `ipv6 address X link-local`, in place of the one EUI-64 derives from the MAC. */
  linkLocal: Ipv6Address.optional(),
  /** `ipv6 address X/len [eui-64]`, in the order they were entered. */
  addresses: z.array(Ipv6InterfaceAddress).default(() => []),
  /** `ipv6 address autoconfig`: SLAAC, from the prefixes a router advertises on the link. */
  autoconfig: z.literal(true).optional(),
});
export type Ipv6InterfaceConfig = z.infer<typeof Ipv6InterfaceConfig>;

/** Interface settings for IPv6. Absent means IPv6 is off on the interface. */
const ipv6InterfaceFields = { ipv6: Ipv6InterfaceConfig.optional() };

/** An HSRP group number: 0 to 255 in version 1, up to 4095 in version 2. */
export const HsrpGroupNumber = z.int().min(0).max(4095);

/** `standby <group> track <interface> [decrement]`. Absent decrement means 10. */
export const HsrpTrack = z.object({
  interface: InterfaceId,
  decrement: z.int().min(1).max(255).optional(),
});
export type HsrpTrack = z.infer<typeof HsrpTrack>;

/** One HSRP group on an interface, as its `standby <group> ...` lines set it. */
export const HsrpGroup = z.object({
  /** `standby <group> ip <address>`: the virtual address the group answers for while active. */
  ip: Ipv4Address.optional(),
  /** `standby <group> priority`. Absent means 100. */
  priority: z.int().min(0).max(255).optional(),
  /** `standby <group> preempt`. */
  preempt: z.literal(true).optional(),
  /** `standby <group> timers <hello> <hold>`, in seconds. Absent means 3 and 10. */
  timers: z.object({ hello: z.int().min(1).max(254), hold: z.int().min(2).max(255) }).optional(),
  /** `standby <group> track`, in the order entered. Absent means none. */
  track: z.array(HsrpTrack).optional(),
});
export type HsrpGroup = z.infer<typeof HsrpGroup>;

/** HSRP on a routed interface: a router's port or subinterface, or a multilayer switch's SVI. */
const hsrpInterfaceFields = {
  /** `standby version 2`. Absent means version 1. */
  standbyVersion: z.literal(2).optional(),
  /** The interface's groups, by number. Absent until the first `standby` line. */
  standby: z.record(HsrpGroupNumber, HsrpGroup).optional(),
};

/** A DLCI: the number a Frame Relay frame names its virtual circuit by, 16 to 1007. */
export const Dlci = z.int().min(16).max(1007);
export type Dlci = z.infer<typeof Dlci>;

/** `frame-relay map ip <address> <dlci> [broadcast]`: the circuit a neighbour is reached over. */
export const FrameRelayMap = z.object({
  address: Ipv4Address,
  dlci: Dlci,
  /** `broadcast`: multicasts, such as routing protocol hellos, go over the circuit too. */
  broadcast: z.literal(true).optional(),
});
export type FrameRelayMap = z.infer<typeof FrameRelayMap>;

/** `encapsulation frame-relay` on a serial port, with its maps in the order entered. */
export const FrameRelayConfig = z.object({ maps: z.array(FrameRelayMap) });
export type FrameRelayConfig = z.infer<typeof FrameRelayConfig>;

export const RoutedInterface = z.object({
  ...interfaceFields,
  ...ipv6InterfaceFields,
  ...hsrpInterfaceFields,
  ...ospfInterfaceFields,
  ...metricInterfaceFields,
  ...filterInterfaceFields,
  ipv4: Ipv4Cidr.optional(),
  /** Bit/s a serial port clocks when its end of the cable is DCE. */
  clockRate: z.int().positive().optional(),
  /** `encapsulation frame-relay` on a serial port. Absent means HDLC. */
  frameRelay: FrameRelayConfig.optional(),
  helperAddresses,
});
export type RoutedInterface = z.infer<typeof RoutedInterface>;

/** VLANs `first` to `last`, both included. */
export const VlanRange = z
  .object({ first: VlanId, last: VlanId })
  .refine((range) => range.first <= range.last, 'A VLAN range must not run backwards');
export type VlanRange = z.infer<typeof VlanRange>;

/**
 * `switchport trunk allowed vlan`: sorted ranges that neither overlap nor touch. Absent means every
 * VLAN, the IOS default; an empty list is `none`.
 */
const allowedVlans = z.array(VlanRange).optional();

/**
 * `switchport voice vlan`: an access port also carries this VLAN, tagged, for an IP phone, which
 * learns it by CDP. A trunk keeps it for when the port goes back to access.
 */
const voiceVlan = VlanId.optional();

/** Each mode also keeps the other mode's VLAN settings, as IOS does, so switching back restores them. */
export const Switchport = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('access'),
    vlan: VlanId,
    nativeVlan: VlanId.optional(),
    allowedVlans,
    voiceVlan,
  }),
  z.object({
    mode: z.literal('trunk'),
    nativeVlan: VlanId,
    accessVlan: VlanId.optional(),
    allowedVlans,
    voiceVlan,
  }),
]);
export type Switchport = z.infer<typeof Switchport>;

/** `channel-group N mode M`: `on` bundles unconditionally, the others negotiate with LACP or PAgP. */
export const CHANNEL_MODES = ['active', 'auto', 'desirable', 'on', 'passive'] as const;
export const ChannelMode = z.enum(CHANNEL_MODES);
export type ChannelMode = z.infer<typeof ChannelMode>;

export const ChannelGroup = z.object({
  group: z.int().min(1).max(MAX_CHANNEL_GROUP),
  mode: ChannelMode,
});
export type ChannelGroup = z.infer<typeof ChannelGroup>;

/** `switchport port-security maximum`: how many secure addresses a port takes, 1 to 132. */
export const MAX_SECURE_ADDRESSES = 132;

/** A secure address the config holds: typed with `mac-address`, or learned with `mac-address sticky`. */
export const SecureAddress = z.object({ mac: MacAddress, sticky: z.boolean() });
export type SecureAddress = z.infer<typeof SecureAddress>;

export const PortSecurityViolation = z.enum(['protect', 'restrict', 'shutdown']);
export type PortSecurityViolation = z.infer<typeof PortSecurityViolation>;

/**
 * An access port's port security. IOS keeps the settings while `switchport port-security` is off,
 * so `enabled` is a field of its own. Absent fields are the IOS defaults.
 */
export const PortSecurity = z.object({
  enabled: z.boolean(),
  /** Absent means 1. */
  maximum: z.int().min(1).max(MAX_SECURE_ADDRESSES).optional(),
  /** Absent means shutdown. */
  violation: PortSecurityViolation.optional(),
  /** `mac-address sticky`: addresses the port learns go into the running-config. */
  sticky: z.literal(true).optional(),
  /** `aging time`, in minutes. Absent means secure addresses never age. */
  agingTime: z.int().min(1).max(1440).optional(),
  /** Static and sticky addresses, in the order they were added. */
  addresses: z.array(SecureAddress).default(() => []),
});
export type PortSecurity = z.infer<typeof PortSecurity>;

/** `spanning-tree cost`: what a port adds to the path cost to the root, from 1 to 200000000. */
export const PathCost = z.int().min(1).max(200_000_000).brand<'PathCost'>();
export type PathCost = z.infer<typeof PathCost>;

export const SwitchInterface = z.object({
  ...interfaceFields,
  /**
   * Absent on a multilayer switch's routed port (`no switchport`): it leaves switching and
   * spanning tree, and takes an address as a router's port does.
   */
  switchport: Switchport.optional(),
  /** `spanning-tree portfast`. An access port with it forwards as soon as its link comes up. */
  portfast: z.literal(true).optional(),
  /** `spanning-tree cost`. Absent means the cost of the port's speed. */
  stpCost: PathCost.optional(),
  /** A routed port's address. */
  ipv4: Ipv4Cidr.optional(),
  /** A routed port's `ip helper-address` lines. */
  helperAddresses,
  /** A routed port's OSPF settings and routing metrics. */
  ...ospfInterfaceFields,
  ...metricInterfaceFields,
  /** A routed port's access lists. */
  ...accessGroupFields,
  /**
   * `switchport mode access` typed. Tracer has no DTP, so an access port switches either way, but
   * IOS takes port security only on a port set to access, and lists the line in its config.
   */
  modeAccess: z.literal(true).optional(),
  /** `channel-group`: the port is a member of that group's EtherChannel. */
  channelGroup: ChannelGroup.optional(),
  portSecurity: PortSecurity.optional(),
});
export type SwitchInterface = z.infer<typeof SwitchInterface>;

/**
 * `interface Port-channelN`. Its switchport settings are the bundle's, and IOS copies each one
 * to the member ports as it is set.
 */
export const PortChannelInterface = z.object({
  shutdown: z.boolean(),
  description: z.string().optional(),
  switchport: Switchport,
  modeAccess: z.literal(true).optional(),
  portfast: z.literal(true).optional(),
  stpCost: PathCost.optional(),
});
export type PortChannelInterface = z.infer<typeof PortChannelInterface>;

/** `port-channel load-balance`: which addresses pick a bundle's member link. Absent means src-mac. */
export const LoadBalance = z.enum([
  'dst-ip',
  'dst-mac',
  'src-dst-ip',
  'src-dst-mac',
  'src-ip',
  'src-mac',
]);
export type LoadBalance = z.infer<typeof LoadBalance>;

/** A switch port that switches: every port but a multilayer switch's routed ports. */
export type SwitchedInterface = SwitchInterface & { readonly switchport: Switchport };

/** `spanning-tree vlan <id> priority`: lower wins the root election. A multiple of 4096 up to 61440. */
export const BridgePriority = z
  .int()
  .min(0)
  .max(61440)
  .multipleOf(4096, 'Bridge priority must be a multiple of 4096')
  .brand<'BridgePriority'>();
export type BridgePriority = z.infer<typeof BridgePriority>;

/** `encapsulation dot1Q <vlan> [native]`: the VLAN a subinterface tags, or sends untagged when native. */
export const Dot1q = z.object({ vlan: VlanId, native: z.boolean() });
export type Dot1q = z.infer<typeof Dot1q>;

/** A router subinterface. It has no speed, duplex or clock of its own: those belong to its port. */
export const Subinterface = z.object({
  ...ospfInterfaceFields,
  ...hsrpInterfaceFields,
  ...metricInterfaceFields,
  ...ipv6InterfaceFields,
  ...filterInterfaceFields,
  shutdown: z.boolean(),
  description: z.string().optional(),
  /** IOS refuses an address until the subinterface has an encapsulation. */
  encapsulation: Dot1q.optional(),
  ipv4: Ipv4Cidr.optional(),
  helperAddresses,
});
export type Subinterface = z.infer<typeof Subinterface>;

/** An MD5-crypt hash, which IOS shows as `enable secret 5 $1$salt$hash`. */
export const Md5CryptHash = z
  .string()
  .regex(/^\$1\$[./0-9A-Za-z]{0,8}\$[./0-9A-Za-z]{22}$/, 'Invalid MD5-crypt hash')
  .brand<'Md5CryptHash'>();
export type Md5CryptHash = z.infer<typeof Md5CryptHash>;

export const LineConfig = z.object({
  /** Kept in clear text. `service password-encryption` only changes how it is shown. */
  password: z.string().min(1).optional(),
  /** `login` checks the line password, `login local` checks usernames. */
  login: z.enum(['none', 'password', 'local']),
  /** `transport input`: the protocols that may open a session on the line. */
  transportInput: z.object({ ssh: z.boolean(), telnet: z.boolean() }),
});
export type LineConfig = z.infer<typeof LineConfig>;

export const VTY_LINE_COUNT = 16;

/** A local username, as `username NAME` takes it. */
export const Username = z.string().regex(/^\S{1,64}$/, 'Invalid username');
export type Username = z.infer<typeof Username>;

/**
 * `username NAME [privilege N] secret|password X`: an account `login local` and SSH check.
 * `secret` keeps an MD5-crypt hash; `password` keeps clear text, as line passwords do.
 */
export const LocalUser = z.object({
  /** Absent means 1. A user with 15 starts in privileged EXEC. */
  privilege: z.int().min(0).max(15).optional(),
  credential: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('secret'), hash: Md5CryptHash }),
    z.object({ kind: z.literal('password'), text: z.string().min(1) }),
  ]),
});
export type LocalUser = z.infer<typeof LocalUser>;

/** `crypto key generate rsa`: the key's size in bits. IOS takes 360 to 4096. */
export const RsaModulus = z.int().min(360).max(4096);

const vtyLines = z.array(LineConfig).length(VTY_LINE_COUNT);

export const RouterLines = z.object({ console: LineConfig, aux: LineConfig, vty: vtyLines });
export type RouterLines = z.infer<typeof RouterLines>;

export const SwitchLines = z.object({ console: LineConfig, vty: vtyLines });
export type SwitchLines = z.infer<typeof SwitchLines>;

export const StaticRoute = z.object({
  prefix: Ipv4Cidr,
  nextHop: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('address'), address: Ipv4Address }),
    z.object({ kind: z.literal('interface'), interface: InterfaceId }),
  ]),
  /** Administrative distance. Absent means 1. */
  distance: z.int().min(1).max(255).optional(),
});
export type StaticRoute = z.infer<typeof StaticRoute>;

/**
 * `ipv6 route prefix/len next-hop|interface [next-hop] [distance]`. A link-local next hop needs
 * the interface it is on.
 */
export const Ipv6StaticRoute = z.object({
  prefix: Ipv6Cidr,
  nextHop: z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('address'),
      address: Ipv6Address,
      interface: InterfaceId.optional(),
    }),
    z.object({ kind: z.literal('interface'), interface: InterfaceId }),
  ]),
  /** Administrative distance. Absent means 1. */
  distance: z.int().min(1).max(254).optional(),
});
export type Ipv6StaticRoute = z.infer<typeof Ipv6StaticRoute>;

/** `lease days [hours [minutes]]` at its longest: 365 days, 23 hours and 59 minutes. */
export const MAX_LEASE_MINUTES = 365 * 1440 + 23 * 60 + 59;

/** `lease`: how long a pool lends an address, in whole minutes, or `infinite`. */
export const DhcpLease = z.union([
  z.literal('infinite'),
  z.int().min(1).max(MAX_LEASE_MINUTES).brand<'LeaseMinutes'>(),
]);
export type DhcpLease = z.infer<typeof DhcpLease>;

/** IOS takes up to 8 addresses on one `default-router` or `dns-server` line. */
export const MAX_DHCP_OPTION_ADDRESSES = 8;

const optionAddresses = z.array(Ipv4Address).min(1).max(MAX_DHCP_OPTION_ADDRESSES).optional();

/** `ip dhcp pool NAME`: an address pool and the options its clients get with an address. */
export const DhcpPool = z.object({
  /** `network`: the subnet the pool lends from. A pool without one serves nobody. */
  network: Ipv4Cidr.optional(),
  /** `default-router`, in order of preference. */
  defaultRouters: optionAddresses,
  /** `dns-server`, in order of preference. */
  dnsServers: optionAddresses,
  /** `option 150 ip`: the TFTP servers an IP phone takes its config from, its call agent's. */
  tftpServers: optionAddresses,
  /** Absent means DEFAULT_DHCP_LEASE. */
  lease: DhcpLease.optional(),
  /** `option 43 ip`: the wireless LAN controllers a lightweight AP that leases here joins. */
  option43: optionAddresses,
});
export type DhcpPool = z.infer<typeof DhcpPool>;

export const DhcpPoolName = z.string().regex(/^\S+$/, 'Invalid pool name');

/** `ip dhcp excluded-address first [last]`: addresses no pool lends, `first` to `last` included. */
export const DhcpExcludedRange = z
  .object({ first: Ipv4Address, last: Ipv4Address })
  .refine(
    (range) => ipv4ToUint32(range.first) <= ipv4ToUint32(range.last),
    'An excluded range must not run backwards',
  );
export type DhcpExcludedRange = z.infer<typeof DhcpExcludedRange>;

/** A router's DHCP server: its pools by name, and the ranges excluded from every pool. */
export const DhcpServerConfig = z.object({
  pools: z.record(DhcpPoolName, DhcpPool),
  /** In the order they were entered, as IOS lists them. */
  excluded: z.array(DhcpExcludedRange),
});
export type DhcpServerConfig = z.infer<typeof DhcpServerConfig>;

/**
 * `router rip`. Without `version`, IOS sends RIPv1 and accepts either version; `version 1` or
 * `version 2` pins both to one.
 */
export const RipConfig = z.object({
  version: z.union([z.literal(1), z.literal(2)]).optional(),
  /** `network`: classful networks, as IOS keeps them, so `network 10.1.1.0` is 10.0.0.0. */
  networks: z.array(Ipv4Address).default(() => []),
  /** On unless `no auto-summary`: subnets of another classful network go out as that network. */
  autoSummary: z.boolean().default(true),
  /** `passive-interface`: RIP advertises their networks but sends no updates out of them. */
  passiveInterfaces: z.array(InterfaceId).default(() => []),
  /** `default-information originate`: advertise a default route to every neighbour. */
  defaultOriginate: z.boolean().default(false),
});
export type RipConfig = z.infer<typeof RipConfig>;

/** An OSPF area ID, as a decimal number. */
const OspfAreaId = z.int().min(0).max(4294967295);

/**
 * `network <address> <wildcard> area <id>`: an interface whose address matches, bit for bit where
 * the wildcard has a 0, runs OSPF in that area.
 */
export const OspfNetwork = z.object({
  address: Ipv4Address,
  wildcard: Ipv4Address,
  area: OspfAreaId,
});
export type OspfNetwork = z.infer<typeof OspfNetwork>;

/**
 * `area <id> range <address> <mask> [not-advertise]`: an area border router advertises the
 * area's networks inside the range into other areas as one summary, or with `not-advertise`
 * hides them.
 */
export const OspfAreaRange = z.object({
  prefix: Ipv4Cidr,
  advertise: z.boolean(),
});
export type OspfAreaRange = z.infer<typeof OspfAreaRange>;

/** What `area <id>` commands set for one area. */
export const OspfArea = z.object({
  area: OspfAreaId,
  /** `area <id> stub`: no external LSAs; `no-summary` also keeps out other areas' networks. */
  stub: z.enum(['stub', 'no-summary']).optional(),
  /** In the order entered. */
  ranges: z.array(OspfAreaRange).optional(),
});
export type OspfArea = z.infer<typeof OspfArea>;

/** `redistribute static|connected [metric <n>] [metric-type 1|2] [subnets]`. */
export const OspfRedistribution = z.object({
  /** Absent means 20. */
  metric: z.int().min(0).max(16777214).optional(),
  /** Absent means type 2. */
  metricType: z.union([z.literal(1), z.literal(2)]).optional(),
  /** Without it, IOS redistributes classful networks only. */
  subnets: z.boolean(),
});
export type OspfRedistribution = z.infer<typeof OspfRedistribution>;

/** `default-information originate [always] [metric <n>] [metric-type 1|2]`. */
export const OspfDefaultOriginate = z.object({
  /** Advertise the default route even when the routing table has none. */
  always: z.boolean(),
  /** Absent means 1. */
  metric: z.int().min(0).max(16777214).optional(),
  /** Absent means type 2. */
  metricType: z.union([z.literal(1), z.literal(2)]).optional(),
});
export type OspfDefaultOriginate = z.infer<typeof OspfDefaultOriginate>;

/** `router ospf <process-id>`. Tracer runs one process per router. */
export const OspfConfig = z.object({
  /** Local to the router, 1 to 65535. Neighbours need not agree on it. */
  processId: z.int().min(1).max(65535),
  /** `router-id`. Absent means the highest loopback address, else the highest interface address. */
  routerId: Ipv4Address.optional(),
  /** In the order entered: the first that matches an interface puts it in its area. */
  networks: z.array(OspfNetwork).default(() => []),
  /** `passive-interface`: no hellos, so no neighbours, but its network is still advertised. */
  passiveInterfaces: z.array(InterfaceId).default(() => []),
  /** Areas with a `stub` or `range` setting, by area ID. Absent means none. */
  areas: z.array(OspfArea).optional(),
  redistributeStatic: OspfRedistribution.optional(),
  redistributeConnected: OspfRedistribution.optional(),
  defaultOriginate: OspfDefaultOriginate.optional(),
});
export type OspfConfig = z.infer<typeof OspfConfig>;

/**
 * `network <address> [wildcard]`: an interface whose address matches runs EIGRP. Without a
 * wildcard, IOS keeps the address's classful network and matches any address in it.
 */
export const EigrpNetwork = z.object({
  address: Ipv4Address,
  wildcard: Ipv4Address.optional(),
});
export type EigrpNetwork = z.infer<typeof EigrpNetwork>;

/** `redistribute static [metric bandwidth delay reliability load mtu]`. */
export const EigrpRedistribution = z.object({
  /** Absent means each route takes the metric of the interface it leaves by. */
  metric: z
    .object({
      /** kbit/s. */
      bandwidth: z.int().min(1).max(4294967295),
      /** Tens of microseconds. */
      delay: z.int().min(0).max(4294967295),
      reliability: z.int().min(0).max(255),
      load: z.int().min(1).max(255),
      mtu: z.int().min(1).max(65535),
    })
    .optional(),
});
export type EigrpRedistribution = z.infer<typeof EigrpRedistribution>;

/** One of EIGRP's K-values, which weigh the parts of its composite metric. */
const KValue = z.int().min(0).max(255);

/** `router eigrp <asn>`. Tracer runs one EIGRP process per router. */
export const EigrpConfig = z.object({
  /** The autonomous system, 1 to 65535. Neighbours must agree on it. */
  asn: z.int().min(1).max(65535),
  /** `eigrp router-id`. Absent means the highest loopback address, else the highest interface address. */
  routerId: Ipv4Address.optional(),
  /** In the order entered, as IOS lists them. */
  networks: z.array(EigrpNetwork).default(() => []),
  /** `passive-interface`: no hellos, so no neighbours, but its network is still advertised. */
  passiveInterfaces: z.array(InterfaceId).default(() => []),
  /** `redistribute static`. Absent means static routes stay out of EIGRP. */
  redistributeStatic: EigrpRedistribution.optional(),
  /** `variance`: a feasible successor within this many times the best metric shares the load. */
  variance: z.int().min(1).max(128).default(1),
  /** `metric weights 0 k1 k2 k3 k4 k5`. Absent means IOS's 1 0 1 0 0. */
  kValues: z.tuple([KValue, KValue, KValue, KValue, KValue]).optional(),
});
export type EigrpConfig = z.infer<typeof EigrpConfig>;

/**
 * What an access list entry matches an address against: the bits where `wildcard` has a 0.
 * `any` is 0.0.0.0 255.255.255.255 and `host A` is A 0.0.0.0. The address keeps only the bits
 * that matter, as IOS stores it.
 */
export const AclAddress = z.object({ address: Ipv4Address, wildcard: Ipv4Address });
export type AclAddress = z.infer<typeof AclAddress>;

const L4Port = z.int().min(0).max(65535);

/** A TCP or UDP port match: `eq`, `neq`, `gt` or `lt` one port, or `range` both ends included. */
export const AclPort = z.discriminatedUnion('op', [
  z.object({ op: z.enum(['eq', 'neq', 'gt', 'lt']), port: L4Port }),
  z.object({ op: z.literal('range'), first: L4Port, last: L4Port }),
]);
export type AclPort = z.infer<typeof AclPort>;

export const AclAction = z.enum(['permit', 'deny']);
export type AclAction = z.infer<typeof AclAction>;

const AclRemark = z.object({ kind: z.literal('remark'), text: z.string() });

/** A standard list matches the source address only. */
export const StandardAclEntry = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('rule'), action: AclAction, source: AclAddress }),
  AclRemark,
]);
export type StandardAclEntry = z.infer<typeof StandardAclEntry>;

/** The protocols an extended entry names. `ip` matches every packet. */
export const AclProtocol = z.enum(['ip', 'icmp', 'tcp', 'udp']);
export type AclProtocol = z.infer<typeof AclProtocol>;

/** The ICMP messages an `icmp` entry can name, as `permit icmp any any echo-reply` does. */
export const AclIcmpType = z.enum(['echo', 'echo-reply', 'unreachable', 'time-exceeded']);
export type AclIcmpType = z.infer<typeof AclIcmpType>;

/** An extended list matches protocol, both addresses, and TCP or UDP ports or an ICMP type. */
export const ExtendedAclEntry = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('rule'),
    action: AclAction,
    protocol: AclProtocol,
    source: AclAddress,
    /** TCP and UDP only. */
    sourcePort: AclPort.optional(),
    destination: AclAddress,
    /** TCP and UDP only. */
    destinationPort: AclPort.optional(),
    /** ICMP only. */
    icmpType: AclIcmpType.optional(),
  }),
  AclRemark,
]);
export type ExtendedAclEntry = z.infer<typeof ExtendedAclEntry>;

/** Entries in order: the first rule that matches decides, and a packet no rule matches is denied. */
export const AccessList = z.discriminatedUnion('type', [
  z.object({ type: z.literal('standard'), entries: z.array(StandardAclEntry) }),
  z.object({ type: z.literal('extended'), entries: z.array(ExtendedAclEntry) }),
]);
export type AccessList = z.infer<typeof AccessList>;

/** `ip nat pool NAME first last netmask M`: the inside global addresses dynamic NAT lends. */
export const NatPool = z.object({
  first: Ipv4Address,
  last: Ipv4Address,
  prefixLength: PrefixLength,
});
export type NatPool = z.infer<typeof NatPool>;

export const NatPoolName = z.string().regex(/^\S+$/, 'Invalid pool name');

/** `ip nat inside source static LOCAL GLOBAL`: one inside host always appears as `global`. */
export const NatStatic = z.object({ local: Ipv4Address, global: Ipv4Address });
export type NatStatic = z.infer<typeof NatStatic>;

/**
 * `ip nat inside source list ACL pool P [overload]` or `... interface I overload`: inside hosts
 * the list permits borrow an address from the pool, or the interface's own. With `overload`
 * (PAT) they share addresses and are told apart by port.
 */
export const NatDynamic = z.object({
  acl: AclName,
  to: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('pool'), pool: NatPoolName }),
    z.object({ kind: z.literal('interface'), interface: InterfaceId }),
  ]),
  overload: z.boolean(),
});
export type NatDynamic = z.infer<typeof NatDynamic>;

/** A router's inside source NAT. */
export const NatConfig = z.object({
  pools: z.record(NatPoolName, NatPool),
  /** In the order entered. A static mapping wins over a dynamic one. */
  statics: z.array(NatStatic),
  /** In the order entered, at most one per access list. */
  dynamic: z.array(NatDynamic),
});
export type NatConfig = z.infer<typeof NatConfig>;

/**
 * `telephony-service`: Cisco Unified CME, the call agent IP phones register with by SCCP. Absent
 * limits are 0, so no ephone or directory number registers until they are raised.
 */
export const TelephonyService = z.object({
  maxEphones: z.int().min(1).max(MAX_EPHONES).optional(),
  maxDn: z.int().min(1).max(MAX_DNS).optional(),
  /** `ip source-address`: the address and port phones register to. CME runs only with one. */
  sourceAddress: z.object({ address: Ipv4Address, port: z.int().min(2000).max(9999) }).optional(),
  /** `auto assign first to last`: a phone that registers takes the first free number in range. */
  autoAssign: z
    .object({ first: z.int().min(1).max(MAX_DNS), last: z.int().min(1).max(MAX_DNS) })
    .optional(),
});
export type TelephonyService = z.infer<typeof TelephonyService>;

/** A directory number's extension, such as `1001`. */
export const PhoneNumber = z.string().regex(/^\d{1,16}$/, 'Invalid number');

/** `ephone-dn N`: a directory number, the line a phone's button rings. */
export const EphoneDn = z.object({ number: PhoneNumber.optional() });
export type EphoneDn = z.infer<typeof EphoneDn>;

/** `button 1:2`: the phone's line button 1 is directory number 2. */
export const EphoneButton = z.object({
  button: z.int().min(1).max(6),
  dn: z.int().min(1).max(MAX_DNS),
});
export type EphoneButton = z.infer<typeof EphoneButton>;

/** `ephone N`: a phone CME knows by its MAC, and the directory numbers on its buttons. */
export const Ephone = z.object({
  mac: MacAddress.optional(),
  /** `type`, such as 7960. */
  type: z.string().regex(/^\S+$/).optional(),
  buttons: z.array(EphoneButton),
});
export type Ephone = z.infer<typeof Ephone>;

/** Ephone and ephone-dn tags, such as `1` in `ephone 1`, as record keys. */
const EphoneTag = z.string().regex(/^[1-9]\d*$/);

export const DEFAULT_ROUTER_HOSTNAME = Hostname.parse('Router');
export const DEFAULT_SWITCH_HOSTNAME = Hostname.parse('Switch');

/** A line as a device ships: no password, and vty lines ask for one. */
function factoryLine(login: LineConfig['login']): LineConfig {
  return { login, transportInput: { ssh: true, telnet: true } };
}

export function factoryRouterLines(): RouterLines {
  return {
    console: factoryLine('none'),
    aux: factoryLine('none'),
    vty: Array.from({ length: VTY_LINE_COUNT }, () => factoryLine('password')),
  };
}

export function factorySwitchLines(): SwitchLines {
  return {
    console: factoryLine('none'),
    vty: Array.from({ length: VTY_LINE_COUNT }, () => factoryLine('password')),
  };
}

/** Fields that routers and switches share. Each has a default, so older files still load. */
const iosFields = {
  hostname: Hostname,
  virtualInterfaces: z.record(VirtualInterfaceId, RoutedInterface).default(() => ({})),
  enableSecret: Md5CryptHash.optional(),
  /** Kept in clear text, like line passwords. */
  enablePassword: z.string().min(1).optional(),
  servicePasswordEncryption: z.boolean().default(false),
  /** `ip domain-lookup`, on unless the config says `no ip domain-lookup`. */
  domainLookup: z.boolean().default(true),
  bannerMotd: z.string().optional(),
  /** `ip domain-name`. SSH keys are named after the hostname and this. */
  domainName: z.string().regex(/^\S+$/).optional(),
  /** `username` accounts, by name. Absent until the first one. */
  users: z.record(Username, LocalUser).optional(),
  /** The RSA key pair's modulus, once `crypto key generate rsa` has made one. SSH needs it. */
  rsaModulus: RsaModulus.optional(),
  /** `ip ssh version`. Absent means 1.99: the server takes version 1 and version 2 clients. */
  sshVersion: z.union([z.literal(1), z.literal(2)]).optional(),
  /** `ip ssh time-out`, in seconds. Absent means 120. */
  sshTimeout: z.int().min(1).max(120).optional(),
  /** `ip ssh authentication-retries`. Absent means 3. */
  sshRetries: z.int().min(0).max(5).optional(),
  /** Absent until the first access list, and again once the last one goes. */
  accessLists: z.record(AclName, AccessList).optional(),
  /** `no cdp run`: CDP is on unless the config turns it off. */
  cdpRun: z.literal(false).optional(),
  /** `cdp timer`: seconds between advertisements. Absent means 60. */
  cdpTimer: z.int().min(5).max(254).optional(),
  /** `cdp holdtime`: seconds a neighbour keeps an advertisement. Absent means 180. */
  cdpHoldtime: z.int().min(10).max(255).optional(),
  /** `lldp run`: LLDP is off unless the config turns it on. */
  lldpRun: z.literal(true).optional(),
  /** The saved config in NVRAM, as running-config lines. Absent until the first save. */
  startupConfig: z.array(z.string()).optional(),
  /** `ntp server`, in the order entered. Absent until the first one. */
  ntpServers: z.array(Ipv4Address).optional(),
  /** `logging host` (or `logging <ip>`), in the order entered. Absent until the first one. */
  loggingHosts: z.array(Ipv4Address).optional(),
  /** `logging trap`: the least severe level sent to the hosts, 0 to 7. Absent means 6, informational. */
  loggingTrap: z.int().min(0).max(7).optional(),
  unknownLines: z.array(z.string()),
};

export const RouterConfig = z.object({
  ...iosFields,
  interfaces: z.record(PortId, RoutedInterface),
  subinterfaces: z.record(SubinterfaceId, Subinterface).default(() => ({})),
  lines: RouterLines.default(factoryRouterLines),
  staticRoutes: z.array(StaticRoute).default(() => []),
  /** Absent until the first `ip dhcp` command, and again once the last pool and range go. */
  dhcp: DhcpServerConfig.optional(),
  /** Absent until `router rip`. */
  rip: RipConfig.optional(),
  /** Absent until `router ospf`. */
  ospf: OspfConfig.optional(),
  /** Absent until `router eigrp`. */
  eigrp: EigrpConfig.optional(),
  /** Absent until the first `ip nat` global command, and again once the last one goes. */
  nat: NatConfig.optional(),
  /** `ipv6 unicast-routing`: the router forwards IPv6 and sends router advertisements. */
  ipv6UnicastRouting: z.literal(true).optional(),
  /** `ipv6 route`, in the order entered. Absent means none. */
  ipv6StaticRoutes: z.array(Ipv6StaticRoute).optional(),
  /** Absent until `telephony-service`. */
  telephony: TelephonyService.optional(),
  /** `ephone-dn` and `ephone`, by tag. Absent until the first one. */
  ephoneDns: z.record(EphoneTag, EphoneDn).optional(),
  ephones: z.record(EphoneTag, Ephone).optional(),
});
export type RouterConfig = z.infer<typeof RouterConfig>;

/** How a switch takes part in VTP. A server's VLAN changes go out to the domain; a client takes them. */
export const VtpMode = z.enum(['server', 'client', 'transparent']);
export type VtpMode = z.infer<typeof VtpMode>;

/**
 * A switch's VTP settings and the revision of its VLAN database. IOS keeps them, with the VLANs,
 * in vlan.dat rather than the running-config. Absent fields take IOS's defaults.
 */
export const VtpConfig = z.object({
  /** `vtp mode`. Absent means server. */
  mode: VtpMode.optional(),
  /** `vtp domain`. Absent means none: IOS shows it as NULL, and learns the first one it hears. */
  domain: z
    .string()
    .regex(/^\S{1,32}$/)
    .optional(),
  /** `vtp password`. */
  password: z
    .string()
    .regex(/^\S{1,64}$/)
    .optional(),
  /** `vtp version 2`. Absent means version 1. */
  version: z.literal(2).optional(),
  /** The configuration revision: a server adds one per VLAN change. Absent means 0. */
  revision: z.int().min(0).max(4294967295).optional(),
});
export type VtpConfig = z.infer<typeof VtpConfig>;

export const SwitchConfig = z.object({
  ...iosFields,
  interfaces: z.record(PortId, SwitchInterface),
  vlans: z.record(VlanId, z.object({ name: z.string().min(1).max(32) })),
  /** Absent until the first `vtp` command or VTP update: a server in no domain, at revision 0. */
  vtp: VtpConfig.optional(),
  lines: SwitchLines.default(factorySwitchLines),
  defaultGateway: Ipv4Address.optional(),
  /** Bridge priority by VLAN. A VLAN without one has DEFAULT_BRIDGE_PRIORITY. */
  stpPriorities: z.record(VlanId, BridgePriority).optional(),
  /**
   * `ip routing`, on a multilayer switch only: it routes between its VLAN interfaces and routed
   * ports, and `ip default-gateway` no longer applies.
   */
  ipRouting: z.literal(true).optional(),
  /** `ip route`, on a multilayer switch only. They take effect with `ip routing`. */
  staticRoutes: z.array(StaticRoute).optional(),
  /** `interface Port-channelN`, by name. Absent until the first channel group. */
  portChannels: z.record(PortChannelId, PortChannelInterface).optional(),
  loadBalance: LoadBalance.optional(),
  /**
   * `errdisable recovery cause psecure-violation`, and `errdisable recovery interval` in
   * seconds. Absent means err-disabled ports stay down until shut and unshut.
   */
  errdisableRecovery: z
    .object({
      psecureViolation: z.literal(true).optional(),
      interval: z.int().min(30).max(86400).optional(),
    })
    .optional(),
  /** A multilayer switch's DHCP server and routing protocols, as a router's. They run with `ip routing`. */
  dhcp: DhcpServerConfig.optional(),
  rip: RipConfig.optional(),
  ospf: OspfConfig.optional(),
  eigrp: EigrpConfig.optional(),
});
export type SwitchConfig = z.infer<typeof SwitchConfig>;

export const HostIpv4 = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('dhcp') }),
  z.object({
    mode: z.literal('static'),
    address: Ipv4Cidr.optional(),
    gateway: Ipv4Address.optional(),
    dns: Ipv4Address.optional(),
  }),
]);
export type HostIpv4 = z.infer<typeof HostIpv4>;

/**
 * A host's IPv6 settings, as its IP Configuration sets them. Every host has a link-local address
 * from its MAC. `auto` takes a global address and gateway from router advertisements (SLAAC).
 */
export const HostIpv6 = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('auto') }),
  z.object({
    mode: z.literal('static'),
    address: Ipv6Cidr.optional(),
    gateway: Ipv6Address.optional(),
  }),
]);
export type HostIpv6 = z.infer<typeof HostIpv6>;

/** A wireless network's name: 1 to 32 characters, as 802.11 allows. */
export const Ssid = z.string().min(1, 'Enter an SSID').max(32, 'An SSID is at most 32 characters');
export type Ssid = z.infer<typeof Ssid>;

/** How a wireless network admits clients: open, or WPA2 Personal with a shared passphrase. */
export const WirelessSecurity = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('none') }),
  z.object({
    mode: z.literal('wpa2-psk'),
    passphrase: z
      .string()
      .min(8, 'A WPA2 passphrase is 8 to 63 characters')
      .max(63, 'A WPA2 passphrase is 8 to 63 characters'),
  }),
]);
export type WirelessSecurity = z.infer<typeof WirelessSecurity>;

/**
 * An access point's or home router's radio: the network it offers, on a 2.4 GHz channel (1 to 11)
 * or a 5 GHz one (36 to 165), as the model's band allows.
 */
export const WirelessRadio = z.object({
  ssid: Ssid,
  security: WirelessSecurity,
  channel: z.int().min(1).max(165),
});
export type WirelessRadio = z.infer<typeof WirelessRadio>;

/** The network a host's wireless NIC joins, as its PC Wireless app sets it. */
export const WirelessProfile = z.object({ ssid: Ssid, security: WirelessSecurity });
export type WirelessProfile = z.infer<typeof WirelessProfile>;

/** A file name, as a PC's disk, a TFTP server or an FTP server keeps it: no spaces or slashes. */
export const FileName = z
  .string()
  .trim()
  .min(1, 'A file name must not be empty')
  .max(64, 'A file name must be at most 64 characters')
  .regex(/^[^\s/\\]+$/, 'A file name must have no spaces or slashes');
export type FileName = z.infer<typeof FileName>;

/** A text file: a saved config, or a note a PC's Text Editor wrote. */
export const StoredFile = z.object({ name: FileName, content: z.string() });
export type StoredFile = z.infer<typeof StoredFile>;

/** A PC's Email client settings, as its Email app's Configure Mail sets them. */
export const MailAccount = z.object({
  /** Your Name. */
  name: z.string(),
  /** Email Address, such as `user1@lab.local`. */
  address: z.string(),
  /** Incoming Mail Server (POP3): an address or a name. */
  incoming: z.string(),
  /** Outgoing Mail Server (SMTP): an address or a name. */
  outgoing: z.string(),
  username: z.string(),
  password: z.string(),
});
export type MailAccount = z.infer<typeof MailAccount>;

/** The kinds of IoT thing, each with the attributes `THING_TYPES` gives it. */
export const THING_KINDS = [
  'lamp',
  'fan',
  'door',
  'window',
  'motion',
  'smoke',
  'siren',
  'thermostat',
  'webcam',
  'mcu',
  'sbc',
  'thing',
] as const;
export const ThingKind = z.enum(THING_KINDS);
export type ThingKind = z.infer<typeof ThingKind>;

/**
 * Where an IoT thing registers, as its Config tab's IoT Server sets it: nowhere, the Home Gateway
 * that is its default gateway, or a remote server running the IoT service, with an account there.
 */
export const IotServer = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('none') }),
  z.object({ mode: z.literal('gateway') }),
  z.object({
    mode: z.literal('remote'),
    address: Ipv4Address,
    username: z.string(),
    password: z.string(),
  }),
]);
export type IotServer = z.infer<typeof IotServer>;

/** An IoT thing's settings, and the state of each of its attributes, such as `{ status: 'on' }`. */
export const IotConfig = z.object({
  thing: ThingKind,
  server: IotServer,
  state: z.record(z.string(), z.string()),
});
export type IotConfig = z.infer<typeof IotConfig>;

/**
 * Absent `ipv6` means static with no address: the host has its link-local address only. Absent
 * `wireless` means a wireless NIC joins no network. `iot` makes the host an IoT thing.
 */
export const HostConfig = z.object({
  hostname: Hostname,
  ipv4: HostIpv4,
  ipv6: HostIpv6.optional(),
  wireless: WirelessProfile.optional(),
  /** The files on the host's disk. Absent means the disk as it ships: see `hostFiles`. */
  files: z.array(StoredFile).optional(),
  /** The Email app's account. Absent until it is configured. */
  mail: MailAccount.optional(),
  iot: IotConfig.optional(),
});
export type HostConfig = z.infer<typeof HostConfig>;

/** A DNS name: dot-separated labels of letters, digits and hyphens. Kept in lower case. */
export const DomainName = z
  .string()
  .trim()
  .toLowerCase()
  .max(253, 'A name must be at most 253 characters')
  .regex(
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/,
    'A name must be labels of letters, digits and hyphens, joined by dots',
  )
  .brand<'DomainName'>();
export type DomainName = z.infer<typeof DomainName>;

/** An A record: the IPv4 address a DNS server gives for a name. */
export const DnsRecord = z.object({ name: DomainName, address: Ipv4Address });
export type DnsRecord = z.infer<typeof DnsRecord>;

/** What an FTP account may do, as Packet Tracer's Write, Read, Delete, Rename and List boxes. */
export const FtpPermissions = z.object({
  write: z.boolean(),
  read: z.boolean(),
  delete: z.boolean(),
  rename: z.boolean(),
  list: z.boolean(),
});
export type FtpPermissions = z.infer<typeof FtpPermissions>;

export const FtpUser = z.object({
  username: z.string().trim().min(1).regex(/^\S+$/),
  password: z.string(),
  permissions: FtpPermissions,
});
export type FtpUser = z.infer<typeof FtpUser>;

export const MailUser = z.object({
  username: z.string().trim().min(1).regex(/^\S+$/),
  password: z.string(),
});
export type MailUser = z.infer<typeof MailUser>;

/**
 * The services a server runs, as its Services tab sets them. The services added after DNS and
 * HTTP are optional so older labs still load: absent means the service as it ships.
 */
export const ServerServices = z.object({
  dns: z.object({ enabled: z.boolean(), records: z.array(DnsRecord) }),
  /** The one page the server serves, at `/` and `/index.html`. */
  http: z.object({ enabled: z.boolean(), indexHtml: z.string() }),
  /** `files` are the ones uploaded; the IOS images every server lists come on top. */
  tftp: z.object({ enabled: z.boolean(), files: z.array(StoredFile) }).optional(),
  ftp: z
    .object({ enabled: z.boolean(), users: z.array(FtpUser), files: z.array(StoredFile) })
    .optional(),
  email: z
    .object({
      smtp: z.boolean(),
      pop3: z.boolean(),
      domain: z.string(),
      users: z.array(MailUser),
    })
    .optional(),
  /**
   * `epoch` is the server's clock, in milliseconds since 1970 UTC, when the simulation starts.
   * It runs on with simulated time.
   */
  ntp: z.object({ enabled: z.boolean(), epoch: z.number() }).optional(),
  syslog: z.object({ enabled: z.boolean() }).optional(),
  /** The IoT registration server, with the accounts things register under. */
  iot: z.object({ enabled: z.boolean(), users: z.array(MailUser) }).optional(),
});
export type ServerServices = z.infer<typeof ServerServices>;

/** Absent `services` means a server as it ships: see `serverServices`. */
export const ServerConfig = HostConfig.extend({ services: ServerServices.optional() });
export type ServerConfig = z.infer<typeof ServerConfig>;

/** A hub's settings. Packet Tracer's hub has a display name and nothing else to configure. */
export const HubConfig = z.object({ hostname: Hostname });
export type HubConfig = z.infer<typeof HubConfig>;

/** An access point's settings: it bridges its radio's clients to its Ethernet port. */
export const AccessPointConfig = z.object({ hostname: Hostname, radio: WirelessRadio });
export type AccessPointConfig = z.infer<typeof AccessPointConfig>;

/**
 * A home wireless router's settings, as its web GUI sets them. Its Internet port takes an address
 * by DHCP or a static one. Its LAN ports and radio share one LAN, which its DHCP server serves
 * from `start`, and whose traffic it translates to the Internet port's address (PAT).
 */
export const WirelessRouterConfig = z.object({
  hostname: Hostname,
  wan: HostIpv4,
  /** The router's own LAN address and subnet. */
  lan: Ipv4Cidr,
  dhcp: z.object({
    enabled: z.boolean(),
    start: Ipv4Address,
    maxUsers: z.int().min(1).max(253),
  }),
  radio: WirelessRadio,
});
export type WirelessRouterConfig = z.infer<typeof WirelessRouterConfig>;

/**
 * A WLAN a wireless LAN controller serves: its lightweight APs broadcast it once they join.
 * Absent `vlan` means the controller's management interface.
 */
export const Wlan = z.object({
  ssid: Ssid,
  security: WirelessSecurity,
  vlan: VlanId.optional(),
  enabled: z.boolean(),
});
export type Wlan = z.infer<typeof Wlan>;

/** A wireless LAN controller's settings, as its web GUI sets them. */
export const WlcConfig = z.object({
  hostname: Hostname,
  /** The management interface, which lightweight APs join over CAPWAP. */
  management: HostIpv4,
  wlans: z.array(Wlan),
});
export type WlcConfig = z.infer<typeof WlcConfig>;

/** A lightweight AP takes its address by DHCP and the rest from the controller it joins. */
export const LightweightApConfig = z.object({ hostname: Hostname });
export type LightweightApConfig = z.infer<typeof LightweightApConfig>;

/** A cell tower relays its 3G/4G clients to the central office over coaxial cable. */
export const CellTowerConfig = z.object({ hostname: Hostname });
export type CellTowerConfig = z.infer<typeof CellTowerConfig>;

/**
 * A central office server's settings. `wan` is its Backbone port's address; `lan` its address on
 * the cell network its coaxial ports share, which its DHCP server serves from `start`. It routes
 * between them without translating.
 */
export const CentralOfficeConfig = WirelessRouterConfig.omit({ radio: true });
export type CentralOfficeConfig = z.infer<typeof CentralOfficeConfig>;

/**
 * An IP phone or a VoIP adapter: a host that takes its address by DHCP and registers with a call
 * agent. It runs only with power, from its adapter or from a PoE switch port.
 */
export const IpPhoneConfig = z.object({
  hostname: Hostname,
  ipv4: HostIpv4,
  /** The power adapter is plugged in, as in Packet Tracer's Physical tab. */
  powerAdapter: z.boolean(),
});
export type IpPhoneConfig = z.infer<typeof IpPhoneConfig>;

/** An analog phone: a handset on a phone line. It has nothing to configure but its name. */
export const AnalogPhoneConfig = z.object({ hostname: Hostname });
export type AnalogPhoneConfig = z.infer<typeof AnalogPhoneConfig>;

/** A sniffer: it passes frames between its two ports and captures each one. */
export const SnifferConfig = z.object({ hostname: Hostname });
export type SnifferConfig = z.infer<typeof SnifferConfig>;

/** `nameif`: the name an ASA's policies call an interface by, such as `inside`. */
export const AsaNameif = z.string().regex(/^[A-Za-z][\w.-]{0,47}$/, 'Invalid interface name');
export type AsaNameif = z.infer<typeof AsaNameif>;

/** `security-level`: 0 trusts least, 100 most. Traffic flows from higher to lower by default. */
export const SecurityLevel = z.int().min(0).max(100);

/**
 * One of an ASA's interfaces: a routed port of a 5506-X, its Management port, or a 5505's VLAN
 * interface, which takes the policy settings; or a 5505's switch port, which takes `accessVlan`.
 */
export const AsaInterface = z.object({
  shutdown: z.boolean(),
  nameif: AsaNameif.optional(),
  securityLevel: SecurityLevel.optional(),
  ipv4: Ipv4Cidr.optional(),
  /** `switchport access vlan` on a 5505's switch port. Absent means VLAN 1. */
  accessVlan: VlanId.optional(),
});
export type AsaInterface = z.infer<typeof AsaInterface>;

/** `route <nameif> <network> <mask> <gateway> [distance]`. */
export const AsaRoute = z.object({
  nameif: AsaNameif,
  prefix: Ipv4Cidr,
  nextHop: Ipv4Address,
  /** Absent means 1. */
  distance: z.int().min(1).max(255).optional(),
});
export type AsaRoute = z.infer<typeof AsaRoute>;

export const AsaObjectName = z.string().regex(/^\S{1,64}$/, 'Invalid object name');
export type AsaObjectName = z.infer<typeof AsaObjectName>;

/** `object network`: the address it names, and the NAT it does for that address. */
export const AsaNetworkObject = z.object({
  address: z
    .discriminatedUnion('kind', [
      z.object({ kind: z.literal('host'), address: Ipv4Address }),
      z.object({ kind: z.literal('subnet'), network: Ipv4Cidr }),
    ])
    .optional(),
  /** `nat (<real>,<mapped>) dynamic interface` or `nat (<real>,<mapped>) static <address>`. */
  nat: z
    .object({
      real: AsaNameif,
      mapped: AsaNameif,
      to: z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('dynamic-interface') }),
        z.object({ kind: z.literal('static'), address: Ipv4Address }),
      ]),
    })
    .optional(),
});
export type AsaNetworkObject = z.infer<typeof AsaNetworkObject>;

/** `access-group <acl> in|out interface <nameif>`. */
export const AsaAccessGroup = z.object({
  acl: AclName,
  direction: z.enum(['in', 'out']),
  nameif: AsaNameif,
});
export type AsaAccessGroup = z.infer<typeof AsaAccessGroup>;

/** The ASA's DHCP server: `dhcpd address`, `dhcpd dns` and `dhcpd enable`. */
export const AsaDhcpd = z.object({
  /** `dhcpd address <first>-<last> <nameif>`, by interface. */
  pools: z.record(AsaNameif, z.object({ first: Ipv4Address, last: Ipv4Address })),
  dns: z.array(Ipv4Address).max(2),
  /** `dhcpd enable <nameif>`, in the order entered. */
  enabled: z.array(AsaNameif),
});
export type AsaDhcpd = z.infer<typeof AsaDhcpd>;

/** `class-map <name>` with its `match` line. */
export const AsaClassMap = z.object({
  match: z.enum(['default-inspection-traffic', 'any']).optional(),
});
export type AsaClassMap = z.infer<typeof AsaClassMap>;

/** `policy-map <name>`: its `class` sections in order, each with the protocols it inspects. */
export const AsaPolicyMap = z.object({
  classes: z.array(z.object({ className: z.string().min(1), inspect: z.array(z.string()) })),
});
export type AsaPolicyMap = z.infer<typeof AsaPolicyMap>;

/** An ASA's configuration, as its CLI sets it. */
export const AsaConfig = z.object({
  hostname: Hostname,
  /** The hash `enable password` stores, as `show running-config` prints it. Absent means none. */
  enablePassword: z.string().optional(),
  /** Every port, and a 5505's VLAN interfaces, by name. */
  interfaces: z.record(InterfaceId, AsaInterface),
  routes: z.array(AsaRoute),
  objects: z.record(AsaObjectName, AsaNetworkObject),
  accessLists: z.record(AclName, AccessList),
  accessGroups: z.array(AsaAccessGroup),
  dhcpd: AsaDhcpd,
  classMaps: z.record(z.string(), AsaClassMap),
  policyMaps: z.record(z.string(), AsaPolicyMap),
  /** `service-policy <policy-map> global`. */
  servicePolicy: z.string().optional(),
  /** The saved config, as `write memory` stores it. Absent until the first save. */
  startupConfig: z.array(z.string()).optional(),
  unknownLines: z.array(z.string()),
});
export type AsaConfig = z.infer<typeof AsaConfig>;

/** One end of a Frame Relay circuit through the cloud: a serial port and the DLCI it uses there. */
export const FrameRelayEnd = z.object({ port: PortId, dlci: Dlci });
export type FrameRelayEnd = z.infer<typeof FrameRelayEnd>;

/**
 * Packet Tracer's Cloud-PT: a WAN to stand in for a provider. It switches Frame Relay circuits
 * between its serial ports, and bridges each DSL or cable modem's line to an Ethernet port.
 */
export const CloudConfig = z.object({
  hostname: Hostname,
  /** Frames that reach `a.port` on `a.dlci` leave by `b.port` on `b.dlci`, and the other way. */
  frameRelay: z.array(z.object({ a: FrameRelayEnd, b: FrameRelayEnd })),
  /** Each modem or coaxial port, `from`, and the Ethernet port, `to`, its frames go on to. */
  bridges: z.array(z.object({ from: PortId, to: PortId })),
});
export type CloudConfig = z.infer<typeof CloudConfig>;

/**
 * A DSL or cable modem bridges its line to its Ethernet port, and a coaxial splitter passes what
 * one coaxial port hears to the others. Neither has anything else to set.
 */
export const ModemConfig = z.object({ hostname: Hostname });
export type ModemConfig = z.infer<typeof ModemConfig>;

const deviceFields = {
  id: DeviceId,
  model: z.string().min(1),
  position: Point,
  powered: z.boolean(),
  ports: z.array(Port),
  /**
   * The module in each of a router's or switch's slots, such as `{ "0/0": "HWIC-2T" }`, by slot.
   * Its ports are in `ports`. Absent in files from before modules: the model's own then.
   */
  modules: z.record(z.string(), z.string()).optional(),
};

const DeviceShape = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('router'), ...deviceFields, config: RouterConfig }),
  z.object({ kind: z.literal('switch'), ...deviceFields, config: SwitchConfig }),
  z.object({ kind: z.literal('pc'), ...deviceFields, config: HostConfig }),
  z.object({ kind: z.literal('server'), ...deviceFields, config: ServerConfig }),
  z.object({ kind: z.literal('hub'), ...deviceFields, config: HubConfig }),
  z.object({ kind: z.literal('accessPoint'), ...deviceFields, config: AccessPointConfig }),
  z.object({ kind: z.literal('wirelessRouter'), ...deviceFields, config: WirelessRouterConfig }),
  z.object({ kind: z.literal('lightweightAp'), ...deviceFields, config: LightweightApConfig }),
  z.object({ kind: z.literal('wlc'), ...deviceFields, config: WlcConfig }),
  z.object({ kind: z.literal('cellTower'), ...deviceFields, config: CellTowerConfig }),
  z.object({ kind: z.literal('centralOffice'), ...deviceFields, config: CentralOfficeConfig }),
  z.object({ kind: z.literal('ipPhone'), ...deviceFields, config: IpPhoneConfig }),
  z.object({ kind: z.literal('analogPhone'), ...deviceFields, config: AnalogPhoneConfig }),
  z.object({ kind: z.literal('sniffer'), ...deviceFields, config: SnifferConfig }),
  z.object({ kind: z.literal('firewall'), ...deviceFields, config: AsaConfig }),
  z.object({ kind: z.literal('cloud'), ...deviceFields, config: CloudConfig }),
  z.object({ kind: z.literal('modem'), ...deviceFields, config: ModemConfig }),
  z.object({ kind: z.literal('splitter'), ...deviceFields, config: ModemConfig }),
]);
export type Device = z.infer<typeof DeviceShape>;
export type DeviceKind = Device['kind'];
export type DeviceConfig = Device['config'];

export const Device = DeviceShape.superRefine((device, ctx) => {
  const problem = findDeviceProblem(device);
  if (problem) ctx.addIssue({ code: 'custom', message: describeTopologyError(problem) });
});

export const Endpoint = z.object({ device: DeviceId, port: PortId });
export type Endpoint = z.infer<typeof Endpoint>;

export const Link = z.discriminatedUnion('cable', [
  z.object({
    id: LinkId,
    cable: z.enum(['straight', 'crossover', 'fiber', 'coaxial', 'phone']),
    a: Endpoint,
    b: Endpoint,
  }),
  z.object({
    id: LinkId,
    cable: z.literal('serial'),
    a: Endpoint,
    b: Endpoint,
    dce: z.enum(['a', 'b']),
  }),
  /** From a PC's RS-232 port to a router or switch's Console port. It carries the CLI, not packets. */
  z.object({ id: LinkId, cable: z.literal('console'), a: Endpoint, b: Endpoint }),
]);
export type Link = z.infer<typeof Link>;
export type Cable = Link['cable'];

export const Size = z.object({ width: z.number().positive(), height: z.number().positive() });
export type Size = z.infer<typeof Size>;

/** The palette annotations draw from. The canvas maps each name to a colour token per theme. */
export const ANNOTATION_COLORS = [
  'slate',
  'blue',
  'teal',
  'green',
  'amber',
  'red',
  'purple',
] as const;
export const AnnotationColor = z.enum(ANNOTATION_COLORS);
export type AnnotationColor = z.infer<typeof AnnotationColor>;

export const TEXT_SIZES = ['small', 'medium', 'large'] as const;
export type TextSize = (typeof TEXT_SIZES)[number];

export const SHAPES = ['rectangle', 'ellipse'] as const;
export type Shape = (typeof SHAPES)[number];

/** A note card's width before anyone resizes it. Its height grows with the text. */
export const NOTE_WIDTH = 192;

// Every annotation is placed by its top-left corner. Fields added after notes shipped have
// defaults, so files saved with notes only still load.
const annotationFields = { id: AnnotationId, position: Point };

export const Annotation = z.discriminatedUnion('kind', [
  z.object({
    ...annotationFields,
    kind: z.literal('note'),
    text: z.string(),
    width: z.number().positive().default(NOTE_WIDTH),
    color: AnnotationColor.default('amber'),
  }),
  /** Free text. Without a width it is as wide as its longest line. */
  z.object({
    ...annotationFields,
    kind: z.literal('text'),
    text: z.string(),
    textSize: z.enum(TEXT_SIZES).default('medium'),
    width: z.number().positive().optional(),
    color: AnnotationColor.default('slate'),
  }),
  /** A labelled, tinted region drawn behind devices and links, such as "Building A". */
  z.object({
    ...annotationFields,
    kind: z.literal('area'),
    label: z.string(),
    size: Size,
    color: AnnotationColor.default('blue'),
  }),
  /** An outline with no fill. */
  z.object({
    ...annotationFields,
    kind: z.literal('shape'),
    shape: z.enum(SHAPES),
    size: Size,
    color: AnnotationColor.default('slate'),
  }),
]);
export type Annotation = z.infer<typeof Annotation>;
export type AnnotationKind = Annotation['kind'];

/**
 * How long spanning tree holds a new switch port. `fast` gets it forwarding in about 4 s, still
 * through listening and learning; `ios` runs the real IOS timers and takes 30 s.
 */
export const StpTimers = z.enum(['fast', 'ios']);
export type StpTimers = z.infer<typeof StpTimers>;

/**
 * How fast routing protocols talk. `fast` gets a lab converged in seconds; `ios` runs the real
 * IOS timers, such as RIP's 30 s updates and OSPF's 10 s hellos.
 */
export const RoutingTimers = z.enum(['fast', 'ios']);
export type RoutingTimers = z.infer<typeof RoutingTimers>;

/** Settings for the whole lab rather than any one device. They never reach a running-config. */
export const LabSettings = z.object({
  stpTimers: StpTimers,
  /** Absent in files from before routing protocols. */
  routingTimers: RoutingTimers.default('fast'),
});
export type LabSettings = z.infer<typeof LabSettings>;

const TopologyShape = z.object({
  version: z.literal(TOPOLOGY_VERSION),
  meta: z.object({ name: z.string(), createdAt: z.iso.datetime(), updatedAt: z.iso.datetime() }),
  devices: z.record(DeviceId, Device),
  links: z.record(LinkId, Link),
  annotations: z.record(AnnotationId, Annotation),
  /** Absent in files from before lab settings, and in labs that keep the defaults. */
  settings: LabSettings.optional(),
});
export type Topology = z.infer<typeof TopologyShape>;

export const Topology = TopologyShape.superRefine((topology, ctx) => {
  for (const collection of ['devices', 'links', 'annotations'] as const) {
    for (const [key, entry] of Object.entries(topology[collection])) {
      if (key !== entry.id) {
        ctx.addIssue({
          code: 'custom',
          path: [collection, key, 'id'],
          message: `Key ${key} does not match id ${entry.id}`,
        });
      }
    }
  }

  const accepted: Topology = { ...topology, links: {} };
  for (const [key, link] of Object.entries(topology.links)) {
    const problem = findLinkProblem(accepted, link);
    if (problem) {
      ctx.addIssue({
        code: 'custom',
        path: ['links', key],
        message: describeTopologyError(problem),
      });
    } else {
      accepted.links[link.id] = link;
    }
  }
});

export function emptyTopology({ name, now }: { name: string; now: Date }): Topology {
  const timestamp = now.toISOString();
  return {
    version: TOPOLOGY_VERSION,
    meta: { name, createdAt: timestamp, updatedAt: timestamp },
    devices: {},
    links: {},
    annotations: {},
  };
}

export type TopologyError =
  | { kind: 'duplicate-id'; id: DeviceId | LinkId | AnnotationId }
  | { kind: 'device-not-found'; device: DeviceId }
  | { kind: 'annotation-not-found'; annotation: AnnotationId }
  | { kind: 'device-kind-mismatch'; device: DeviceId; expected: DeviceKind; actual: DeviceKind }
  | { kind: 'link-not-found'; link: LinkId }
  | { kind: 'duplicate-port'; device: DeviceId; port: PortId }
  | { kind: 'port-name-mismatch'; device: DeviceId; port: PortId; portKind: PortKind }
  | { kind: 'interfaces-mismatch'; device: DeviceId; missing: PortId[]; extra: string[] }
  | { kind: 'port-not-found'; endpoint: Endpoint }
  | { kind: 'port-in-use'; endpoint: Endpoint; link: LinkId }
  | {
      kind: 'cable-mismatch';
      endpoint: Endpoint;
      cable: Cable;
      portKind: JackKind;
    }
  | { kind: 'same-port'; endpoint: Endpoint }
  | { kind: 'device-powered-on'; device: DeviceId };

export function findDeviceProblem(device: Device): TopologyError | undefined {
  const portIds = new Set<string>();
  for (const port of device.ports) {
    if (portIds.has(port.id)) return { kind: 'duplicate-port', device: device.id, port: port.id };
    portIds.add(port.id);
    if (!PORT_NAME_PATTERNS[port.kind].test(port.id)) {
      return { kind: 'port-name-mismatch', device: device.id, port: port.id, portKind: port.kind };
    }
  }

  if (device.kind === 'firewall') {
    const missing = device.ports.filter((port) => !(port.id in device.config.interfaces));
    if (missing.length > 0) {
      return {
        kind: 'interfaces-mismatch',
        device: device.id,
        missing: missing.map((port) => port.id),
        extra: [],
      };
    }
  }
  if (device.kind === 'router' || device.kind === 'switch') {
    const interfaces = device.config.interfaces;
    const missing = device.ports.filter((port) => !(port.id in interfaces)).map((port) => port.id);
    const extra = Object.keys(interfaces).filter((key) => !portIds.has(key));
    if (missing.length > 0 || extra.length > 0) {
      return { kind: 'interfaces-mismatch', device: device.id, missing, extra };
    }
  }
  return undefined;
}

export function linkAt(topology: Topology, endpoint: Endpoint): Link | undefined {
  return Object.values(topology.links).find(
    (link) => sameEndpoint(link.a, endpoint) || sameEndpoint(link.b, endpoint),
  );
}

function sameEndpoint(left: Endpoint, right: Endpoint): boolean {
  return left.device === right.device && left.port === right.port;
}

export function findLinkProblem(topology: Topology, link: Link): TopologyError | undefined {
  if (sameEndpoint(link.a, link.b)) return { kind: 'same-port', endpoint: link.a };

  for (const endpoint of [link.a, link.b]) {
    const device = topology.devices[endpoint.device];
    if (!device) return { kind: 'device-not-found', device: endpoint.device };

    const port = portOf(device, endpoint.port);
    if (!port) return { kind: 'port-not-found', endpoint };

    if (portMedium(port) !== CABLE_MEDIUM[link.cable]) {
      return { kind: 'cable-mismatch', endpoint, cable: link.cable, portKind: port.kind };
    }
    // A console cable joins a PC's RS-232 port to a Console port, never two of a kind.
    const far = link.a === endpoint ? link.b : link.a;
    const farDevice = topology.devices[far.device];
    if (
      link.cable === 'console' &&
      farDevice &&
      consolePortOf(farDevice.kind)?.kind === port.kind
    ) {
      return { kind: 'cable-mismatch', endpoint: far, cable: link.cable, portKind: port.kind };
    }

    const occupant = linkAt(topology, endpoint);
    if (occupant && occupant.id !== link.id) {
      return { kind: 'port-in-use', endpoint, link: occupant.id };
    }
  }
  return undefined;
}

export function describeTopologyError(error: TopologyError): string {
  switch (error.kind) {
    case 'duplicate-id':
      return `ID ${error.id} is already in use`;
    case 'device-not-found':
      return `Device ${error.device} does not exist`;
    case 'annotation-not-found':
      return `Annotation ${error.annotation} does not exist`;
    case 'device-kind-mismatch':
      return `Device ${error.device} is a ${error.actual}, not a ${error.expected}`;
    case 'link-not-found':
      return `Link ${error.link} does not exist`;
    case 'duplicate-port':
      return `Device ${error.device} lists port ${error.port} more than once`;
    case 'port-name-mismatch':
      return `Port ${error.port} on device ${error.device} is not named like a ${error.portKind} port`;
    case 'interfaces-mismatch': {
      const parts = [
        error.missing.length > 0 ? `missing ${error.missing.join(', ')}` : '',
        error.extra.length > 0 ? `unknown ${error.extra.join(', ')}` : '',
      ].filter(Boolean);
      return `Interface config on device ${error.device} must cover exactly its ports (${parts.join('; ')})`;
    }
    case 'port-not-found':
      return `Device ${error.endpoint.device} has no port ${error.endpoint.port}`;
    case 'port-in-use':
      return `Port ${error.endpoint.port} on device ${error.endpoint.device} is already connected by link ${error.link}`;
    case 'cable-mismatch':
      return `A ${error.cable} cable cannot connect to ${error.endpoint.port} on device ${error.endpoint.device}`;
    case 'same-port':
      return `Both ends of the link are port ${error.endpoint.port} on device ${error.endpoint.device}`;
    case 'device-powered-on':
      return 'Turn the device off before you add or remove a module';
    default: {
      const exhaustive: never = error;
      return exhaustive;
    }
  }
}
