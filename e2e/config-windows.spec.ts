import { expect, test, type Page } from '@playwright/test';
import { configWindow, openLab, select, terminalIn } from './lab';

test.use({ viewport: { width: 1440, height: 900 } });

const device = (page: Page, hostname: string) =>
  page.getByRole('group', { name: new RegExp(`^${hostname},`) }).locator('.device-tile');

const deviceCount = (page: Page) =>
  page.evaluate(
    () =>
      Object.keys(
        (
          window as unknown as {
            tracer: { editorStore: { getState(): { topology: { devices: object } } } };
          }
        ).tracer.editorStore.getState().topology.devices,
      ).length,
  );

const zIndex = (page: Page, hostname: string) =>
  configWindow(page, hostname).evaluate((element) => Number(getComputedStyle(element).zIndex));

/** Drags a window by its title bar. */
async function drag(page: Page, hostname: string, dx: number, dy: number) {
  const bar = configWindow(page, hostname).getByRole('heading', { name: /·/ });
  const box = (await bar.boundingBox())!;
  await page.mouse.move(box.x + 40, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 40 + dx, box.y + box.height / 2 + dy, { steps: 6 });
  await page.mouse.up();
}

test('double-clicking a device opens its window over a full-width canvas, once', async ({
  page,
}) => {
  await openLab(page);
  await expect(page.getByRole('complementary', { name: 'Inspector' })).toHaveCount(0);
  const canvas = (await page.getByRole('main', { name: 'Canvas' }).boundingBox())!;
  expect(canvas.x + canvas.width).toBe(1440);

  await device(page, 'R1').dblclick();
  const r1 = configWindow(page, 'R1');
  await expect(r1).toBeVisible();
  await expect(r1).toHaveAttribute('aria-modal', 'false');
  await expect(r1.getByRole('heading', { name: /^R1 · / })).toBeVisible();
  // It opens on the CLI, which takes focus.
  await expect(r1.getByRole('tab', { name: 'CLI' })).toHaveAttribute('aria-selected', 'true');
  await expect(r1.locator('.xterm-helper-textarea')).toBeFocused();

  // The canvas stays live behind it: a click on another device selects it.
  await device(page, 'SW1').click();
  await expect(page.getByRole('group', { name: /^SW1,/ })).toHaveClass(/selected/);

  // A click on the CLI tab, already selected, hands the keyboard back to the terminal.
  await r1.getByRole('tab', { name: 'CLI' }).click();
  await expect(r1.locator('.xterm-helper-textarea')).toBeFocused();

  // Opening R1 again focuses its window rather than opening another.
  await device(page, 'R1').dblclick();
  await expect(page.getByRole('dialog', { name: /^R1 · / })).toHaveCount(1);
  await expect(r1.locator('.xterm-helper-textarea')).toBeFocused();
});

test('drags and resizes a window, and reopens it where it was', async ({ page }) => {
  await openLab(page);
  await device(page, 'R1').dblclick();
  const r1 = configWindow(page, 'R1');
  const opened = (await r1.boundingBox())!;

  const corner = { x: opened.x + opened.width - 4, y: opened.y + opened.height - 4 };
  await page.mouse.move(corner.x, corner.y);
  await page.mouse.down();
  await page.mouse.move(corner.x - 120, corner.y - 300, { steps: 6 });
  await page.mouse.up();
  const before = (await r1.boundingBox())!;
  expect(before.width).toBeCloseTo(opened.width - 120, 0);
  expect(before.height).toBeCloseTo(opened.height - 300, 0);

  await drag(page, 'R1', -300, 120);
  const moved = (await r1.boundingBox())!;
  expect(moved.x).toBeCloseTo(before.x - 300, 0);
  expect(moved.y).toBeCloseTo(before.y + 120, 0);

  // Dragged far past the edge, it stops inside the viewport.
  await drag(page, 'R1', 0, 2000);
  const resized = (await r1.boundingBox())!;
  expect(resized.y + resized.height).toBeLessThanOrEqual(900);

  await r1.getByRole('button', { name: 'Close window' }).click();
  await expect(r1).toBeHidden();
  await device(page, 'R1').dblclick();
  expect(await r1.boundingBox()).toEqual(resized);
});

test('two windows at once: a click brings one to the front and Esc closes the focused one', async ({
  page,
}) => {
  await openLab(page);
  await device(page, 'R1').dblclick();
  // Out of the way of the other devices.
  await drag(page, 'R1', -1000, 200);

  // Enter on a selected device opens its window too.
  await device(page, 'R2').click();
  await page.keyboard.press('Enter');
  const r1 = configWindow(page, 'R1');
  const r2 = configWindow(page, 'R2');
  await expect(r2).toBeVisible();
  await expect(r1).toBeVisible();
  expect(await zIndex(page, 'R2')).toBeGreaterThan(await zIndex(page, 'R1'));

  await r1.getByRole('tab', { name: 'Overview' }).click();
  expect(await zIndex(page, 'R1')).toBeGreaterThan(await zIndex(page, 'R2'));

  await page.keyboard.press('Escape');
  await expect(r1).toBeHidden();
  await expect(r2).toBeVisible();
  await expect(page.getByRole('main', { name: 'Canvas' })).toBeFocused();

  // The command palette closes the rest.
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('close all config');
  await page.keyboard.press('Enter');
  await expect(r2).toBeHidden();
});

test('the CLI in a window takes typing, which never reaches the canvas shortcuts', async ({
  page,
}) => {
  await openLab(page);
  await select(page, 'dev_SW1');
  const devices = await deviceCount(page);
  await device(page, 'SW1').dblclick();
  const cli = terminalIn(page, configWindow(page, 'SW1'));
  await expect.poll(cli.lastRow).toBe('SW1>');

  // R, S and P add devices on the canvas, and Backspace deletes the selection.
  await cli.run('enable', 'SW1#');
  await page.keyboard.press('Backspace');
  await cli.run('show version | include rsp', 'SW1#');
  expect(await deviceCount(page)).toBe(devices);
});

test('double-clicking a cable opens its window', async ({ page }) => {
  await openLab(page);
  const [a, b] = [
    (await device(page, 'R1').boundingBox())!,
    (await device(page, 'SW1').boundingBox())!,
  ];
  await page.mouse.dblclick((a.x + a.width / 2 + b.x + b.width / 2) / 2, a.y + a.height / 2);
  const link = page.getByRole('dialog', { name: /^R1 Gi0\/0 – SW1 Gi0\/1/ });
  await expect(link).toBeVisible();
  await expect(link).toContainText('Copper straight-through');
});
