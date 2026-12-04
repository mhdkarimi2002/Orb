import { expect, test } from '@playwright/test';

test('build a network from blank, navigate, capture its traffic and break the cable', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Build your network' })).toBeVisible();

  await page.getByRole('button', { name: 'Client', exact: true }).click();
  let address = page.getByLabel('eth0 IPv4 / CIDR');
  await address.fill('10.0.0.2/24');
  await address.press('Enter');

  await page.getByRole('button', { name: 'Web server', exact: true }).click();
  address = page.getByLabel('eth0 IPv4 / CIDR');
  await address.fill('10.0.0.20/24');
  await address.press('Enter');
  await page.getByRole('button', { name: 'Add a home page' }).click();

  await page.getByText('Connect interfaces', { exact: true }).click();
  await page.getByRole('combobox', { name: 'From', exact: true }).selectOption({ label: 'Client / eth0' });
  await page.getByRole('combobox', { name: 'To', exact: true }).selectOption({ label: 'Web server / eth0' });
  await page.getByRole('button', { name: 'Connect cable' }).click();
  await expect(page.getByText('2 devices · 1 link')).toBeVisible();

  await page.getByLabel('Simulated URL').fill('http://10.0.0.20/');
  await page.getByRole('button', { name: 'Go' }).click();
  await expect(page.getByRole('heading', { name: 'Hello from Request Lab' })).toBeVisible();
  await page.getByRole('button', { name: 'Capture on this link' }).click();
  const response = page.getByRole('button', { name: 'HTTP/1.1 200', exact: true }).first();
  await response.click();
  await expect(page.getByRole('region', { name: 'Protocol inspector' })).toContainText('sourceMac');

  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await page.getByRole('button', { name: 'Disconnect' }).click();
  await page.getByRole('button', { name: 'Browser', exact: true }).click();
  await page.getByRole('button', { name: 'Go' }).click();
  await expect(page.getByRole('alert')).toContainText('timed out');
  await page.reload();
  await expect(page.getByText('2 devices · 0 links')).toBeVisible();
});

test('jump to network settings and edit a static route without JSON', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Router', exact: true }).click();
  const settings = page.getByRole('complementary', { name: 'Configuration' });
  const sections = settings.getByRole('navigation', { name: 'Device settings sections' });
  await sections.getByRole('button', { name: 'Network', exact: true }).click();
  const network = settings.getByRole('heading', { name: 'Network configuration' });
  await expect(network).toBeFocused();
  await expect(network).toBeInViewport();

  await settings.getByText('Static routes (0)', { exact: true }).click();
  await settings.getByRole('button', { name: 'Add route', exact: true }).click();
  await settings.getByLabel('Destination network').fill('10.0.2.0/24');
  await settings.getByLabel('Next hop IPv4 address').fill('10.0.1.1');
  await settings.getByRole('button', { name: 'Save route', exact: true }).click();
  const route = settings.getByRole('button', { name: 'Edit route 10.0.2.0/24 via 10.0.1.1' });
  await route.click();
  await settings.getByLabel('Next hop IPv4 address').fill('invalid');
  await settings.getByRole('button', { name: 'Save route', exact: true }).click();
  await expect(settings.getByRole('alert')).toHaveText('Use an IPv4 address');
  await settings.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(route).toBeVisible();
});

