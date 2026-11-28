import type { DeviceId, Dlci } from '@/model';
import type { EthernetFrame, HdlcFrame } from './pdu';

/**
 * Everything that can cross a link. Frames are plain, structured-cloneable values: they cross to
 * the main thread in the event log and drive the PDU inspector. Never edit a frame after sending
 * it; build a new one. Protocol layers add their variants to this union.
 */
export type Frame = HelloFrame | EthernetFrame | HdlcFrame | LmiFrame;

/** The engine's link test frame. It carries no protocol and proves that a frame crosses a link. */
export type HelloFrame = {
  readonly kind: 'hello';
  readonly origin: DeviceId;
  readonly seq: number;
};

/** One virtual circuit in an LMI status message: its DLCI on this port, and whether it is up. */
export type LmiPvc = { readonly dlci: Dlci; readonly active: boolean };

/**
 * A Frame Relay switch's LMI full status message to the router on one of its serial ports: every
 * circuit configured on that port, as Cisco LMI reports it on each keepalive.
 */
export type LmiFrame = { readonly kind: 'lmi'; readonly pvcs: readonly LmiPvc[] };
