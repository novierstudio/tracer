import type { Ephone, Ipv4Address, MacAddress } from '@/model';
import { RTP_PORT, type SccpCallState, type SccpBody, type SccpMessage } from '../voice';
import type { IpContext } from './context';
import { tcpSend } from './tcpStack';
import type { TcpConnection } from './transport';

/**
 * Cisco Unified CME on a router: phones register over SCCP to its `ip source-address` port, it
 * gives each the directory numbers on its buttons, and it sets up calls between them. A phone CME
 * does not know takes the next free ephone, and with `auto assign` the next free number; the
 * router's config learns it, as CME writes it into the running-config.
 */

/** A phone registered on one SCCP connection. */
export type Registration = {
  readonly connection: number;
  readonly tag: number;
  readonly mac: MacAddress;
  readonly address: Ipv4Address;
};

/** A call CME set up between two registered phones, by their connections. */
export type CmeCall = {
  readonly id: number;
  readonly caller: number;
  readonly callee: number;
  state: 'ringing' | 'connected';
};

export type CmeState = {
  /** By connection. */
  readonly registrations: Map<number, Registration>;
  /** Ephones CME created as phones registered, by tag, until the config has them. */
  readonly learned: Map<number, Ephone>;
  readonly calls: Map<number, CmeCall>;
  nextCall: number;
};

export const emptyCme = (): CmeState => ({
  registrations: new Map(),
  learned: new Map(),
  calls: new Map(),
  nextCall: 1,
});

const routerConfig = (ctx: IpContext) =>
  ctx.device.kind === 'router' ? ctx.device.config : undefined;

/** The port CME takes registrations on, while `telephony-service` has a source address. */
export function cmeListening(ctx: IpContext, port: number): boolean {
  return routerConfig(ctx)?.telephony?.sourceAddress?.port === port;
}

/** Every ephone CME knows, by tag: the config's, then those it learned since. */
export function ephonesOf(ctx: IpContext): Map<number, Ephone> {
  const config = routerConfig(ctx);
  const known = new Map<number, Ephone>();
  for (const [tag, ephone] of Object.entries(config?.ephones ?? {})) known.set(Number(tag), ephone);
  for (const [tag, ephone] of ctx.state.apps.cme.learned) {
    if (known.has(tag)) ctx.state.apps.cme.learned.delete(tag);
    else known.set(tag, ephone);
  }
  return known;
}

/** A directory number's extension, if it has one. */
export function dnNumber(ctx: IpContext, dn: number): string | undefined {
  return routerConfig(ctx)?.ephoneDns?.[dn]?.number;
}

const send = (ctx: IpContext, connection: number, message: SccpBody) => {
  const open = ctx.state.transport.connections.get(connection);
  if (open) tcpSend(ctx, open, { kind: 'sccp', ...message } as SccpMessage);
};

/** The ephone for a phone that registers: its own by MAC, or a new one CME creates for it. */
function ephoneFor(ctx: IpContext, mac: MacAddress): [number, Ephone] | undefined {
  const ephones = ephonesOf(ctx);
  for (const entry of ephones) if (entry[1].mac === mac) return entry;
  const telephony = routerConfig(ctx)?.telephony;
  const max = telephony?.maxEphones ?? 0;
  let tag = 1;
  while (ephones.has(tag)) tag++;
  if (tag > max) return undefined;
  const taken = new Set([...ephones.values()].flatMap((ephone) => ephone.buttons.map((b) => b.dn)));
  const range = telephony?.autoAssign;
  let dn: number | undefined;
  for (let n = range?.first ?? 1; range && n <= range.last; n++) {
    if (!taken.has(n) && dnNumber(ctx, n) !== undefined) {
      dn = n;
      break;
    }
  }
  const ephone: Ephone = {
    mac,
    type: '7960',
    buttons: dn === undefined ? [] : [{ button: 1, dn }],
  };
  ctx.state.apps.cme.learned.set(tag, ephone);
  ctx.learnEphone(tag, ephone);
  return [tag, ephone];
}

