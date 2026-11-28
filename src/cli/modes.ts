import type { InterfaceId, SubinterfaceId, VlanId } from '../model';

/** The lines a `line` command selects. A vty range runs from `first` to `last`. */
export type LineRef =
  | { readonly kind: 'console' }
  | { readonly kind: 'aux' }
  | { readonly kind: 'vty'; readonly first: number; readonly last: number };

export type Mode =
  | { readonly kind: 'user-exec' }
  | { readonly kind: 'priv-exec' }
  | { readonly kind: 'global-config' }
  | { readonly kind: 'interface-config'; readonly interfaces: readonly InterfaceId[] }
  | { readonly kind: 'subinterface-config'; readonly interface: SubinterfaceId }
  | { readonly kind: 'line-config'; readonly line: LineRef }
  | { readonly kind: 'vlan-config'; readonly vlan: VlanId }
  | { readonly kind: 'rip-config' }
  | { readonly kind: 'ospf-config'; readonly processId: number }
  | { readonly kind: 'eigrp-config'; readonly asn: number }
  /** `ip dhcp pool NAME`. */
  | { readonly kind: 'dhcp-config'; readonly pool: string }
  /** `ip access-list standard NAME`. */
  | { readonly kind: 'std-acl-config'; readonly name: string }
  /** `ip access-list extended NAME`. */
  | { readonly kind: 'ext-acl-config'; readonly name: string }
  /** `telephony-service`. */
  | { readonly kind: 'telephony-config' }
  /** `ephone-dn N`. */
  | { readonly kind: 'ephone-dn-config'; readonly tag: number }
  /** `ephone N`. */
  | { readonly kind: 'ephone-config'; readonly tag: number }
  /** ASA `object network NAME`. */
  | { readonly kind: 'object-network-config'; readonly name: string }
  /** ASA `class-map NAME`. */
  | { readonly kind: 'class-map-config'; readonly name: string }
  /** ASA `policy-map NAME`. */
  | { readonly kind: 'policy-map-config'; readonly name: string }
  /** ASA `class NAME` inside `policy-map POLICY`. */
  | {
      readonly kind: 'policy-map-class-config';
      readonly policy: string;
      readonly className: string;
    };

export type ModeKind = Mode['kind'];
export type ModeOf<K extends ModeKind> = Extract<Mode, { kind: K }>;

export const USER_EXEC: ModeOf<'user-exec'> = { kind: 'user-exec' };
export const PRIV_EXEC: ModeOf<'priv-exec'> = { kind: 'priv-exec' };
export const GLOBAL_CONFIG: ModeOf<'global-config'> = { kind: 'global-config' };
export const RIP_CONFIG: ModeOf<'rip-config'> = { kind: 'rip-config' };

interface ModeSpec<K extends ModeKind> {
  readonly suffix: (mode: ModeOf<K>) => string;
  /** Where `exit` leaves to. `exit` from an EXEC mode logs out, which starts a new user EXEC session. */
  readonly exit: Mode | ((mode: ModeOf<K>) => Mode);
  /** Config modes accept `do`, and `end` or Ctrl+Z return them to privileged EXEC. */
  readonly config: boolean;
}

const MODES: { readonly [K in ModeKind]: ModeSpec<K> } = {
  'user-exec': { suffix: () => '>', exit: USER_EXEC, config: false },
  'priv-exec': { suffix: () => '#', exit: USER_EXEC, config: false },
  'global-config': { suffix: () => '(config)#', exit: PRIV_EXEC, config: true },
  'interface-config': {
    suffix: (mode) => (mode.interfaces.length > 1 ? '(config-if-range)#' : '(config-if)#'),
    exit: GLOBAL_CONFIG,
    config: true,
  },
  'subinterface-config': { suffix: () => '(config-subif)#', exit: GLOBAL_CONFIG, config: true },
  'line-config': { suffix: () => '(config-line)#', exit: GLOBAL_CONFIG, config: true },
  'vlan-config': { suffix: () => '(config-vlan)#', exit: GLOBAL_CONFIG, config: true },
  'rip-config': { suffix: () => '(config-router)#', exit: GLOBAL_CONFIG, config: true },
  'ospf-config': { suffix: () => '(config-router)#', exit: GLOBAL_CONFIG, config: true },
  'eigrp-config': { suffix: () => '(config-router)#', exit: GLOBAL_CONFIG, config: true },
  'dhcp-config': { suffix: () => '(dhcp-config)#', exit: GLOBAL_CONFIG, config: true },
  'std-acl-config': { suffix: () => '(config-std-nacl)#', exit: GLOBAL_CONFIG, config: true },
  'ext-acl-config': { suffix: () => '(config-ext-nacl)#', exit: GLOBAL_CONFIG, config: true },
  'telephony-config': { suffix: () => '(config-telephony)#', exit: GLOBAL_CONFIG, config: true },
  'ephone-dn-config': { suffix: () => '(config-ephone-dn)#', exit: GLOBAL_CONFIG, config: true },
  'ephone-config': { suffix: () => '(config-ephone)#', exit: GLOBAL_CONFIG, config: true },
  'object-network-config': {
    suffix: () => '(config-network-object)#',
    exit: GLOBAL_CONFIG,
    config: true,
  },
  'class-map-config': { suffix: () => '(config-cmap)#', exit: GLOBAL_CONFIG, config: true },
  'policy-map-config': { suffix: () => '(config-pmap)#', exit: GLOBAL_CONFIG, config: true },
  'policy-map-class-config': {
    suffix: () => '(config-pmap-c)#',
    exit: (mode) => ({ kind: 'policy-map-config', name: mode.policy }),
    config: true,
  },
};

export function prompt(hostname: string, mode: Mode): string {
  const suffix = MODES[mode.kind].suffix as (mode: Mode) => string;
  return hostname + suffix(mode);
}

export function isConfigMode(mode: Mode): boolean {
  return MODES[mode.kind].config;
}

export function exitMode(mode: Mode): Mode {
  const { exit } = MODES[mode.kind] as ModeSpec<ModeKind>;
  return typeof exit === 'function' ? (exit as (mode: Mode) => Mode)(mode) : exit;
}

/** The mode after `end` or Ctrl+Z. */
export function endMode(mode: Mode): Mode {
  return isConfigMode(mode) ? PRIV_EXEC : mode;
}
