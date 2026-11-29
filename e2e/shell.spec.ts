import { expect, test, type Page } from '@playwright/test';
import { openConfig, openLab } from './lab';

const regions = (page: Page) => ({
  topBar: page.getByRole('banner'),
  palette: page.getByRole('complementary', { name: 'Device palette' }),
  canvas: page.getByRole('main', { name: 'Canvas' }),
  sidebar: page.getByRole('region', { name: 'Sidebar' }),
});

test.describe('desktop shell', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('renders every region, with the sidebar hidden until opened', async ({ page }) => {
    await page.goto('./');
    const r = regions(page);

    await expect(page).toHaveTitle('Tracer');
    for (const region of [r.topBar, r.palette, r.canvas]) {
      await expect(region).toBeVisible();
    }
    await expect(page.getByRole('contentinfo')).toHaveCount(0);
    await expect(r.sidebar).toBeHidden();

    const paletteBox = (await r.palette.boundingBox())!;
    expect(paletteBox.x).toBe(0);
    expect(paletteBox.height).toBeGreaterThan(600);

    await r.palette.getByRole('button', { name: 'Hide device palette' }).click();
    await expect(r.palette).toBeHidden();
    await page.getByRole('button', { name: 'Toggle device palette' }).click();
    await expect(r.palette).toBeVisible();

    await page.getByRole('button', { name: 'Toggle sidebar' }).click();
    await expect(r.sidebar).toBeVisible();
    const box = (await r.sidebar.boundingBox())!;
    expect(box.x + box.width).toBe(1440);
    expect(box.height).toBeGreaterThan(600);
  });

  test('keeps the Cisco disclaimer in the app menu', async ({ page }) => {
    await page.goto('./');
    await page.getByRole('button', { name: 'Tracer menu' }).click();
    await page.getByRole('menuitem', { name: 'About Tracer' }).click();
    await expect(page.getByRole('dialog', { name: 'About Tracer' })).toContainText(
      /not affiliated with or endorsed by Cisco/,
    );
  });

  test('collapses panels with their shortcuts and remembers it after reload', async ({ page }) => {
    await page.goto('./');
    const r = regions(page);

    await page.keyboard.press('[');
    await expect(r.palette).toBeHidden();
    await expect(page.getByRole('button', { name: 'Toggle device palette' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await page.keyboard.press('`');
    await expect(r.sidebar).toBeVisible();

    await page.reload();
    await expect(r.canvas).toBeVisible();
    await expect(r.palette).toBeHidden();
    await expect(r.sidebar).toBeVisible();

    await page.keyboard.press('[');
    await expect(r.palette).toBeVisible();
  });

  test('ignores shortcuts while typing in a text field', async ({ page }) => {
    await page.goto('./');
    const name = page.getByRole('textbox', { name: 'Lab name' });
    await name.fill('Lab [1]');
    await expect(name).toHaveValue('Lab [1]');
    await expect(regions(page).palette).toBeVisible();
  });

  test('focus mode hides everything but the canvas', async ({ page }) => {
    await page.goto('./');
    const r = regions(page);

    await page.keyboard.press('f');
    await expect(r.canvas).toBeVisible();
    const box = (await r.canvas.boundingBox())!;
    expect(box).toMatchObject({ x: 0, y: 0, width: 1440, height: 900 });

    await page.keyboard.press('Escape');
    await expect(r.palette).toBeInViewport();
    expect((await r.canvas.boundingBox())!.height).toBeLessThan(900);
  });

  test('Ctrl+Enter switches to Simulation and opens the sidebar', async ({ page }) => {
    await page.goto('./');
    await page.keyboard.press('Control+Enter');
    await expect(page.getByRole('radio', { name: 'Simulation' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(regions(page).sidebar).toBeVisible();
  });
});

test('theme toggle switches the theme and survives a reload', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('./');
  const html = page.locator('html');
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

  await expect(html).toHaveClass(/\blight\b/);
  const lightBackground = await background();

  await page.getByRole('button', { name: 'Theme' }).click();
  await page.getByRole('menuitemradio', { name: 'Dark' }).click();
  await expect(html).toHaveClass(/\bdark\b/);
  expect(await background()).not.toBe(lightBackground);

  await page.reload();
  await expect(html).toHaveClass(/\bdark\b/);

  await page.getByRole('button', { name: 'Theme' }).click();
  await page.getByRole('menuitemradio', { name: 'System' }).click();
  await expect(html).toHaveClass(/\blight\b/);
});

test('#/dev/ui loads after a hard reload under /tracer/', async ({ page }) => {
  await page.goto('./#/dev/ui');
  await expect(page.getByRole('heading', { name: 'Design system' })).toBeVisible();

  await page.reload();
  expect(new URL(page.url()).pathname).toBe('/tracer/');
  await expect(page.getByRole('heading', { name: 'Design system' })).toBeVisible();
  await expect(page.getByTestId('gallery-light')).toBeVisible();
  await expect(page.getByTestId('gallery-dark')).toBeVisible();

  await page.getByRole('link', { name: 'Back to app' }).click();
  await expect(regions(page).canvas).toBeVisible();
});

test('still works when localStorage throws', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('Blocked', 'SecurityError');
      },
    });
  });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('./');

  await expect(regions(page).canvas).toBeVisible();
  await page.keyboard.press('[');
  await expect(regions(page).palette).toBeHidden();
  await page.getByRole('button', { name: 'Theme' }).click();
  await page.getByRole('menuitemradio', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  expect(errors).toEqual([]);
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  const horizontalOverflow = (page: Page) =>
    page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );

  test('has no horizontal scroll, opens both panels as collapsible sheets and opens config full screen', async ({
    page,
  }) => {
    await openLab(page);
    const r = regions(page);

    await expect(r.canvas).toBeVisible();
    await expect(r.palette).toBeHidden();
    expect(await horizontalOverflow(page)).toBe(0);

    const paletteToggle = page.getByRole('button', { name: 'Toggle device palette' });
    await paletteToggle.click();
    await expect(r.palette).toBeVisible();
    expect(await r.palette.boundingBox()).toMatchObject({ x: 0, width: 390 });
    await expect(r.palette.getByRole('list', { name: 'Routers' })).toBeVisible();
    expect(await horizontalOverflow(page)).toBe(0);
    await r.palette.getByRole('button', { name: 'Hide device palette' }).click();
    await expect(r.palette).toBeHidden();

    // The sidebar is a sheet over the canvas, under the top bar, whose toggle closes it again.
    const sidebarToggle = page.getByRole('button', { name: 'Toggle sidebar' });
    await sidebarToggle.click();
    await expect(r.sidebar).toBeVisible();
    expect(await r.sidebar.boundingBox()).toMatchObject({ x: 0, width: 390 });
    await expect(r.sidebar.getByRole('tab', { name: 'Terminal' })).toBeInViewport();
    expect(await horizontalOverflow(page)).toBe(0);
    await sidebarToggle.click();
    await expect(r.sidebar).toBeHidden();

    const win = await openConfig(page, 'R1');
    expect(await win.boundingBox()).toEqual({ x: 0, y: 0, width: 390, height: 844 });
    expect(await horizontalOverflow(page)).toBe(0);
    await win.getByRole('button', { name: 'Close window' }).click();
    await expect(win).toBeHidden();
  });

  test('the design system gallery has no horizontal scroll', async ({ page }) => {
    await page.goto('./#/dev/ui');
    await expect(page.getByRole('heading', { name: 'Design system' })).toBeVisible();
    expect(await horizontalOverflow(page)).toBe(0);
  });
});
