import { describe, expect, it } from 'vitest';
import type { AppTcpPayload, AppUdpPayload } from '@/engine/apps';
import type { Frame } from '@/engine/frame';
import { httpText, type HttpMessage } from '@/engine/http';
import {
  ALL_D_ROUTERS,
  ALL_SPF_ROUTERS,
  BROADCAST_MAC,
  EIGRP_GROUP,
  CDP_MAC,
  LIMITED_BROADCAST,
  LLDP_MAC,
  multicastMac,
  PVST_MAC,
  RIP_GROUP,
  SLOW_PROTOCOLS_MAC,
  UNKNOWN_MAC,
  UNSPECIFIED_ADDRESS,
  type DhcpMessage,
  type EigrpPacket,
  type EthernetPayload,
  type Ipv4Packet,
  type OspfPacket,
} from '@/engine/pdu';
import type { Ipv6Packet } from '@/engine/pdu6';
import type { Ipv4Address, MacAddress, PrefixLength, VlanId } from '@/model';
import { ipv6MulticastMac, UNSPECIFIED_IPV6 } from '@/model/ipv6';
import {
  cdpAdvertisement,
  dnsAnswer,
  dnsNoSuchName,
  dnsQuery,
  echoRequest6,
  eigrpAck,
  eigrpHello,
  eigrpPacket,
  eigrpQuery,
  eigrpUpdate,
  httpOk,
  lacpPdu,
  lldpAdvertisement,
  neighborAdvertisement,
  neighborSolicitation,
  ospfAck,
  ospfDbd,
  ospfHello,
  ospfLsr,
  ospfLsu,
  ospfPacket,
  pagpPdu,
  PC1_MAC,
  R1_IPV6,
  R1_MAC,
  ripPacket,
  ripRequest,
  ripV1Response,
  ripV2Response,
  routerAdvertisement,
  routerSolicitation,
  tcpRefusal,
  webPacket,
  webSession,
} from '../testing';
import { internetChecksum } from './encode';
import { crc32, dissect, formatLeaseTime, type Dissection } from './layers';

const mac = (n: number) => `02:00:00:00:00:0${n}` as MacAddress;
const ip = (text: string) => text as Ipv4Address;

const echo: Ipv4Packet = {
  kind: 'ipv4',
  src: ip('192.168.1.10'),
  dst: ip('192.168.2.10'),
  ttl: 128,
  id: 1,
  payload: { kind: 'icmp', type: 'echo-request', id: 1, seq: 3 },
};

const arpRequest: Frame = {
  kind: 'ethernet',
  dst: BROADCAST_MAC,
  src: mac(1),
  payload: {
    kind: 'arp',
    op: 'request',
    senderMac: mac(1),
    senderIp: ip('192.168.1.10'),
    targetMac: UNKNOWN_MAC,
    targetIp: ip('192.168.1.1'),
  },
};

const timeExceeded: Frame = {
  kind: 'ethernet',
  dst: mac(1),
  src: mac(2),
  payload: {
    kind: 'ipv4',
    src: ip('192.168.1.1'),
    dst: ip('192.168.1.10'),
    ttl: 255,
    id: 9,
    payload: { kind: 'icmp', type: 'time-exceeded', original: { ...echo, ttl: 1 } },
  },
};

const bpdu: Frame = {
  kind: 'ethernet',
  dst: PVST_MAC,
  src: mac(3),
  payload: {
    kind: 'bpdu',
    type: 'config',
    root: { priority: 32769, mac: mac(3) },
    rootPathCost: 0,
    bridge: { priority: 32769, mac: mac(3) },
    port: { priority: 128, number: 1 },
    messageAge: 0,
    maxAge: 20,
    helloTime: 2,
    forwardDelay: 15,
    topologyChange: false,
    topologyChangeAck: false,
  },
};

const dhcpHeader = {
  kind: 'dhcp',
  xid: 0x3903f326,
  hops: 0,
  broadcast: true,
  ciaddr: UNSPECIFIED_ADDRESS,
  yiaddr: UNSPECIFIED_ADDRESS,
  giaddr: UNSPECIFIED_ADDRESS,
  chaddr: mac(1),
} as const;

/** A DHCP message broadcast on the LAN, from the client's port or the server's. */
function dhcpFrame(message: DhcpMessage, fromClient: boolean): Frame {
  return {
    kind: 'ethernet',
    dst: BROADCAST_MAC,
    src: fromClient ? mac(1) : mac(2),
    payload: {
      kind: 'ipv4',
      src: fromClient ? UNSPECIFIED_ADDRESS : ip('192.168.1.1'),
      dst: LIMITED_BROADCAST,
      ttl: fromClient ? 128 : 255,
      id: 1,
      payload: {
        kind: 'udp',
        srcPort: fromClient ? 68 : 67,
        dstPort: fromClient ? 67 : 68,
        payload: message,
      },
    },
  };
}

const offer = dhcpFrame(
  {
    ...dhcpHeader,
    type: 'offer',
    yiaddr: ip('192.168.1.11'),
    serverId: ip('192.168.1.1'),
    leaseTime: 86400,
    subnetMask: 24 as PrefixLength,
    routers: [ip('192.168.1.1')],
    dnsServers: [ip('8.8.8.8'), ip('8.8.4.4')],
  },
  false,
);

const RIP_MAC = multicastMac(RIP_GROUP);

const ripV2: Frame = {
  kind: 'ethernet',
  dst: RIP_MAC,
  src: mac(1),
  payload: ripPacket(ripV2Response),
};
const ripV1: Frame = {
  kind: 'ethernet',
  dst: BROADCAST_MAC,
  src: mac(1),
  payload: ripPacket(ripV1Response),
};
const ripV2Request: Frame = {
  kind: 'ethernet',
  dst: RIP_MAC,
  src: mac(1),
  payload: ripPacket(ripRequest(2)),
};

/** An OSPF packet in an untagged Ethernet frame to its group's MAC. */
const ospfFrame = (packet: OspfPacket, dst: Ipv4Address = ALL_SPF_ROUTERS): Frame => ({
  kind: 'ethernet',
  dst: multicastMac(dst),
  src: mac(1),
  payload: ospfPacket(packet, dst),
});

/** An EIGRP packet in an untagged Ethernet frame: to its group's MAC, or to 10.0.12.2's. */
const eigrpFrame = (packet: EigrpPacket, dst: Ipv4Address = EIGRP_GROUP): Frame => ({
  kind: 'ethernet',
  dst: dst === EIGRP_GROUP ? multicastMac(EIGRP_GROUP) : mac(2),
  src: mac(1),
  payload: eigrpPacket(packet, dst),
});

/** A DNS message or TCP segment between PC1 and PC2, in an untagged Ethernet frame. */
const webFrame = (payload: Parameters<typeof webPacket>[0]): Frame => ({
  kind: 'ethernet',
  dst: mac(2),
  src: mac(1),
  payload: webPacket(payload),
});

/** An IPv6 packet in an untagged Ethernet frame: to its group's MAC, or between PC1 and R1. */
function ipv6Frame(packet: Ipv6Packet): Frame {
  const fromPc = packet.payload.type !== 'router-advertisement' && packet.src !== R1_IPV6;
  const group = packet.dst.startsWith('ff');
  return {
    kind: 'ethernet',
    dst: group ? ipv6MulticastMac(packet.dst) : fromPc ? R1_MAC : PC1_MAC,
    src: fromPc ? PC1_MAC : R1_MAC,
    payload: packet,
  };
}

const hopLimitExceeded: Ipv6Packet = {
  kind: 'ipv6',
  src: R1_IPV6,
  dst: echoRequest6.src,
  hopLimit: 64,
  payload: { kind: 'icmpv6', type: 'time-exceeded', original: { ...echoRequest6, hopLimit: 1 } },
};

const control = (dst: MacAddress, payload: EthernetPayload): Frame => ({
  kind: 'ethernet',
  dst,
  src: mac(4),
  payload,
});

const cdp = control(CDP_MAC, cdpAdvertisement);
const lldp = control(LLDP_MAC, lldpAdvertisement);
const lacp = control(SLOW_PROTOCOLS_MAC, lacpPdu);
const pagp = control(CDP_MAC, pagpPdu);

/** Every PDU kind the engine sends, by name. */
/** An application message between two hosts, over UDP or TCP from port 50000 to `port`. */
function appFrame(port: number, payload: AppUdpPayload | AppTcpPayload): Frame {
  const flags = { syn: false, ack: true, fin: false, rst: false, psh: true };
  const transport: Ipv4Packet['payload'] =
    payload.kind === 'tftp' || payload.kind === 'ntp' || payload.kind === 'syslog'
      ? { kind: 'udp', srcPort: 50000, dstPort: port, payload }
      : {
          kind: 'tcp',
          srcPort: 50000,
          dstPort: port,
          seq: 1,
          ack: 1,
          flags,
          window: 65535,
          payload,
        };
  return {
    kind: 'ethernet',
    dst: mac(2),
    src: mac(1),
    payload: { ...echo, payload: transport },
  };
}

