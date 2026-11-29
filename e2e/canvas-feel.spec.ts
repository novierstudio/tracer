import { expect, test, type Page } from '@playwright/test';
import {
  dropDevice,
  fastForward,
  gotoCanvas,
  openConfig,
  openLab,
  select,
  stripTile,
  widenSidebar,
} from './lab';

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

  test('a carried device matches the zoom over the canvas, and Esc or a miss places nothing', async ({
    page,
  }) => {
    await openLab(page);
    await page.keyboard.press('=');
    const zoom = () =>
      page
        .locator('.react-flow__viewport')
        .evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);
    await expect.poll(zoom).toBeGreaterThan(1);
    const tile = (await (await stripTile(page, 'PC-PT')).boundingBox())!;
    const box = (await canvas(page).boundingBox())!;
    const carried = page.getByTestId('carried-device');
    const scale = () =>
      carried.locator(':scope > div').evaluate((el) => Number(getComputedStyle(el).scale));
    const devices = page.locator('.react-flow__node-device');
    const count = await devices.count();

    // Off the canvas it is lifted to 90%; over it, 90% of the canvas's zoom, as it will land.
    await page.mouse.move(tile.x + tile.width / 2, tile.y + tile.height / 2);
    await page.mouse.down();
    await page.mouse.move(tile.x + tile.width / 2, tile.y - 6, { steps: 3 });
    await expect(carried).toBeVisible();
    await expect.poll(scale).toBeCloseTo(0.9, 2);
    await page.mouse.move(box.x + 300, box.y + 200, { steps: 6 });
    const expected = 0.9 * (await zoom());
    await expect.poll(scale).toBeCloseTo(expected, 2);
    await expect(page.locator('html')).toHaveAttribute('data-cursor', 'grabbing');

    // Esc calls it off: it goes back to its tile and nothing lands, even on release.
    await page.keyboard.press('Escape');
    await expect(carried).toHaveCount(0);
    await page.mouse.up();
    await expect(devices).toHaveCount(count);
    await expect(page.locator('html')).not.toHaveAttribute('data-cursor');

    // Let go over the top bar, outside the canvas: nothing lands either.
    await page.mouse.move(tile.x + tile.width / 2, tile.y + tile.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 300, box.y + 200, { steps: 6 });
    await expect(carried).toBeVisible();
    await page.mouse.move(box.x + 300, box.y - 20, { steps: 3 });
    await page.mouse.up();
    await expect(carried).toHaveCount(0);
    await expect(devices).toHaveCount(count);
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

  test('the sidebar docks right of the canvas, resizes, and keeps its controls in reach', async ({
    page,
  }) => {
    // The panel was open under the canvas before it moved: its old layout opens the sidebar, once.
    await page.addInitScript(() => {
      if (sessionStorage.getItem('seeded')) return;
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem('tracer.layout.bottom', JSON.stringify({ canvas: 65, bottom: 35 }));
    });
    await openLab(page);
    const strip = page.getByRole('complementary', { name: 'Device palette' });
    const sidebar = page.getByRole('region', { name: 'Sidebar' });
    await expect(sidebar).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('tracer.layout.bottom'))).toBeNull();

    // The left device palette and right sidebar flank the full-height canvas.
    const side = (await sidebar.boundingBox())!;
    const canvasBox = (await canvas(page).boundingBox())!;
    const stripBox = (await strip.boundingBox())!;
    expect(stripBox.x).toBe(0);
    expect(stripBox.x + stripBox.width).toBeLessThanOrEqual(canvasBox.x + 1);
    expect(canvasBox.x + canvasBox.width).toBeLessThanOrEqual(side.x + 1);
    expect(side.x + side.width).toBe(1366);
    expect(stripBox.y).toBe(canvasBox.y);
    expect(side.y).toBe(canvasBox.y);
    expect(stripBox.height).toBe(canvasBox.height);
    expect(side.height).toBe(canvasBox.height);
    await expect(strip).toBeInViewport({ ratio: 1 });
    await expect(sidebar.getByRole('tab', { name: 'Events' })).toBeInViewport();
    await page.getByRole('separator', { name: 'Resize device palette' }).press('ArrowRight');
    expect((await strip.boundingBox())!.width).toBeCloseTo(stripBox.width + 16, 0);

    // Dragging the left edge widens it, and the width survives a reload.
    const edge = (await page.getByRole('separator', { name: 'Resize sidebar' }).boundingBox())!;
    await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
    await page.mouse.down();
    await page.mouse.move(edge.x + edge.width / 2 - 100, edge.y + edge.height / 2, { steps: 5 });
    await page.mouse.up();
    const wider = (await sidebar.boundingBox())!.width;
    expect(wider).toBeCloseTo(side.width + 100, -1);
    // Opening the app again, as a reload does, then loading the lab, which a reload forgets.
    await openLab(page);
    await expect(sidebar).toBeVisible();
    expect((await sidebar.boundingBox())!.width).toBe(wider);

    // A config window opens inside the canvas, not under the sidebar.
    const win = await openConfig(page, 'R1');
    const winBox = (await win.boundingBox())!;
    expect(winBox.x + winBox.width).toBeLessThanOrEqual(
      (await canvas(page).boundingBox())!.x + (await canvas(page).boundingBox())!.width,
    );
    await win.getByRole('button', { name: 'Close window' }).click();

    // The terminal fits the sidebar and refits as it resizes.
    await select(page, 'dev_R1');
    await sidebar.getByRole('tab', { name: 'Terminal' }).click();
    const screen = sidebar.locator('.xterm-screen');
    await expect(screen).toBeVisible();
    const fits = async () => {
      const panel = (await sidebar.boundingBox())!;
      const term = (await screen.boundingBox())!;
      return term.x >= panel.x && term.x + term.width <= panel.x + panel.width;
    };
    expect(await fits()).toBe(true);
    const narrow = (await screen.boundingBox())!.width;
    await widenSidebar(page);
    await expect
      .poll(async () => (await screen.boundingBox())!.width)
      .toBeGreaterThan(narrow + 100);
    expect(await fits()).toBe(true);
    await page.getByRole('separator', { name: 'Resize sidebar' }).press('Home');

    // In Simulation the controls wrap onto two rows and all stay in the narrowest sidebar.
    await page.getByRole('radio', { name: 'Simulation' }).click();
    await sidebar.getByRole('tab', { name: 'Events' }).click();
    const timeline = sidebar.getByRole('toolbar', { name: 'Simulation timeline' });
    for (const name of ['Step back', 'Play', 'Step forward', 'Add simple PDU']) {
      await expect(timeline.getByRole('button', { name })).toBeInViewport({ ratio: 1 });
    }
    for (const speed of ['0.25×', '4×']) {
      await expect(timeline.getByRole('radio', { name: speed })).toBeInViewport({ ratio: 1 });
    }
    await expect(timeline.getByText(/^Time/)).toBeVisible();
    expect(await timeline.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

    // The top bar toggle and ` hide and show it.
    await page.keyboard.press('`');
    await expect(sidebar).toBeHidden();
    await page.getByRole('button', { name: 'Toggle sidebar' }).click();
    await expect(sidebar).toBeVisible();

    await page.keyboard.press('[');
    await expect(strip).toBeHidden();
    await page.getByRole('button', { name: 'Toggle device palette' }).click();
    await expect(strip).toBeVisible();
  });
});
