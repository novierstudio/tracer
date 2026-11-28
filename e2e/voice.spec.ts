import { expect, test, type Locator, type Page } from '@playwright/test';
import { fastForward, gotoCanvas, openConfig, terminalIn } from './lab';

test.use({ viewport: { width: 1440, height: 900 } });

const device = (page: Page, hostname: string) =>
  page.getByRole('group', { name: new RegExp(`^${hostname},`) });

const squeeze = (text: string) => text.replace(/\s+/g, '');

async function openVoiceSample(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as { __TRACER_DEV__?: boolean }).__TRACER_DEV__ = true;
  });
  await gotoCanvas(page);
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('open sample');
  await page.keyboard.press('Enter');
  await page
    .getByRole('dialog', { name: 'Sample labs' })
    .getByRole('button', { name: /IP phones and CME/ })
    .click();
  for (const hostname of ['R1', 'SW1', 'Phone1', 'Phone2']) {
    await expect(device(page, hostname)).toBeVisible();
  }
}

/** Opens the phone's GUI tab in its config window, and returns the window. */
async function phoneGui(page: Page, id: string) {
  const win = await openConfig(page, id);
  await win.getByRole('tab', { name: 'GUI' }).click();
  return win;
}

const screenOf = (win: Locator) => win.getByRole('region', { name: 'Phone screen' });

test('the voice sample: both phones register with CME, and Phone1 calls Phone2', async ({
  page,
}) => {
  await openVoiceSample(page);
  // DHCP, then SCCP registration, which retries every two seconds until DHCP has answered.
  await fastForward(page, 12);

  const phone1 = await phoneGui(page, 'dev_vcPhone1');
  const screen1 = screenOf(phone1);
  await expect(screen1.getByLabel('Number')).toHaveText('1001');
  const phone2 = await phoneGui(page, 'dev_vcPhone2');
  const screen2 = screenOf(phone2);
  await expect(screen2.getByLabel('Number')).toHaveText('1002');

  const inspector = await openConfig(page, 'dev_vcR1');
  await inspector.getByRole('tab', { name: 'CLI' }).click();
  const cli = terminalIn(page, inspector);
  await cli.input.focus();
  await expect.poll(cli.lastRow).toBe('R1>');
  await cli.run('enable', 'R1#');
  await page.keyboard.type('show ephone');
  await page.keyboard.press('Enter');
  const shown = async () => squeeze((await cli.rows()).join(''));
  await expect.poll(shown).toContain(squeeze('ephone-1'));
  await expect.poll(shown).toContain('REGISTERED');
  await expect.poll(shown).toContain(squeeze('button 1: dn 2  number 1002 CH1   IDLE'));

  // Each phone's window comes to the front before its buttons are pressed.
  await phoneGui(page, 'dev_vcPhone1');
  await phone1.getByLabel('Number to dial').fill('1002');
  await phone1.getByRole('button', { name: 'Dial' }).click();
  await expect(screen1.getByRole('status')).toHaveText('Calling 1002, ringing');

  await phoneGui(page, 'dev_vcPhone2');
  await expect(screen2.getByRole('status')).toHaveText('Incoming call from 1001');
  await phone2.getByRole('button', { name: 'Answer' }).click();
  await expect(screen2.getByRole('status')).toHaveText('Connected to 1001');
  // Voice flows both ways once the call connects.
  await expect(screen2).toContainText(/heard [1-9]/);

  await phone2.getByRole('button', { name: 'Hang up' }).click();
  await expect(screen2.getByRole('status')).toHaveText('Ready');
  await expect(screen1.getByRole('status')).toHaveText('Ready');
});