const FRAMES: Record<string, Frame> = {
  'TFTP write request': appFrame(69, { kind: 'tftp', op: 'wrq', file: 'R1-confg', mode: 'octet' }),
  'TFTP data': appFrame(50001, { kind: 'tftp', op: 'data', block: 1, data: 'hostname R1' }),
  'TFTP ack': appFrame(50001, { kind: 'tftp', op: 'ack', block: 0 }),
  'TFTP error': appFrame(50001, { kind: 'tftp', op: 'error', code: 1, message: 'File not found' }),
  'NTP reply': appFrame(123, {
    kind: 'ntp',
    mode: 'server',
    stratum: 1,
    poll: 4,
    reference: '127.127.1.1',
    originate: 727_747_200_000,
    transmit: 1_767_225_600_123,
  }),
  Syslog: appFrame(514, {
    kind: 'syslog',
    facility: 23,
    severity: 5,
    text: '*Mar  1 00:01:02.003: %SYS-5-CONFIG_I: Configured from console by console',
  }),
  'FTP command': appFrame(21, { kind: 'ftp', text: 'USER cisco' }),
  'FTP data': appFrame(50002, { kind: 'ftp-data', text: 'hello' }),
  'SMTP reply': appFrame(25, { kind: 'smtp', text: '250 OK' }),
  'POP3 listing': appFrame(110, { kind: 'pop3', text: '+OK 1 messages\r\n1 60\r\n.' }),
  'ARP request': arpRequest,
  'ICMP echo': { kind: 'ethernet', dst: mac(2), src: mac(1), payload: echo },
  'ICMP time exceeded': timeExceeded,
  '802.1Q tagged echo': {
    kind: 'ethernet',
    dst: mac(2),
    src: mac(1),
    tag: { vlan: 10 as VlanId },
    payload: echo,
  },
  'HDLC echo': { kind: 'hdlc', payload: echo },
  'STP BPDU': bpdu,
  'STP topology change': { ...bpdu, payload: { kind: 'bpdu', type: 'tcn' } },
  CDP: cdp,
  'CDP without native VLAN': control(CDP_MAC, {
    ...cdpAdvertisement,
    nativeVlan: undefined,
    addresses: [],
  }),
  LLDP: lldp,
  'LLDP without management address': control(LLDP_MAC, {
    ...lldpAdvertisement,
    managementAddress: undefined,
  }),
  LACP: lacp,
  'LACP without partner': control(SLOW_PROTOCOLS_MAC, { ...lacpPdu, partner: undefined }),
  PAgP: pagp,
  'PAgP with partner': control(CDP_MAC, { ...pagpPdu, partner: { device: mac(5), port: 7 } }),
  'RIPv2 response': ripV2,
  'RIPv1 response': ripV1,
  'RIPv2 request': ripV2Request,
  'HDLC RIPv1 request': { kind: 'hdlc', payload: ripPacket(ripRequest(1)) },
  'DHCP Discover': dhcpFrame({ ...dhcpHeader, type: 'discover' }, true),
  'DHCP Offer': offer,
  'DHCP Request': dhcpFrame(
    {
      ...dhcpHeader,
      type: 'request',
      requestedIp: ip('192.168.1.11'),
      serverId: ip('192.168.1.1'),
    },
    true,
  ),
  'DHCP Ack': dhcpFrame(
    {
      ...dhcpHeader,
      type: 'ack',
      yiaddr: ip('192.168.1.11'),
      serverId: ip('192.168.1.1'),
      leaseTime: 'infinite',
      subnetMask: 24 as PrefixLength,
      routers: [],
      dnsServers: [],
    },
    false,
  ),
  'DHCP Nak': dhcpFrame({ ...dhcpHeader, type: 'nak', serverId: ip('192.168.1.1') }, false),
  'DHCP Release': dhcpFrame(
    { ...dhcpHeader, type: 'release', ciaddr: ip('192.168.1.11'), serverId: ip('192.168.1.1') },
    true,
  ),
  'OSPF hello': ospfFrame(ospfHello),
  'OSPF DBD': { kind: 'hdlc', payload: ospfPacket(ospfDbd, '10.0.13.3' as Ipv4Address) },
  'OSPF LS request': ospfFrame(ospfLsr, '10.0.12.2' as Ipv4Address),
  'OSPF LS update': ospfFrame(ospfLsu, ALL_D_ROUTERS),
  'OSPF LS ack': ospfFrame(ospfAck),
  'EIGRP hello': eigrpFrame(eigrpHello),
  'EIGRP ack': eigrpFrame(eigrpAck, ip('10.0.12.2')),
  'EIGRP update': eigrpFrame(eigrpUpdate),
  'EIGRP init update': eigrpFrame({ ...eigrpUpdate, init: true, routes: [] }, ip('10.0.12.2')),
  'HDLC EIGRP query': { kind: 'hdlc', payload: eigrpPacket(eigrpQuery) },
  'TCP SYN': webFrame(webSession[0]!),
  'TCP RST': webFrame(tcpRefusal(webSession[0]!)),
  'HTTP GET': webFrame(webSession[3]!),
  'HTTP response': webFrame(webSession[4]!),
  'DNS query': webFrame(dnsQuery),
  'DNS answer': webFrame(dnsAnswer),
  'DNS no such name': webFrame(dnsNoSuchName),
  'ICMPv6 echo': ipv6Frame(echoRequest6),
  'ICMPv6 time exceeded': ipv6Frame(hopLimitExceeded),
  'ICMPv6 unreachable': ipv6Frame({
    ...hopLimitExceeded,
    payload: {
      kind: 'icmpv6',
      type: 'destination-unreachable',
      code: 'no-route',
      original: echoRequest6,
    },
  }),
  'HDLC ICMPv6 echo': { kind: 'hdlc', payload: echoRequest6 },
  'neighbor solicitation': ipv6Frame(neighborSolicitation),
  'duplicate address check': ipv6Frame({
    ...neighborSolicitation,
    src: UNSPECIFIED_IPV6,
    payload: { kind: 'icmpv6', type: 'neighbor-solicitation', target: echoRequest6.src },
  }),
  'neighbor advertisement': ipv6Frame(neighborAdvertisement),
  'router solicitation': ipv6Frame(routerSolicitation),
  'router advertisement': ipv6Frame(routerAdvertisement),
};

const fieldsOf = (dissection: Dissection) => dissection.layers.flatMap((layer) => layer.fields);
const field = (dissection: Dissection, id: string) =>
  fieldsOf(dissection).find((candidate) => candidate.id === id);
const bytesOf = (dissection: Dissection, id: string) => {
  const [start, end] = field(dissection, id)!.bytes!;
  return [...dissection.bytes.slice(start, end)];
};

