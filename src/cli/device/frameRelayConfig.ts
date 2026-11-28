import type { RoutedInterface } from '../../model';

/** The running-config lines of a port's Frame Relay maps, in the order they were entered. */
export function frameRelayMapLines(config: RoutedInterface): string[] {
  return (config.frameRelay?.maps ?? []).map(
    (entry) =>
      ` frame-relay map ip ${entry.address} ${entry.dlci}${entry.broadcast ? ' broadcast' : ''}`,
  );
}
