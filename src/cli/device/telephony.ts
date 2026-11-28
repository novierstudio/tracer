import type { Draft } from 'immer';
import { MAX_DNS, MAX_EPHONES, SCCP_PORT } from '../../model/telephony';
import {
  type Ephone,
  type EphoneDn,
  type Ipv4Address,
  type RouterConfig,
  type TelephonyService,
} from '../../model';
import type { ModeOf } from '../modes';
import { ipv4, keyword, mac, num, word } from '../params';
import { defineCommand } from '../tree';
import { INVALID_INPUT, type RouterContext } from './context';
import { showEphone, showEphoneDn, showTelephonyService } from './showTelephony';

const routerCommand = defineCommand<RouterContext>();

const GLOBAL = ['global-config'] as const;
const TELEPHONY = ['telephony-config'] as const;
const DN = ['ephone-dn-config'] as const;
const EPHONE = ['ephone-config'] as const;

const NOTHING: readonly string[] = [];

type Config = Draft<RouterConfig>;

function telephonyOf(ctx: RouterContext): Draft<TelephonyService> {
  return (ctx.device.config.telephony ??= {});
}

function editTelephony(ctx: RouterContext, edit: (service: Draft<TelephonyService>) => void) {
  edit(telephonyOf(ctx));
  return NOTHING;
}

/** Edits the directory number the mode is in. Refused when it is gone, as a GUI edit can make it. */
function editDn(
  ctx: RouterContext,
  mode: ModeOf<'ephone-dn-config'>,
  edit: (dn: Draft<EphoneDn>) => void,
) {
  const dn = ctx.device.config.ephoneDns?.[mode.tag];
  if (!dn) return ctx.reject(INVALID_INPUT);
  edit(dn);
  return NOTHING;
}

function editEphone(
  ctx: RouterContext,
  mode: ModeOf<'ephone-config'>,
  edit: (ephone: Draft<Ephone>) => void,
) {
  const ephone = ctx.device.config.ephones?.[mode.tag];
  if (!ephone) return ctx.reject(INVALID_INPUT);
  edit(ephone);
  return NOTHING;
}

/** Drops an empty record, so the config stays out of the file. */
function tidy(config: Config, field: 'ephoneDns' | 'ephones') {
  const records = config[field];
  if (records && Object.keys(records).length === 0) delete config[field];
}

/** `button 1:2`, or `button 1:2 2:3`: each line button and the directory number it rings. */
function parseButtons(text: string) {
  const buttons = [];
  for (const pair of text.split(/\s+/)) {
    const match = /^(\d+):(\d+)$/.exec(pair);
    if (!match) return undefined;
    const button = Number(match[1]);
    const dn = Number(match[2]);
    if (button < 1 || button > 6 || dn < 1 || dn > MAX_DNS) return undefined;
    buttons.push({ button, dn });
  }
  return buttons;
}

function sourceAddressCommands() {
  const path = [
    keyword('ip', 'Define IP address and port for Telephony-Service'),
    keyword('source-address', 'Define IP address and port for Telephony-Service'),
    ipv4('address', 'IP address'),
  ] as const;
  const set = (ctx: RouterContext, address: Ipv4Address, port: number) =>
    editTelephony(ctx, (service) => void (service.sourceAddress = { address, port }));
  const clear = (_a: unknown, ctx: RouterContext) =>
    editTelephony(ctx, (service) => void delete service.sourceAddress);
  return [
    routerCommand({
      modes: TELEPHONY,
      path,
      run: ({ address }, ctx) => set(ctx, address, SCCP_PORT),
      no: clear,
    }),
    routerCommand({
      modes: TELEPHONY,
      path: [
        ...path,
        keyword('port', 'Define port'),
        num('port', 2000, 9999, 'Port number'),
      ],
      run: ({ address, port }, ctx) => set(ctx, address, port),
      no: clear,
    }),
  ];
}

/**
 * Cisco Unified CME on a router: `telephony-service` and its limits, address and auto assignment;
 * `ephone-dn` directory numbers; and `ephone` phones with their MAC and buttons.
 */