describe('dissect', () => {
  it('names the server services and sums each message up', () => {
    const summary = (name: string) =>
      dissect(FRAMES[name]!)
        .layers.map((layer) => `${layer.name}: ${layer.summary}`)
        .at(-1);
    expect(summary('TFTP write request')).toBe('TFTP: Write request, File: R1-confg');
    expect(summary('TFTP data')).toBe('TFTP: Data block 1, 11 bytes');
    expect(summary('NTP reply')).toBe('NTP: server reply, stratum 1');
    expect(summary('FTP command')).toBe('FTP: USER cisco');
    expect(summary('POP3 listing')).toBe('POP3: +OK 1 messages');
    expect(field(dissect(FRAMES['Syslog']!), 'syslog.priority')!.value).toBe(
      '<189> (facility local7, notifications)',
    );
  });

  it.each(Object.entries(FRAMES))('labels and explains every field of an %s', (_, frame) => {
    const dissection = dissect(frame);
    for (const { label, value, explain } of fieldsOf(dissection)) {
      expect(label).not.toBe('');
      expect(value).not.toBe('');
      expect(explain).toMatch(/[.?]$/);
    }
  });

  it.each(Object.entries(FRAMES))('gives each byte of an %s to exactly one field', (_, frame) => {
    const dissection = dissect(frame);
    const ranges = fieldsOf(dissection)
      .flatMap((f) => (f.bytes ? [f.bytes] : []))
      .sort((a, b) => a[0] - b[0]);
    let next = 0;
    for (const [start, end] of ranges) {
      expect(start).toBe(next);
      expect(end).toBeGreaterThan(start);
      next = end;
    }
    expect(next).toBe(dissection.bytes.length);
  });

  it('lays an ARP request out as Ethernet and ARP, padded to the minimum frame size', () => {
    const dissection = dissect(arpRequest);
    expect(dissection.layers.map((layer) => layer.name)).toEqual(['Ethernet II', 'ARP']);
    expect(dissection.bytes.length).toBe(64);
    expect(bytesOf(dissection, 'ethernet.dst')).toEqual([255, 255, 255, 255, 255, 255]);
    expect(bytesOf(dissection, 'ethernet.type')).toEqual([0x08, 0x06]);
    expect(bytesOf(dissection, 'arp.op')).toEqual([0, 1]);
    expect(field(dissection, 'arp.op')!.value).toBe('1 (request)');
    expect(field(dissection, 'arp.targetIp')!.value).toBe('192.168.1.1');
    expect(field(dissection, 'ethernet.dst')!.explain).toMatch(/broadcast/);
    expect(field(dissection, 'arp.targetMac')!.explain).toMatch(/All zeros/);
    expect(field(dissection, 'ethernet.padding')!.value).toBe('18 zero bytes');
  });

  it('writes a valid IPv4 header checksum and Ethernet frame check', () => {
    const { bytes } = dissect(FRAMES['ICMP echo']!);
    const header = [...bytes.slice(14, 34)];
    expect(internetChecksum(header)).toBe(0);
    expect(internetChecksum([...bytes.slice(34, 42)])).toBe(0);
    const body = [...bytes.slice(0, -4)];
    const fcs = crc32(body);
    expect([...bytes.slice(-4)]).toEqual([
      fcs & 0xff,
      (fcs >> 8) & 0xff,
      (fcs >> 16) & 0xff,
      fcs >>> 24,
    ]);
  });

  it('computes the checksums as the standards define them', () => {
    // RFC 1071's worked example, and CRC-32's check value for "123456789".
    expect(internetChecksum([0x00, 0x01, 0xf2, 0x03, 0xf4, 0xf5, 0xf6, 0xf7])).toBe(
      ~0xddf2 & 0xffff,
    );
    expect(crc32([...'123456789'].map((c) => c.charCodeAt(0)))).toBe(0xcbf43926);
  });

  it('shows the TTL and the echo it carries', () => {
    const dissection = dissect(FRAMES['ICMP echo']!);
    expect(dissection.layers.map((layer) => layer.name)).toEqual(['Ethernet II', 'IPv4', 'ICMP']);
    expect(field(dissection, 'ipv4.ttl')!.value).toBe('128');
    expect(bytesOf(dissection, 'ipv4.ttl')).toEqual([128]);
    expect(field(dissection, 'icmp.type')!.value).toBe('8 (echo request)');
    expect(field(dissection, 'icmp.seq')!.value).toBe('3');
  });

  it('puts the 802.1Q tag between the source MAC and the EtherType', () => {
    const dissection = dissect(FRAMES['802.1Q tagged echo']!);
    expect(dissection.layers.map((layer) => layer.name)).toEqual([
      'Ethernet II',
      '802.1Q tag',
      'IPv4',
      'ICMP',
    ]);
    expect(field(dissection, 'dot1q.tpid')!.bytes).toEqual([12, 14]);
    expect(bytesOf(dissection, 'dot1q.tpid')).toEqual([0x81, 0x00]);
    expect(bytesOf(dissection, 'dot1q.vlan')).toEqual([0, 10]);
    expect(field(dissection, 'ethernet.type')!.bytes).toEqual([16, 18]);
    expect(field(dissection, 'dot1q.vlan')!.value).toBe('10');
  });

  it('quotes the packet an ICMP error is about', () => {
    const dissection = dissect(timeExceeded);
    expect(dissection.layers.map((layer) => layer.name)).toEqual([
      'Ethernet II',
      'IPv4',
      'ICMP',
      'Packet it is about',
    ]);
    expect(field(dissection, 'icmp.type')!.value).toBe('11 (time exceeded)');
    expect(field(dissection, 'quoted.header')!.value).toBe('192.168.1.10 → 192.168.2.10, TTL 1');
    expect(bytesOf(dissection, 'quoted.header')[8]).toBe(1);
  });

  it('frames a packet on a serial link in Cisco HDLC, with no MAC addresses', () => {
    const dissection = dissect(FRAMES['HDLC echo']!);
    expect(dissection.layers.map((layer) => layer.name)).toEqual(['Cisco HDLC', 'IPv4', 'ICMP']);
    expect(dissection.bytes[0]).toBe(0x7e);
    expect(dissection.bytes.at(-1)).toBe(0x7e);
    expect(fieldsOf(dissection).some((f) => f.id.startsWith('ethernet'))).toBe(false);
  });

  it('lays a DHCP Offer out as UDP inside IPv4, with BOOTP fields and options', () => {
    const dissection = dissect(offer);
    expect(dissection.layers.map((layer) => [layer.name, layer.osi])).toEqual([
      ['Ethernet II', 2],
      ['IPv4', 3],
      ['UDP', 4],
      ['DHCP', 7],
    ]);
    expect(field(dissection, 'ipv4.protocol')!.value).toBe('17 (UDP)');
    expect(field(dissection, 'ipv4.dst')!.explain).toMatch(/every host/);
    expect(field(dissection, 'udp.srcPort')!.value).toBe('67 (DHCP server)');
    expect(field(dissection, 'udp.dstPort')!.value).toBe('68 (DHCP client)');
    expect(field(dissection, 'dhcp.op')!.value).toBe('2 (reply)');
    expect(field(dissection, 'dhcp.yiaddr')!.value).toBe('192.168.1.11');
    expect(field(dissection, 'dhcp.option.53')!.value).toBe('2 (Offer)');
    expect(bytesOf(dissection, 'dhcp.option.53')).toEqual([53, 1, 2]);
    expect(bytesOf(dissection, 'dhcp.option.1')).toEqual([1, 4, 255, 255, 255, 0]);
    expect(field(dissection, 'dhcp.option.6')!.value).toBe('8.8.8.8, 8.8.4.4');
    expect(field(dissection, 'dhcp.option.51')!.value).toBe('86400 s (1 day)');
    expect(bytesOf(dissection, 'dhcp.xid')).toEqual([0x39, 0x03, 0xf3, 0x26]);
    expect(bytesOf(dissection, 'dhcp.flags')).toEqual([0x80, 0]);
    expect(bytesOf(dissection, 'dhcp.cookie')).toEqual([0x63, 0x82, 0x53, 0x63]);
    // BOOTP's fixed part is 236 bytes, the magic cookie 4.
    expect(
      field(dissection, 'dhcp.cookie')!.bytes![0] - field(dissection, 'dhcp.op')!.bytes![0],
    ).toBe(236);
  });

  it('writes a UDP checksum that verifies over the pseudo-header', () => {
    const { bytes } = dissect(offer);
    const ipHeader = [...bytes.slice(14, 34)];
    const udp = [...bytes.slice(34, -4)];
    const pseudo = [...ipHeader.slice(12, 20), 0, 17, udp.length >> 8, udp.length & 0xff];
    expect(udp.length).toBe((udp[4]! << 8) | udp[5]!);
    expect(internetChecksum([...pseudo, ...udp])).toBe(0);
  });

  it('says a lease of all ones lasts forever', () => {
    const dissection = dissect(FRAMES['DHCP Ack']!);
    expect(field(dissection, 'dhcp.option.51')!.value).toBe('Infinite');
    expect(bytesOf(dissection, 'dhcp.option.51')).toEqual([51, 4, 255, 255, 255, 255]);
    expect(field(dissection, 'dhcp.option.3')).toBeUndefined();
  });

  it('writes a lease in seconds and the units a student reads', () => {
    expect(formatLeaseTime(5400)).toBe('5400 s (1 hour 30 minutes)');
    expect(formatLeaseTime(60)).toBe('60 s (1 minute)');
  });

  it('reads a BPDU as an 802.3 frame with LLC and SNAP', () => {
    const dissection = dissect(bpdu);
    expect(dissection.layers.map((layer) => layer.name)).toEqual([
      'Ethernet 802.3',
      'LLC and SNAP',
      'Spanning tree',
    ]);
    expect(field(dissection, 'ethernet.type')!.value).toBe('43 bytes');
    expect(field(dissection, 'bpdu.root')!.value).toBe(`32769 ${mac(3)}`);
    expect(bytesOf(dissection, 'bpdu.port')).toEqual([0x80, 0x01]);
    expect(bytesOf(dissection, 'bpdu.hello')).toEqual([2, 0]);
  });
});

describe('dissect discovery and EtherChannel', () => {
  const names = (dissection: Dissection) => dissection.layers.map((layer) => layer.name);
  /** The 802.3 length field counts every byte after it up to the padding and frame check. */
  const lengthOf = (dissection: Dissection) =>
    Number.parseInt(field(dissection, 'ethernet.type')!.value);

  it('reads CDP as an 802.3 frame whose SNAP header names CDP', () => {
    const dissection = dissect(cdp);
    expect(names(dissection)).toEqual(['Ethernet 802.3', 'LLC and SNAP', 'CDP']);
    expect(bytesOf(dissection, 'llc.snap')).toEqual([0x00, 0x00, 0x0c, 0x20, 0x00]);
    expect(field(dissection, 'llc.snap')!.value).toBe('Cisco, CDP');
    const [start] = field(dissection, 'llc.header')!.bytes!;
    const [, end] = field(dissection, 'cdp.duplex')!.bytes!;
    expect(lengthOf(dissection)).toBe(end - start);
    expect(internetChecksum([...dissection.bytes.slice(start + 8, end)])).toBe(0);
    expect(field(dissection, 'cdp.holdtime')!.value).toBe('180 s');
    expect(field(dissection, 'cdp.deviceId')!.value).toBe('SW1');
    expect(field(dissection, 'cdp.addresses')!.value).toBe('192.168.1.2');
    expect(field(dissection, 'cdp.portId')!.value).toBe('FastEthernet0/1');
    expect(field(dissection, 'cdp.capabilities')!.value).toBe('switch, IGMP');
    expect(bytesOf(dissection, 'cdp.capabilities')).toEqual([0, 4, 0, 8, 0, 0, 0, 0x28]);
    expect(field(dissection, 'cdp.platform')!.value).toBe('cisco WS-C2960-24TT-L');
    expect(field(dissection, 'cdp.nativeVlan')!.value).toBe('1');
    expect(bytesOf(dissection, 'cdp.duplex')).toEqual([0, 0x0b, 0, 5, 1]);
    expect(field(dissection, 'ethernet.dst')!.explain).toMatch(/CDP and PAgP/);
  });

  it('reads PAgP as an 802.3 frame whose SNAP header names PAgP', () => {
    const dissection = dissect(pagp);
    expect(names(dissection)).toEqual(['Ethernet 802.3', 'LLC and SNAP', 'PAgP']);
    expect(bytesOf(dissection, 'llc.snap')).toEqual([0x00, 0x00, 0x0c, 0x01, 0x04]);
    expect(field(dissection, 'pagp.flags')!.value).toBe('desirable');
    expect(field(dissection, 'pagp.device')!.value).toBe(pagpPdu.device);
    expect(field(dissection, 'pagp.group')!.value).toBe('1');
    expect(field(dissection, 'pagp.partnerDevice')!.value).toBe('none yet');
    const heard = dissect(FRAMES['PAgP with partner']!);
    expect(field(heard, 'pagp.flags')!.value).toBe('desirable, consistent');
    expect(field(heard, 'pagp.partnerPort')!.value).toBe('7');
  });

  it('reads LLDP as Ethernet II with EtherType 0x88CC', () => {
    const dissection = dissect(lldp);
    expect(names(dissection)).toEqual(['Ethernet II', 'LLDP']);
    expect(field(dissection, 'ethernet.type')!.value).toBe('0x88CC (LLDP)');
    expect(field(dissection, 'lldp.chassisId')!.value).toBe(lldpAdvertisement.chassisId);
    expect(bytesOf(dissection, 'lldp.ttl')).toEqual([0x06, 0x02, 0, 120]);
    expect(field(dissection, 'lldp.systemName')!.value).toBe('R1');
    expect(field(dissection, 'lldp.capabilities')!.value).toBe('router');
    expect(bytesOf(dissection, 'lldp.capabilities')).toEqual([0x0e, 0x04, 0, 0x10, 0, 0x10]);
    expect(field(dissection, 'lldp.managementAddress')!.value).toBe('192.168.1.1');
    expect(bytesOf(dissection, 'lldp.end')).toEqual([0, 0]);
  });

  it('reads LACP as a 110-byte Slow Protocols PDU with its actor and partner', () => {
    const dissection = dissect(lacp);
    expect(names(dissection)).toEqual(['Ethernet II', 'LACP']);
    expect(field(dissection, 'ethernet.type')!.value).toBe('0x8809 (Slow Protocols)');
    const lacpLayer = dissection.layers.find((layer) => layer.id === 'lacp')!;
    const size = lacpLayer.fields.reduce((sum, f) => sum + f.bytes![1] - f.bytes![0], 0);
    expect(size).toBe(110);
    expect(field(dissection, 'lacp.actor.key')!.value).toBe('1');
    expect(field(dissection, 'lacp.actor.state')!.value).toBe(
      'active, aggregatable, in sync, collecting, distributing',
    );
    expect(field(dissection, 'lacp.partner.port')!.value).toBe('32768.3');
    const alone = dissect(FRAMES['LACP without partner']!);
    expect(field(alone, 'lacp.partner.system')!.value).toBe('none yet');
    expect(field(alone, 'lacp.actor.state')!.value).toBe('active, aggregatable, defaulted');
  });
});

