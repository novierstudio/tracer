import { SCCP_MESSAGE_ID, sccpLength, type RtpPacket, type SccpMessage } from '@/engine/voice';
import { u16, u32, type Part } from './encode';

/** Dissectors for IP telephony: SCCP between a phone and CME, and RTP between two phones. */

/** Skinny writes its integers little-endian. */
const le32 = (value: number) => u32(value).reverse();

const encoder = new TextEncoder();
const text = (value: string, size: number) => {
  const bytes = [...encoder.encode(value)].slice(0, size - 1);
  return [...bytes, ...Array<number>(size - bytes.length).fill(0)];
};

const SCCP_NAMES: Record<SccpMessage['type'], string> = {
  register: 'RegisterMessage',
  'register-ack': 'RegisterAckMessage',
  'register-reject': 'RegisterRejectMessage',
  'line-stat': 'LineStatMessage',
  dial: 'KeypadButtonMessage',
  offhook: 'OffhookMessage',
  onhook: 'OnhookMessage',
  'call-state': 'CallStateMessage',
  'start-media': 'StartMediaTransmission',
  'stop-media': 'StopMediaTransmission',
};

const CALL_STATES: Record<Extract<SccpMessage, { type: 'call-state' }>['state'], string> = {
  'ring-out': 'RingOut',
  'ring-in': 'RingIn',
  connected: 'Connected',
  'on-hook': 'OnHook',
  busy: 'Busy',
  invalid: 'Invalid number',
};

/** `SCCP CallStateMessage: RingIn from 1001`: the message in one line. */
export function describeSccp(message: SccpMessage): string {
  const name = `SCCP ${SCCP_NAMES[message.type]}`;
  switch (message.type) {
    case 'register':
      return `${name}: ${message.deviceName}`;
    case 'register-reject':
      return `${name}: ${message.text}`;
    case 'line-stat':
      return `${name}: line ${message.line} is ${message.number}`;
    case 'dial':
      return `${name}: dialled ${message.digits}`;
    case 'call-state':
      return `${name}: ${CALL_STATES[message.state]}${message.remote ? `, ${message.remote}` : ''}`;
    case 'start-media':
      return `${name}: voice to ${message.remote}:${message.port}`;
    default:
      return name;
  }
}

export const describeRtp = (packet: RtpPacket) => `RTP G.711 voice, sequence ${packet.seq}`;

const SCCP_EXPLAIN: Record<SccpMessage['type'], string> = {
  register: 'The phone asks CME to register it, naming itself SEP and its MAC address.',
  'register-ack': 'CME accepts the registration. The phone is now in service.',
  'register-reject': 'CME turns the phone away, as when it has no free ephone for it.',
  'line-stat': 'CME tells the phone the directory number on one of its line buttons.',
  dial: 'The digits the user dialled. CME looks the number up among its registered phones.',
  offhook: 'The user picked up the handset to answer.',
  onhook: 'The user hung up.',
  'call-state':
    'CME tells the phone what its call is doing, so it rings, plays ringback or connects.',
  'start-media': 'CME tells the phone where to send the call’s voice: straight to the far phone.',
  'stop-media': 'CME tells the phone to stop sending voice: the call is over.',
};

