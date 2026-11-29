import { expect, type Locator, type Page } from '@playwright/test';

/** The dev handle `src/features/inspector/devHandle.ts` puts on `window`, as far as these tests use it. */
type DevWindow = {
  __TRACER_DEV__?: boolean;
  tracer: {
    editorStore: {
      getState(): {
        load(topology: unknown): void;
        select(selection: { devices: string[]; links: string[] }): void;
        topology: {
          devices: Record<
            string,
            { config: { hostname: string }; position: { x: number; y: number } } | undefined
          >;
        };
      };
    };
    loadLab(input: unknown): void;
    openWindow(target: { kind: 'device'; id: string }): void;
  };
};

let macs = 0;
const mac = () =>
  `02:00:00:00:${Math.floor(++macs / 256)
    .toString(16)
    .padStart(2, '0')}:${(macs % 256).toString(16).padStart(2, '0')}`;

const ethernet = (kind: string, names: string[]) => names.map((id) => ({ kind, id, mac: mac() }));
const range = (prefix: string, from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => `${prefix}${from + i}`);

function router(id: string, hostname: string, x: number, console?: { password: string }) {
  const ports = ethernet('gigabitEthernet', range('GigabitEthernet0/', 0, 3));
  return {
    id,
    kind: 'router',
    model: 'router-4g',
    position: { x, y: 0 },
    powered: true,
    ports,
    config: {
      hostname,
      interfaces: Object.fromEntries(ports.map((port) => [port.id, { shutdown: true }])),
      unknownLines: [],
      ...(console && {
        lines: {
          console: {
            password: console.password,
            login: 'password',
            transportInput: { ssh: true, telnet: true },
          },
          aux: { login: 'none', transportInput: { ssh: true, telnet: true } },
          vty: Array.from({ length: 16 }, () => ({
            login: 'password',
            transportInput: { ssh: true, telnet: true },
          })),
        },
      }),
    },
  };
}

export function switch24(id: string, hostname: string, x: number, y = 0) {
  const ports = [
    ...ethernet('fastEthernet', range('FastEthernet0/', 1, 24)),
    ...ethernet('gigabitEthernet', range('GigabitEthernet0/', 1, 2)),
  ];
  return {
    id,
    kind: 'switch',
    model: 'switch-24',
    position: { x, y },
    powered: true,
    ports,
    config: {
      hostname,
      interfaces: Object.fromEntries(
        ports.map((port) => [
          port.id,
          { shutdown: false, switchport: { mode: 'access', vlan: 1 } },
        ]),
      ),
      vlans: { 1: { name: 'default' } },
      unknownLines: [],
    },
  };
}

/** R1 cabled to SW1, and R2 whose console line asks for the password `cisco`. */
export const LAB = {
  version: 1,
  meta: {
    name: 'Sessions',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  devices: {
    dev_R1: router('dev_R1', 'R1', 0),
    dev_SW1: switch24('dev_SW1', 'SW1', 200),
    dev_R2: router('dev_R2', 'R2', 400, { password: 'cisco' }),
  },
  links: {
    lnk_1: {
      id: 'lnk_1',
      cable: 'straight',
      a: { device: 'dev_R1', port: 'GigabitEthernet0/0' },
      b: { device: 'dev_SW1', port: 'GigabitEthernet0/1' },
    },
  },
  annotations: {},
};

/** The simulation client `src/features/simulation/devHandle.ts` puts on `window`, as far as used here. */
type SimWindow = {
  tracerSim?: {
    sim: { play(speed: number): Promise<void> };
    onBatch(listener: (batch: { now: number }) => void): () => void;
  };
};

/**
 * How long a switch port takes to forward after it comes up on the default fast spanning tree
 * timers: listening, then learning, 2 s each. The real IOS timers take 30 s.
 */
export const STP_CONVERGENCE_S = 4;

/**
 * Runs the realtime clock 100 times faster until `seconds` of simulated time have passed, then
 * back at 1x. Spanning tree holds a new switch port for 4 simulated seconds before it forwards.
 */
export async function fastForward(page: Page, seconds = STP_CONVERGENCE_S + 1) {
  await page.waitForFunction(() => (window as unknown as SimWindow).tracerSim !== undefined);
  await page.evaluate(async (millis) => {
    const client = (window as unknown as SimWindow).tracerSim!;
    await new Promise<void>((resolve) => {
      let until: number | undefined;
      const stop = client.onBatch(({ now }) => {
        until ??= now + millis;
        if (now < until) return;
        stop();
        resolve();
      });
      void client.sim.play(100);
    });
    await client.sim.play(1);
  }, seconds * 1000);
}

/**
 * Opens the app and waits for the canvas, which loads after the shell. The welcome card starts
 * dismissed, so tests get the bare canvas; `onboarding.spec.ts` covers the first visit.
 */
export async function gotoCanvas(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('tracer.onboarding', JSON.stringify({ welcomeDismissed: true }));
  });
  await page.goto('./');
  await expect(page.locator('.react-flow__pane')).toBeVisible();
}

