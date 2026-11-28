import { hubModule } from './hub';
import { bridgeModule } from './l2/bridge';
import { discoveryModule } from './l2/discovery';
import { switchingModule } from './l2/switching';
import { vtpModule } from './l2/vtp';
import { hsrpModule } from './l3/hsrp';
import { ipModule } from './l3/ip';
import { ipv6Module } from './l3v6/ipv6';
import type { Stacks } from './module';
import { snifferModule } from './sniffer';
import { asaSwitchModule } from './security/asaSwitch';
import { cloudModule } from './wan/cloud';
import { frameRelayModule } from './wan/frameRelay';
import { modemModule } from './wan/modem';
import { eigrpModule } from './routing/eigrp/eigrp';
import { ospfModule } from './routing/ospf/ospf';
import { ripModule } from './routing/rip';

/** The protocol modules each kind of device runs in the app. Protocol layers register here. */
export const STACKS: Stacks = {
  router: [
    ipModule,
    ipv6Module,
    ripModule,
    ospfModule,
    eigrpModule,
    discoveryModule,
    hsrpModule,
    frameRelayModule,
  ],
  switch: [
    switchingModule,
    ipModule,
    ripModule,
    ospfModule,
    eigrpModule,
    discoveryModule,
    vtpModule,
    hsrpModule,
  ],
  pc: [ipModule, ipv6Module],
  server: [ipModule, ipv6Module],
  hub: [hubModule],
  accessPoint: [bridgeModule],
  // A home router switches its LAN, then routes, serves DHCP and translates as a router does.
  wirelessRouter: [bridgeModule, ipModule],
  centralOffice: [bridgeModule, ipModule],
  // A lightweight AP bridges its clients once it joins a controller, which its IP stack finds.
  lightweightAp: [bridgeModule, ipModule],
  wlc: [ipModule],
  cellTower: [bridgeModule],
  ipPhone: [bridgeModule, ipModule],
  analogPhone: [],
  sniffer: [snifferModule],
  // An ASA 5505 switches between its ports per VLAN, then routes and filters as a firewall.
  firewall: [asaSwitchModule, ipModule],
  cloud: [cloudModule],
  modem: [modemModule],
  // A coaxial splitter passes every frame to its other ports, as a modem does.
  splitter: [modemModule],
};