function sccpFields(message: SccpMessage): Part[] {
  switch (message.type) {
    case 'register':
      return [
        {
          id: 'sccp.device',
          label: 'Device name',
          value: message.deviceName,
          explain: 'SEP and the phone’s MAC address: how CME matches it to an ephone.',
          bytes: text(message.deviceName, 16),
        },
        {
          id: 'sccp.type',
          label: 'Device type',
          value: message.deviceType,
          explain: 'The phone’s model.',
          bytes: le32(message.deviceType === 'ATA' ? 12 : 7),
        },
      ];
    case 'register-reject':
      return [
        {
          id: 'sccp.text',
          label: 'Reason',
          value: message.text,
          explain: 'Why CME refused.',
          bytes: text(message.text, 33),
        },
      ];
    case 'line-stat':
      return [
        {
          id: 'sccp.line',
          label: 'Line',
          value: String(message.line),
          explain: 'The line button.',
          bytes: le32(message.line),
        },
        {
          id: 'sccp.number',
          label: 'Directory number',
          value: message.number,
          explain: 'The number the button rings, as `ephone-dn` and `number` set it.',
          bytes: text(message.number, 24),
        },
      ];
    case 'dial':
      return [
        {
          id: 'sccp.digits',
          label: 'Digits',
          value: message.digits,
          explain: 'Each key the user pressed, in order.',
          bytes: [...message.digits].flatMap((digit) => le32(Number(digit))),
        },
      ];
    case 'offhook':
    case 'onhook':
    case 'stop-media':
      return [callField(message.call)];
    case 'call-state':
      return [
        {
          id: 'sccp.state',
          label: 'Call state',
          value: CALL_STATES[message.state],
          explain: 'What the call is doing now.',
          bytes: le32(Object.keys(CALL_STATES).indexOf(message.state) + 1),
        },
        callField(message.call),
        {
          id: 'sccp.remote',
          label: 'Far end',
          value: message.remote || 'none',
          explain: 'The number at the other end of the call.',
          bytes: [],
        },
      ];
    case 'start-media':
      return [
        callField(message.call),
        {
          id: 'sccp.remote-address',
          label: 'Remote address',
          value: `${message.remote}:${message.port}`,
          explain: 'Where the phone sends its RTP voice packets.',
          bytes: [...message.remote.split('.').map(Number), ...le32(message.port)],
        },
      ];
    default:
      return [];
  }
}

function callField(call: number): Part {
  return {
    id: 'sccp.call',
    label: 'Call',
    value: String(call),
    explain: 'The call CME set up, by its id.',
    bytes: le32(call),
  };
}

export function sccpParts(message: SccpMessage): Part[] {
  return [
    {
      id: 'sccp.length',
      label: 'Length',
      value: String(sccpLength(message) - 8),
      explain: 'The bytes after the length and reserved fields.',
      bytes: le32(sccpLength(message) - 8),
    },
    {
      id: 'sccp.id',
      label: 'Message',
      value: `0x${SCCP_MESSAGE_ID[message.type].toString(16).padStart(4, '0')} (${SCCP_NAMES[message.type]})`,
      explain: SCCP_EXPLAIN[message.type],
      bytes: [0, 0, 0, 0, ...le32(SCCP_MESSAGE_ID[message.type])],
    },
    ...sccpFields(message),
  ];
}

export function rtpParts(packet: RtpPacket): Part[] {
  return [
    {
      id: 'rtp.flags',
      label: 'Version',
      value: '2',
      explain: 'RTP version 2, with no padding, extension or contributing sources.',
      bytes: [0x80],
    },
    {
      id: 'rtp.type',
      label: 'Payload type',
      value: '0 (G.711 µ-law)',
      explain: 'The codec: 8-bit G.711 at 8000 samples a second, as Cisco phones use by default.',
      bytes: [packet.payloadType],
    },
    {
      id: 'rtp.seq',
      label: 'Sequence',
      value: String(packet.seq),
      explain: 'Counts up by one per packet, so the far phone can put them in order.',
      bytes: u16(packet.seq & 0xffff),
    },
    {
      id: 'rtp.timestamp',
      label: 'Timestamp',
      value: String(packet.timestamp),
      explain: 'The first sample’s time, counted at the codec’s 8000 samples a second.',
      bytes: u32(packet.timestamp),
    },
    {
      id: 'rtp.ssrc',
      label: 'SSRC',
      value: String(packet.ssrc),
      explain: 'Names the stream, so the far phone can tell it from any other.',
      bytes: u32(packet.ssrc),
    },
    {
      id: 'rtp.voice',
      label: 'Voice',
      value: '160 bytes',
      explain: 'The sampled audio. Tracer does not model the sound itself, only that it flows.',
      bytes: [],
    },
  ];
}
