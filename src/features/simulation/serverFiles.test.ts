// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { SimEventBatch } from '@/engine/api';
import type { SimTime } from '@/engine/core/time';
import type { EventId, ServerFilesEvent } from '@/engine/events';
import { buildOffice } from '@/features/inspector/testing';
import { serverServices } from '@/model';
import { createEditorStore } from '@/model/store';
import { trackServerFiles } from './serverFiles';

const backup = { name: 'R1-confg', content: 'hostname R1\n' };

function setup() {
  const lab = buildOffice();
  const store = createEditorStore({ topology: lab.topology });
  let listener: ((batch: SimEventBatch) => void) | undefined;
  const stop = trackServerFiles(
    {
      onBatch: (next) => {
        listener = next;
        return () => {};
      },
    },
    store,
  );
  const send = (...events: Omit<ServerFilesEvent, 'kind' | 'id' | 'time' | 'device'>[]) =>
    listener!({
      events: events.map((event, index) => ({
        kind: 'server-files',
        id: index as EventId,
        time: 0 as SimTime,
        device: lab.server.id,
        ...event,
      })),
    } as unknown as SimEventBatch);
  const services = () => {
    const device = store.getState().topology.devices[lab.server.id];
    if (device?.kind !== 'server') throw new Error('Server1 is not a server');
    return serverServices(device.config);
  };
  const undoSteps = () => store.temporal.getState().pastStates.length;
  return { send, services, undoSteps, stop };
}

describe('trackServerFiles', () => {
  it('writes the files an upload leaves on the server into its config', () => {
    const { send, services, stop } = setup();
    send({ service: 'tftp', files: [backup] });
    expect(services().tftp.files).toEqual([backup]);
    expect(services().ftp.files).toEqual([]);

    send({ service: 'ftp', files: [backup] });
    expect(services().ftp.files).toEqual([backup]);
    // The services it did not touch keep their factory settings.
    expect(services().http.enabled).toBe(true);
    stop();
  });

  it('changes nothing when an event replays files the config has', () => {
    const { send, undoSteps, stop } = setup();
    send({ service: 'tftp', files: [backup] });
    const steps = undoSteps();
    send({ service: 'tftp', files: [backup] });
    expect(undoSteps()).toBe(steps);
    stop();
  });
});