/** Where UDP starts in an untagged Ethernet frame: after 14 bytes of Ethernet and 20 of IPv4. */
const UDP_START = 34;
const RIP_START = UDP_START + 8;
const ENTRY = 20;

/** The UDP segment with the pseudo-header the checksum covers: addresses, protocol, length. */
function pseudoAndUdp(bytes: Uint8Array) {
  const udpLength = (bytes[UDP_START + 4]! << 8) | bytes[UDP_START + 5]!;
  return [
    ...bytes.slice(26, 34),
    0,
    17,
    udpLength >> 8,
    udpLength & 0xff,
    ...bytes.slice(UDP_START, UDP_START + udpLength),
  ];
}

describe('dissect a RIP message', () => {
  it('stacks UDP at layer 4 and RIP at layer 7 over IPv4', () => {
    const dissection = dissect(ripV2);
    expect(dissection.layers.map((layer) => [layer.name, layer.osi])).toEqual([
      ['Ethernet II', 2],
      ['IPv4', 3],
      ['UDP', 4],
      ['RIPv2', 7],
    ]);
    expect(dissection.layers.at(-1)!.summary).toBe('Response, 3 routes');
    expect(field(dissection, 'ipv4.protocol')!.value).toBe('17 (UDP)');
    expect(bytesOf(dissection, 'ipv4.protocol')).toEqual([17]);
  });

  it('lays out a RIPv2 response: ports 520, a 72-byte datagram, and 20 bytes a route', () => {
    const { bytes } = dissect(ripV2);
    expect([...bytes.slice(UDP_START, UDP_START + 6)]).toEqual([0x02, 0x08, 0x02, 0x08, 0, 72]);
    expect([...bytes.slice(16, 18)]).toEqual([0, 20 + 72]);
    expect([...bytes.slice(RIP_START, RIP_START + 4)]).toEqual([2, 2, 0, 0]);
    const route = (n: number) => [
      ...bytes.slice(RIP_START + 4 + n * ENTRY, RIP_START + 4 + (n + 1) * ENTRY),
    ];
    expect(route(0)).toEqual([
      ...[0, 2, 0, 0],
      ...[192, 168, 1, 0],
      ...[255, 255, 255, 0],
      ...[0, 0, 0, 0],
      ...[0, 0, 0, 1],
    ]);
    expect(route(1).slice(8, 12)).toEqual([255, 255, 255, 252]);
    expect(route(2).slice(16)).toEqual([0, 0, 0, 16]);
    expect(bytes.length).toBe(14 + 20 + 72 + 4);
  });

  it('writes a UDP checksum over the IPv4 pseudo-header', () => {
    for (const frame of [ripV2, ripV1, ripV2Request]) {
      const { bytes } = dissect(frame);
      expect(internetChecksum(pseudoAndUdp(bytes))).toBe(0);
    }
    // Worked by hand for the request from 10.0.12.1 to 224.0.0.9.
    const request = dissect(ripV2Request);
    expect(bytesOf(request, 'udp.checksum')).toEqual([0x04, 0x82]);
    expect(field(request, 'udp.checksum')!.value).toBe('0x0482');
  });

  it('names the ports and explains the fields of each route', () => {
    const dissection = dissect(ripV2);
    expect(field(dissection, 'udp.srcPort')!.value).toBe('520 (RIP)');
    expect(field(dissection, 'udp.dstPort')!.explain).toMatch(/RIP on 520/);
    expect(field(dissection, 'udp.length')!.value).toBe('72 bytes');
    expect(field(dissection, 'rip.command')!.value).toBe('2 (response)');
    expect(field(dissection, 'rip.1.address')!.label).toBe('Route 1 network');
    expect(field(dissection, 'rip.1.mask')!.value).toBe('255.255.255.0 (/24)');
    expect(field(dissection, 'rip.2.metric')!.value).toBe('2 hops');
    expect(field(dissection, 'rip.3.metric')!.value).toBe('16 (unreachable)');
    expect(field(dissection, 'rip.3.metric')!.explain).toMatch(/unreachable/);
    expect(field(dissection, 'ipv4.dst')!.explain).toMatch(/RIPv2/);
  });

  it('explains the multicast MAC of RIPv2’s group', () => {
    const explain = field(dissect(ripV2), 'ethernet.dst')!.explain;
    expect(explain).toMatch(/224\.0\.0\.9/);
    const other = { ...ripV2, dst: multicastMac('224.0.0.18' as Ipv4Address) };
    expect(field(dissect(other), 'ethernet.dst')!.explain).toMatch(/multicast/);
    expect(field(dissect(other), 'ethernet.dst')!.explain).not.toMatch(/RIP/);
  });

  it('leaves the mask and next hop of a RIPv1 route empty', () => {
    const dissection = dissect(ripV1);
    expect(dissection.layers.at(-1)!.name).toBe('RIPv1');
    expect(bytesOf(dissection, 'rip.version')).toEqual([1]);
    expect(bytesOf(dissection, 'rip.1.family')).toEqual([0, 2]);
    expect(bytesOf(dissection, 'rip.1.mask')).toEqual([0, 0, 0, 0]);
    expect(bytesOf(dissection, 'rip.1.nextHop')).toEqual([0, 0, 0, 0]);
    expect(field(dissection, 'rip.1.mask')!.value).toBe('0.0.0.0 (none)');
    expect(field(dissection, 'rip.1.mask')!.explain).toMatch(/no room for a mask/);
    expect(field(dissection, 'ipv4.dst')!.value).toBe('255.255.255.255');
  });

  it('reads a request as one entry of family 0 and metric 16', () => {
    const dissection = dissect(ripV2Request);
    const { bytes } = dissection;
    expect(dissection.layers.at(-1)!.summary).toBe('Request for the whole table');
    expect([...bytes.slice(UDP_START + 4, UDP_START + 6)]).toEqual([0, 8 + 4 + ENTRY]);
    expect([...bytes.slice(RIP_START, RIP_START + 4 + ENTRY)]).toEqual([
      ...[1, 2, 0, 0],
      ...new Array<number>(16).fill(0),
      ...[0, 0, 0, 16],
    ]);
    expect(field(dissection, 'rip.command')!.value).toBe('1 (request)');
    expect(field(dissection, 'rip.1.family')!.value).toBe('0 (whole table)');
  });
});

/** Where OSPF starts in an untagged Ethernet frame: after 14 bytes of Ethernet and 20 of IPv4. */
const OSPF_START = 34;

/** The OSPF packet's bytes, by the length its header gives. */
function ospfBytesOf({ bytes }: Dissection) {
  const length = (bytes[OSPF_START + 2]! << 8) | bytes[OSPF_START + 3]!;
  return [...bytes.slice(OSPF_START, OSPF_START + length)];
}

/** The common header: version 2, the type, the length, router ID and area, then no auth. */
const header = (type: number, length: number, routerId: number[]) => [
  2,
  type,
  length >> 8,
  length & 0xff,
  ...routerId,
  ...[0, 0, 0, 0],
];
const NO_AUTH = new Array<number>(10).fill(0);