export const telephonyConfigCommands = [
  routerCommand({
    modes: GLOBAL,
    path: [keyword('telephony-service', 'Configure Cisco Unified Communications Manager Express')],
    to: () => ({ kind: 'telephony-config' }),
    run: (_a, ctx) => {
      telephonyOf(ctx);
      return NOTHING;
    },
    no: (_a, ctx) => {
      delete ctx.device.config.telephony;
      return NOTHING;
    },
  }),
  routerCommand({
    modes: TELEPHONY,
    path: [
      keyword('max-ephones', 'Define max number of IP phones'),
      num('count', 1, MAX_EPHONES, 'Maximum phones to support'),
    ],
    run: ({ count }, ctx) => editTelephony(ctx, (service) => void (service.maxEphones = count)),
    no: (_a, ctx) => editTelephony(ctx, (service) => void delete service.maxEphones),
  }),
  routerCommand({
    modes: TELEPHONY,
    path: [
      keyword('max-dn', 'Maximum number directory numbers supported'),
      num('count', 1, MAX_DNS, 'Maximum directory numbers to support'),
    ],
    run: ({ count }, ctx) => editTelephony(ctx, (service) => void (service.maxDn = count)),
    no: (_a, ctx) => editTelephony(ctx, (service) => void delete service.maxDn),
  }),
  ...sourceAddressCommands(),
  routerCommand({
    modes: TELEPHONY,
    path: [
      keyword('auto', 'Define dn range for auto assignment'),
      keyword('assign', 'Define dn range for auto assignment'),
      num('first', 1, MAX_DNS, 'start of dn range'),
      keyword('to', 'Define end of dn range'),
      num('last', 1, MAX_DNS, 'end of dn range'),
    ],
    run: ({ first, last }, ctx) =>
      first > last
        ? ctx.reject(INVALID_INPUT)
        : editTelephony(ctx, (service) => void (service.autoAssign = { first, last })),
    no: (_a, ctx) => editTelephony(ctx, (service) => void delete service.autoAssign),
  }),
  routerCommand({
    modes: GLOBAL,
    path: [
      keyword('ephone-dn', 'Configure ephone-dn (Directory Number)'),
      num('tag', 1, MAX_DNS, 'ephone-dn tag'),
    ],
    to: ({ tag }) => ({ kind: 'ephone-dn-config', tag }),
    run: ({ tag }, ctx) => {
      const { config } = ctx.device;
      if (tag > (config.telephony?.maxDn ?? 0)) {
        return ctx.reject(`% ephone-dn ${tag} exceeds max-dn, increase max-dn first`);
      }
      const dns = (config.ephoneDns ??= {});
      if (dns[tag]) return NOTHING;
      dns[tag] = {};
      return [`%LINK-3-UPDOWN: Interface ephone_dsp DN ${tag}.1, changed state to up`];
    },
    no: ({ tag }, ctx) => {
      if (tag === undefined) return ctx.reject('% Incomplete command.');
      const { config } = ctx.device;
      if (config.ephoneDns) delete config.ephoneDns[tag];
      tidy(config, 'ephoneDns');
      return NOTHING;
    },
  }),
  routerCommand({
    modes: DN,
    path: [keyword('number', 'Define E.164 telephone number'), word('number', 'A sequence of digits')],
    run: ({ number }, ctx, mode) =>
      /^\d{1,16}$/.test(number)
        ? editDn(ctx, mode, (dn) => void (dn.number = number))
        : ctx.reject(INVALID_INPUT),
    no: (_a, ctx, mode) => editDn(ctx, mode, (dn) => void delete dn.number),
  }),
  routerCommand({
    modes: GLOBAL,
    path: [keyword('ephone', 'Configure ethernet phone'), num('tag', 1, MAX_EPHONES, 'ephone tag')],
    to: ({ tag }) => ({ kind: 'ephone-config', tag }),
    run: ({ tag }, ctx) => {
      const { config } = ctx.device;
      if (tag > (config.telephony?.maxEphones ?? 0)) {
        return ctx.reject(`% ephone ${tag} exceeds max-ephones, increase max-ephones first`);
      }
      (config.ephones ??= {})[tag] ??= { buttons: [] };
      return NOTHING;
    },
    no: ({ tag }, ctx) => {
      if (tag === undefined) return ctx.reject('% Incomplete command.');
      const { config } = ctx.device;
      if (config.ephones) delete config.ephones[tag];
      tidy(config, 'ephones');
      return NOTHING;
    },
  }),
  routerCommand({
    modes: EPHONE,
    path: [keyword('mac-address', 'define ethernet phone MAC address'), mac('mac', 'H.H.H')],
    run: ({ mac: address }, ctx, mode) =>
      editEphone(ctx, mode, (ephone) => void (ephone.mac = address)),
    no: (_a, ctx, mode) => editEphone(ctx, mode, (ephone) => void delete ephone.mac),
  }),
  routerCommand({
    modes: EPHONE,
    path: [keyword('type', 'Define ethernet phone type'), word('type', 'Phone type, such as 7960')],
    run: ({ type }, ctx, mode) => editEphone(ctx, mode, (ephone) => void (ephone.type = type)),
    no: (_a, ctx, mode) => editEphone(ctx, mode, (ephone) => void delete ephone.type),
  }),
  routerCommand({
    modes: EPHONE,
    path: [
      keyword('button', 'define ephone-dn to button mapping'),
      word('buttons', 'button-index:dn-tag, such as 1:1'),
    ],
    run: ({ buttons }, ctx, mode) => {
      const parsed = parseButtons(buttons);
      return parsed
        ? editEphone(ctx, mode, (ephone) => void (ephone.buttons = parsed))
        : ctx.reject(INVALID_INPUT);
    },
    no: (_a, ctx, mode) => editEphone(ctx, mode, (ephone) => void (ephone.buttons = [])),
  }),
];

const EXEC = ['user-exec', 'priv-exec'] as const;
const show = keyword('show', 'Show running system information');

/** `show telephony-service`, `show ephone` and `show ephone-dn`. */
export const telephonyShowCommands = [
  routerCommand({
    modes: EXEC,
    path: [show, keyword('telephony-service', 'Show telephony-service information')],
    run: (_a, ctx) => showTelephonyService(ctx.device),
  }),
  routerCommand({
    modes: EXEC,
    path: [show, keyword('ephone', 'Show ethernet phone information')],
    run: (_a, ctx) => ctx.query('cme', showEphone),
  }),
  routerCommand({
    modes: EXEC,
    path: [show, keyword('ephone-dn', 'Show ephone-dn (Directory Number) information')],
    run: (_a, ctx) => ctx.query('cme', showEphoneDn),
  }),
];
