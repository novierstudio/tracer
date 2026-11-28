import type { Ipv4Address, VlanId } from '@/model';
import { SCCP_PORT } from '@/model/telephony';
import { ms } from '../core/time';
import type { CdpPacket, Ipv4Packet, UdpDatagram } from '../pdu';
import {
  RTP_INTERVAL_MS,
  RTP_PORT,
  sccpDeviceName,
  type SccpBody,
  type SccpMessage,
} from '../voice';
import { hostAddressingOf, timerKey, type IpContext } from './context';
import { DHCP_STOPPED, reconcileDhcp } from './dhcpClient';
import { hostPort } from './hostAddress';
import { originate } from './output';
import { tcpConnect, tcpSend } from './tcpStack';
import { udp } from './udp';

/**
 * An IP phone, or a VoIP adapter for an analog phone. Once DHCP gives it an address and option
 * 150's TFTP server, it registers there by SCCP, as with Cisco Unified CME, and takes the numbers
 * on its buttons. CME then sets up its calls; while one is connected, the phone sends RTP straight
 * to the far phone.
 */

export type PhoneRegistration =
  | { readonly kind: 'unregistered' }
  | { readonly kind: 'registering'; readonly server: Ipv4Address; readonly connection: number }
  | {
      readonly kind: 'registered';
      readonly server: Ipv4Address;
      readonly connection: number;
      /** The directory number on each line button, by button from 1. */
      readonly lines: readonly string[];
    }
  /** CME turned it away, as when it has no free ephone. It tries again later. */
  | { readonly kind: 'rejected'; readonly text: string };

/** Where the phone's call is, as its screen shows it. */
export type PhoneCall =
  | { readonly kind: 'idle' }
  /** Digits sent; waiting for CME to say what happened. */
  | { readonly kind: 'dialing'; readonly number: string }
  | { readonly kind: 'ring-out'; readonly call: number; readonly remote: string }
  | { readonly kind: 'ring-in'; readonly call: number; readonly remote: string }
  | {
      readonly kind: 'connected';
      readonly call: number;
      readonly remote: string;
      readonly media?: { readonly address: Ipv4Address; readonly port: number };
    }
  /** The call could not go through. The phone shows why until it is hung up. */
  | { readonly kind: 'failed'; readonly number: string; readonly reason: 'busy' | 'invalid' };

export type PhoneState = {
  /** The voice VLAN the switch advertised by CDP: the phone tags its own frames with it. */
  voiceVlan?: VlanId;
  registration: PhoneRegistration;
  call: PhoneCall;
  /** RTP packets sent and heard in the current call. */
  rtpSent: number;
  rtpHeard: number;
};

export const emptyPhone = (): PhoneState => ({
  registration: { kind: 'unregistered' },
  call: { kind: 'idle' },
  rtpSent: 0,
  rtpHeard: 0,
});

/** What a user does with the handset. */
export type PhoneAction =
  | { readonly kind: 'dial'; readonly number: string }
  | { readonly kind: 'answer' }
  | { readonly kind: 'hang-up' };

/** How often an unregistered phone looks for its call agent. */
const REGISTER_RETRY = ms(2000);

const sccpTimer = timerKey({ kind: 'app', name: 'sccp' });
const rtpTimer = timerKey({ kind: 'app', name: 'rtp' });

/** A phone boots looking for its call agent. */
export function bootPhone(ctx: Pick<IpContext, 'device' | 'setTimer'>) {
  if (ctx.device.kind === 'ipPhone') ctx.setTimer(sccpTimer, ms(1000));
}

function send(ctx: IpContext, message: SccpBody) {
  const { registration } = ctx.state.apps.phone;
  if (registration.kind !== 'registered' && registration.kind !== 'registering') return;
  const connection = ctx.state.transport.connections.get(registration.connection);
  if (connection) tcpSend(ctx, connection, { kind: 'sccp', ...message } as SccpMessage);
}

/** The registration timer: with an address and a TFTP server from DHCP, register with it. */
export function onPhoneTimer(ctx: IpContext) {
  const { phone } = ctx.state.apps;
  if (phone.registration.kind === 'registered' || phone.registration.kind === 'registering') return;
  ctx.setTimer(sccpTimer, REGISTER_RETRY);
  const host = hostAddressingOf(ctx);
  const server = host?.kind === 'leased' ? host.tftpServers?.[0] : undefined;
  if (!server) return;
  const connection = tcpConnect(ctx, server, SCCP_PORT, { kind: 'app', app: 'sccp-client', id: 0 });
  phone.registration = { kind: 'registering', server, connection: connection.id };
}

/**
 * A CDP advertisement from the switch. A new voice VLAN moves the phone into it: it asks DHCP
 * again there, tagged, as a phone does once CDP names its VLAN. A voice VLAN that is the port's
 * access VLAN needs no tag.
 */
export function onPhoneCdp(ctx: IpContext, packet: CdpPacket) {
  const { phone } = ctx.state.apps;
  const voiceVlan = packet.voiceVlan === packet.nativeVlan ? undefined : packet.voiceVlan;
  if (voiceVlan === phone.voiceVlan) return;
  phone.voiceVlan = voiceVlan;
  ctx.state.dhcp = DHCP_STOPPED;
  reconcileDhcp(ctx);
  if (phone.registration.kind !== 'unregistered') onPhoneSessionEnded(ctx);
}

/** The connection to CME is up: the phone registers by its MAC. */
export function onPhoneConnected(ctx: IpContext) {
  if (ctx.device.kind !== 'ipPhone') return;
  const port = hostPort(ctx.device);
  if (!port) return;
  send(ctx, {
    type: 'register',
    deviceName: sccpDeviceName(port.mac),
    deviceType: ctx.device.model === 'home-voip' ? 'ATA' : '7960',
  });
}