test('load the HAProxy example and see alternating backend responses', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Reverse proxy', exact: true })).toHaveCount(0);
  await page.getByLabel('Load example lab').selectOption({ label: 'HAProxy load balancing' });
  await expect(page.getByText('5 devices · 4 links')).toBeVisible();
  await expect(page.getByLabel('Simulated URL')).toHaveValue('http://10.0.0.10/');

  for (const backend of ['A', 'B', 'A']) {
    await page.getByRole('button', { name: 'Go', exact: true }).click();
    await expect(page.getByRole('heading', { name: `Served by Backend ${backend}` })).toBeVisible();
  }

  await page.getByRole('button', { name: /^Events/ }).click();
  const choices = page.getByRole('button', { name: /^Select backend/ });
  await expect(choices).toHaveText([
    'Select backend 10.0.1.20:80', 'Select backend 10.0.1.21:80', 'Select backend 10.0.1.20:80',
  ]);
  await choices.first().click();
  await expect(page.locator('.device-card[data-activity="actor"]')).toContainText('HAProxy');

  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await page.locator('.react-flow__node').filter({ hasText: 'HAProxy' }).click();
  const config = page.getByRole('complementary', { name: 'Configuration' });
  const retries = config.getByRole('textbox', { name: 'Backend connection retries' });
  await retries.fill('1');
  await retries.press('Enter');
  await config.getByRole('checkbox', { name: 'Try a different backend on the final retry' }).check();
  await config.getByRole('button', { name: 'Edit backend 10.0.1.20:80' }).click();
  await config.getByRole('spinbutton', { name: 'Backend port' }).fill('8080');
  await config.getByRole('button', { name: 'Save backend' }).click();

  await page.getByRole('button', { name: 'Browser', exact: true }).click();
  await page.getByRole('button', { name: 'Go', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Served by Backend B' })).toBeVisible();
  await page.getByRole('button', { name: /^Events/ }).click();
  await expect(page.getByRole('button', { name: 'Retry backend connection', exact: true })).toBeVisible();
});

test('open the simulated lifewebco.com site through NGINX and HAProxy', async ({ page }) => {
  const externalRequests: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).hostname.endsWith('lifewebco.com')) externalRequests.push(request.url());
  });
  await page.goto('/');
  await page.getByLabel('Load example lab').selectOption({ label: 'lifewebco.com · NGINX + HAProxy' });
  await expect(page.getByText('8 devices · 7 links')).toBeVisible();
  const address = page.getByLabel('Simulated URL');
  await expect(address).toHaveValue('lifewebco.com');
  for (const backend of ['A', 'B']) {
    await page.getByRole('button', { name: 'Go', exact: true }).click();
    await expect(page.getByRole('heading', { name: `lifewebco.com · Backend ${backend}` })).toBeVisible();
  }
  await expect(address).toHaveValue('https://lifewebco.com/');

  await page.getByRole('button', { name: /^Events/ }).click();
  await expect(page.getByRole('button', { name: 'A? lifewebco.com', exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: /^Select backend/ }).last()).toHaveText('Select backend 10.20.1.21:80');
  const capture = page.getByRole('combobox', { name: 'Capture point' });
  const encrypted = page.getByRole('button', { name: 'Encrypted application data', exact: true });
  const request = page.getByRole('button', { name: 'GET /', exact: true });
  await capture.selectOption({ label: 'LAN switch ↔ NGINX (eth2 / eth0)' });
  await expect(encrypted.first()).toBeVisible();
  await expect(request).toHaveCount(0);
  await capture.selectOption({ label: 'NGINX ↔ HAProxy (eth1 / eth0)' });
  await expect(request.first()).toBeVisible();
  await expect(encrypted).toHaveCount(0);
  expect(externalRequests).toEqual([]);
});