/** `SEP000C85A82D01` as the MAC it names. */
function macOfDeviceName(name: string): MacAddress | undefined {
  const hex = /^SEP([0-9A-F]{12})$/i.exec(name)?.[1];
  return hex ? (hex.toLowerCase().match(/.{2}/g)!.join(':') as MacAddress) : undefined;
}

function register(ctx: IpContext, connection: TcpConnection, deviceName: string) {
  const mac = macOfDeviceName(deviceName);
  const found = mac && ephoneFor(ctx, mac);
  if (!mac || !found) {
    send(ctx, connection.id, { type: 'register-reject', text: 'Max ephones exceeded' });
    return;
  }
  const [tag, ephone] = found;
  const { registrations } = ctx.state.apps.cme;
  for (const [id, other] of registrations) if (other.tag === tag) registrations.delete(id);
  registrations.set(connection.id, {
    connection: connection.id,
    tag,
    mac,
    address: connection.remote,
  });
  send(ctx, connection.id, { type: 'register-ack' });
  for (const { button, dn } of ephone.buttons) {
    const number = dnNumber(ctx, dn);
    if (number !== undefined) send(ctx, connection.id, { type: 'line-stat', line: button, number });
  }
  ctx.syslog(
    `%IPPHONE-6-REGISTER: ephone-${tag} IP:${connection.remote} Socket:${connection.id} DeviceType:Phone has registered.`,
  );
}

/** The first number on a registered phone's buttons. */
function numberOf(ctx: IpContext, registration: Registration): string {
  const ephone = ephonesOf(ctx).get(registration.tag);
  for (const { dn } of ephone?.buttons ?? []) {
    const number = dnNumber(ctx, dn);
    if (number !== undefined) return number;
  }
  return '';
}

/** The registration whose phone has `number` on a button. */
function registrationFor(ctx: IpContext, number: string): Registration | undefined {
  const ephones = ephonesOf(ctx);
  for (const registration of ctx.state.apps.cme.registrations.values()) {
    const ephone = ephones.get(registration.tag);
    if (ephone?.buttons.some(({ dn }) => dnNumber(ctx, dn) === number)) return registration;
  }
  return undefined;
}

const callOf = (ctx: IpContext, connection: number) =>
  [...ctx.state.apps.cme.calls.values()].find(
    (call) => call.caller === connection || call.callee === connection,
  );

function tellState(
  ctx: IpContext,
  connection: number,
  call: number,
  state: SccpCallState,
  remote: string,
) {
  send(ctx, connection, { type: 'call-state', call, state, remote });
}

function dial(ctx: IpContext, from: Registration, digits: string) {
  const { cme } = ctx.state.apps;
  const target = registrationFor(ctx, digits);
  const id = cme.nextCall++;
  if (!target || target.connection === from.connection) {
    tellState(ctx, from.connection, id, 'invalid', digits);
    return;
  }
  if (callOf(ctx, target.connection)) {
    tellState(ctx, from.connection, id, 'busy', digits);
    return;
  }
  cme.calls.set(id, { id, caller: from.connection, callee: target.connection, state: 'ringing' });
  tellState(ctx, from.connection, id, 'ring-out', digits);
  tellState(ctx, target.connection, id, 'ring-in', numberOf(ctx, from));
}

function answer(ctx: IpContext, connection: number, id: number) {
  const { cme } = ctx.state.apps;
  const call = cme.calls.get(id);
  if (!call || call.callee !== connection || call.state !== 'ringing') return;
  call.state = 'connected';
  const caller = cme.registrations.get(call.caller);
  const callee = cme.registrations.get(call.callee);
  if (!caller || !callee) return;
  tellState(ctx, call.caller, id, 'connected', numberOf(ctx, callee));
  tellState(ctx, call.callee, id, 'connected', numberOf(ctx, caller));
  send(ctx, call.caller, { type: 'start-media', call: id, remote: callee.address, port: RTP_PORT });
  send(ctx, call.callee, { type: 'start-media', call: id, remote: caller.address, port: RTP_PORT });
}