export async function openLab(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as DevWindow).__TRACER_DEV__ = true;
  });
  await gotoCanvas(page);
  // Through the app's own parser, as opening a saved file does, so schema defaults apply.
  await page.evaluate((topology) => {
    const { tracer } = window as unknown as DevWindow;
    tracer.loadLab(topology);
  }, LAB);
}

export async function select(page: Page, device: string) {
  await page.evaluate((id) => {
    (window as unknown as DevWindow).tracer.editorStore
      .getState()
      .select({ devices: [id], links: [] });
  }, device);
}

/** A device's config window, found by the hostname its title starts with. */
export const configWindow = (page: Page, hostname: string) =>
  page.getByRole('dialog', { name: new RegExp(`^${hostname} ·`) });

/**
 * Selects a device and opens its config window, as double-clicking it on the canvas does, and
 * returns the window.
 * `device` is a hostname or a device id. `config-windows.spec.ts` covers the gestures themselves.
 */
export async function openConfig(page: Page, device: string) {
  const id = await page.evaluate((key) => {
    const { tracer } = window as unknown as DevWindow;
    const { devices } = tracer.editorStore.getState().topology;
    const [id, found] =
      Object.entries(devices).find(([id, d]) => id === key || d?.config.hostname === key) ?? [];
    if (!id || !found) throw new Error(`No device ${key}`);
    tracer.editorStore.getState().select({ devices: [id], links: [] });
    tracer.openWindow({ kind: 'device', id });
    return id;
  }, device);
  // By id rather than title, which changes when the device is renamed.
  const win = page.locator(`[role="dialog"][data-window="${id}"]`);
  await expect(win).toBeVisible();
  return win;
}

export const hostnameInStore = (page: Page, device: string) =>
  page.evaluate((id) => {
    const { topology } = (window as unknown as DevWindow).tracer.editorStore.getState();
    return topology.devices[id]?.config.hostname;
  }, device);

/** Device positions from the store, by hostname. */
export const devicePositions = (page: Page) =>
  page.evaluate(() => {
    const { topology } = (window as unknown as DevWindow).tracer.editorStore.getState();
    return Object.fromEntries(
      Object.values(topology.devices).flatMap((d) => (d ? [[d.config.hostname, d.position]] : [])),
    ) as Record<string, { x: number; y: number }>;
  });

/** One xterm on the page, found inside `scope`. */
export function terminalIn(page: Page, scope: Locator) {
  // xterm's screen-reader mode mirrors each visible row into this tree.
  const rows = async () =>
    (await scope.locator('.xterm-accessibility-tree > div').allTextContents())
      .map((row) => row.trimEnd())
      .filter(Boolean);
  const lastRow = async () => (await rows()).at(-1);
  return {
    rows,
    lastRow,
    input: scope.locator('.xterm-helper-textarea'),
    /** Types a line, presses Enter and waits for its echo and the next prompt. */
    async run(line: string, prompt: string) {
      const echo = `${await lastRow()}${line}`;
      await page.keyboard.type(line);
      await page.keyboard.press('Enter');
      await expect
        .poll(async () => {
          const shown = await rows();
          return shown.includes(echo) && shown.at(-1) === prompt;
        })
        .toBe(true);
    },
  };
}

/** A model's tile in the device strip, found by searching for it. */
export async function stripTile(page: Page, name: string) {
  const strip = page.getByRole('complementary', { name: 'Device palette' });
  await strip.getByRole('searchbox', { name: 'Search devices' }).fill(name);
  return strip.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) });
}

/**
 * Carries a model from the device strip onto the canvas with the mouse, as a person drags it:
 * press on its tile, move in steps, and let go at (x, y) in the canvas.
 */
export async function dropDevice(page: Page, name: string, x: number, y: number) {
  const tile = (await (await stripTile(page, name)).boundingBox())!;
  const canvas = (await page.getByRole('main', { name: 'Canvas' }).boundingBox())!;
  await page.mouse.move(tile.x + tile.width / 2, tile.y + tile.height / 2);
  await page.mouse.down();
  await page.mouse.move(canvas.x + x, canvas.y + y, { steps: 8 });
  await page.mouse.up();
}

/**
 * Widens the open sidebar to its widest, as dragging its left edge does, so a terminal there shows
 * long lines unwrapped.
 */
export async function widenSidebar(page: Page) {
  await page.getByRole('separator', { name: 'Resize sidebar' }).focus();
  await page.keyboard.press('End');
}
