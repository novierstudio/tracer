// No runtime imports: the simulation worker uses these, and must not pull in zod.

/** The most ephones and directory numbers Packet Tracer's CME takes. */
export const MAX_EPHONES = 240;
export const MAX_DNS = 720;

/** The TCP port CME listens on for SCCP phones unless `ip source-address ... port` says otherwise. */
export const SCCP_PORT = 2000;