/** One side hung up, or went away: the other hears the call end. */
function endCall(ctx: IpContext, call: CmeCall, from: number) {
  const { cme } = ctx.state.apps;
  cme.calls.delete(call.id);
  const other = call.caller === from ? call.callee : call.caller;
  if (call.state === 'connected') send(ctx, other, { type: 'stop-media', call: call.id });
  const leaving = cme.registrations.get(from);
  tellState(ctx, other, call.id, 'on-hook', leaving ? numberOf(ctx, leaving) : '');
}

/** An SCCP message from a phone. */
export function onCmeMessage(ctx: IpContext, connection: TcpConnection, message: SccpMessage) {
  if (message.type === 'register') {
    register(ctx, connection, message.deviceName);
    return;
  }
  const registration = ctx.state.apps.cme.registrations.get(connection.id);
  if (!registration) return;
  switch (message.type) {
    case 'dial':
      return dial(ctx, registration, message.digits);
    case 'offhook':
      return answer(ctx, connection.id, message.call);
    case 'onhook': {
      const call = ctx.state.apps.cme.calls.get(message.call);
      if (call && (call.caller === connection.id || call.callee === connection.id)) {
        endCall(ctx, call, connection.id);
      }
      return;
    }
    default:
      return;
  }
}

/** A phone's connection closed or dropped: it unregisters, and its call ends. */
export function onCmeSessionEnded(ctx: IpContext, connection: TcpConnection) {
  const { cme } = ctx.state.apps;
  const registration = cme.registrations.get(connection.id);
  if (!registration) return;
  const call = callOf(ctx, connection.id);
  if (call) endCall(ctx, call, connection.id);
  cme.registrations.delete(connection.id);
  ctx.syslog(
    `%IPPHONE-6-UNREGISTER_NORMAL: ephone-${registration.tag}:SEP${registration.mac.replaceAll(':', '').toUpperCase()} IP:${registration.address} Socket:${connection.id} DeviceType:Phone has unregistered normally.`,
  );
}

// Status, for `show ephone`, `show ephone-dn` and `show telephony-service`

/** What a directory number's channel is doing, as `show ephone` prints it. */
export type DnChannelState = 'IDLE' | 'RINGING' | 'ALERTING' | 'CONNECTED';

export type EphoneStatus = {
  readonly tag: number;
  readonly mac?: MacAddress;
  readonly type?: string;
  /** While registered: the phone's address and its SCCP connection. */
  readonly registered?: { readonly address: Ipv4Address; readonly socket: number };
  readonly buttons: readonly {
    readonly button: number;
    readonly dn: number;
    readonly number?: string;
    readonly state: DnChannelState;
  }[];
};

export type CmeStatus = { readonly ephones: readonly EphoneStatus[] };

function channelState(ctx: IpContext, connection: number | undefined): DnChannelState {
  const call = connection === undefined ? undefined : callOf(ctx, connection);
  if (!call) return 'IDLE';
  if (call.state === 'connected') return 'CONNECTED';
  return call.callee === connection ? 'RINGING' : 'ALERTING';
}

export function cmeStatus(ctx: IpContext): CmeStatus {
  const registrations = [...ctx.state.apps.cme.registrations.values()];
  const ephones = [...ephonesOf(ctx)].sort(([a], [b]) => a - b);
  return {
    ephones: ephones.map(([tag, ephone]) => {
      const registration = registrations.find((entry) => entry.tag === tag);
      return {
        tag,
        ...(ephone.mac && { mac: ephone.mac }),
        ...(ephone.type && { type: ephone.type }),
        ...(registration && {
          registered: { address: registration.address, socket: registration.connection },
        }),
        buttons: ephone.buttons.map(({ button, dn }) => ({
          button,
          dn,
          ...(dnNumber(ctx, dn) !== undefined && { number: dnNumber(ctx, dn) }),
          state: channelState(ctx, registration?.connection),
        })),
      };
    }),
  };
}
