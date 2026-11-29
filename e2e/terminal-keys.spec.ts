import { expect, test, type Page } from '@playwright/test';
import { LAB, select, terminalIn, widenSidebar } from './lab';

test.use({ viewport: { width: 1440, height: 900 } });

type DevWindow = {
  __TRACER_DEV__?: boolean;
  tracer: {
    loadLab(input: unknown): void;
    editorStore: {
      getState(): {
        setPowered(change: { device: string; powered: boolean }): unknown;
        topology: { devices: Record<string, { config: { hostname: string } } | undefined> };
      };
    };
  };
};

/** The shared lab, plus PC1 at 192.168.1.10/24 to type into a Command Prompt. */
const TOPOLOGY = {
  ...LAB,
  devices: {
    ...LAB.devices,
    dev_PC1: {
      id: 'dev_PC1',
      kind: 'pc',
      model: 'pc',
      position: { x: 0, y: 200 },
      powered: true,
      ports: [{ kind: 'fastEthernet', id: 'FastEthernet0', mac: '02:00:00:00:09:01' }],
      config: {
        hostname: 'PC1',
        ipv4: { mode: 'static', address: { address: '192.168.1.10', prefixLength: 24 } },
      },
    },
  },
  links: {
    ...LAB.links,
    lnk_pc: {
      id: 'lnk_pc',
      cable: 'straight',
      a: { device: 'dev_PC1', port: 'FastEthernet0' },
      b: { device: 'dev_SW1', port: 'FastEthernet0/1' },
    },
  },
};

async function open(page: Page, device: string) {
  await page.addInitScript(() => {
    (window as unknown as DevWindow).__TRACER_DEV__ = true;
    localStorage.setItem('tracer.onboarding', JSON.stringify({ welcomeDismissed: true }));
  });
  await page.goto('./');
  await expect(page.locator('.react-flow__pane')).toBeVisible();
  await page.evaluate((lab) => (window as unknown as DevWindow).tracer.loadLab(lab), TOPOLOGY);
  await select(page, device);
  await page.getByRole('button', { name: 'Toggle sidebar' }).click();
  // Widest, so IOS lines do not wrap.
  await widenSidebar(page);
  await page.getByRole('tab', { name: 'Terminal' }).click();
  const terminal = terminalIn(page, page.getByRole('region', { name: 'Sidebar' }));
  await expect(terminal.input).toBeFocused();
  return terminal;
}

const setPowered = (page: Page, device: string, powered: boolean) =>
  page.evaluate(
    ([id, on]) =>
      (window as unknown as DevWindow).tracer.editorStore
        .getState()
        .setPowered({ device: id as string, powered: on as boolean }),
    [device, powered] as const,
  );

test('a port the switch lacks gets a caret under it', async ({ page }) => {
  const terminal = await open(page, 'dev_SW1');
  await expect.poll(terminal.lastRow).toBe('SW1>');
  await terminal.run('enable', 'SW1#');
  await terminal.run('configure terminal', 'SW1(config)#');
  await terminal.run('interface fa0/99', 'SW1(config)#');
  const [command, caret, message] = (await terminal.rows()).slice(-4);
  expect(command).toBe('SW1(config)#interface fa0/99');
  expect(caret).toBe(`${' '.repeat('SW1(config)#interface '.length)}^`);
  expect(message).toBe("% Invalid input detected at '^' marker.");
});

test('an unknown word in EXEC is looked up as a host, as IOS does', async ({ page }) => {
  const terminal = await open(page, 'dev_R1');
  await expect.poll(terminal.lastRow).toBe('R1>');
  await terminal.run('hello', 'R1>');
  expect((await terminal.rows()).slice(-3)).toEqual([
    'Translating "hello"...domain server (255.255.255.255)',
    '% Unknown command or computer name, or unable to find computer address',
    'R1>',
  ]);
});