/** True when the Fletcher checksum (ISO 8473) of an LSA, all but its age, comes out to zero. */
function fletcherValid(lsa: readonly number[]) {
  let c0 = 0;
  let c1 = 0;
  for (const byte of lsa.slice(2)) {
    c0 = (c0 + byte) % 255;
    c1 = (c1 + c0) % 255;
  }
  return c0 === 0 && c1 === 0;
}

describe('dissect an OSPF packet', () => {
  const hello = dissect(FRAMES['OSPF hello']!);

  it('stacks OSPFv2 at layer 3 over IPv4 protocol 89', () => {
    expect(hello.layers.map((layer) => [layer.name, layer.osi])).toEqual([
      ['Ethernet II', 2],
      ['IPv4', 3],
      ['OSPFv2', 3],
    ]);
    expect(field(hello, 'ipv4.protocol')!.value).toBe('89 (OSPF)');
    expect(bytesOf(hello, 'ipv4.protocol')).toEqual([89]);
    expect(hello.layers.at(-1)!.summary).toBe('Hello from 1.1.1.1');
  });

  it('writes a checksum over the whole OSPF packet', () => {
    for (const name of ['OSPF hello', 'OSPF LS request', 'OSPF LS update', 'OSPF LS ack']) {
      const ospf = ospfBytesOf(dissect(FRAMES[name]!));
      expect(ospf.slice(12, 14)).not.toEqual([0, 0]);
      expect(internetChecksum(ospf)).toBe(0);
    }
  });

  it('lays out a hello: mask, intervals, options, priority, DR, BDR and each neighbour', () => {
    const ospf = ospfBytesOf(hello);
    expect(ospf.slice(0, 12)).toEqual(header(1, 52, [1, 1, 1, 1]));
    expect(ospf.slice(14, 24)).toEqual(NO_AUTH);
    expect(ospf.slice(24)).toEqual([
      ...[255, 255, 255, 0],
      ...[0, 10],
      0x02,
      1,
      ...[0, 0, 0, 40],
      ...[10, 0, 12, 1],
      ...[10, 0, 12, 2],
      ...[2, 2, 2, 2],
      ...[3, 3, 3, 3],
    ]);
    expect(field(hello, 'ospf.type')!.value).toBe('1 (Hello)');
    expect(field(hello, 'ospf.area')!.value).toBe('0.0.0.0 (area 0)');
    expect(field(hello, 'ospf.mask')!.value).toBe('255.255.255.0 (/24)');
    expect(field(hello, 'ospf.deadInterval')!.value).toBe('40 s');
    expect(field(hello, 'ospf.neighbor.2')!.value).toBe('3.3.3.3');
    expect(field(hello, 'ospf.dr')!.explain).toMatch(/DR/);
  });

  it('lays out a DBD: MTU, flags, sequence and each LSA header', () => {
    const dbd = dissect(FRAMES['OSPF DBD']!);
    // A flag byte and HDLC's 4-byte header, then 20 bytes of IPv4.
    const ospf = [...dbd.bytes.slice(25, 25 + 72)];
    expect(ospf.slice(0, 12)).toEqual(header(2, 72, [2, 2, 2, 2]));
    expect(internetChecksum(ospf)).toBe(0);
    expect(ospf.slice(24, 32)).toEqual([0x05, 0xdc, 0x02, 0x03, 0, 0, 0x10, 0x92]);
    expect(ospf.slice(32, 52)).toEqual([
      ...[0, 1, 0x02, 1],
      ...[1, 1, 1, 1],
      ...[1, 1, 1, 1],
      ...[0x80, 0, 0, 1],
      ...[0, 0, 0, 0],
    ]);
    expect(ospf.slice(52, 56)).toEqual([0x0e, 0x10, 0x02, 2]);
    expect(field(dbd, 'ospf.flags')!.value).toBe('0x03 (More, Master)');
    expect(field(dbd, 'ospf.lsa.1')!.value).toBe(
      'Router LSA 1.1.1.1 from 1.1.1.1, seq 0x80000001, age 1 s',
    );
    expect(field(dbd, 'ospf.lsa.2')!.explain).toMatch(/MaxAge/);
  });

  it('lays out a request as type, link state ID and advertising router', () => {
    const lsr = dissect(FRAMES['OSPF LS request']!);
    const ospf = ospfBytesOf(lsr);
    expect(ospf.slice(0, 12)).toEqual(header(3, 48, [1, 1, 1, 1]));
    expect(ospf.slice(24)).toEqual([
      ...[0, 0, 0, 1, 2, 2, 2, 2, 2, 2, 2, 2],
      ...[0, 0, 0, 2, 10, 0, 12, 2, 2, 2, 2, 2],
    ]);
    expect(field(lsr, 'ospf.request.2')!.value).toBe('Network LSA 10.0.12.2 from 2.2.2.2');
  });

  it('lays out an update with a router LSA and a network LSA, each with its checksum', () => {
    const lsu = dissect(FRAMES['OSPF LS update']!);
    const ospf = ospfBytesOf(lsu);
    expect(ospf.slice(0, 12)).toEqual(header(4, 120, [1, 1, 1, 1]));
    expect(ospf.slice(24, 28)).toEqual([0, 0, 0, 2]);
    const router = ospf.slice(28, 88);
    const network = ospf.slice(88, 120);

    expect(router.slice(0, 16)).toEqual([0, 1, 0x02, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0x80, 0, 0, 1]);
    expect(router.slice(18, 20)).toEqual([0, 60]);
    expect(router.slice(20)).toEqual([
      ...[0, 0, 0, 3],
      ...[10, 0, 12, 1, 10, 0, 12, 1, 2, 0, 0, 1],
      ...[3, 3, 3, 3, 10, 0, 13, 1, 1, 0, 0, 64],
      ...[10, 0, 13, 0, 255, 255, 255, 252, 3, 0, 0, 64],
    ]);
    expect(network.slice(0, 16)).toEqual([
      ...[0x0e, 0x10, 0x02, 2],
      ...[10, 0, 12, 1],
      ...[1, 1, 1, 1],
      ...[0x80, 0, 0, 2],
    ]);
    expect(network.slice(18)).toEqual([0, 32, 255, 255, 255, 0, 1, 1, 1, 1, 2, 2, 2, 2]);
    for (const lsa of [router, network]) {
      expect(lsa.slice(16, 18)).not.toEqual([0, 0]);
      expect(fletcherValid(lsa)).toBe(true);
    }
    expect(internetChecksum(ospf)).toBe(0);

    const checksum = (lsa: number[]) =>
      `0x${((lsa[16]! << 8) | lsa[17]!).toString(16).toUpperCase().padStart(4, '0')}`;
    expect(field(lsu, 'ospf.lsa.1.header')!.value).toBe(
      `Router LSA 1.1.1.1 from 1.1.1.1, seq 0x80000001, age 1 s, checksum ${checksum(router)}, 60 bytes`,
    );
    expect(field(lsu, 'ospf.lsa.1.links')!.value).toBe('3 links');
    expect(field(lsu, 'ospf.lsa.1.link.1')!.value).toBe(
      'Transit network with DR 10.0.12.1, via 10.0.12.1, cost 1',
    );
    expect(field(lsu, 'ospf.lsa.1.link.2')!.value).toBe(
      'Point-to-point to 3.3.3.3 via 10.0.13.1, cost 64',
    );
    expect(field(lsu, 'ospf.lsa.1.link.3')!.value).toBe('Stub 10.0.13.0/30, cost 64');
    expect(field(lsu, 'ospf.lsa.2.mask')!.value).toBe('255.255.255.0 (/24)');
    expect(field(lsu, 'ospf.lsa.2.router.2')!.value).toBe('2.2.2.2');
    expect(field(lsu, 'ospf.lsa.2.header')!.explain).toMatch(/MaxAge/);
    expect(lsu.layers.at(-1)!.summary).toBe('Link state update, 2 LSAs');
  });

  it('lays out an ack as the headers of the LSAs it acknowledges', () => {
    const ack = dissect(FRAMES['OSPF LS ack']!);
    const ospf = ospfBytesOf(ack);
    expect(ospf.slice(0, 12)).toEqual(header(5, 44, [2, 2, 2, 2]));
    expect(ospf.slice(24, 40)).toEqual([0, 1, 0x02, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0x80, 0, 0, 1]);
    expect(field(ack, 'ospf.type')!.value).toBe('5 (Link State Acknowledgment)');
  });

  it('names the OSPF groups in the MAC and IPv4 destinations', () => {
    expect(field(hello, 'ethernet.dst')!.explain).toMatch(/224\.0\.0\.5, all OSPF routers/);
    expect(field(hello, 'ipv4.dst')!.explain).toMatch(/every OSPF router/);
    const update = dissect(FRAMES['OSPF LS update']!);
    expect(field(update, 'ethernet.dst')!.value).toBe('01:00:5e:00:00:06');
    expect(field(update, 'ethernet.dst')!.explain).toMatch(/DR and BDR only/);
    expect(field(update, 'ipv4.dst')!.explain).toMatch(/only the DR and BDR/);
  });
});

/** Where EIGRP starts in an untagged Ethernet frame: after 14 bytes of Ethernet and 20 of IPv4. */
const EIGRP_START = 34;

/** The EIGRP packet's bytes, by the IPv4 total length: EIGRP's header has no length of its own. */
function eigrpBytesOf({ bytes }: Dissection, start = EIGRP_START) {
  const total = (bytes[start - 18]! << 8) | bytes[start - 17]!;
  return [...bytes.slice(start, start + total - 20)];
}

