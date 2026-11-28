import type { SimModule } from '../module';

/**
 * A DSL or cable modem: it bridges the Ethernet frames on its Ethernet port, Port 0, to its line,
 * Port 1, and back, unchanged. It learns nothing and has no address of its own.
 */
export const modemModule: SimModule<null> = {
  id: 'modem',
  init: () => null,
  onFrame(ctx, port, frame) {
    if (frame.kind !== 'ethernet') return;
    for (const out of ctx.device.ports) {
      if (out.id !== port && ctx.portUp(out.id)) ctx.send(out.id, frame);
    }
  },
};
