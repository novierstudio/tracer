import {
  AclName,
  AsaNameif,
  AsaObjectName,
  Hostname,
  type InterfaceId,
  type Ipv4Address,
  type VlanId,
} from '../../model';
import { isAsaSwitchPort, isAsaVlanInterface, pixHash } from '../../model/asa';
import { GLOBAL_CONFIG, PRIV_EXEC, USER_EXEC, exitMode, type Mode } from '../modes';
import {
  choice,
  ipv4,
  keyword,
  line,
  mask,
  num,
  word,
  type MatchResult,
  type Param,
  type ParamType,
} from '../params';
import { defineCommand, type Command } from '../tree';
import { parseEntry } from './acl';
import { ASA_INVALID, type AsaContext } from './context';
import {
  asaRunningConfig,
  showAccessList,
  showConn,
  showDhcpdBinding,
  showInterfaceIpBrief,
  showNameif,
  showRoute,
  showXlate,
} from './show';

const command = defineCommand<AsaContext>();

const EXEC = ['user-exec', 'priv-exec'] as const;
const PRIV = ['priv-exec'] as const;
const GLOBAL = ['global-config'] as const;
const IF = ['interface-config'] as const;
const OBJECT = ['object-network-config'] as const;
const CMAP = ['class-map-config'] as const;
const PMAP = ['policy-map-config'] as const;
const PMAP_C = ['policy-map-class-config'] as const;
const CONFIG = [
  'global-config',
  'interface-config',
  'object-network-config',
  'class-map-config',
  'policy-map-config',
  'policy-map-class-config',
] as const;

/** An ASA takes show commands in every mode, config modes included, with no `do`. */
const SHOW = [...EXEC, ...CONFIG] as const;

const NOTHING: readonly string[] = [];

/** ASA interface types, as `interface ?` lists them. */
const TYPES = ['Ethernet', 'GigabitEthernet', 'Management', 'Vlan'] as const;

/** `g1/1`, `gigabitethernet 1/1`, `e0/0`, `vlan 2` and `m1/1` name an ASA's interfaces. */
function readInterface(text: string): string | undefined {
  const [, prefix = '', numbers = ''] = /^([a-z]+)\s*(\d+(?:\/\d+)?)$/i.exec(text) ?? [];
  const matches = TYPES.filter((type) => type.toLowerCase().startsWith(prefix.toLowerCase()));
  if (matches.length !== 1 || !numbers) return undefined;
  return `${matches[0]}${numbers.split('/').map(Number).join('/')}`;
}

const interfaceType: ParamType<string> = {
  id: 'asa-interface',
  restOfLine: false,
  entries: () => TYPES.map((type) => ({ name: type, help: `${type} interface` })),
  complete: (partial) =>
    TYPES.filter((type) => type.toLowerCase().startsWith(partial.toLowerCase())),
  match: ({ tokens, index }): MatchResult<string> => {
    const first = tokens[index];
    if (!first) return { kind: 'incomplete' };
    const whole = readInterface(first.text);
    if (whole) return { kind: 'ok', value: whole, next: index + 1 };
    const second = tokens[index + 1];
    if (!/^[a-z]+$/i.test(first.text)) return { kind: 'fail', column: first.start };
    if (!second) return { kind: 'incomplete' };
    const joined = readInterface(first.text + second.text);
    return joined
      ? { kind: 'ok', value: joined, next: index + 2 }
      : { kind: 'fail', column: second.start };
  },
};

const iface = (name: 'name'): Param<'name', string> => ({
  kind: 'param',
  name,
  help: 'Interface name',
  type: interfaceType,
});