/** The header but its checksum: version 2, the opcode, flags, sequence, ack, virtual router 0 and AS 1. */
const eigrpHeader = (opcode: number, flags: number, sequence: number, ack: number) => [
  2,
  opcode,
  ...[0, 0, 0, flags],
  ...[0, 0, 0, sequence],
  ...[0, 0, 0, ack],
  ...[0, 0],
  ...[0, 1],
];
const withoutChecksum = (eigrp: readonly number[]) => [...eigrp.slice(0, 2), ...eigrp.slice(4, 20)];

describe('dissect an EIGRP packet', () => {
  const hello = dissect(FRAMES['EIGRP hello']!);
  const update = dissect(FRAMES['EIGRP update']!);

  it('stacks EIGRP at layer 3 over IPv4 protocol 88', () => {
    expect(hello.layers.map((layer) => [layer.name, layer.osi])).toEqual([
      ['Ethernet II', 2],
      ['IPv4', 3],
      ['EIGRP', 3],
    ]);
    expect(field(hello, 'ipv4.protocol')!.value).toBe('88 (EIGRP)');
    expect(bytesOf(hello, 'ipv4.protocol')).toEqual([88]);
    expect(field(hello, 'ipv4.ttl')!.value).toBe('2');
    expect(hello.layers.at(-1)!.summary).toBe('Hello, AS 1, hold 15 s');
  });

  it('writes a checksum over the whole EIGRP packet', () => {
    for (const name of ['EIGRP hello', 'EIGRP ack', 'EIGRP update', 'EIGRP init update']) {
      const eigrp = eigrpBytesOf(dissect(FRAMES[name]!));
      expect(eigrp.slice(2, 4)).not.toEqual([0, 0]);
      expect(internetChecksum(eigrp)).toBe(0);
    }
  });

  it('lays out a hello: the header, then the Parameters and Software Version TLVs', () => {
    const eigrp = eigrpBytesOf(hello);
    expect(withoutChecksum(eigrp)).toEqual(eigrpHeader(5, 0, 0, 0));
    expect(eigrp.slice(20)).toEqual([
      ...[0, 1, 0, 12],
      ...[1, 0, 1, 0, 0],
      0,
      ...[0, 15],
      ...[0, 4, 0, 8],
      ...[15, 1, 2, 0],
    ]);
    expect(field(hello, 'eigrp.opcode')!.value).toBe('5 (Hello)');
    expect(field(hello, 'eigrp.asn')!.value).toBe('AS 1');
    expect(field(hello, 'eigrp.kValues')!.value).toBe('K1 1, K2 0, K3 1, K4 0, K5 0');
    expect(field(hello, 'eigrp.holdTime')!.value).toBe('15 s');
    expect(field(hello, 'eigrp.release')!.value).toBe('IOS 15.1, EIGRP 2.0');
  });

  it('lays out an ack as a bare header carrying the sequence it acknowledges', () => {
    const ack = dissect(FRAMES['EIGRP ack']!);
    const eigrp = eigrpBytesOf(ack);
    expect(eigrp).toHaveLength(20);
    expect(withoutChecksum(eigrp)).toEqual(eigrpHeader(5, 0, 0, 5));
    expect(field(ack, 'eigrp.opcode')!.value).toBe('5 (Hello, used as an ack)');
    expect(field(ack, 'ipv4.dst')!.value).toBe('10.0.12.2');
    expect(ack.layers.at(-1)!.summary).toBe('Ack 5');
  });

  it('sets the INIT flag on the first update to a new neighbour', () => {
    const init = dissect(FRAMES['EIGRP init update']!);
    const eigrp = eigrpBytesOf(init);
    expect(withoutChecksum(eigrp)).toEqual(eigrpHeader(1, 1, 6, 0));
    expect(field(init, 'eigrp.flags')!.value).toBe('0x00000001 (INIT)');
    expect(init.layers.at(-1)!.summary).toBe('Update, 0 routes (init)');
  });

  it('lays out an internal and an external route, with delay and bandwidth scaled as IOS does', () => {
    const eigrp = eigrpBytesOf(update);
    expect(withoutChecksum(eigrp)).toEqual(eigrpHeader(1, 0, 6, 0));
    const internal = eigrp.slice(20, 48);
    const external = eigrp.slice(48);
    expect(internal).toEqual([
      ...[0x01, 0x02, 0, 28],
      ...[0, 0, 0, 0],
      // Delay 1 ten of µs, times 256.
      ...[0, 0, 0x01, 0x00],
      // 10^7 / 1000000 kbit/s = 10, times 256 = 2560.
      ...[0, 0, 0x0a, 0x00],
      ...[0, 0x05, 0xdc],
      ...[0, 255, 1, 0, 0],
      24,
      ...[192, 168, 1],
    ]);
    expect(external).toEqual([
      ...[0x01, 0x03, 0, 47],
      ...[0, 0, 0, 0],
      ...[1, 1, 1, 1],
      ...[0, 0, 0, 1],
      ...[0, 0, 0, 0],
      ...[0, 0, 0, 0],
      ...[0, 0],
      3,
      0,
      // Delay 2001 tens of µs, times 256 = 512256.
      ...[0, 0x07, 0xd1, 0x00],
      // 10^7 / 1544 kbit/s = 6476, times 256 = 1657856.
      ...[0, 0x19, 0x4c, 0x00],
      ...[0, 0x05, 0xdc],
      ...[1, 255, 1, 0, 0],
      16,
      ...[172, 16],
    ]);
    expect(field(update, 'eigrp.route.1.tlv')!.value).toBe('0x0102 (IPv4 internal), 28 bytes');
    expect(field(update, 'eigrp.route.1.delay')!.value).toBe('256 (1 ten of µs = 10 µs)');
    expect(field(update, 'eigrp.route.1.bandwidth')!.value).toBe('2560 (1000000 kbit/s)');
    expect(field(update, 'eigrp.route.1.destination')!.value).toBe('192.168.1.0/24');
    expect(field(update, 'eigrp.route.2.tlv')!.value).toBe('0x0103 (IPv4 external), 47 bytes');
    expect(field(update, 'eigrp.route.2.originRouter')!.value).toBe('1.1.1.1');
    expect(field(update, 'eigrp.route.2.protocol')!.value).toBe('3 (static)');
    expect(field(update, 'eigrp.route.2.delay')!.value).toBe('512256 (2001 tens of µs = 20010 µs)');
    expect(field(update, 'eigrp.route.2.bandwidth')!.value).toBe('1657856 (1544 kbit/s)');
    expect(update.layers.at(-1)!.summary).toBe('Update, 2 routes');
  });

  it('marks an unreachable route with a delay of all ones, on a serial link too', () => {
    const query = dissect(FRAMES['HDLC EIGRP query']!);
    // A flag byte and HDLC's 4-byte header, then 20 bytes of IPv4.
    const eigrp = eigrpBytesOf(query, 25);
    expect(internetChecksum(eigrp)).toBe(0);
    expect(withoutChecksum(eigrp)).toEqual(eigrpHeader(3, 0, 7, 0));
    expect(bytesOf(query, 'eigrp.route.1.delay')).toEqual([0xff, 0xff, 0xff, 0xff]);
    expect(field(query, 'eigrp.route.1.delay')!.value).toBe('0xFFFFFFFF (unreachable)');
    expect(query.layers.at(-1)!.summary).toBe('Query, 1 route');
  });

  it('sends one zero byte for the destination of a default route', () => {
    const [route] = eigrpUpdate.routes;
    const defaultRoute = {
      ...route!,
      prefix: { address: ip('0.0.0.0'), prefixLength: 0 as PrefixLength },
    };
    const reply = dissect(eigrpFrame({ ...eigrpUpdate, opcode: 'reply', routes: [defaultRoute] }));
    const eigrp = eigrpBytesOf(reply);
    expect(eigrp.slice(20, 24)).toEqual([0x01, 0x02, 0, 26]);
    expect(eigrp.slice(-2)).toEqual([0, 0]);
    expect(bytesOf(reply, 'eigrp.route.1.destination')).toEqual([0]);
  });

  it('names the EIGRP group in the MAC and IPv4 destinations', () => {
    expect(field(hello, 'ethernet.dst')!.value).toBe('01:00:5e:00:00:0a');
    expect(field(hello, 'ethernet.dst')!.explain).toMatch(/224\.0\.0\.10, all EIGRP routers/);
    expect(field(hello, 'ipv4.dst')!.explain).toMatch(/every EIGRP router/);
  });
});

/** Where TCP starts in an untagged Ethernet frame. */
const TCP_START = 34;

/** The TCP segment with the pseudo-header its checksum covers, read back from the frame. */
function pseudoAndTcp(bytes: Uint8Array) {
  const total = (bytes[16]! << 8) | bytes[17]!;
  const tcpLength = total - 20;
  return [
    ...bytes.slice(26, 34),
    0,
    6,
    tcpLength >> 8,
    tcpLength & 0xff,
    ...bytes.slice(TCP_START, TCP_START + tcpLength),
  ];
}

const text = (bytes: readonly number[]) => new TextDecoder().decode(Uint8Array.from(bytes));

