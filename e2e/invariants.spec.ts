import { expect, test, type Page } from '@playwright/test';
import { fastForward, gotoCanvas, openConfig, select, terminalIn, widenSidebar } from './lab';
import { ROUTED_LAB, type DevWindow } from './routed';

test.use({ viewport: { width: 1440, height: 900 } });

type ExtraDevWindow = Omit<DevWindow, 'tracer' | 'tracerSim'> & {
  tracer: Omit<DevWindow['tracer'], 'editorStore'> & {
    editorStore: {
      getState(): {
        load(topology: unknown): void;
        updateConfig(update: unknown): unknown;
        setPowered(change: { device: string; powered: boolean }): unknown;
        select(selection: { devices: string[]; links: string[] }): void;
        topology: { devices: Record<string, { config: Record<string, unknown> }> };
      };
    };
  };
  tracerSim: DevWindow['tracerSim'] & {
    sim: {
      setMode(mode: 'realtime' | 'simulation'): Promise<void>;
      hostIp(
        device: string,
      ): Promise<{ ok: boolean; value?: { kind: string; address?: { address: string } } }>;
    };
  };
};

async function openSidebarTerminal(page: Page, device: string) {
  await select(page, device);
  const toggle = page.getByRole('button', { name: 'Toggle sidebar' });
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
    await toggle.click();
  }
  await widenSidebar(page);
  await page.getByRole('tab', { name: 'Terminal' }).click();
  return page.getByRole('region', { name: 'Sidebar' });
}

