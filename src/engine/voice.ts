import type { Ipv4Address } from '@/model';

/**
 * IP telephony as plain data like every PDU: SCCP (Skinny), which a phone and Cisco Unified CME
 * speak over TCP to register and set up calls, and RTP, which carries the voice between the two
 * phones over UDP once a call connects.
 */

/** Where a phone sends and takes RTP. */
export const RTP_PORT = 16384;

/** How often a connected phone sends a voice packet. Real phones send one every 20 ms. */
export const RTP_INTERVAL_MS = 500;

/** What CME tells a phone its call is doing. */
export type SccpCallState =
  /** The far phone is ringing: the caller hears ringback. */
  | 'ring-out'
  /** Someone is calling this phone. */
  | 'ring-in'
  | 'connected'
  /** The call ended: the far end hung up. */
  | 'on-hook'
  /** The far phone is on another call. */
  | 'busy'
  /** No registered phone has the number dialled. */
  | 'invalid';

/** One SCCP message, by what Skinny names it. */
export type SccpMessage = { readonly kind: 'sccp' } &
  /** RegisterMessage: the phone names itself, `SEP` and its MAC, and its model. */
  (
    | { readonly type: 'register'; readonly deviceName: string; readonly deviceType: string }
    | { readonly type: 'register-ack' }
    | { readonly type: 'register-reject'; readonly text: string }
    /** LineStatMessage: the directory number on one of the phone's line buttons. */
    | { readonly type: 'line-stat'; readonly line: number; readonly number: string }
    /** The digits the user dialled, as KeypadButton messages carry them one by one. */
    | { readonly type: 'dial'; readonly digits: string }
    /** OffhookMessage: the user picked up to answer `call`. */
    | { readonly type: 'offhook'; readonly call: number }
    /** OnhookMessage: the user hung up. */
    | { readonly type: 'onhook'; readonly call: number }
    /** CallStateMessage, with the far end's number. */
    | {
        readonly type: 'call-state';
        readonly call: number;
        readonly state: SccpCallState;
        readonly remote: string;
      }
    /** StartMediaTransmission: send the call's voice to this address and port. */
    | {
        readonly type: 'start-media';
        readonly call: number;
        readonly remote: Ipv4Address;
        readonly port: number;
      }
    /** StopMediaTransmission. */
    | { readonly type: 'stop-media'; readonly call: number }
  );

export type SccpType = SccpMessage['type'];

/** A message's fields without its `kind`, for the code that builds one. */
export type SccpBody = SccpMessage extends infer M
  ? M extends unknown
    ? Omit<M, 'kind'>
    : never
  : never;

/** Skinny's message ids, as the PDU inspector shows them. */
export const SCCP_MESSAGE_ID: Record<SccpType, number> = {
  register: 0x0001,
  'register-ack': 0x0081,
  'register-reject': 0x009d,
  'line-stat': 0x0092,
  dial: 0x0003,
  offhook: 0x0006,
  onhook: 0x0007,
  'call-state': 0x0111,
  'start-media': 0x008a,
  'stop-media': 0x008b,
};

/** An RTP packet of G.711 voice (RFC 3550). Its audio is not modelled, only that it flows. */
export type RtpPacket = {
  readonly kind: 'rtp';
  /** 0 is G.711 µ-law. */
  readonly payloadType: 0;
  readonly seq: number;
  readonly timestamp: number;
  readonly ssrc: number;
};

/**
 * The bytes a message takes on the wire: Skinny's 12-byte header and its fields. Close to the real
 * sizes, which vary with version.
 */
export function sccpLength(message: SccpMessage): number {
  switch (message.type) {
    case 'register':
      return 12 + 28;
    case 'register-ack':
      return 12 + 16;
    case 'register-reject':
      return 12 + 33;
    case 'line-stat':
      return 12 + 64;
    case 'dial':
      return 12 + 12 * message.digits.length;
    case 'offhook':
    case 'onhook':
    case 'stop-media':
      return 12 + 8;
    case 'call-state':
      return 12 + 12;
    case 'start-media':
      return 12 + 28;
  }
}

/** A phone's name to CME: `SEP` and its MAC in upper-case hex, as `SEP000C85A82D01`. */
export const sccpDeviceName = (mac: string) => `SEP${mac.replaceAll(':', '').toUpperCase()}`;
