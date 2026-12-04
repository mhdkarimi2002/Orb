import { expect, test, type Page } from '@playwright/test';
import { interactionLab } from './browser-fixture';

async function openLab(page: Page) {
  const { project, url } = interactionLab();
  await page.goto('/');
  await page.locator('input[type=file]').setInputFiles({
    name: 'browser-interactions.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)),
  });
  await expect(page.getByText('2 devices · 1 link')).toBeVisible();
  return url;
}

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

async function go(page: Page, url: string) {
  await page.getByLabel('Simulated URL').fill(url);
  await button(page, 'Go').click();
}

test('fetch API data without leaving the page, then submit an encoded GET form', async ({ page }) => {
  const url = await openLab(page);
  await page.locator('.react-flow__node').filter({ hasText: 'Website' }).click();
  const settings = page.getByRole('complementary', { name: 'Configuration' });
  await settings.getByText(/^Endpoints \(\d+\)$/).click();
  await button(page, 'Edit endpoint GET /interaction').click();
  await settings.getByLabel('Fetch button label').fill('Get newest reading');
  await button(page, 'Save endpoint').click();

  await go(page, new URL('/interaction', url).href);
  await expect(page.getByRole('heading', { name: 'Field notes' })).toBeVisible();
  await button(page, 'Get newest reading').click();
  await expect(page.getByText('"humidity": "45%"', { exact: false })).toBeVisible();
  await expect(page.getByLabel('Simulated URL')).toHaveValue(new URL('/interaction', url).href);
  await expect(page.getByRole('row').filter({ has: button(page, '/api/latest') })).toContainText('302');
  await expect(page.getByRole('row').filter({ has: button(page, '/api/current') })).toContainText('200');

  await page.getByLabel('query', { exact: true }).fill('Café & rain');
  await button(page, 'Search notes').click();
  await expect(page.getByRole('heading', { name: 'Search results' })).toBeVisible();
  await expect(page.getByLabel('Simulated URL')).toHaveValue(new URL('/search?query=Caf%C3%A9+%26+rain#results', url).href);
  const target = '/search?query=Caf%C3%A9+%26+rain';
  await button(page, target).click();
  const wire = button(page, `GET ${target}`).nth(1);
  await wire.click();
  const inspector = page.getByRole('region', { name: 'Protocol inspector' });
  await expect(inspector).toContainText('"body": ""');
  await expect(inspector).toContainText(`"target": "${target}"`);
  await expect(inspector).not.toContainText('#results');

  await button(page, 'Browser').click();
  await button(page, 'Back').click();
  await expect(page.getByRole('heading', { name: 'Field notes' })).toBeVisible();
  await expect(page.getByText('"humidity": "45%"', { exact: false })).toBeVisible();
});

for (const status of [303, 307, 308]) {
  test(`submit a POST form through a ${status} redirect and inspect the method and body`, async ({ page }) => {
    const url = await openLab(page);
    await go(page, new URL(`/form/${status}`, url).href);
    await page.getByLabel('note', { exact: true }).fill('Wind & rain');
    await button(page, 'Send note').click();
    await expect(page.getByRole('heading', { name: `Received via ${status}` })).toBeVisible();

    const redirect = page.getByRole('row').filter({ has: button(page, `/submit/${status}`) });
    await expect(redirect.getByRole('cell', { name: String(status), exact: true })).toBeVisible();
    await expect(redirect.getByRole('cell', { name: 'POST', exact: true })).toBeVisible();
    await redirect.getByRole('button').click();
    await button(page, `POST /submit/${status}`).nth(1).click();
    const inspector = page.getByRole('region', { name: 'Protocol inspector' });
    await expect(inspector).toContainText('"body": "note=Wind+%26+rain"');

    await button(page, 'Browser').click();
    const method = status === 303 ? 'GET' : 'POST';
    await button(page, `/complete/${status}`).click();
    await button(page, `${method} /complete/${status}`).nth(1).click();
    await expect(inspector).toContainText(`"method": "${method}"`);
    await expect(inspector).toContainText(`"body": "${method === 'POST' ? 'note=Wind+%26+rain' : ''}"`);
    if (method === 'POST') await expect(inspector).toContainText('application/x-www-form-urlencoded');
    else await expect(inspector).not.toContainText('application/x-www-form-urlencoded');
  });
}

test('strip the demo credential across origins and preserve both hops when a loop stops', async ({ page }) => {
  const outbound: string[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (['http:', 'https:'].includes(url.protocol) && url.host !== '127.0.0.1:4173') outbound.push(url.href);
  });
  const url = await openLab(page);
  await page.getByText('Browser request options', { exact: true }).click();
  const credential = page.getByLabel('Demo credential for next navigation');
  await credential.fill('demo-reader');
  await go(page, new URL('/same-hop', url).href);
  await expect(page.getByRole('heading', { name: 'Private readings' })).toBeVisible();
  await expect(credential).toHaveValue('');

  await credential.fill('demo-reader');
  await go(page, new URL('/cross-hop', url).href);
  await expect(page.getByText('HTTP 401', { exact: true })).toBeVisible();
  const alternate = new URL('/secret', url);
  alternate.port = '8080';
  await expect(page.getByLabel('Simulated URL')).toHaveValue(alternate.href);
  await expect(page.getByRole('row').filter({ has: button(page, '/cross-hop') })).toContainText('302');
  await button(page, '/cross-hop').click();
  await button(page, 'Follow redirect').click();
  await expect(page.getByRole('region', { name: 'Protocol inspector' })).toContainText('"credentialsStripped": true');

  await button(page, 'Browser').click();
  await go(page, new URL('/loop/a', url).href);
  await expect(page.getByRole('alert')).toContainText('redirect loop detected');
  await expect(page.getByRole('row').filter({ has: button(page, '/loop/a') })).toContainText('302');
  await expect(page.getByRole('row').filter({ has: button(page, '/loop/b') })).toContainText('307');
  expect(outbound).toEqual([]);
});