test('config mode recalls its own lines, and Ctrl+C leaves it', async ({ page }) => {
  const terminal = await open(page, 'dev_R1');
  await expect.poll(terminal.lastRow).toBe('R1>');
  await terminal.run('enable', 'R1#');
  await terminal.run('show clock', 'R1#');
  await terminal.run('configure terminal', 'R1(config)#');
  // Nothing typed in config mode yet: EXEC lines are not offered.
  await page.keyboard.press('ArrowUp');
  await expect.poll(terminal.lastRow).toBe('R1(config)#');
  await terminal.run('hostname R1', 'R1(config)#');
  await page.keyboard.press('ArrowUp');
  await expect.poll(terminal.lastRow).toBe('R1(config)#hostname R1');
  await page.keyboard.press('ArrowUp');
  await expect.poll(terminal.lastRow).toBe('R1(config)#hostname R1');

  await page.keyboard.press('Control+C');
  await expect.poll(terminal.rows).toContain('R1(config)#hostname R1^C');
  await expect.poll(terminal.lastRow).toBe('R1#');
  await page.keyboard.press('ArrowUp');
  await expect.poll(terminal.lastRow).toBe('R1#configure terminal');
});

test('exit ends the console session, and Return starts one that logs in again', async ({
  page,
}) => {
  const terminal = await open(page, 'dev_R2');
  await expect.poll(terminal.lastRow).toBe('Password:');
  await page.keyboard.type('cisco');
  await page.keyboard.press('Enter');
  await expect.poll(terminal.lastRow).toBe('R2>');
  await page.keyboard.type('exit');
  await page.keyboard.press('Enter');
  await expect
    .poll(async () => (await terminal.rows()).slice(-3))
    .toEqual(['R2>exit', 'R2 con0 is now available', 'Press RETURN to get started.']);

  // Only Return does anything now.
  await page.keyboard.type('show version');
  await expect.poll(terminal.lastRow).toBe('Press RETURN to get started.');
  await page.keyboard.press('Enter');
  await expect.poll(terminal.lastRow).toBe('Password:');
  expect(await terminal.rows()).toContain('User Access Verification');
  await page.keyboard.type('cisco');
  await page.keyboard.press('Enter');
  await expect.poll(terminal.lastRow).toBe('R2>');
});

test('a router that powers off stops answering, and boots to Press RETURN', async ({ page }) => {
  const terminal = await open(page, 'dev_R1');
  await expect.poll(terminal.lastRow).toBe('R1>');
  await terminal.run('enable', 'R1#');
  await terminal.run('configure terminal', 'R1(config)#');
  await page.keyboard.type('hostn');

  await setPowered(page, 'dev_R1', false);
  await page.keyboard.type('ame R9');
  await page.keyboard.press('Enter');
  await expect.poll(terminal.lastRow).toBe('R1(config)#hostn');
  expect(
    await page.evaluate(
      () =>
        (window as unknown as DevWindow).tracer.editorStore.getState().topology.devices['dev_R1']
          ?.config.hostname,
    ),
  ).toBe('R1');

  await setPowered(page, 'dev_R1', true);
  await expect.poll(terminal.lastRow).toBe('Press RETURN to get started!');
  await page.keyboard.press('Enter');
  // The boot started a new session, in user EXEC.
  await expect.poll(terminal.lastRow).toBe('R1>');
});

test('lines pasted into a Command Prompt all run', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const terminal = await open(page, 'dev_PC1');
  await expect.poll(terminal.lastRow).toBe('C:\\>');
  await page.evaluate(() =>
    navigator.clipboard.writeText('ipconfig\ncls\nipconfig\ncls\narp -a\n'),
  );
  await page.keyboard.press('ControlOrMeta+V');
  // Each line waits for the one before it: the last `cls` leaves only `arp -a` on screen.
  await expect.poll(async () => (await terminal.rows()).at(0)).toBe('C:\\>arp -a');
  await expect.poll(terminal.lastRow).toBe('C:\\>');
});
