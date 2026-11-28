import type { PortId } from '@/model';
import type { SimTime } from './core/time';
import type { Frame } from './frame';
import type { SimModule } from './module';

/** A frame the sniffer saw: when, on which port it arrived, and the frame itself. */
export type CapturedFrame = {
  readonly time: SimTime;
  readonly port: PortId;
  readonly frame: Frame;
};

/** The most frames a sniffer keeps. The oldest go first, as a capture buffer drops them. */
export const CAPTURE_LIMIT = 500;

export type SnifferState = { readonly captured: CapturedFrame[] };

/**
 * Packet Tracer's Sniffer: it sits in the middle of a link, passes every frame from one port out
 * of the other unchanged, and keeps a copy of each for its GUI to list.
 */
export const snifferModule: SimModule<SnifferState> = {
  id: 'sniffer',
  init: () => ({ captured: [] }),
  onFrame(ctx, port, frame) {
    const { captured } = ctx.state;
    captured.push({ time: ctx.now, port, frame });
    if (captured.length > CAPTURE_LIMIT) captured.splice(0, captured.length - CAPTURE_LIMIT);
    for (const out of ctx.device.ports) {
      if (out.id !== port && ctx.portUp(out.id)) ctx.send(out.id, frame);
    }
  },
};