describe('dissect a TCP segment', () => {
  it('stacks a bare SYN as TCP at layer 4, with a 20-byte header and no data', () => {
    const dissection = dissect(FRAMES['TCP SYN']!);
    expect(dissection.layers.map((layer) => [layer.name, layer.osi])).toEqual([
      ['Ethernet II', 2],
      ['IPv4', 3],
      ['TCP', 4],
    ]);
    expect(dissection.layers.at(-1)!.summary).toBe('49152 → 80 (HTTP) [SYN]');
    expect(field(dissection, 'ipv4.protocol')!.value).toBe('6 (TCP)');
    expect(field(dissection, 'ipv4.length')!.value).toBe('40 bytes');
    expect(bytesOf(dissection, 'tcp.srcPort')).toEqual([0xc0, 0x00]);
    expect(field(dissection, 'tcp.dstPort')!.value).toBe('80 (HTTP)');
    // 4,000,000,000 is 0xEE6B2800, past the top of a signed 32-bit number.
    expect(bytesOf(dissection, 'tcp.seq')).toEqual([0xee, 0x6b, 0x28, 0x00]);
    expect(field(dissection, 'tcp.seq')!.value).toBe('4000000000');
    expect(bytesOf(dissection, 'tcp.offset')).toEqual([0x50]);
    expect(field(dissection, 'tcp.flags')!.value).toBe('0x02 (SYN)');
    expect(field(dissection, 'tcp.ack')!.explain).toMatch(/ACK flag is off/);
    expect(bytesOf(dissection, 'tcp.window')).toEqual([0xff, 0xff]);
    expect(bytesOf(dissection, 'tcp.urgent')).toEqual([0, 0]);
    expect(
      field(dissection, 'tcp.urgent')!.bytes![1] - field(dissection, 'tcp.srcPort')!.bytes![0],
    ).toBe(20);
  });

  it('names each flag a segment has set', () => {
    const flags = (frame: Frame) => field(dissect(frame), 'tcp.flags')!;
    expect(flags(webFrame(webSession[1]!)).value).toBe('0x12 (SYN, ACK)');
    expect(flags(webFrame(webSession[3]!)).value).toBe('0x18 (PSH, ACK)');
    expect(flags(webFrame(webSession[5]!)).value).toBe('0x11 (FIN, ACK)');
    expect(flags(FRAMES['TCP RST']!).value).toBe('0x14 (RST, ACK)');
    expect(flags(FRAMES['TCP RST']!).explain).toMatch(/^RST aborts/);
  });

  it('writes a TCP checksum that verifies over the pseudo-header, odd lengths included', () => {
    const oddBody = webFrame({ ...webSession[4]!, payload: { ...httpOk, body: 'Hi!' } });
    for (const frame of [...webSession.map(webFrame), FRAMES['TCP RST']!, oddBody]) {
      expect(internetChecksum(pseudoAndTcp(dissect(frame).bytes))).toBe(0);
    }
    expect(pseudoAndTcp(dissect(oddBody).bytes).length % 2).toBe(1);
  });
});

describe('dissect an HTTP message', () => {
  it('puts HTTP at layer 7 over TCP, with the message’s exact wire text as its bytes', () => {
    const dissection = dissect(FRAMES['HTTP GET']!);
    expect(dissection.layers.map((layer) => [layer.name, layer.osi]).slice(2)).toEqual([
      ['TCP', 4],
      ['HTTP', 7],
    ]);
    expect(dissection.layers.at(-1)!.summary).toBe('GET / (Host www.lab.local)');
    const http = dissection.layers.at(-1)!.fields.flatMap((f) => bytesOf(dissection, f.id));
    expect(text(http)).toBe(httpText(webSession[3]!.payload! as HttpMessage));
    expect(field(dissection, 'ipv4.length')!.value).toBe(`${20 + 20 + 58} bytes`);
    expect(dissection.layers.at(-1)!.fields.map((f) => [f.label, f.value])).toEqual([
      ['Request line', 'GET / HTTP/1.1'],
      ['Host', 'www.lab.local'],
      ['Connection', 'close'],
      ['End of headers', 'Blank line (CR LF)'],
    ]);
    expect(text(bytesOf(dissection, 'http.header.host'))).toBe('Host: www.lab.local\r\n');
  });

  it('shows a response’s status, headers and body, and counts the body in bytes', () => {
    const dissection = dissect(FRAMES['HTTP response']!);
    expect(dissection.layers.at(-1)!.summary).toBe('200 OK, text/html, 59 bytes');
    expect(field(dissection, 'http.start')!.value).toBe('HTTP/1.1 200 OK');
    expect(field(dissection, 'http.header.content-type')!.value).toBe('text/html');
    expect(field(dissection, 'http.header.content-length')!.value).toBe('59');
    expect(bytesOf(dissection, 'http.body')).toHaveLength(59);
    expect(field(dissection, 'http.body')!.value).toMatch(/^59 bytes: <html><body>/);
    expect(text(bytesOf(dissection, 'http.body'))).toBe(httpOk.body);
  });
});

describe('dissect a DNS message', () => {
  it('stacks DNS at layer 7 over UDP from port 53', () => {
    const dissection = dissect(FRAMES['DNS answer']!);
    expect(dissection.layers.map((layer) => [layer.name, layer.osi]).slice(2)).toEqual([
      ['UDP', 4],
      ['DNS', 7],
    ]);
    expect(dissection.layers.at(-1)!.summary).toBe('Response www.lab.local A 192.168.2.10');
    expect(field(dissection, 'udp.srcPort')!.value).toBe('53 (DNS)');
    // A 12-byte header, the 15-byte name with type and class, and a 16-byte answer.
    expect(field(dissection, 'udp.length')!.value).toBe(`${8 + 12 + 19 + 16} bytes`);
  });

  it('lays out the header flags and counts of a query, an answer and a missing name', () => {
    const query = dissect(FRAMES['DNS query']!);
    expect(bytesOf(query, 'dns.id')).toEqual([0x1a, 0x2b]);
    expect(bytesOf(query, 'dns.flags')).toEqual([0x01, 0x00]);
    expect(field(query, 'dns.flags')!.value).toBe('0x0100 (standard query, recursion desired)');
    expect(
      ['qdcount', 'ancount', 'nscount', 'arcount'].map((c) => bytesOf(query, `dns.${c}`)),
    ).toEqual([
      [0, 1],
      [0, 0],
      [0, 0],
      [0, 0],
    ]);
    const answer = dissect(FRAMES['DNS answer']!);
    expect(bytesOf(answer, 'dns.flags')).toEqual([0x85, 0x80]);
    expect(bytesOf(answer, 'dns.ancount')).toEqual([0, 1]);
    const missing = dissect(FRAMES['DNS no such name']!);
    expect(bytesOf(missing, 'dns.flags')).toEqual([0x85, 0x83]);
    expect(field(missing, 'dns.flags')!.value).toMatch(/no such name\)$/);
    expect(bytesOf(missing, 'dns.ancount')).toEqual([0, 0]);
  });

  it('writes the question’s name as labels, and the answer’s as a pointer back to it', () => {
    const dissection = dissect(FRAMES['DNS answer']!);
    const name = [3, ...'www', 3, ...'lab', 5, ...'local', 0].map((c) =>
      typeof c === 'number' ? c : c.charCodeAt(0),
    );
    expect(bytesOf(dissection, 'dns.name')).toEqual(name);
    expect(field(dissection, 'dns.name')!.explain).toMatch(/3 www 3 lab 5 local 0\.$/);
    expect(bytesOf(dissection, 'dns.type')).toEqual([0, 1]);
    expect(bytesOf(dissection, 'dns.class')).toEqual([0, 1]);
    expect(bytesOf(dissection, 'dns.1.name')).toEqual([0xc0, 0x0c]);
    // The pointer's 12 counts from the start of the DNS message, where the name begins.
    const dnsStart = field(dissection, 'dns.id')!.bytes![0];
    expect(field(dissection, 'dns.name')!.bytes![0]).toBe(dnsStart + 12);
    expect(bytesOf(dissection, 'dns.1.type')).toEqual([0, 1]);
    expect(field(dissection, 'dns.1.ttl')!.value).toBe('86400 s (1 day)');
    expect(bytesOf(dissection, 'dns.1.ttl')).toEqual([0, 1, 0x51, 0x80]);
    expect(bytesOf(dissection, 'dns.1.length')).toEqual([0, 4]);
    expect(bytesOf(dissection, 'dns.1.address')).toEqual([192, 168, 2, 10]);
  });

  it('writes a UDP checksum that verifies over the pseudo-header', () => {
    for (const name of ['DNS query', 'DNS answer', 'DNS no such name']) {
      expect(internetChecksum(pseudoAndUdp(dissect(FRAMES[name]!).bytes))).toBe(0);
    }
  });
});

describe('an ICMP error about a TCP segment', () => {
  it('reads the quoted ports and sequence number', () => {
    const syn = webPacket(webSession[0]!);
    const frame: Frame = {
      kind: 'ethernet',
      dst: mac(1),
      src: mac(2),
      payload: {
        kind: 'ipv4',
        src: ip('192.168.1.1'),
        dst: syn.src,
        ttl: 255,
        id: 9,
        payload: { kind: 'icmp', type: 'time-exceeded', original: { ...syn, ttl: 1 } },
      },
    };
    expect(field(dissect(frame), 'quoted.start')!.value).toBe('TCP 49152 → 80, seq 4000000000');
  });
});