/** `(inside,outside)`: the real and mapped interfaces of an object's NAT. */
const natPairType: ParamType<{ real: string; mapped: string }> = {
  id: 'asa-nat-pair',
  restOfLine: false,
  entries: () => [{ name: '(', help: 'Specify the real and mapped interface' }],
  complete: () => [],
  match: ({ tokens, index }) => {
    const token = tokens[index];
    if (!token) return { kind: 'incomplete' };
    const [, real = '', mapped = ''] = /^\(([^,()]+),([^,()]+)\)$/.exec(token.text) ?? [];
    return real && mapped
      ? { kind: 'ok', value: { real, mapped }, next: index + 1 }
      : { kind: 'fail', column: token.start };
  },
};
const natPair: Param<'pair', { real: string; mapped: string }> = {
  kind: 'param',
  name: 'pair',
  help: '',
  type: natPairType,
};

/** `first-last`, as `dhcpd address` takes its range. */
const rangeType: ParamType<{ first: Ipv4Address; last: Ipv4Address }> = {
  id: 'asa-range',
  restOfLine: false,
  entries: () => [{ name: 'A.B.C.D-A.B.C.D', help: 'Start and end of the address pool' }],
  complete: () => [],
  match: ({ tokens, index }) => {
    const token = tokens[index];
    if (!token) return { kind: 'incomplete' };
    const parts = token.text.split('-');
    const ok = parts.length === 2 && parts.every((part) => /^\d+\.\d+\.\d+\.\d+$/.test(part));
    return ok
      ? {
          kind: 'ok',
          value: { first: parts[0] as Ipv4Address, last: parts[1] as Ipv4Address },
          next: index + 1,
        }
      : { kind: 'fail', column: token.start };
  },
};
const range: Param<'range', { first: Ipv4Address; last: Ipv4Address }> = {
  kind: 'param',
  name: 'range',
  help: '',
  type: rangeType,
};

const show = keyword('show', 'Show running system information');

/** The interface an `interface` command enters, created if it is a 5505 VLAN interface. */
function enterInterface(ctx: AsaContext, name: string): readonly string[] {
  const { device } = ctx;
  const key = name as InterfaceId;
  if (device.config.interfaces[key]) return NOTHING;
  const is5505 = device.ports.some((port) => isAsaSwitchPort(port.id));
  if (is5505 && isAsaVlanInterface(name) && Number(name.slice(4)) <= 4090) {
    device.config.interfaces[key] = { shutdown: false };
    return NOTHING;
  }
  return ctx.reject(ASA_INVALID);
}

/** The interface the session's `interface-config` mode is in. */
function current(ctx: AsaContext, mode: Mode) {
  if (mode.kind !== 'interface-config') return undefined;
  const [name] = mode.interfaces;
  return name === undefined ? undefined : { name, entry: ctx.device.config.interfaces[name] };
}

/** An interface that takes `nameif` and an address: not a 5505 switch port. */
function routed(ctx: AsaContext, mode: Mode) {
  const found = current(ctx, mode);
  if (!found?.entry || isAsaSwitchPort(found.name)) return undefined;
  return found.entry;
}

const PING_OFFLINE = ['% The simulation is not running, so there is nothing to ping through.'];

const WRITE_MEMORY = (bytes: number) => [
  'Building configuration...',
  'Cryptochecksum: 7a8b6e3f 1c0d2e4a 9b5f6c7d 3e2a1b0c ',
  '',
  `${bytes} bytes copied in 0.490 secs`,
  '[OK]',
];

