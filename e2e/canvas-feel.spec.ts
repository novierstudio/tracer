import { expect, test, type Page } from '@playwright/test';
import { dropDevice, fastForward, gotoCanvas, openLab } from './lab';

const canvas = (page: Page) => page.getByRole('main', { name: 'Canvas' });
const device = (page: Page, hostname: string) =>
  page.getByRole('group', { name: new RegExp(`^${hostname},`) });
const upLights = (page: Page) => page.locator('.link-light[data-state="up"]');

/** Cables a PC to a switch port with the cable tool. A PC has one port, so it needs no picking. */
async function cablePc(page: Page, pc: string, port: string) {
  await page.keyboard.press('c');
  await device(page, pc).locator('.device-tile').click();
  await device(page, 'Switch0').locator('.device-tile').click();
  await page
    .getByRole('option')
    .filter({ has: page.getByText(port, { exact: true }) })
    .click();
  await page.keyboard.press('Escape');
}

test.describe('at 1440×900', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('link lights go green in both modes, after a device was deleted', async ({ page }) => {
    await page.addInitScript(() => {
      (window as { __TRACER_DEV__?: boolean }).__TRACER_DEV__ = true;
    });
    await gotoCanvas(page);
    await dropDevice(page, '2960-24TT', 520, 120);
    await dropDevice(page, 'PC-PT', 320, 280);
    await cablePc(page, 'PC0', 'Fa0/1');
    await expect(upLights(page)).toHaveCount(1);

    // Deleting a device used to leave the engine half-patched: every later light stayed grey.
    await device(page, 'Switch0').locator('.device-tile').click();
    await page.keyboard.press('Delete');
    await expect(device(page, 'Switch0')).toHaveCount(0);
    await dropDevice(page, '2960-24TT', 520, 120);
    await cablePc(page, 'PC0', 'Fa0/1');
    await expect(page.locator('.link-light[data-state="pending"]')).toHaveCount(1);
    await fastForward(page);
    await expect(upLights(page)).toHaveCount(2);

    await page.getByRole('radio', { name: 'Simulation' }).click();
    await dropDevice(page, 'PC-PT', 720, 280);
    await cablePc(page, 'PC1', 'Fa0/2');
    await expect(page.locator('.link-light[data-state="unknown"]')).toHaveCount(0);
    await expect
      .poll(async () => {
        await page.getByRole('button', { name: 'Step forward' }).click();
        return upLights(page).count();
      })
      .toBe(4);
  });

  test('a right or middle drag pans the canvas and no menu opens', async ({ page }) => {
    await openLab(page);
    const viewport = page.locator('.react-flow__viewport');
    const transform = () =>
      viewport.evaluate((el) => new DOMMatrix(getComputedStyle(el).transform));
    const box = (await canvas(page).boundingBox())!;
    const start = { x: box.x + box.width - 80, y: box.y + 140 };

    for (const button of ['right', 'middle'] as const) {
      const before = await transform();
      await page.mouse.move(start.x, start.y);
      await page.mouse.down({ button });
      for (let i = 1; i <= 6; i++) await page.mouse.move(start.x - i * 20, start.y + i * 10);
      await page.mouse.up({ button });
      const after = await transform();
      expect(after.e - before.e).toBeCloseTo(-120, -1);
      expect(after.f - before.f).toBeCloseTo(60, -1);
    }
    await expect(page.getByRole('menu')).toHaveCount(0);

    // A right press shows an open hand, the pan a closed one, and a release anywhere restores it,
    // here over the top bar, outside the canvas.
    const paneCursor = () =>
      page.locator('.react-flow__pane').evaluate((el) => getComputedStyle(el).cursor);
    const resting = await paneCursor();
    await page.mouse.move(start.x, start.y);
    await page.mouse.down({ button: 'right' });
    await expect.poll(paneCursor).toBe('grab');
    await page.mouse.move(start.x - 30, start.y + 10, { steps: 3 });
    await expect.poll(paneCursor).toBe('grabbing');
    await page.mouse.move(box.x + box.width / 2, box.y - 20, { steps: 4 });
    await page.mouse.up({ button: 'right' });
    await expect.poll(paneCursor).toBe(resting);

    const prevented = await device(page, 'R1').evaluate((el) => {
      const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
      el.dispatchEvent(event);
      return event.defaultPrevented;
    });
    expect(prevented).toBe(true);
  });

  test('a dragged device lifts to 90% and lands at full size', async ({ page }) => {
    await openLab(page);
    // The group is React Flow's node element, which takes `dragging` while it moves.
    const node = device(page, 'R2');
    const tile = device(page, 'R2').locator('.device-tile');
    const scale = () => tile.evaluate((el) => getComputedStyle(el).scale);
    const box = (await tile.boundingBox())!;
    const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (let i = 1; i <= 5; i++) await page.mouse.move(from.x + i * 12, from.y + i * 6);
    await expect(node).toHaveClass(/\bdragging\b/);
    await expect.poll(scale).toBe('0.9');

    await page.mouse.up();
    await expect(node).not.toHaveClass(/\bdragging\b/);
    await expect.poll(scale).toBe('none');
  });
});

test.describe('at 1366×768', () => {
  test.use({ viewport: { width: 1366, height: 768 } });

  test('the device strip docks under the canvas and the Events panel', async ({ page }) => {
    await gotoCanvas(page);
    const strip = page.getByRole('complementary', { name: 'Device palette' });
    const bottom = page.getByRole('region', { name: 'Bottom panel' });

    await page.keyboard.press('`');
    await expect(bottom).toBeVisible();
    const stripBox = (await strip.boundingBox())!;
    expect((await canvas(page).boundingBox())!.y).toBeLessThan(stripBox.y);
    const bottomBox = (await bottom.boundingBox())!;
    expect(bottomBox.y + bottomBox.height).toBeLessThanOrEqual(stripBox.y + 1);
    await expect(strip).toBeInViewport({ ratio: 1 });

    await page.keyboard.press('[');
    await expect(strip).toBeHidden();
    await page.getByRole('button', { name: 'Toggle device palette' }).click();
    await expect(strip).toBeVisible();
  });
});
