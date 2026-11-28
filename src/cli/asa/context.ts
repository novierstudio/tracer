import type { Draft } from 'immer';
import type { Device } from '../../model';
import type { EngineQueryKind, EngineStream, Render } from '../device/query';

export type AsaDevice = Extract<Device, { kind: 'firewall' }>;

/** Input an ASA command waits for: `enable`'s password, which an ASA always asks for. */
export type AsaPending = { readonly kind: 'enable-password'; readonly attempts: number };

/** What an ASA command handler gets. The session commits its edits as one step. */
export interface AsaContext {
  readonly device: Draft<AsaDevice>;
  /** Refuses the command with `message`: its edits are dropped and the mode does not change. */
  reject(message: string): readonly string[];
  ask(pending: AsaPending): readonly string[];
  /** Marks a show command that reads live state; returns its config-only output. */
  query<K extends EngineQueryKind>(kind: K, render: Render<K, AsaDevice>): readonly string[];
  /** Marks a command whose output streams from the simulation, as `ping`'s does. */
  stream(stream: EngineStream): void;
}

/** How an ASA marks a line it could not parse. Refused with it, a caret marks the first argument. */
export const ASA_INVALID = "ERROR: % Invalid input detected at '^' marker.";
