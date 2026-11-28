import { expect, test, type Page } from '@playwright/test';
import { fastForward, gotoCanvas, select, terminalIn } from './lab';

test.use({ viewport: { width: 1440, height: 900 } });

const device = (page: Page, hostname: string) =>
  page.getByRole('group', { name: new RegExp(`^${hostname},`) });

/** Rows wrap in the narrow inspector, so output is compared with whitespace removed. */
const squeeze = (text: string) => text.replace(/\s+/g, '');

const inspectorOf = (page: Page) => page.getByRole('complementary', { name: 'Inspector' });

async function openSample(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as { __TRACER_DEV__?: boolean }).__TRACER_DEV__ = true;
  });
  await gotoCanvas(page);
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('open sample');
  await page.keyboard.press('Enter');
  await page
    .getByRole('dialog', { name: 'Sample labs' })
    .getByRole('button', { name: /ASA firewall with PAT/ })
    .click();
  for (const hostname of ['ASA1', 'R1', 'SW1', 'PC1', 'PC2', 'Server']) {
    await expect(device(page, hostname)).toBeVisible();
  }
}

/** Pings `target` from a PC's Command Prompt and returns the output once done. */
async function pingFrom(page: Page, hostname: string, target: string) {
  await device(page, hostname).locator('.device-tile').dblclick();
  const inspector = inspectorOf(page);
  const back = inspector.getByRole('button', { name: 'Desktop', exact: true });
  await expect(inspector.getByRole('list', { name: 'Apps' }).or(back)).toBeVisible();
  if (await back.isVisible()) await back.click();
  await inspector.getByRole('button', { name: /Command Prompt/ }).click();
  const prompt = terminalIn(page, inspector);
  await expect.poll(prompt.lastRow).toBe('C:\\>');
  // Only this ping's output counts, so an earlier one is cleared off the screen first.
  await prompt.input.focus();
  await page.keyboard.type('cls');
  await page.keyboard.press('Enter');
  await expect.poll(prompt.rows).toEqual(['C:\\>']);
  await page.keyboard.type(`ping ${target}`);
  await page.keyboard.press('Enter');
  const output = async () => squeeze((await prompt.rows()).join(''));
  // Each lost echo waits out its timeout before the next goes.
  await expect.poll(output, { timeout: 30_000 }).toContain('Sent=4');
  return output();
}

async function openAsaCli(page: Page) {
  await select(page, 'dev_afASA1');
  const inspector = inspectorOf(page);
  await inspector.getByRole('tab', { name: 'CLI' }).click();
  const cli = terminalIn(page, inspector);
  await cli.input.focus();
  return cli;
}

test('the ASA sample: PAT and an ACL let pings out and back, and ICMP inspection replaces the ACL', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await openSample(page);
  // Spanning tree on SW1, then the PCs' DHCP leases from the ASA.
  await fastForward(page, 12);

  expect(await pingFrom(page, 'PC1', '198.51.100.10')).toContain('Sent=4,Received=4,Lost=0');

  let cli = await openAsaCli(page);
  await expect.poll(cli.lastRow).toBe('ASA1>');
  await cli.run('enable', 'Password:');
  await cli.run('', 'ASA1#');
  const shown = async () => squeeze((await cli.rows()).join(''));
  await page.keyboard.type('show xlate');
  await page.keyboard.press('Enter');
  await expect
    .poll(shown)
    .toMatch(/ICMPPATfrominside:192\.168\.1\.\d+\/1tooutside:209\.165\.200\.226/);
  await page.keyboard.type('show access-list');
  await page.keyboard.press('Enter');
  await expect
    .poll(shown)
    .toContain(
      squeeze('access-list OUTSIDE-IN line 1 extended permit icmp any any echo-reply (hitcnt=4)'),
    );

  // Without the access group, echo replies from outside meet the security levels and are denied.
  await cli.run('configure terminal', 'ASA1(config)#');
  // Too long for one row of the narrow terminal, so it is checked by the prompt that follows.
  await page.keyboard.type('no access-group OUTSIDE-IN in interface outside');
  await page.keyboard.press('Enter');
  await expect.poll(cli.lastRow).toBe('ASA1(config)#');
  expect(await pingFrom(page, 'PC1', '198.51.100.10')).toContain('Sent=4,Received=0,Lost=4');

  // Inspecting ICMP tracks each echo, so its reply comes back as part of the connection.
  cli = await openAsaCli(page);
  for (const [line, prompt] of [
    ['class-map inspection_default', 'ASA1(config-cmap)#'],
    ['match default-inspection-traffic', 'ASA1(config-cmap)#'],
    ['policy-map global_policy', 'ASA1(config-pmap)#'],
    ['class inspection_default', 'ASA1(config-pmap-c)#'],
    ['inspect icmp', 'ASA1(config-pmap-c)#'],
    ['exit', 'ASA1(config-pmap)#'],
    ['exit', 'ASA1(config)#'],
    ['service-policy global_policy global', 'ASA1(config)#'],
  ] as const) {
    // Long lines wrap in the narrow terminal, so each is checked by the prompt that follows.
    await page.keyboard.type(line);
    await page.keyboard.press('Enter');
    await expect.poll(cli.lastRow).toBe(prompt);
  }
  expect(await pingFrom(page, 'PC1', '198.51.100.10')).toContain('Sent=4,Received=4,Lost=0');
});
