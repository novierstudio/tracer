import type { MacAddress, PortId, VlanId } from '@/model';
import { asaPortVlan, isAsaSwitchPort } from '@/model/asa';
import type { SimModule } from '../module';
import { BROADCAST_MAC } from '../pdu';

/** Where the switch last heard each address, by VLAN and MAC. */
export type AsaSwitchState = { readonly macs: Map<string, PortId> };

const key = (vlan: VlanId, mac: MacAddress) => `${vlan} ${mac}`;

const isGroup = (mac: MacAddress) => (parseInt(mac.slice(0, 2), 16) & 1) === 1;

/**
 * An ASA 5505's built-in switch: a learning bridge per VLAN between its switch ports, so hosts on
 * the same VLAN reach each other without the firewall. A frame for the ASA's own MAC, or a
 * broadcast, is also left to its IP stack, which answers on the VLAN's interface. A 5506-X has no
 * switch ports, so this never forwards on one.
 */
export const asaSwitchModule: SimModule<AsaSwitchState> = {
  id: 'asa-switch',
  init: () => ({ macs: new Map() }),
  onFrame(ctx, port, frame) {
    const { device } = ctx;
    if (frame.kind !== 'ethernet' || frame.tag || device.kind !== 'firewall') return;
    if (!isAsaSwitchPort(port)) return;
    const vlan = asaPortVlan(device.config, port);
    if (!isGroup(frame.src)) ctx.state.macs.set(key(vlan, frame.src), port);
    if (device.ports.some((own) => 'mac' in own && own.mac === frame.dst)) return;
    const passes = (out: PortId) =>
      out !== port &&
      isAsaSwitchPort(out) &&
      asaPortVlan(device.config, out) === vlan &&
      ctx.portUp(out);
    const known =
      frame.dst === BROADCAST_MAC ? undefined : ctx.state.macs.get(key(vlan, frame.dst));
    if (known !== undefined) {
      if (passes(known)) ctx.send(known, frame);
      return;
    }
    for (const out of device.ports) if (passes(out.id)) ctx.send(out.id, frame);
  },
  onLinkChange(ctx, port, up) {
    if (up) return;
    for (const [entry, at] of ctx.state.macs) if (at === port) ctx.state.macs.delete(entry);
  },
  onConfigChange(ctx) {
    // A port moved to another VLAN forgets what it learned in the old one.
    ctx.state.macs.clear();
  },
};