test('trace a typed URL through the full web request lab to rendered data', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Load example lab').selectOption({ label: 'Full web request · lifewebco.com' });
  await expect(page.getByText('9 devices · 8 links')).toBeVisible();
  const address = page.getByLabel('Simulated URL');
  await address.fill('lifewebco.com');
  await address.press('Enter');
  await expect(page.getByRole('heading', { name: 'lifewebco.com · Backend A' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Illustration of a weather station mast' })).toBeVisible();
  await expect(page.getByText('"temperature": "21 °C"', { exact: false })).toBeVisible();

  await page.getByRole('button', { name: 'Go', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: /^Events/ }).click();
  const timeline = page.getByRole('region', { name: 'Event timeline' });
  const button = (name: string) => timeline.getByRole('button', { name, exact: true });
  const pages = timeline.getByRole('navigation', { name: 'Timeline pages' });
  await expect(pages).toBeVisible();
  await button('First').click();
  await expect(button('lifewebco.com')).toBeVisible();
  await button('Parse address').first().click();
  await expect(page.getByRole('region', { name: 'Protocol inspector' })).toContainText('https://lifewebco.com/');
  for (const event of ['A? lifewebco.com', 'Who has 192.168.50.1?', 'ClientHello', 'Forward to HTTP upstream',
    'Select backend 10.20.1.20:80', 'Parse document', 'Apply stylesheet', 'Load image', 'Read JSON data', 'Render preview']) {
    await expect(button(event).first()).toBeVisible();
  }
  const router = timeline.getByRole('row').filter({ has: page.getByRole('cell', { name: 'Edge router', exact: true }) });
  await router.getByRole('button', { name: 'Next hop 192.168.60.20', exact: true }).first().click();
  await expect(page.locator('.device-card[data-activity="actor"]')).toContainText('Edge router');
  await button('Latest').click();
  await expect(button('Render preview').last()).toBeVisible();
});

test('add NGINX and HAProxy and distribute requests across two servers', async ({ page }) => {
  await page.goto('/');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const settings = page.getByRole('complementary', { name: 'Configuration' });
  const setField = async (label: string, value: string) => {
    const field = settings.getByRole('textbox', { name: label, exact: true });
    await field.fill(value);
    await field.press('Enter');
  };

  await button('Client').click();
  await setField('eth0 IPv4 / CIDR', '10.0.0.2/24');
  await button('NGINX').click();
  await setField('eth0 IPv4 / CIDR', '10.0.0.1/24');
  await setField('eth1 IPv4 / CIDR', '10.0.1.1/24');
  await setField('HTTP upstream address', '10.0.1.2');

  await button('HAProxy').click();
  await setField('eth0 IPv4 / CIDR', '10.0.1.2/24');
  await setField('eth1 IPv4 / CIDR', '10.0.2.1/24');
  for (const address of ['10.0.2.20', '10.0.2.21']) {
    await button('Add backend').click();
    await settings.getByRole('textbox', { name: 'Backend IPv4 address' }).fill(address);
    await button('Save backend').click();
    await expect(button(`Edit backend ${address}:80`)).toBeVisible();
  }

  await button('Switch').click();
  for (const address of ['10.0.2.20', '10.0.2.21']) {
    await button('Web server').click();
    await setField('eth0 IPv4 / CIDR', `${address}/24`);
    await button('Add a home page').click();
  }
  await settings.getByText('Connect interfaces', { exact: true }).click();
  for (const [from, to] of [
    ['Client / eth0', 'NGINX / eth0'],
    ['NGINX / eth1', 'HAProxy / eth0'],
    ['HAProxy / eth1', 'Switch / eth0'],
    ['Switch / eth1', 'Web server / eth0'],
    ['Switch / eth2', 'Web server 2 / eth0'],
  ]) {
    await settings.getByRole('combobox', { name: 'From', exact: true }).selectOption({ label: from });
    await settings.getByRole('combobox', { name: 'To', exact: true }).selectOption({ label: to });
    await button('Connect cable').click();
  }

  await page.reload();
  await expect(page.getByText('6 devices · 5 links')).toBeVisible();
  await page.getByLabel('Simulated URL').fill('http://10.0.0.1/');
  for (const address of ['10.0.2.20', '10.0.2.21', '10.0.2.20']) {
    await button('Go').click();
    await expect(page.getByRole('heading', { name: 'Hello from Request Lab' })).toBeVisible();
    await page.getByRole('button', { name: /^Events/ }).click();
    const latestChoice = page.getByRole('button', { name: /^Select backend/ }).last();
    await expect(latestChoice).toHaveText(`Select backend ${address}:80`);
    await button('Browser').click();
  }
});

test('navigate the routed HTTPS lab, follow a link, inspect its requests and use history', async ({ page }) => {
  const outbound: string[] = [];
  page.on('request', request => {
    if (!request.url().startsWith('http://127.0.0.1:4173/')) outbound.push(request.url());
  });
  await page.goto('/');
  await page.getByLabel('Load example lab').selectOption({ label: 'Routed HTTPS website' });
  await page.getByRole('button', { name: 'Go' }).click();
  await expect(page.getByRole('heading', { name: 'Field Station', exact: true })).toBeVisible();
  await expect(page.getByText('"temperature": "21 °C"', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'About the station' }).click();
  await expect(page.getByRole('heading', { name: 'About the station' })).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Field Station', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '/api/readings', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Request 3 ×' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Encrypted application data', exact: true }).first()).toBeVisible();
  expect(outbound).toEqual([]);
});

test('compare HTTP and HTTPS on the routed website cable', async ({ page }) => {
  await page.goto('/');
  const labs = page.getByLabel('Load example lab');
  const address = page.getByLabel('Simulated URL');
  const capture = page.getByRole('combobox', { name: 'Capture point' });
  const clientHello = page.getByRole('button', { name: 'ClientHello', exact: true });
  const encrypted = page.getByRole('button', { name: 'Encrypted application data', exact: true });
  const request = page.getByRole('button', { name: 'GET /', exact: true });

  for (const protocol of ['HTTP', 'HTTPS']) {
    await labs.selectOption({ label: `Routed ${protocol} website` });
    await expect(address).toHaveValue(`${protocol.toLowerCase()}://station.lab/`);
    await expect(page.getByText('5 devices · 4 links')).toBeVisible();
    await page.getByRole('button', { name: 'Go', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Field Station', exact: true })).toBeVisible();
    await page.getByRole('button', { name: /^Events/ }).click();
    await capture.selectOption({ label: 'Edge router ↔ Website (eth1 / eth0)' });
    await expect(page.getByRole('button', { name: 'SYN', exact: true }).first()).toBeVisible();

    if (protocol === 'HTTP') {
      await expect(request.first()).toBeVisible();
      await expect(clientHello).toHaveCount(0);
      await expect(encrypted).toHaveCount(0);
      await page.getByRole('button', { name: 'Reset', exact: true }).click();
    } else {
      await expect(clientHello.first()).toBeVisible();
      await expect(encrypted.first()).toBeVisible();
      await expect(request).toHaveCount(0);
    }
  }
});

test('drag between left and right interface handles and preserve the chosen sides', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Client', exact: true }).click();
  await page.getByRole('button', { name: 'Web server', exact: true }).click();

  const handle = (device: string, side: 'left' | 'right') => page.getByLabel(`Connect ${device} eth0 from ${side}`, { exact: true });
  const drag = async (fromSide: 'left' | 'right', toSide: 'left' | 'right') => {
    const from = await handle('Client', fromSide).boundingBox();
    const to = await handle('Web server', toSide).boundingBox();
    if (!from || !to) throw new Error('Both interface handles must be visible.');
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
    await page.mouse.up();
  };
  await drag('right', 'left');
  await expect(page.getByText('2 devices · 1 link')).toBeVisible();

  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByText('2 devices · 0 links')).toBeVisible();
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(page.getByText('2 devices · 1 link')).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await drag('left', 'right');
  await expect(page.getByText('2 devices · 1 link')).toBeVisible();

  await page.reload();
  const path = page.locator('.react-flow__edge-path');
  await expect(path).toBeVisible();
  const endpoints = await path.evaluate((element: SVGPathElement) => {
    const transform = element.getScreenCTM()!;
    return [0, element.getTotalLength()].map(distance => element.getPointAtLength(distance).matrixTransform(transform).x);
  });
  const left = await handle('Client', 'left').boundingBox();
  const right = await handle('Web server', 'right').boundingBox();
  expect(Math.abs(endpoints[0] - (left!.x + left!.width / 2))).toBeLessThan(8);
  expect(Math.abs(endpoints[1] - (right!.x + right!.width / 2))).toBeLessThan(8);
});

test('configure DNS, an HTTPS listener, a page and its API from a blank lab', async ({ page }) => {
  await page.goto('/');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const settings = page.getByRole('complementary', { name: 'Configuration' });
  const setField = async (label: string, value: string) => {
    const field = settings.getByRole('textbox', { name: label, exact: true });
    await field.fill(value);
    await field.press('Enter');
  };
  const select = (name: string) => settings.getByRole('combobox', { name, exact: true });

  await button('Client').click();
  await setField('eth0 IPv4 / CIDR', '10.0.0.2/24');
  await setField('Default gateway', '10.0.0.1');
  await setField('DNS resolver', '10.0.0.53');
  await setField('Trusted issuers (comma separated)', 'Workshop CA');
  await button('Switch').click();
  await button('Router').click();
  await setField('eth0 IPv4 / CIDR', '10.0.0.1/24');
  await setField('eth1 IPv4 / CIDR', '10.0.1.1/24');

  await button('DNS server').click();
  await setField('eth0 IPv4 / CIDR', '10.0.0.53/24');
  await settings.getByText('DNS records (0)', { exact: true }).click();
  await button('Add record').click();
  await settings.getByLabel('Record hostname').fill('Station.Lab');
  await settings.getByLabel('Record IPv4 address').fill('10.0.1.999');
  await button('Save record').click();
  await expect(settings.getByRole('alert')).toContainText('Use an IPv4 address');
  await settings.getByLabel('Record IPv4 address').fill('10.0.1.20');
  await button('Save record').click();
  await expect(button('Edit record station.lab → 10.0.1.20')).toBeVisible();

  await button('Web server').click();
  await setField('eth0 IPv4 / CIDR', '10.0.1.20/24');
  await setField('Default gateway', '10.0.1.1');
  await settings.getByText('Listeners (1)', { exact: true }).click();
  await button('Add listener').click();
  await select('Listener protocol').selectOption('https');
  await expect(settings.getByLabel('Listener port')).toHaveValue('443');
  await settings.getByLabel('Certificate issuer').fill('Workshop CA');
  await settings.getByLabel('Certificate names (comma separated)').fill('station.lab');
  await button('Save listener').click();
  await expect(button('Edit listener HTTPS *:443')).toBeVisible();

  await settings.getByText('Endpoints (0)', { exact: true }).click();
  await button('Add endpoint').click();
  await settings.getByLabel('Page title').fill('Workshop Station');
  await settings.getByLabel('Page text').fill('Readings published by the routed web server.');
  await button('Add resource').click();
  await settings.getByLabel('Resource 1 URL').fill('/api/readings');
  await button('Save endpoint').click();
  await button('Add endpoint').click();
  await settings.getByLabel('Endpoint path').fill('/api/readings');
  await select('Response type').selectOption('json');
  await settings.getByLabel('Response body').fill('{"temperature":"18 °C"}');
  await button('Save endpoint').click();
  await button('Edit endpoint GET /api/readings').click();
  await settings.getByLabel('Response body').fill('{"temperature":"21 °C"}');
  await button('Save endpoint').click();

  await settings.getByText('Connect interfaces', { exact: true }).click();
  for (const [from, to] of [
    ['Client / eth0', 'Switch / eth0'],
    ['Switch / eth1', 'Router / eth0'],
    ['Switch / eth2', 'DNS server / eth0'],
    ['Router / eth1', 'Web server / eth0'],
  ]) {
    await select('From').selectOption({ label: from });
    await select('To').selectOption({ label: to });
    await button('Connect cable').click();
  }
  await expect(page.getByText('5 devices · 4 links')).toBeVisible();

  await page.getByLabel('Simulated URL').fill('https://station.lab/');
  await button('Go').click();
  await expect(page.getByRole('heading', { name: 'Workshop Station' })).toBeVisible();
  await expect(page.getByText('"temperature": "21 °C"', { exact: false })).toBeVisible();
  await button('/api/readings').click();
  await expect(page.getByRole('button', { name: 'Encrypted application data', exact: true }).first()).toBeVisible();

  await button('Reset').click();
  await page.locator('.react-flow__node').filter({ hasText: 'Web server' }).click();
  await settings.getByText('Listeners (2)', { exact: true }).click();
  await button('Edit listener HTTPS *:443').click();
  await settings.getByLabel('Certificate names (comma separated)').fill('wrong.lab');
  await button('Save listener').click();
  await button('Browser').click();
  await button('Go').click();
  await expect(page.getByRole('alert')).toContainText('certificate does not match station.lab');
});

test('render modeled styles and a raster image, then expose a failed image without losing the page', async ({ page }) => {
  const outbound: string[] = [];
  page.on('request', request => {
    if (!request.url().startsWith('http://127.0.0.1:4173/') && !request.url().startsWith('data:image/png;base64,')) {
      outbound.push(request.url());
    }
  });
  await page.goto('/');
  await page.getByLabel('Load example lab').selectOption({ label: 'Routed HTTPS website' });
  await page.getByRole('button', { name: 'Go' }).click();

  const heading = page.getByRole('heading', { name: 'Field Station', exact: true });
  const image = page.getByRole('img', { name: 'Illustration of a weather station mast' });
  await expect(heading).toHaveCSS('font-size', '30px');
  await expect(image).toBeVisible();
  await expect(image).toHaveCSS('border-radius', '8px');
  await expect(image).toHaveJSProperty('naturalWidth', 160);

  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await page.locator('.react-flow__node').filter({ hasText: 'Website' }).click();
  const settings = page.getByRole('complementary', { name: 'Configuration' });
  await settings.getByText(/^Endpoints \(\d+\)$/).click();
  await settings.getByRole('button', { name: 'Edit endpoint GET /station.png', exact: true }).click();
  await settings.getByLabel('Endpoint path').fill('/station-moved.png');
  await settings.getByRole('button', { name: 'Save endpoint' }).click();

  await page.getByRole('button', { name: 'Go' }).click();
  await expect(heading).toHaveCSS('font-size', '30px');
  await expect(image).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText('Partial page load · 1 resource failed');
  const row = page.getByRole('row').filter({ has: page.getByRole('button', { name: '/station.png', exact: true }) });
  await expect(row).toContainText('HTTP 404');
  await row.getByRole('button', { name: '/station.png', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Resource failed', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await page.getByRole('button', { name: 'Browser', exact: true }).click();
  await page.locator('.react-flow__node').filter({ hasText: 'Website' }).click();
  const stylesEndpoint = settings.getByRole('button', { name: 'Edit endpoint GET /styles.css', exact: true });
  if (!(await stylesEndpoint.isVisible())) {
    await settings.getByText(/^Endpoints \(\d+\)$/).click();
  }
  await stylesEndpoint.click();
  await settings.getByLabel('Response body').fill('h1 { font-size: 30px; background-color: url(https://outside.invalid/pixel); }');
  await settings.getByRole('button', { name: 'Save endpoint' }).click();
  await page.getByRole('button', { name: 'Go' }).click();
  await expect(heading).toBeVisible();
  await expect(heading).not.toHaveCSS('font-size', '30px');
  await expect(page.getByRole('status')).toContainText('Partial page load · 2 resources failed');
  const css = page.getByRole('row').filter({ has: page.getByRole('button', { name: '/styles.css', exact: true }) });
  await expect(css).toContainText('Unsupported value for CSS background-color.');
  expect(outbound).toEqual([]);
});

test('ping a routed destination from a blank lab, then disconnect its cable', async ({ page }) => {
  await page.goto('/');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const settings = page.getByRole('complementary', { name: 'Configuration' });
  const setField = async (label: string, value: string) => {
    const field = settings.getByRole('textbox', { name: label, exact: true });
    await field.fill(value);
    await field.press('Enter');
  };
  await button('Client').click();
  await setField('eth0 IPv4 / CIDR', '10.0.0.2/24');
  await setField('Default gateway', '10.0.0.1');
  await button('Router').click();
  await setField('eth0 IPv4 / CIDR', '10.0.0.1/24');
  await setField('eth1 IPv4 / CIDR', '10.0.1.1/24');
  await button('Web server').click();
  await setField('eth0 IPv4 / CIDR', '10.0.1.20/24');
  await setField('Default gateway', '10.0.1.1');
  await settings.getByText('Connect interfaces', { exact: true }).click();
  for (const [from, to] of [['Client / eth0', 'Router / eth0'], ['Router / eth1', 'Web server / eth0']]) {
    await settings.getByRole('combobox', { name: 'From', exact: true }).selectOption({ label: from });
    await settings.getByRole('combobox', { name: 'To', exact: true }).selectOption({ label: to });
    await button('Connect cable').click();
  }

  await button('Ping').click();
  await page.getByLabel('Ping target').fill('10.0.1.20');
  await page.getByLabel('Probe count').fill('2');
  await button('Send ping').click();
  await expect(page.getByRole('status')).toContainText('2 of 2 probes answered');
  const first = page.getByRole('row').filter({ has: button('Probe 1') });
  await expect(first.getByRole('cell').last()).toHaveText('8');
  await button('Probe 2').click();
  await expect(button('Echo Request').first()).toBeVisible();
  await expect(button('Echo Reply').first()).toBeVisible();

  await button('Ping').click();
  await page.getByLabel('Probe count').fill('1');
  await page.getByLabel('Initial TTL').fill('1');
  await button('Send ping').click();
  await expect(page.getByRole('cell', { name: 'TTL expired', exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Time Exceeded from 10.0.0.1', exact: true })).toBeVisible();

  await button('Reset').click();
  await button('Disconnect').click();
  await page.getByLabel('Initial TTL').fill('64');
  await button('Send ping').click();
  await expect(page.getByRole('cell', { name: 'Timed out', exact: true })).toBeVisible();
  await button('Probe 1').click();
  await expect(button('No active link on eth1')).toBeVisible();
});

test('add a DNS alias, inspect its cache hit, then advance time and see a fresh query', async ({ page }) => {
  await page.goto('/');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.getByLabel('Load example lab').selectOption({ label: 'Routed HTTPS website' });
  await page.locator('.react-flow__node').filter({ hasText: 'LAN resolver' }).click();
  const settings = page.getByRole('complementary', { name: 'Configuration' });
  await settings.getByText('DNS records (1)', { exact: true }).click();
  await button('Add record').click();
  await settings.getByLabel('Record hostname').fill('www.station.lab');
  await settings.getByRole('combobox', { name: 'Record type' }).selectOption('CNAME');
  await settings.getByLabel('Canonical hostname').fill('Station.Lab.');
  await settings.getByLabel('TTL (seconds)').fill('2');
  await button('Save record').click();
  await expect(button('Edit record www.station.lab → station.lab')).toBeVisible();

  await button('DNS').click();
  await page.getByLabel('DNS hostname').fill('www.station.lab');
  await button('Look up').click();
  const status = page.getByRole('status');
  await expect(status).toContainText('NOERROR · Resolver response');
  await expect(page.getByRole('cell', { name: '10.0.1.20', exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'CNAME', exact: true })).toBeVisible();
  await button('Look up').click();
  await expect(status).toContainText('NOERROR · Client cache');
  await page.getByLabel('Simulated seconds').fill('2');
  await button('Advance time').click();
  await button('Look up').click();
  await expect(status).toContainText('NOERROR · Resolver response');
  await button('Inspect lookup').click();
  await expect(button('Cache expired for www.station.lab')).toBeVisible();
  await expect(button('A? www.station.lab').first()).toBeVisible();

  await button('DNS').click();
  await page.getByRole('combobox', { name: 'Query type' }).selectOption('CNAME');
  await button('Look up').click();
  await expect(status).toContainText('CNAME www.station.lab · NOERROR · Resolver response');
  await expect(page.getByRole('cell', { name: 'station.lab', exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: '10.0.1.20', exact: true })).toHaveCount(0);
});

test('compare HTTPS connections with reuse on and off, then configure a server close', async ({ page }) => {
  await page.goto('/');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const reset = button('Reset');
  const go = button('Go');
  const table = page.getByRole('table');
  await page.getByLabel('Load example lab').selectOption({ label: 'Routed HTTPS website' });
  await go.click();
  await expect(table.getByRole('cell', { name: '#1 · Reused', exact: true })).toHaveCount(3);
  await expect(table.getByRole('cell', { name: '#1 · New', exact: true })).toHaveCount(1);

  await reset.click();
  await page.getByRole('checkbox', { name: 'Reuse connection' }).uncheck();
  await go.click();
  await expect(table.getByRole('cell', { name: /· New$/ })).toHaveCount(4);
  await expect(table.getByRole('cell', { name: '#4 · New', exact: true })).toHaveCount(1);

  await reset.click();
  await page.getByRole('checkbox', { name: 'Reuse connection' }).check();
  await page.locator('.react-flow__node').filter({ hasText: 'Website' }).click();
  const settings = page.getByRole('complementary', { name: 'Configuration' });
  await settings.getByText(/^Endpoints \(\d+\)$/).click();
  await button('Edit endpoint GET /').click();
  await settings.getByText('Response options', { exact: true }).click();
  await settings.getByRole('checkbox', { name: 'Close connection after response' }).check();
  await button('Save endpoint').click();
  await go.click();
  await expect(table.getByRole('cell', { name: '#1 · New', exact: true })).toHaveCount(1);
  await expect(table.getByRole('cell', { name: '#2 · New', exact: true })).toHaveCount(1);
  await expect(table.getByRole('cell', { name: '#2 · Reused', exact: true })).toHaveCount(2);
});

test('type digikala.com and inspect the simulated traffic on the home network uplink', async ({ page }) => {
  const outbound: string[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (['http:', 'https:'].includes(url.protocol) && url.host !== '127.0.0.1:4173') outbound.push(url.href);
  });
  await page.goto('/');
  await page.getByLabel('Load example lab').selectOption({ label: 'Home network · digikala.com' });
  await expect(page.getByText('8 devices · 7 links')).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Source client' }).locator('option:checked')).toHaveText('Home PC');
  const address = page.getByLabel('Simulated URL');
  await expect(address).toHaveValue('');
  await address.fill('digikala.com');
  await address.press('Enter');

  await expect(page.getByRole('heading', { name: 'DigiKala network demo' })).toBeVisible();
  await expect(address).toHaveValue('https://digikala.com/');
  await expect(page.getByText('"Desk lamp"', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: /^Events/ }).click();
  await page.getByRole('combobox', { name: 'Capture point' }).selectOption({ label: 'Home router ↔ Provider router (eth1 / eth0)' });
  await expect(page.getByRole('button', { name: 'A? digikala.com', exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'ClientHello', exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Encrypted application data', exact: true }).first()).toBeVisible();

  await page.getByRole('button', { name: 'ClientHello', exact: true }).first().click();
  const canvas = page.locator('.canvas');
  await expect(canvas).toHaveAttribute('data-activity-mode', 'inspect');
  await expect(canvas.locator('.event-link')).toHaveCount(1);
  await expect(canvas.locator('.react-flow__edge-path.event-link')).toHaveCSS('stroke', 'rgb(169, 89, 19)');
  await expect(canvas.locator('.device-card[data-activity="actor"]')).toContainText('Home router');
  await expect(canvas.locator('.device-card[data-activity="actor"] [data-active="true"]')).toContainText('eth1');
  await expect(canvas.locator('.device-card[data-activity="peer"]')).toContainText('Provider router');
  await expect(canvas.locator('.device-card[data-activity="peer"] [data-active="true"]')).toContainText('eth0');

  await page.getByRole('button', { name: /^View cause #/ }).click();
  await expect(canvas.locator('.event-link')).toHaveCount(0);
  await expect(canvas.locator('.device-card[data-activity="actor"]')).toContainText('Home router');
  await expect(canvas.locator('.device-card[data-activity="peer"]')).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Capture point' }).selectOption({ label: 'Storefront proxy ↔ Storefront server (eth1 / eth0)' });
  await expect(page.getByRole('button', { name: 'Encrypted application data', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'GET /', exact: true }).first().click();
  const inspector = page.getByRole('region', { name: 'Protocol inspector' });
  await expect(inspector).toContainText('Downstream connection 1');
  await expect(inspector).toContainText('Connection 2');
  await expect(inspector).toContainText('"host": "digikala.com"');
  expect(outbound).toEqual([]);
});

test('show and copy Linux commands as the Ping and DNS settings change', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (value: string) => { document.documentElement.dataset.lastCopiedCommand = value; },
      },
    });
  });
  await page.goto('/');
  await page.getByLabel('Load example lab').selectOption({ label: 'Home network · digikala.com' });
  await page.getByRole('button', { name: 'Ping', exact: true }).click();
  const command = page.getByRole('textbox', { name: 'Linux command', exact: true });
  await page.getByLabel('Ping target').fill('digikala.com');
  await expect(command).toHaveValue('ping -4 -c 4 -W 1 -t 64 digikala.com');
  await page.getByLabel('Probe count').fill('3');
  await page.getByLabel('Timeout (ms)').fill('1500');
  await page.getByLabel('Initial TTL').fill('7');
  await expect(command).toHaveValue('ping -4 -c 3 -W 1.5 -t 7 digikala.com');
  await page.getByRole('button', { name: 'Copy command' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-last-copied-command', 'ping -4 -c 3 -W 1.5 -t 7 digikala.com');

  await page.getByRole('button', { name: 'DNS', exact: true }).click();
  await page.getByLabel('DNS hostname').fill('www.digikala.com');
  await expect(command).toHaveValue('dig @172.20.30.53 www.digikala.com. A');
  await page.getByRole('combobox', { name: 'Query type' }).selectOption('CNAME');
  await expect(command).toHaveValue('dig @172.20.30.53 www.digikala.com. CNAME');
  await page.getByRole('button', { name: 'Copy command' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-last-copied-command', 'dig @172.20.30.53 www.digikala.com. CNAME');
  await page.getByLabel('DNS hostname').fill('+trace');
  await expect(command).toHaveCount(0);
});

test('highlight live traffic, pause on event selection, and resume highlighting when stepping', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Load example lab').selectOption({ label: 'Direct HTTP' });
  await page.getByLabel('Speed').selectOption({ label: 'Slow' });
  await page.getByRole('button', { name: 'Go', exact: true }).click();
  await page.getByRole('button', { name: /^Events/ }).click();

  const canvas = page.locator('.canvas');
  await page.waitForFunction(() => document.querySelectorAll('.event-link-live').length === 1 &&
    document.querySelectorAll('.device-card[data-activity]').length === 2);

  const earlier = page.getByRole('button', { name: 'GET /', exact: true }).first();
  await earlier.focus();
  await earlier.press('Enter');
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled();
  await expect(earlier).toHaveAttribute('aria-pressed', 'true');
  await expect(canvas).toHaveAttribute('data-activity-mode', 'inspect');
  await expect(canvas.locator('.event-link')).toHaveCount(0);
  await expect(canvas.locator('.device-card[data-activity="actor"]')).toHaveCount(1);
  await expect(canvas.locator('.device-card[data-activity="actor"]')).toContainText('Workstation');

  await page.getByRole('button', { name: 'Step', exact: true }).click();
  await expect(canvas).toHaveAttribute('data-activity-mode', 'playback');
  await expect(earlier).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(canvas.locator('.device-card[data-activity], .event-link')).toHaveCount(0);
});

test('show one temporary topology event at a time in Super slow playback', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Load example lab').selectOption({ label: 'Direct HTTP' });
  const speed = page.getByLabel('Speed');
  await speed.selectOption({ label: 'Super slow' });
  await page.getByRole('button', { name: 'Go', exact: true }).click();

  const note = page.getByRole('note', { name: 'Topology event' });
  const deviceNote = page.locator('.react-flow__node-toolbar').getByRole('note');
  const cableNote = page.locator('.react-flow__edge-toolbar').getByRole('note');
  await expect(deviceNote).toHaveAttribute('data-event-id', '1');
  await expect(deviceNote).toContainText('http://10.0.0.20/');
  await expect(deviceNote).toHaveAttribute('data-event-id', '2');
  await expect(deviceNote).toContainText('Parse address');
  await expect(cableNote).toBeVisible({ timeout: 8000 });
  await expect(note).toHaveCount(1);

  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await speed.selectOption({ label: 'Normal' });
  await expect(note).toHaveCount(0);
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await speed.selectOption({ label: 'Super slow' });
  await page.getByRole('button', { name: 'DNS', exact: true }).click();
  await page.getByRole('button', { name: 'Advance time' }).click();
  await expect(note).toContainText('Clock advanced');
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeDisabled();
  await expect(note).toHaveCount(0);
});

test('open the home network timeline directly and inspect a TCP event', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Load example lab').selectOption({ label: 'Home network · digikala.com' });
  await page.getByLabel('Simulated URL').fill('digikala.com');
  await page.getByRole('button', { name: 'Go', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'DigiKala network demo' })).toBeVisible();

  await page.getByRole('button', { name: /^Events/ }).click();
  const timeline = page.getByRole('region', { name: 'Event timeline' });
  await expect(timeline.getByRole('button', { name: 'Summary', exact: true })).toHaveCount(0);
  await expect(timeline.getByRole('button', { name: 'ClientHello', exact: true }).first()).toBeVisible();
  const proxyRows = timeline.getByRole('row').filter({ has: page.getByRole('cell', { name: 'Storefront proxy', exact: true }) });
  await proxyRows.getByRole('button', { name: 'Reuse connection', exact: true }).last().click();
  await expect(page.getByRole('region', { name: 'Protocol inspector' })).toContainText('Reuse connection');
  await expect(page.locator('.device-card[data-activity="actor"]')).toContainText('Storefront proxy');
});

test('edit the storefront proxy upstream and see a 502 when its port is closed', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Load example lab').selectOption({ label: 'Home network · digikala.com' });
  await page.locator('.react-flow__node').filter({ hasText: 'Storefront proxy' }).click();
  const settings = page.getByRole('complementary', { name: 'Configuration' });
  const port = settings.getByRole('textbox', { name: 'HTTP upstream port' });
  await expect(port).toHaveValue('80');
  await port.fill('8080');
  await port.press('Enter');
  await page.getByLabel('Simulated URL').fill('digikala.com');
  await page.getByRole('button', { name: 'Go', exact: true }).click();
  await expect(page.getByText('HTTP 502', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /^Events/ }).click();
  await page.getByRole('button', { name: 'Upstream request failed', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Protocol inspector' })).toContainText('connection refused');
});
