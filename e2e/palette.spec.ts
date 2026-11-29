import { expect, test } from '@playwright/test';
import { gotoCanvas, stripTile } from './lab';

test.use({ viewport: { width: 1440, height: 900 } });

test('the device strip lists the catalog by category and filters it', async ({ page }) => {
  await page.goto('./');
  const strip = page.getByRole('complementary', { name: 'Device palette' });
  const categories = strip.getByRole('listbox', { name: 'Device categories' });

  // Each row is the category's sprite and its name, under its group's heading.
  await expect(categories.getByRole('group')).toHaveText([
    /^Network Devices/,
    /^End Devices/,
    /^Components/,
  ]);
  await expect(
    categories.getByRole('group', { name: 'Network Devices' }).getByRole('option'),
  ).toHaveText(['Routers', 'Switches', 'Hubs', 'Wireless Devices', 'Security', 'WAN Emulation']);
  await expect(categories.getByRole('option')).toHaveText([
    'Routers',
    'Switches',
    'Hubs',
    'Wireless Devices',
    'Security',
    'WAN Emulation',
    'End Devices',
    'Home',
    'Components',
  ]);
  await expect(categories.getByRole('option', { name: 'Routers' }).locator('img')).toBeVisible();
  await expect(categories.getByRole('option', { name: 'Routers' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(strip.getByRole('list', { name: 'Routers' }).getByRole('listitem')).toHaveText([
    '1941',
    '2911',
    'ISR4331',
    'ISR4321',
    '2901',
    '819HGW',
    '829',
    'Router-PT',
    'Router-PT-Empty',
    '1841',
    '2620XM',
    '2621XM',
    '2811',
  ]);

  await categories.getByRole('option', { name: 'Switches' }).click();
  await expect(strip.getByRole('list', { name: 'Switches' }).getByRole('listitem')).toHaveText([
    '2960-24TT',
    '2960-48TT',
    '2960-24TT Fiber',
    '3560-24PS',
    '3650-24PS',
    '2950-24',
    '2950T-24',
    'IE-2000',
    'Switch-PT',
    'Switch-PT-Empty',
    'Bridge-PT',
  ]);
  await expect(strip.getByRole('listitem', { name: /^2960-24TT · 24× Fa, 2× Gi/ })).toBeVisible();

  // One tab stop, and the arrow keys, Home and End move the choice with the focus.
  const switches = categories.getByRole('option', { name: 'Switches' });
  await switches.focus();
  await page.keyboard.press('ArrowDown');
  const hubs = categories.getByRole('option', { name: 'Hubs' });
  await expect(hubs).toBeFocused();
  await expect(hubs).toHaveAttribute('aria-selected', 'true');
  await expect(switches).toHaveAttribute('tabindex', '-1');
  await expect(strip.getByRole('list', { name: 'Hubs' })).toBeVisible();
  await page.keyboard.press('End');
  await expect(categories.getByRole('option', { name: 'Components' })).toBeFocused();
  await expect(strip.getByRole('list', { name: 'Components' })).toBeVisible();
  await page.keyboard.press('Home');
  await expect(categories.getByRole('option', { name: 'Routers' })).toBeFocused();

  const search = strip.getByRole('searchbox', { name: 'Search devices' });
  await search.fill('laptop');
  await expect(
    strip.getByRole('list', { name: 'Search results' }).getByRole('listitem'),
  ).toHaveText(['Laptop-PT']);

  await search.fill('nothing like this');
  await expect(strip.getByText('No matching devices', { exact: true })).toBeVisible();
});

test('a strip device is keyboard-focusable and a click adds it mid-view', async ({ page }) => {
  await gotoCanvas(page);
  const strip = page.getByRole('complementary', { name: 'Device palette' });
  await strip.getByRole('option', { name: 'Switches' }).click();

  await strip.getByRole('searchbox', { name: 'Search devices' }).focus();
  // Search sits above the category listbox, so two Tabs reach the first device tile.
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  const first = strip.getByRole('listitem').first();
  await expect(first).toBeFocused();
  // Pointer carrying replaced the browser's drag and drop, and its ghost image.
  await expect(first).not.toHaveAttribute('draggable', 'true');

  await first.click();
  await expect(page.getByRole('group', { name: /^Switch0,/ })).toBeVisible();
});

test('a carried device is the real thing, fully opaque, and lands where it is let go', async ({
  page,
}) => {
  await gotoCanvas(page);
  const tile = (await (await stripTile(page, '2960-24TT')).boundingBox())!;
  const canvas = (await page.getByRole('main', { name: 'Canvas' }).boundingBox())!;
  const release = { x: canvas.x + 420, y: canvas.y + 250 };

  await page.mouse.move(tile.x + tile.width / 2, tile.y + tile.height / 2);
  await page.mouse.down();
  await page.mouse.move(release.x, release.y, { steps: 10 });

  // Mid-carry: the device as it will look, sprite and name, at full opacity under the pointer.
  const carried = page.getByTestId('carried-device');
  await expect(carried).toBeVisible();
  await expect(carried).toHaveText('Switch0');
  const opacity = await carried.locator('img').evaluate((img) => {
    let shown = 1;
    for (let node: Element | null = img; node; node = node.parentElement) {
      shown *= Number(getComputedStyle(node).opacity);
    }
    return shown;
  });
  expect(opacity).toBe(1);
  const centre = async (locator: typeof carried) => {
    const box = (await locator.boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  await expect.poll(async () => (await centre(carried.locator('img'))).x).toBeCloseTo(release.x, 0);
  expect((await centre(carried.locator('img'))).y).toBeCloseTo(release.y, 0);

  await page.mouse.up();
  await expect(carried).toHaveCount(0);
  const node = page.getByRole('group', { name: /^Switch0,/ }).locator('.device-tile');
  await expect(node).toBeVisible();

  // It lands on the grid point nearest the release: at most half a 16px cell off on each axis.
  const zoom = await page
    .locator('.react-flow__viewport')
    .evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);
  await expect
    .poll(async () => {
      const at = await centre(node);
      return Math.max(Math.abs(at.x - release.x), Math.abs(at.y - release.y));
    })
    .toBeLessThanOrEqual(8 * zoom + 1);
});