describe('an IPv6 packet', () => {
  /** The IPv6 header and what follows it, without Ethernet's header, padding and frame check. */
  const ipv6Of = (dissection: Dissection) => {
    const start = field(dissection, 'ipv6.version')!.bytes![0];
    const end = field(dissection, 'ethernet.padding')?.bytes![0] ?? dissection.bytes.length - 4;
    return [...dissection.bytes.slice(start, end)];
  };
  /** An ICMPv6 message checks out when its sum with the pseudo-header comes to zero. */
  const checksumOk = (packet: number[]) => {
    const message = packet.slice(40);
    const pseudo = [...packet.slice(8, 40), 0, 0, message.length >> 8, message.length & 0xff];
    return internetChecksum([...pseudo, 0, 0, 0, 58, ...message]) === 0;
  };

  it('lays an echo request out byte for byte, with a checksum worked out by hand', () => {
    const dissection = dissect(FRAMES['ICMPv6 echo']!);
    expect(dissection.layers.map((layer) => layer.name)).toEqual(['Ethernet II', 'IPv6', 'ICMPv6']);
    expect(bytesOf(dissection, 'ethernet.type')).toEqual([0x86, 0xdd]);
    expect(field(dissection, 'ethernet.type')!.value).toBe('0x86DD (IPv6)');
    // The pseudo-header's words sum to 0x2DCA + 0x2DCB (the addresses) + 8 (the length) + 0x3A
    // (next header), and the message's to 0x8002: 0xDBD9 in all, whose complement is 0x2426.
    expect(ipv6Of(dissection)).toEqual([
      ...[0x60, 0, 0, 0, 0, 8, 58, 128],
      ...[0x20, 0x01, 0x0d, 0xb8, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x10],
      ...[0x20, 0x01, 0x0d, 0xb8, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x10],
      ...[128, 0, 0x24, 0x26, 0, 1, 0, 1],
    ]);
    expect(field(dissection, 'icmpv6.checksum')!.value).toBe('0x2426');
    expect(field(dissection, 'ipv6.length')!.value).toBe('8 bytes');
    expect(field(dissection, 'ipv6.next')!.value).toBe('58 (ICMPv6)');
    expect(field(dissection, 'ipv6.hopLimit')!.value).toBe('128');
    expect(field(dissection, 'icmpv6.type')!.value).toBe('128 (echo request)');
    expect(field(dissection, 'icmpv6.seq')!.value).toBe('1');
    expect(dissection.layers[1]!.summary).toBe('2001:db8:1::10 → 2001:db8:2::10, hop limit 128');
  });

  it('lays a neighbor solicitation out with its target and source MAC option', () => {
    const dissection = dissect(FRAMES['neighbor solicitation']!);
    const packet = ipv6Of(dissection);
    expect(packet.slice(40)).toEqual([
      ...[135, 0, 0x51, 0xe0, 0, 0, 0, 0],
      ...[0x20, 0x01, 0x0d, 0xb8, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1],
      ...[1, 1, 0x00, 0xd0, 0x97, 0x12, 0x34, 0x56],
    ]);
    expect(checksumOk(packet)).toBe(true);
    expect(bytesOf(dissection, 'ethernet.dst')).toEqual([0x33, 0x33, 0xff, 0, 0, 1]);
    expect(field(dissection, 'ethernet.dst')!.explain).toMatch(/solicited-node/);
    expect(field(dissection, 'ipv6.dst')!.value).toBe('ff02::1:ff00:1');
    expect(field(dissection, 'ipv6.dst')!.explain).toMatch(/solicited-node/);
    expect(field(dissection, 'ipv6.hopLimit')!.explain).toMatch(/never crossed a router/);
    expect(field(dissection, 'icmpv6.option.1')!.value).toBe(PC1_MAC);
    expect(dissection.layers.map((layer) => layer.summary).slice(1)).toEqual([
      '2001:db8:1::10 → ff02::1:ff00:1, hop limit 255',
      'Neighbor solicitation for 2001:db8:1::1',
    ]);
  });

  it('calls a solicitation from the unspecified address a duplicate address check', () => {
    const dissection = dissect(FRAMES['duplicate address check']!);
    expect(field(dissection, 'ipv6.src')!.explain).toMatch(/no address yet/);
    expect(field(dissection, 'icmpv6.target')!.explain).toMatch(/duplicate address detection/);
    expect(field(dissection, 'icmpv6.option.1')).toBeUndefined();
    expect(checksumOk(ipv6Of(dissection))).toBe(true);
  });

  it('lays a neighbor advertisement out with its flags and the MAC it answers with', () => {
    const dissection = dissect(FRAMES['neighbor advertisement']!);
    expect(bytesOf(dissection, 'icmpv6.flags')).toEqual([0xe0, 0, 0, 0]);
    expect(field(dissection, 'icmpv6.flags')!.value).toBe('0xE0 (Router, Solicited, Override)');
    expect(bytesOf(dissection, 'icmpv6.option.2')).toEqual([2, 1, 0x00, 0xd0, 0x58, 0xaa, 0xbb, 1]);
    expect(dissection.layers.at(-1)!.summary).toBe(
      `Neighbor advertisement: 2001:db8:1::1 is at ${R1_MAC}`,
    );
    expect(checksumOk(ipv6Of(dissection))).toBe(true);
  });

  it('lays a router advertisement out with its MTU and prefix options', () => {
    const dissection = dissect(FRAMES['router advertisement']!);
    const packet = ipv6Of(dissection);
    expect(packet.length).toBe(104);
    expect(packet.slice(40, 44)).toEqual([134, 0, 0xdb, 0x6d]);
    expect(checksumOk(packet)).toBe(true);
    expect(packet.slice(44, 56)).toEqual([64, 0, 0x07, 0x08, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(bytesOf(dissection, 'icmpv6.option.5')).toEqual([5, 1, 0, 0, 0, 0, 0x05, 0xdc]);
    expect(packet.slice(72)).toEqual([
      ...[3, 4, 64, 0xc0],
      ...[0, 0x27, 0x8d, 0, 0, 0x09, 0x3a, 0x80, 0, 0, 0, 0],
      ...[0x20, 0x01, 0x0d, 0xb8, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    ]);
    expect(field(dissection, 'icmpv6.prefix.0.prefix')!.value).toBe('2001:db8:1::/64');
    expect(field(dissection, 'icmpv6.prefix.0.flags')!.value).toBe('0xC0 (on-link, autonomous)');
    expect(field(dissection, 'icmpv6.prefix.0.valid')!.value).toBe('2592000 s (30 days)');
    expect(field(dissection, 'icmpv6.routerLifetime')!.value).toBe('1800 s (30 minutes)');
    expect(field(dissection, 'icmpv6.flags')!.value).toBe('0x00 (none)');
    expect(field(dissection, 'ethernet.dst')!.explain).toMatch(/all nodes/);
    expect(field(dissection, 'ipv6.src')!.explain).toMatch(/link-local/);
    expect(dissection.layers.at(-1)!.summary).toBe('Router advertisement, prefix 2001:db8:1::/64');
  });

  it('sends a router solicitation to the all-routers group', () => {
    const dissection = dissect(FRAMES['router solicitation']!);
    expect(bytesOf(dissection, 'ethernet.dst')).toEqual([0x33, 0x33, 0, 0, 0, 2]);
    expect(field(dissection, 'ethernet.dst')!.explain).toMatch(/all routers/);
    expect(field(dissection, 'ipv6.dst')!.explain).toMatch(/only the IPv6 routers/);
    expect(checksumOk(ipv6Of(dissection))).toBe(true);
  });

  it('quotes the whole packet an error is about, while it fits in 1280 bytes', () => {
    const dissection = dissect(FRAMES['ICMPv6 time exceeded']!);
    expect(dissection.layers.map((layer) => layer.name)).toEqual([
      'Ethernet II',
      'IPv6',
      'ICMPv6',
      'Packet it is about',
    ]);
    const packet = ipv6Of(dissection);
    expect(checksumOk(packet)).toBe(true);
    expect(field(dissection, 'ipv6.length')!.value).toBe('56 bytes');
    expect(field(dissection, 'quoted.header')!.value).toBe(
      '2001:db8:1::10 → 2001:db8:2::10, hop limit 1',
    );
    const echo = ipv6Of(dissect(FRAMES['ICMPv6 echo']!));
    expect(packet.slice(48)).toEqual([...echo.slice(0, 7), 1, ...echo.slice(8)]);
    expect(field(dissection, 'quoted.payload')!.value).toBe('ICMPv6 echo request, id 1, seq 1');

    const unreachable = dissect(FRAMES['ICMPv6 unreachable']!);
    expect(field(unreachable, 'icmpv6.code')!.value).toBe('0 (no route)');
    expect(unreachable.layers[2]!.summary).toBe('Destination unreachable (no route)');
  });

  it('cuts a quoted packet off at the minimum MTU', () => {
    const nested = (depth: number): Ipv6Packet =>
      depth === 0
        ? echoRequest6
        : {
            ...hopLimitExceeded,
            payload: { kind: 'icmpv6', type: 'time-exceeded', original: nested(depth - 1) },
          };
    const dissection = dissect({ kind: 'hdlc', payload: nested(40) });
    expect(field(dissection, 'ipv6.length')!.value).toBe('1240 bytes');
  });

  it('frames IPv6 on a serial link in Cisco HDLC', () => {
    const dissection = dissect(FRAMES['HDLC ICMPv6 echo']!);
    expect(dissection.layers.map((layer) => layer.name)).toEqual(['Cisco HDLC', 'IPv6', 'ICMPv6']);
    expect(dissection.layers[0]!.summary).toBe('Serial link, IPv6 inside');
    expect(field(dissection, 'hdlc.protocol')!.value).toBe('0x86DD (IPv6)');
    expect(bytesOf(dissection, 'hdlc.protocol')).toEqual([0x86, 0xdd]);
    expect(dissection.bytes.length).toBe(1 + 4 + 48 + 2 + 1);
  });
});
