// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ServerStatus, SimEventBatch } from '@/engine/api';
import { buildOffice } from '@/features/inspector/testing';
import type { DeviceId, Ipv4Address, Result } from '@/model';
import { serverStatuses, trackServerStatus } from './serverStatus';

afterEach(() => serverStatuses.setState({}, true));

describe('trackServerStatus', () => {
  it('asks each server for its status, again after a batch that logged something', async () => {
    const { topology, server } = buildOffice();
    let status: ServerStatus = { clock: 0, syslog: [], mailboxes: {} };
    let batch: ((batch: SimEventBatch) => void) | undefined;
    const serverStatus = vi.fn<(device: DeviceId) => Promise<Result<ServerStatus, never>>>(
      async () => ({ ok: true, value: status }),
    );
    const client = {
      sim: { serverStatus },
      onBatch: (listener: (batch: SimEventBatch) => void) => {
        batch = listener;
        return () => {};
      },
    } as unknown as Parameters<typeof trackServerStatus>[0];
    const stop = trackServerStatus(client, {
      getState: () => ({ topology }),
      subscribe: () => () => {},
    });
    await vi.waitFor(() => expect(serverStatuses.getState()[server.id]).toEqual(status));
    expect(serverStatus.mock.calls.map(([device]) => device)).toEqual([server.id]);

    status = {
      clock: 1000,
      syslog: [{ time: '*Mar  1 00:00:01.000', host: '192.168.1.1' as Ipv4Address, message: 'hi' }],
      mailboxes: { alice: 1 },
    };
    batch!({ events: [{}] } as unknown as SimEventBatch);
    await vi.waitFor(() => expect(serverStatuses.getState()[server.id]).toEqual(status));
    stop();
  });
});