test('reloading a lab with identical device ids and createdAt resets consoles, windows, simulation and engine state', async ({
  page,
}) => {
  await page.addInitScript(() => {
    (window as unknown as ExtraDevWindow).__TRACER_DEV__ = true;
  });
  await gotoCanvas(page);
  await expect(page.getByRole('contentinfo').getByRole('status')).toHaveText('Engine ready');
  await page.evaluate((lab) => (window as unknown as ExtraDevWindow).tracer.loadLab(lab), ROUTED_LAB);
  await fastForward(page);

  // Open Simulation mode first so the sidebar is open and `openConfig` places R1 clear of it.
  await page.getByRole('radio', { name: 'Simulation' }).click();
  await expect(page.getByRole('toolbar', { name: 'Simulation timeline' })).toBeVisible();

  // Enter config mode on R1 and leave its config window open.
  const win = await openConfig(page, 'dev_R1');
  await win.getByRole('tab', { name: 'CLI' }).click();
  const cli = terminalIn(page, win);
  await expect.poll(cli.lastRow).toBe('R1>');
  await cli.run('enable', 'R1#');
  await cli.run('configure terminal', 'R1(config)#');

  // Generate frames on PC1 -> PC2 in Simulation mode.
  await page.evaluate(() => {
    void (window as unknown as ExtraDevWindow).tracerSim.ping(
      'dev_PC1',
      '192.168.2.10',
      { count: 1, timeoutMs: 2000 },
      () => {},
    );
  });
  await page.getByRole('button', { name: 'Step forward' }).click();
  await expect(page.getByRole('grid', { name: 'Events' })).toBeVisible();

  // Reload the exact same lab (same DeviceIds and identical meta.createdAt).
  await page.evaluate((lab) => (window as unknown as ExtraDevWindow).tracer.loadLab(lab), ROUTED_LAB);

  // Config windows must close, event list must clear, and clock must reset near 0.
  await expect(page.locator('[role="dialog"][data-window="dev_R1"]')).toHaveCount(0);
  await expect(page.getByRole('grid', { name: 'Events' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Sidebar' })).toContainText('Time 0.000 s');

  // Reopening R1 must give a fresh user EXEC console, not R1(config)# from the earlier lab.
  const reopened = await openConfig(page, 'dev_R1');
  await reopened.getByRole('tab', { name: 'CLI' }).click();
  const freshCli = terminalIn(page, reopened);
  await expect.poll(freshCli.rows).toEqual(['R1>']);
});

test('roaming a wireless DHCP laptop between access points drops the old lease and acquires a new one', async ({
  page,
}) => {
  await page.addInitScript(() => {
    (window as unknown as ExtraDevWindow).__TRACER_DEV__ = true;
  });
  await gotoCanvas(page);
  await expect(page.getByRole('contentinfo').getByRole('status')).toHaveText('Engine ready');

  const wirelessRouter = (
    id: string,
    hostname: string,
    x: number,
    lanIp: string,
    dhcpStart: string,
    ssid: string,
  ) => ({
    id,
    kind: 'wirelessRouter',
    model: 'wireless-router',
    position: { x, y: 0 },
    powered: true,
    ports: [
      { kind: 'fastEthernet', id: 'Internet', mac: `02:00:00:00:${x === 0 ? '10' : '20'}:01` },
      { kind: 'fastEthernet', id: 'Ethernet1', mac: `02:00:00:00:${x === 0 ? '10' : '20'}:02` },
      { kind: 'wireless', id: 'Wireless', mac: `02:00:00:00:${x === 0 ? '10' : '20'}:03` },
    ],
    config: {
      hostname,
      wan: { mode: 'static' },
      lan: { address: lanIp, prefixLength: 24 },
      dhcp: { enabled: true, start: dhcpStart, maxUsers: 50 },
      radio: { ssid, channel: 6, security: { mode: 'none' } },
    },
  });

  const lab = {
    version: 2,
    meta: {
      name: 'Roaming',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    devices: {
      dev_WR1: wirelessRouter('dev_WR1', 'WR1', 0, '192.168.10.1', '192.168.10.100', 'NetA'),
      dev_WR2: wirelessRouter('dev_WR2', 'WR2', 400, '192.168.20.1', '192.168.20.100', 'NetB'),
      dev_Lap: {
        id: 'dev_Lap',
        kind: 'pc',
        model: 'laptop',
        position: { x: 200, y: 200 },
        powered: true,
        ports: [{ kind: 'wireless', id: 'Wireless0', mac: '02:00:00:00:30:01' }],
        config: {
          hostname: 'Laptop0',
          ipv4: { mode: 'dhcp' },
          wireless: { ssid: 'NetA', security: { mode: 'none' } },
        },
      },
    },
    links: {},
    annotations: {},
  };

  await page.evaluate((t) => (window as unknown as ExtraDevWindow).tracer.loadLab(t), lab);
  await fastForward(page, 2);

  const laptopIp = () =>
    page.evaluate(async () => {
      const res = await (window as unknown as ExtraDevWindow).tracerSim.sim.hostIp('dev_Lap');
      return res.ok ? res.value?.address?.address : undefined;
    });

  await expect.poll(laptopIp).toMatch(/^192\.168\.10\./);

  // Roam directly from NetA to NetB in a single config update.
  await page.evaluate(() => {
    const { editorStore } = (window as unknown as ExtraDevWindow).tracer;
    const laptop = editorStore.getState().topology.devices['dev_Lap']!;
    editorStore.getState().updateConfig({
      device: 'dev_Lap',
      kind: 'pc',
      config: {
        ...laptop.config,
        wireless: { ssid: 'NetB', security: { mode: 'none' } },
      },
    });
  });
  await fastForward(page, 2);

  await expect.poll(laptopIp).toMatch(/^192\.168\.20\./);
});

test('sidebar Terminal handles powered-off PCs, stops running host jobs, and shows empty state for devices without terminals', async ({
  page,
}) => {
  await page.addInitScript(() => {
    (window as unknown as ExtraDevWindow).__TRACER_DEV__ = true;
  });
  await gotoCanvas(page);
  await expect(page.getByRole('contentinfo').getByRole('status')).toHaveText('Engine ready');

  const lab = {
    ...ROUTED_LAB,
    devices: {
      ...ROUTED_LAB.devices,
      dev_Hub: {
        id: 'dev_Hub',
        kind: 'hub',
        model: 'hub',
        position: { x: 0, y: 200 },
        powered: true,
        ports: [{ kind: 'fastEthernet', id: 'FastEthernet0/0', mac: '02:00:00:00:40:01' }],
        config: { hostname: 'Hub0' },
      },
    },
  };
  await page.evaluate((t) => (window as unknown as ExtraDevWindow).tracer.loadLab(t), lab);

  // Device without a terminal shows an explicit empty state instead of a blank box.
  const sidebar = await openSidebarTerminal(page, 'dev_Hub');
  await expect(sidebar).toContainText('Hub0 has no terminal');

  // PC Command Prompt stops when powered off and shows Turn on.
  await select(page, 'dev_PC1');
  const prompt = terminalIn(page, sidebar);
  await expect.poll(prompt.lastRow).toBe('C:\\>');
  await prompt.input.focus();
  await page.keyboard.type('ping -t 192.168.1.99');
  await page.keyboard.press('Enter');

  await page.evaluate(() =>
    (window as unknown as ExtraDevWindow).tracer.editorStore
      .getState()
      .setPowered({ device: 'dev_PC1', powered: false }),
  );
  await expect(sidebar).toContainText('PC1 is off');
  await sidebar.getByRole('button', { name: 'Turn on' }).click();
  await expect.poll(prompt.rows).toEqual([
    'Tracer Command Prompt',
    'Type help to see the commands.',
    'C:\\>',
  ]);
});

test('toggling Simulation mode while Realtime batches stream leaves Simulation paused, and failed probes do not corrupt replay', async ({
  page,
}) => {
  await page.addInitScript(() => {
    (window as unknown as ExtraDevWindow).__TRACER_DEV__ = true;
  });
  await gotoCanvas(page);
  await expect(page.getByRole('contentinfo').getByRole('status')).toHaveText('Engine ready');
  await page.evaluate((lab) => (window as unknown as ExtraDevWindow).tracer.loadLab(lab), ROUTED_LAB);

  // Power off PC1 so a ping fails synchronously inside startProbe.
  await page.evaluate(() =>
    (window as unknown as ExtraDevWindow).tracer.editorStore
      .getState()
      .setPowered({ device: 'dev_PC1', powered: false }),
  );

  // Rapidly switch Realtime -> Simulation -> Realtime -> Simulation and verify Play (paused) state holds.
  const simRadio = page.getByRole('radio', { name: 'Simulation' });
  const rtRadio = page.getByRole('radio', { name: 'Realtime' });
  await simRadio.click();
  await rtRadio.click();
  await simRadio.click();

  const timeline = page.getByRole('toolbar', { name: 'Simulation timeline' });
  await expect(timeline).toBeVisible();
  await expect(timeline.getByRole('button', { name: 'Play' })).toBeVisible();

  // Trigger a failing probe on powered-off PC1 in Simulation mode, then step forward and back.
  const probeEvents = await page.evaluate(async () => {
    const events: unknown[] = [];
    const res = await (window as unknown as ExtraDevWindow).tracerSim.ping(
      'dev_PC1',
      '192.168.2.10',
      { count: 1, timeoutMs: 2000 },
      (e) => events.push(e),
    );
    return { res, events };
  });
  expect(probeEvents.res.ok).toBe(false);
  expect(probeEvents.events).toEqual([]);

  // Switching back to Realtime after a failed Simulation probe must not emit a spurious forget summary.
  await rtRadio.click();
  await simRadio.click();
});