export const asaCommands: readonly Command<AsaContext>[] = [
  // EXEC
  command({
    modes: ['user-exec'],
    path: [keyword('enable', 'Turn on privileged commands')],
    run: (_a, ctx) => ctx.ask({ kind: 'enable-password', attempts: 0 }),
  }),
  command({
    modes: PRIV,
    path: [keyword('disable', 'Exit from privileged mode')],
    to: USER_EXEC,
  }),
  ...['exit', 'logout', 'quit'].map((exit) =>
    command({ modes: EXEC, path: [keyword(exit, 'Exit from the EXEC')], to: USER_EXEC }),
  ),
  command({
    modes: PRIV,
    path: [
      keyword('configure', 'Configuration Subsystem'),
      keyword('terminal', 'Configure using terminal/console'),
    ],
    to: GLOBAL_CONFIG,
  }),
  command({
    modes: PRIV,
    path: [
      keyword('write', 'Write config to net, flash, or terminal'),
      keyword('memory', 'Save active configuration to the flash'),
    ],
    run: (_a, ctx) => {
      const lines = asaRunningConfig(ctx.device);
      ctx.device.config.startupConfig = lines;
      return WRITE_MEMORY(lines.join('\n').length + 1);
    },
  }),
  command({
    modes: PRIV,
    path: [
      keyword('copy', 'Copy from one file to another'),
      keyword('running-config', 'Copy from current system configuration'),
      keyword('startup-config', 'Copy to startup configuration'),
    ],
    run: (_a, ctx) => {
      const lines = asaRunningConfig(ctx.device);
      ctx.device.config.startupConfig = lines;
      return [
        '',
        'Source filename [running-config]? ',
        ...WRITE_MEMORY(lines.join('\n').length + 1),
      ];
    },
  }),
  command({
    modes: EXEC,
    path: [keyword('ping', 'Send echo messages'), ipv4('target', 'Destination address')],
    run: ({ target }, ctx) => {
      ctx.stream({ kind: 'ping', target, options: { count: 5, timeoutMs: 2000 } });
      return PING_OFFLINE;
    },
  }),
  command({
    modes: SHOW,
    path: [show, keyword('running-config', 'Show the current operating configuration')],
    run: (_a, ctx) => asaRunningConfig(ctx.device),
  }),
  command({
    modes: PRIV,
    path: [show, keyword('startup-config', 'Show the startup configuration')],
    run: (_a, ctx) => ctx.device.config.startupConfig ?? ['No Configuration'],
  }),
  command({
    modes: SHOW,
    path: [
      show,
      keyword('interface', 'Show interface information'),
      keyword('ip', 'Show interface IP information'),
      keyword('brief', 'Show brief interface IP information'),
    ],
    run: (_a, ctx) => ctx.query('ports', (ports, device) => showInterfaceIpBrief(device, ports)),
  }),
  command({
    modes: SHOW,
    path: [show, keyword('nameif', 'Show interface names and security levels')],
    run: (_a, ctx) => showNameif(ctx.device),
  }),
  command({
    modes: SHOW,
    path: [show, keyword('route', 'Show the routing table')],
    run: (_a, ctx) => ctx.query('routes', (routes, device) => showRoute(device, routes)),
  }),
  command({
    modes: SHOW,
    path: [show, keyword('xlate', 'Show current translation information')],
    run: (_a, ctx) => ctx.query('firewall', (status, device) => showXlate(device, status)),
  }),
  command({
    modes: SHOW,
    path: [show, keyword('conn', 'Show connection information')],
    run: (_a, ctx) => ctx.query('firewall', (status) => showConn(status)),
  }),
  command({
    modes: SHOW,
    path: [show, keyword('access-list', 'Show hit counters for access policies')],
    run: (_a, ctx) => ctx.query('aclHits', (hits, device) => showAccessList(device, hits)),
  }),
  command({
    modes: SHOW,
    path: [
      show,
      keyword('dhcpd', 'Show DHCP server information'),
      keyword('binding', 'Show DHCP server address binding'),
    ],
    run: (_a, ctx) => ctx.query('firewall', (status) => showDhcpdBinding(status)),
  }),

  // Every config mode
  command({
    modes: CONFIG,
    path: [keyword('exit', 'Exit from config mode')],
    to: (_a, from) => exitMode(from),
  }),
  command({ modes: CONFIG, path: [keyword('end', 'Exit from configure mode')], to: PRIV_EXEC }),

  // Global config
  command({
    modes: GLOBAL,
    path: [keyword('hostname', 'Change host name'), word('name', 'New host name')],
    run: ({ name }, ctx) => {
      const hostname = Hostname.safeParse(name);
      if (!hostname.success) return ctx.reject('ERROR: Invalid hostname');
      ctx.device.config.hostname = hostname.data;
      return NOTHING;
    },
  }),
  command({
    modes: GLOBAL,
    path: [keyword('names', 'Enable the use of names')],
  }),
  command({
    modes: GLOBAL,
    path: [
      keyword('mtu', 'Specify MTU for an interface'),
      word('nameif', 'Interface name'),
      num('bytes', 64, 9198, 'MTU in bytes'),
    ],
  }),
  command({
    modes: GLOBAL,
    path: [
      keyword('enable', 'Configure password for the enable command'),
      keyword('password', 'Assign the privileged level password'),
      word('password', 'The password'),
    ],
    run: ({ password }, ctx) => {
      ctx.device.config.enablePassword = pixHash(password);
      return NOTHING;
    },
    no: (_a, ctx) => {
      delete ctx.device.config.enablePassword;
      return NOTHING;
    },
  }),
  command({
    modes: GLOBAL,
    path: [
      keyword('enable', 'Configure password for the enable command'),
      keyword('password', 'Assign the privileged level password'),
      word('password', 'The password'),
      keyword('encrypted', 'The password is already encrypted'),
    ],
    run: ({ password }, ctx) => {
      ctx.device.config.enablePassword = password;
      return NOTHING;
    },
  }),
  command({
    modes: CONFIG,
    path: [keyword('interface', 'Select an interface to configure'), iface('name')],
    to: ({ name }) => ({ kind: 'interface-config', interfaces: [name as InterfaceId] }),
    run: ({ name }, ctx) => enterInterface(ctx, name),
  }),
  ...[[], [num('distance', 1, 255, 'Distance metric for this route')]].map((tail) =>
    command({
      modes: GLOBAL,
      path: [
        keyword('route', 'Configure a static route for an interface'),
        word('nameif', 'Name of the interface'),
        ipv4('network', 'IP destination network'),
        mask('mask', 'Netmask'),
        ipv4('gateway', 'Gateway address'),
        ...tail,
      ],
      run: (args, ctx) => {
        const { nameif, network, mask: prefixLength, gateway } = args;
        const distance = (args as { distance?: number }).distance;
        const { config } = ctx.device;
        if (!Object.values(config.interfaces).some((entry) => entry?.nameif === nameif)) {
          return ctx.reject(`ERROR: Interface name "${nameif}" not found`);
        }
        const prefix = { address: network, prefixLength };
        config.routes = config.routes.filter(
          (route) =>
            !(
              route.prefix.address === network &&
              route.prefix.prefixLength === prefixLength &&
              route.nextHop === gateway
            ),
        );
        config.routes.push({
          nameif,
          prefix,
          nextHop: gateway,
          ...(distance !== undefined && distance !== 1 && { distance }),
        });
        return NOTHING;
      },
      no: (args, ctx) => {
        const { config } = ctx.device;
        config.routes = config.routes.filter(
          (route) =>
            !(
              (args.nameif === undefined || route.nameif === args.nameif) &&
              (args.network === undefined || route.prefix.address === args.network) &&
              (args.mask === undefined || route.prefix.prefixLength === args.mask) &&
              (args.gateway === undefined || route.nextHop === args.gateway)
            ),
        );
        return NOTHING;
      },
    }),
  ),
  command({
    modes: CONFIG,
    path: [
      keyword('object', 'Configure an object'),
      keyword('network', 'Specifies a host, subnet or range IP addresses'),
      word('name', 'Object name'),
    ],
    to: ({ name }) => ({ kind: 'object-network-config', name }),
    run: ({ name }, ctx) => {
      if (!AsaObjectName.safeParse(name).success) return ctx.reject(ASA_INVALID);
      ctx.device.config.objects[name] ??= {};
      return NOTHING;
    },
    no: ({ name }, ctx) => {
      if (name !== undefined) delete ctx.device.config.objects[name];
      return NOTHING;
    },
  }),
  command({
    modes: GLOBAL,
    path: [
      keyword('access-list', 'Configure an access control element'),
      word('name', 'Access list identifier'),
      line('entry', 'Access control entry'),
    ],
    run: ({ name, entry }, ctx) => {
      if (!AclName.safeParse(name).success) return ctx.reject(ASA_INVALID);
      const parsed = parseEntry(entry.trim().split(/\s+/));
      if (!parsed.ok) return ctx.reject(ASA_INVALID);
      const lists = ctx.device.config.accessLists;
      const list = lists[name];
      if (list?.type === 'extended') list.entries.push(parsed.entry);
      else lists[name] = { type: 'extended', entries: [parsed.entry] };
      return NOTHING;
    },
    no: ({ name, entry }, ctx) => {
      const lists = ctx.device.config.accessLists;
      if (name === undefined || !lists[name]) return NOTHING;
      if (entry === undefined) {
        delete lists[name];
        return NOTHING;
      }
      const parsed = parseEntry(entry.trim().split(/\s+/));
      const list = lists[name];
      if (!parsed.ok || list.type !== 'extended') return ctx.reject(ASA_INVALID);
      const text = JSON.stringify(parsed.entry);
      const index = list.entries.findIndex((candidate) => JSON.stringify(candidate) === text);
      if (index === -1) return ctx.reject(`ERROR: access-list ${name}: entry does not exist`);
      list.entries.splice(index, 1);
      if (list.entries.length === 0) delete lists[name];
      return NOTHING;
    },
  }),
  command({
    modes: GLOBAL,
    path: [
      keyword('access-group', 'Configure an access group'),
      word('acl', 'Access list name'),
      choice('direction', { in: 'Inbound traffic', out: 'Outbound traffic' }),
      keyword('interface', 'Specify interface'),
      word('nameif', 'Name of the interface'),
    ],
    run: ({ acl, direction, nameif }, ctx) => {
      const { config } = ctx.device;
      if (!config.accessLists[acl]) {
        return ctx.reject(`ERROR: access-list <${acl}> does not exist`);
      }
      if (!Object.values(config.interfaces).some((entry) => entry?.nameif === nameif)) {
        return ctx.reject(`ERROR: Interface name "${nameif}" not found`);
      }
      config.accessGroups = config.accessGroups.filter(
        (group) => !(group.nameif === nameif && group.direction === direction),
      );
      config.accessGroups.push({ acl, direction, nameif });
      return NOTHING;
    },
    no: ({ acl, direction, nameif }, ctx) => {
      const { config } = ctx.device;
      config.accessGroups = config.accessGroups.filter(
        (group) =>
          !(
            (acl === undefined || group.acl === acl) &&
            (direction === undefined || group.direction === direction) &&
            (nameif === undefined || group.nameif === nameif)
          ),
      );
      return NOTHING;
    },
  }),
  command({
    modes: GLOBAL,
    path: [
      keyword('dhcpd', 'Configure DHCP Server'),
      keyword('address', 'Configure the IP pool address range'),
      range,
      word('nameif', 'Name of interface'),
    ],
    run: ({ range: pool, nameif }, ctx) => {
      if (
        !ctx.device.config.interfaces ||
        !Object.values(ctx.device.config.interfaces).some((entry) => entry?.nameif === nameif)
      ) {
        return ctx.reject(`ERROR: Interface name "${nameif}" not found`);
      }
      ctx.device.config.dhcpd.pools[nameif] = pool;
      return NOTHING;
    },
    no: ({ nameif }, ctx) => {
      if (nameif === undefined) ctx.device.config.dhcpd.pools = {};
      else delete ctx.device.config.dhcpd.pools[nameif];
      return NOTHING;
    },
  }),
  ...[[], [ipv4('second', 'Secondary DNS server address')]].map((tail) =>
    command({
      modes: GLOBAL,
      path: [
        keyword('dhcpd', 'Configure DHCP Server'),
        keyword('dns', 'Configure the IP addresses of the DNS servers'),
        ipv4('first', 'Primary DNS server address'),
        ...tail,
      ],
      run: (args, ctx) => {
        const second = (args as { second?: Ipv4Address }).second;
        ctx.device.config.dhcpd.dns = second ? [args.first, second] : [args.first];
        return NOTHING;
      },
      no: (_a, ctx) => {
        ctx.device.config.dhcpd.dns = [];
        return NOTHING;
      },
    }),
  ),
  command({
    modes: GLOBAL,
    path: [
      keyword('dhcpd', 'Configure DHCP Server'),
      keyword('enable', 'Enable the DHCP server'),
      word('nameif', 'Name of interface'),
    ],
    run: ({ nameif }, ctx) => {
      const { dhcpd, interfaces } = ctx.device.config;
      if (!Object.values(interfaces).some((entry) => entry?.nameif === nameif)) {
        return ctx.reject(`ERROR: Interface name "${nameif}" not found`);
      }
      if (!dhcpd.pools[nameif]) {
        return ctx.reject(
          `ERROR: DHCPD: Address pool must be configured for ${nameif} before enabling`,
        );
      }
      if (!dhcpd.enabled.includes(nameif)) dhcpd.enabled.push(nameif);
      return NOTHING;
    },
    no: ({ nameif }, ctx) => {
      const { dhcpd } = ctx.device.config;
      dhcpd.enabled = nameif === undefined ? [] : dhcpd.enabled.filter((name) => name !== nameif);
      return NOTHING;
    },
  }),
  command({
    modes: CONFIG,
    path: [keyword('class-map', 'Configure MPF Class Map'), word('name', 'class-map name')],
    to: ({ name }) => ({ kind: 'class-map-config', name }),
    run: ({ name }, ctx) => {
      ctx.device.config.classMaps[name] ??= {};
      return NOTHING;
    },
    no: ({ name }, ctx) => {
      if (name !== undefined) delete ctx.device.config.classMaps[name];
      return NOTHING;
    },
  }),
  command({
    modes: CONFIG,
    path: [keyword('policy-map', 'Configure MPF Policy Map'), word('name', 'policy-map name')],
    to: ({ name }) => ({ kind: 'policy-map-config', name }),
    run: ({ name }, ctx) => {
      ctx.device.config.policyMaps[name] ??= { classes: [] };
      return NOTHING;
    },
    no: ({ name }, ctx) => {
      if (name !== undefined) delete ctx.device.config.policyMaps[name];
      return NOTHING;
    },
  }),
  command({
    modes: GLOBAL,
    path: [
      keyword('service-policy', 'Configure MPF service policy'),
      word('name', 'policy-map name'),
      keyword('global', 'Enter this keyword to specify a global policy'),
    ],
    run: ({ name }, ctx) => {
      if (!ctx.device.config.policyMaps[name]) {
        return ctx.reject(`ERROR: policy-map ${name} does not exist`);
      }
      ctx.device.config.servicePolicy = name;
      return NOTHING;
    },
    no: (_a, ctx) => {
      delete ctx.device.config.servicePolicy;
      return NOTHING;
    },
  }),

  // Interface config
  command({
    modes: IF,
    path: [keyword('shutdown', 'Shutdown the selected interface')],
    run: (_a, ctx, mode) => {
      const found = current(ctx, mode);
      if (found?.entry) found.entry.shutdown = true;
      return NOTHING;
    },
    no: (_a, ctx, mode) => {
      const found = current(ctx, mode);
      if (found?.entry) found.entry.shutdown = false;
      return NOTHING;
    },
  }),
  command({
    modes: IF,
    path: [keyword('nameif', 'Assign name to interface'), word('nameif', 'Name of interface')],
    run: ({ nameif }, ctx, mode) => {
      const entry = routed(ctx, mode);
      if (!entry) return ctx.reject(ASA_INVALID);
      if (!AsaNameif.safeParse(nameif).success) return ctx.reject(ASA_INVALID);
      const taken = Object.entries(ctx.device.config.interfaces).some(
        ([name, other]) => other?.nameif === nameif && name !== current(ctx, mode)?.name,
      );
      if (taken) return ctx.reject(`ERROR: Name "${nameif}" is already in use`);
      const fresh = entry.nameif === undefined && entry.securityLevel === undefined;
      entry.nameif = nameif;
      if (!fresh) return NOTHING;
      const level = nameif === 'inside' ? 100 : 0;
      entry.securityLevel = level;
      return [`INFO: Security level for "${nameif}" set to ${level} by default.`];
    },
    no: (_a, ctx, mode) => {
      const entry = routed(ctx, mode);
      if (entry) delete entry.nameif;
      return NOTHING;
    },
  }),
  command({
    modes: IF,
    path: [
      keyword('security-level', 'Specify the security level for the interface'),
      num('level', 0, 100, 'Security level'),
    ],
    run: ({ level }, ctx, mode) => {
      const entry = routed(ctx, mode);
      if (!entry) return ctx.reject(ASA_INVALID);
      entry.securityLevel = level;
      return NOTHING;
    },
    no: (_a, ctx, mode) => {
      const entry = routed(ctx, mode);
      if (entry) delete entry.securityLevel;
      return NOTHING;
    },
  }),
  command({
    modes: IF,
    path: [
      keyword('ip', 'Configure the IP address'),
      keyword('address', 'Configure the IP address'),
      ipv4('address', 'IP address'),
      mask('mask', 'Subnet mask'),
    ],
    run: ({ address, mask: prefixLength }, ctx, mode) => {
      const entry = routed(ctx, mode);
      if (!entry) return ctx.reject(ASA_INVALID);
      entry.ipv4 = { address, prefixLength };
      return NOTHING;
    },
    no: (_a, ctx, mode) => {
      const entry = routed(ctx, mode);
      if (entry) delete entry.ipv4;
      return NOTHING;
    },
  }),
  command({
    modes: IF,
    path: [
      keyword('switchport', 'Configure switch port'),
      keyword('access', 'Configure access port'),
      keyword('vlan', 'Set the VLAN'),
      num('vlan', 1, 4090, 'VLAN ID'),
    ],
    run: ({ vlan }, ctx, mode) => {
      const found = current(ctx, mode);
      if (!found?.entry || !isAsaSwitchPort(found.name)) return ctx.reject(ASA_INVALID);
      if (vlan === 1) delete found.entry.accessVlan;
      else found.entry.accessVlan = vlan as VlanId;
      return NOTHING;
    },
    no: (_a, ctx, mode) => {
      const found = current(ctx, mode);
      if (found?.entry) delete found.entry.accessVlan;
      return NOTHING;
    },
  }),

  // Object network config
  command({
    modes: OBJECT,
    path: [
      keyword('host', 'Enter this keyword to specify a single host object'),
      ipv4('address', 'IPv4 address'),
    ],
    run: ({ address }, ctx, mode) => {
      const object = ctx.device.config.objects[mode.name];
      if (object) object.address = { kind: 'host', address };
      return NOTHING;
    },
  }),
  command({
    modes: OBJECT,
    path: [
      keyword('subnet', 'Enter this keyword to specify a subnet'),
      ipv4('address', 'IPv4 address'),
      mask('mask', 'IPv4 netmask'),
    ],
    run: ({ address, mask: prefixLength }, ctx, mode) => {
      const object = ctx.device.config.objects[mode.name];
      if (object) object.address = { kind: 'subnet', network: { address, prefixLength } };
      return NOTHING;
    },
  }),
  command({
    modes: OBJECT,
    path: [
      keyword('nat', 'Enable NAT on a singleton object'),
      natPair,
      keyword('dynamic', 'Specify NAT type as dynamic'),
      keyword('interface', 'Use interface address as mapped IP'),
    ],
    run: ({ pair }, ctx, mode) => {
      const object = ctx.device.config.objects[mode.name];
      if (object) object.nat = { ...pair, to: { kind: 'dynamic-interface' } };
      return NOTHING;
    },
    no: (_a, ctx, mode) => {
      const object = ctx.device.config.objects[mode.name];
      if (object) delete object.nat;
      return NOTHING;
    },
  }),
  command({
    modes: OBJECT,
    path: [
      keyword('nat', 'Enable NAT on a singleton object'),
      natPair,
      keyword('static', 'Specify NAT type as static'),
      ipv4('address', 'Mapped IP address'),
    ],
    run: ({ pair, address }, ctx, mode) => {
      const object = ctx.device.config.objects[mode.name];
      if (object) object.nat = { ...pair, to: { kind: 'static', address } };
      return NOTHING;
    },
  }),

  // Class map and policy map config
  command({
    modes: CMAP,
    path: [
      keyword('match', 'Configure classification criteria'),
      choice('what', {
        'default-inspection-traffic': 'Match default inspection traffic',
        any: 'Match any packet',
      }),
    ],
    run: ({ what }, ctx, mode) => {
      const map = ctx.device.config.classMaps[mode.name];
      if (map) map.match = what;
      return NOTHING;
    },
    no: (_a, ctx, mode) => {
      const map = ctx.device.config.classMaps[mode.name];
      if (map) delete map.match;
      return NOTHING;
    },
  }),
  command({
    modes: [...PMAP, ...PMAP_C],
    path: [keyword('class', 'Policy criteria'), word('className', 'class-map name')],
    to: ({ className }, from) => ({
      kind: 'policy-map-class-config',
      policy: from.kind === 'policy-map-config' ? from.name : from.policy,
      className,
    }),
    run: ({ className }, ctx, mode) => {
      const policy = mode.kind === 'policy-map-config' ? mode.name : mode.policy;
      const map = ctx.device.config.policyMaps[policy];
      if (!ctx.device.config.classMaps[className]) {
        return ctx.reject(`ERROR: class-map ${className} does not exist`);
      }
      if (map && !map.classes.some((entry) => entry.className === className)) {
        map.classes.push({ className, inspect: [] });
      }
      return NOTHING;
    },
    no: ({ className }, ctx, mode) => {
      const policy = mode.kind === 'policy-map-config' ? mode.name : mode.policy;
      const map = ctx.device.config.policyMaps[policy];
      if (map) map.classes = map.classes.filter((entry) => entry.className !== className);
      return NOTHING;
    },
  }),
  command({
    modes: PMAP_C,
    path: [keyword('inspect', 'Protocol inspection'), line('protocol', 'Protocol to inspect')],
    run: ({ protocol }, ctx, mode) => {
      const entry = ctx.device.config.policyMaps[mode.policy]?.classes.find(
        (candidate) => candidate.className === mode.className,
      );
      const name = protocol.trim().replace(/\s+/g, ' ');
      if (entry && !entry.inspect.includes(name)) entry.inspect.push(name);
      return NOTHING;
    },
    no: ({ protocol }, ctx, mode) => {
      const entry = ctx.device.config.policyMaps[mode.policy]?.classes.find(
        (candidate) => candidate.className === mode.className,
      );
      if (entry && protocol !== undefined) {
        const name = protocol.trim().replace(/\s+/g, ' ');
        entry.inspect = entry.inspect.filter((candidate) => candidate !== name);
      }
      return NOTHING;
    },
  }),
];