function stopMedia(ctx: IpContext) {
  ctx.clearTimer(rtpTimer);
}

function setCall(ctx: IpContext, call: PhoneCall) {
  const { phone } = ctx.state.apps;
  if (call.kind !== 'connected') stopMedia(ctx);
  if (call.kind === 'idle' || call.kind === 'ring-in' || call.kind === 'dialing') {
    phone.rtpSent = 0;
    phone.rtpHeard = 0;
  }
  phone.call = call;
}

/** A message from CME. */
export function onPhoneMessage(ctx: IpContext, message: SccpMessage) {
  const { phone } = ctx.state.apps;
  const { registration } = phone;
  switch (message.type) {
    case 'register-ack':
      if (registration.kind === 'registering') {
        phone.registration = { ...registration, kind: 'registered', lines: [] };
      }
      return;
    case 'register-reject':
      phone.registration = { kind: 'rejected', text: message.text };
      ctx.setTimer(sccpTimer, REGISTER_RETRY);
      return;
    case 'line-stat':
      if (registration.kind === 'registered') {
        const lines = [...registration.lines];
        lines[message.line - 1] = message.number;
        phone.registration = { ...registration, lines };
      }
      return;
    case 'call-state':
      return onCallState(ctx, message);
    case 'start-media':
      if (phone.call.kind === 'connected' && phone.call.call === message.call) {
        setCall(ctx, { ...phone.call, media: { address: message.remote, port: message.port } });
        sendRtp(ctx);
      }
      return;
    case 'stop-media':
      stopMedia(ctx);
      return;
    default:
      return;
  }
}

function onCallState(ctx: IpContext, message: Extract<SccpMessage, { type: 'call-state' }>) {
  const { call: current } = ctx.state.apps.phone;
  const { call, remote } = message;
  switch (message.state) {
    case 'ring-out':
      return setCall(ctx, { kind: 'ring-out', call, remote });
    case 'ring-in':
      // A phone already on a call does not ring; CME tells the caller it is busy.
      if (current.kind === 'idle') setCall(ctx, { kind: 'ring-in', call, remote });
      return;
    case 'connected':
      return setCall(ctx, { kind: 'connected', call, remote });
    case 'on-hook':
      if ('call' in current && current.call === call) setCall(ctx, { kind: 'idle' });
      return;
    case 'busy':
    case 'invalid':
      if (current.kind === 'dialing') {
        setCall(ctx, { kind: 'failed', number: current.number, reason: message.state });
      }
      return;
  }
}

/** Sends the next voice packet to the far phone, and schedules the one after. */
function sendRtp(ctx: IpContext) {
  const { phone } = ctx.state.apps;
  const { call } = phone;
  if (call.kind !== 'connected' || !call.media) return;
  const seq = phone.rtpSent++;
  const packet = {
    kind: 'rtp',
    payloadType: 0,
    seq,
    timestamp: seq * 160,
    ssrc: call.call,
  } as const;
  originate(ctx, call.media.address, udp(RTP_PORT, call.media.port, packet));
  ctx.setTimer(rtpTimer, ms(RTP_INTERVAL_MS));
}

export const onRtpTimer = sendRtp;

/** A voice packet from the far phone. */
export function onRtp(ctx: IpContext, _packet: Ipv4Packet, datagram: UdpDatagram) {
  const { phone } = ctx.state.apps;
  if (datagram.dstPort === RTP_PORT && phone.call.kind === 'connected') phone.rtpHeard++;
}

/** The user dials, answers or hangs up. */
export function phoneAction(ctx: IpContext, action: PhoneAction) {
  const { phone } = ctx.state.apps;
  const { call } = phone;
  if (phone.registration.kind !== 'registered') return;
  switch (action.kind) {
    case 'dial':
      if (call.kind !== 'idle' || !/^\d{1,16}$/.test(action.number)) return;
      setCall(ctx, { kind: 'dialing', number: action.number });
      send(ctx, { type: 'dial', digits: action.number });
      return;
    case 'answer':
      if (call.kind === 'ring-in') send(ctx, { type: 'offhook', call: call.call });
      return;
    case 'hang-up':
      if (call.kind === 'ring-out' || call.kind === 'ring-in' || call.kind === 'connected') {
        send(ctx, { type: 'onhook', call: call.call });
      }
      setCall(ctx, { kind: 'idle' });
      return;
  }
}

/** The connection to CME closed or dropped: the phone is unregistered and tries again. */
export function onPhoneSessionEnded(ctx: IpContext) {
  const { phone } = ctx.state.apps;
  phone.registration = { kind: 'unregistered' };
  setCall(ctx, { kind: 'idle' });
  ctx.setTimer(sccpTimer, REGISTER_RETRY);
}

/** What the phone's screen shows. */
export type PhoneStatus = {
  readonly registration: PhoneRegistration['kind'];
  /** The number on line 1, once registered. */
  readonly number?: string;
  readonly call: PhoneCall;
  readonly rtpSent: number;
  readonly rtpHeard: number;
};

export function phoneStatus(ctx: IpContext): PhoneStatus {
  const { registration, call, rtpSent, rtpHeard } = ctx.state.apps.phone;
  const number = registration.kind === 'registered' ? registration.lines[0] : undefined;
  return {
    registration: registration.kind,
    ...(number !== undefined && { number }),
    call,
    rtpSent,
    rtpHeard,
  };
}
