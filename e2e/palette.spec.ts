import { expect, test } from '@playwright/test';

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

test('a strip device is keyboard-focusable and drags its model id', async ({ page }) => {
  await page.goto('./');
  const strip = page.getByRole('complementary', { name: 'Device palette' });
  await strip.getByRole('option', { name: 'Switches' }).click();

  await strip.getByRole('searchbox', { name: 'Search devices' }).focus();
  await page.keyboard.press('Tab');
  const first = strip.getByRole('listitem').first();
  await expect(first).toBeFocused();
  await expect(first).toHaveAttribute('draggable', 'true');

  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  await strip.getByText('2960-24TT', { exact: true }).dispatchEvent('dragstart', { dataTransfer });
  const payload = await dataTransfer.evaluate((transfer) => ({
    types: [...transfer.types],
    model: transfer.getData('application/x-tracer-device'),
  }));
  expect(payload).toEqual({ types: ['application/x-tracer-device'], model: 'switch-24' });
});
