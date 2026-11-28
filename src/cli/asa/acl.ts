import {
  ipv4ToUint32,
  Ipv4Address,
  SubnetMask,
  uint32ToIpv4,
  type AclAddress,
  type AclIcmpType,
  type AclPort,
  type AclProtocol,
  type ExtendedAclEntry,
  type PrefixLength,
} from '../../model';

type Rule = Extract<ExtendedAclEntry, { kind: 'rule' }>;

/** The service names an ASA takes for a port and prints in place of the number. */
const PORT_NAMES: Readonly<Record<string, number>> = {
  'ftp-data': 20,
  ftp: 21,
  ssh: 22,
  telnet: 23,
  smtp: 25,
  domain: 53,
  bootps: 67,
  bootpc: 68,
  tftp: 69,
  www: 80,
  pop3: 110,
  ntp: 123,
  snmp: 161,
  https: 443,
};

/** Names the ASA accepts but prints as another, as `http` prints as `www`. */
const PORT_ALIASES: Readonly<Record<string, number>> = { http: 80 };

const ICMP_TYPES: readonly AclIcmpType[] = ['echo', 'echo-reply', 'unreachable', 'time-exceeded'];
const PROTOCOLS: readonly AclProtocol[] = ['ip', 'icmp', 'tcp', 'udp'];

const ANY: AclAddress = {
  address: '0.0.0.0' as Ipv4Address,
  wildcard: '255.255.255.255' as Ipv4Address,
};
const HOST_WILDCARD = '0.0.0.0' as Ipv4Address;

const maskBits = (prefixLength: number) =>
  prefixLength === 0 ? 0 : (0xffffffff << (32 - prefixLength)) >>> 0;

/** A network and its mask, as an ASA writes them, as the wildcard the ACL engine matches by. */
export function addressOf(address: Ipv4Address, prefixLength: PrefixLength): AclAddress {
  return { address, wildcard: uint32ToIpv4(~maskBits(prefixLength) >>> 0) };
}

/** `any`, `host A.B.C.D` or `A.B.C.D M.M.M.M`, as an ASA prints an address. */
export function formatAddress({ address, wildcard }: AclAddress): string {
  if (wildcard === ANY.wildcard) return 'any';
  if (wildcard === HOST_WILDCARD) return `host ${address}`;
  return `${address} ${uint32ToIpv4(~ipv4ToUint32(wildcard) >>> 0)}`;
}

const portName = (port: number) =>
  Object.entries(PORT_NAMES).find(([, n]) => n === port)?.[0] ?? String(port);

function formatPort(match: AclPort | undefined): string[] {
  if (!match) return [];
  if (match.op === 'range') return ['range', portName(match.first), portName(match.last)];
  return [match.op, portName(match.port)];
}

/** An entry's text after `access-list NAME`, as `show running-config` prints it. */
export function formatEntry(entry: ExtendedAclEntry): string {
  if (entry.kind === 'remark') return `remark ${entry.text}`;
  return [
    'extended',
    entry.action,
    entry.protocol,
    formatAddress(entry.source),
    ...formatPort(entry.sourcePort),
    formatAddress(entry.destination),
    ...formatPort(entry.destinationPort),
    ...(entry.icmpType ? [entry.icmpType] : []),
  ].join(' ');
}

/** A parse that failed at a word, for the CLI's `^` marker, or one that ran out of words. */
export type AclParse = { ok: true; entry: ExtendedAclEntry } | { ok: false; at: number };

/**
 * The text after `access-list NAME`: `remark TEXT`, or `extended permit|deny PROTOCOL SOURCE
 * [PORT] DESTINATION [PORT | ICMP-TYPE]`. An address is `any`, `any4`, `host A.B.C.D` or
 * `A.B.C.D MASK`; a port `eq|neq|lt|gt P` or `range P Q`, by number or service name.
 */
export function parseEntry(words: readonly string[]): AclParse {
  let i = 0;
  const next = () => words[i++]?.toLowerCase();
  const fail = (): AclParse => ({ ok: false, at: Math.min(i - 1, words.length) });
  const first = next();
  if (first === 'remark') {
    const text = words.slice(1).join(' ');
    return text ? { ok: true, entry: { kind: 'remark', text } } : fail();
  }
  if (first !== 'extended') return fail();
  const action = next();
  if (action !== 'permit' && action !== 'deny') return fail();
  const protocol = next() as AclProtocol | undefined;
  if (!protocol || !PROTOCOLS.includes(protocol)) return fail();

  const address = (): AclAddress | undefined => {
    const word = next();
    if (word === 'any' || word === 'any4') return ANY;
    if (word === 'host') {
      const host = Ipv4Address.safeParse(next());
      return host.success ? { address: host.data, wildcard: HOST_WILDCARD } : undefined;
    }
    const network = Ipv4Address.safeParse(word);
    const mask = SubnetMask.safeParse(next());
    return network.success && mask.success ? addressOf(network.data, mask.data) : undefined;
  };
  const portNumber = (word: string | undefined) => {
    if (word === undefined) return undefined;
    const named = PORT_NAMES[word] ?? PORT_ALIASES[word];
    if (named !== undefined) return named;
    const n = /^\d+$/.test(word) ? Number(word) : NaN;
    return n >= 0 && n <= 65535 ? n : undefined;
  };
  const port = (): AclPort | undefined | false => {
    const op = words[i]?.toLowerCase();
    if (op !== 'eq' && op !== 'neq' && op !== 'lt' && op !== 'gt' && op !== 'range') {
      return undefined;
    }
    i++;
    const a = portNumber(next());
    if (a === undefined) return false;
    if (op !== 'range') return { op, port: a };
    const b = portNumber(next());
    return b === undefined || b < a ? false : { op, first: a, last: b };
  };

  const source = address();
  if (!source) return fail();
  const transport = protocol === 'tcp' || protocol === 'udp';
  const sourcePort = transport ? port() : undefined;
  if (sourcePort === false) return fail();
  const destination = address();
  if (!destination) return fail();
  const destinationPort = transport ? port() : undefined;
  if (destinationPort === false) return fail();
  let icmpType: AclIcmpType | undefined;
  if (protocol === 'icmp' && i < words.length) {
    icmpType = ICMP_TYPES.find((type) => type === words[i]?.toLowerCase());
    if (!icmpType) return { ok: false, at: i };
    i++;
  }
  if (i < words.length) return { ok: false, at: i };
  const rule: Rule = {
    kind: 'rule',
    action,
    protocol,
    source,
    destination,
    ...(sourcePort && { sourcePort }),
    ...(destinationPort && { destinationPort }),
    ...(icmpType && { icmpType }),
  };
  return { ok: true, entry: rule };
}
