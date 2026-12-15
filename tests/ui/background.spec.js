import AxeBuilder from '@axe-core/playwright';
import { test, expect } from '@playwright/test';
const H = { 'X-Request': 'Gaia' };
async function login(page) {
  await page.goto('/');
  await page.getByLabel('Workspace password').fill('test-password-long');
  await page.getByRole('button', { name: 'Enter your workspace' }).click();
  await expect(page.getByLabel('Message Gaia Chat')).toBeVisible();
}
async function send(page, text) {
  await page.getByLabel('Message Gaia Chat').fill(text);
  const res = page.waitForResponse(r => r.url().endsWith('/generate') && r.status() === 202);
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  const response = await res;
  const cid = response.url().split('/').at(-2), { job } = await response.json();
  await expect(page.getByRole('button', { name: 'Stop generating', exact: true })).toBeVisible();
  return { cid, job };
}
async function sidebar(page) {
  const btn = page.getByRole('button', { name: 'Open sidebar', exact: true });
  if (await btn.isVisible()) await btn.click();
}

test.beforeEach(async ({ page }) => {
  await login(page);
  for (const c of await (await page.request.get('/api/chats')).json()) {
    if (c.active_job) await page.request.post('/api/jobs/' + c.active_job + '/cancel', { headers: H, data: {} });
  }
  await expect.poll(async () => (await (await page.request.get('/api/chats')).json()).filter(c => c.active_job).length).toBe(0);
  for (const c of await (await page.request.get('/api/chats')).json()) await page.request.delete('/api/chats/' + c.id, { headers: H });
  await page.reload();
});

test('closing the only tab lets the response complete and returning shows the saved answer', async ({ page, context }) => {
  const { cid } = await send(page, 'background test: keep working after I leave');
  await page.close();
  // No browser reader is attached while the model completes.
  await expect.poll(async () => (await (await context.request.get('/api/chats/' + cid)).json()).messages.at(-1).status, { timeout: 10000 }).toBe('complete');
  const back = await context.newPage();
  await back.goto('/#chat=' + cid);
  await expect(back.locator('.message.assistant')).toContainText('Small steps make room');
  await expect(back.locator('.response-state')).toContainText('Complete');
  await expect(back.getByRole('button', { name: 'Send message', exact: true })).toBeVisible();
  const c = await (await context.request.get('/api/chats/' + cid)).json();
  expect(c.messages).toHaveLength(2);
});

test('reopening discovers an active response, reload reattaches once, and Stop still works', async ({ page, context }, info) => {
  const { cid, job } = await send(page, 'slow test: reattach and stop');
  await page.close();
  const back = await context.newPage();
  await back.goto('/');
  await expect(back.locator('.run-status')).toContainText('You can close this site');
  expect((await (await context.request.get('/api/chats/' + cid)).json()).active_job).toBe(job);
  await back.reload();
  await expect(back.getByRole('button', { name: 'Stop generating', exact: true })).toBeVisible();
  await back.screenshot({ path: 'screenshots/' + info.project.name + '-background-run.png', fullPage: true, animations: 'disabled' });
  await back.locator('.run-status').getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(back.getByRole('button', { name: 'Send message', exact: true })).toBeVisible();
  const c = await (await context.request.get('/api/chats/' + cid)).json();
  expect(c.messages.at(-1).status).toBe('stopped'); expect(c.messages).toHaveLength(2);
});

test('reader interruption reconnects without cancelling or duplicating tokens', async ({ page }) => {
  let cancellations = 0, reads = 0;
  page.on('request', r => { if (r.url().endsWith('/cancel')) cancellations++; });
  await page.route('**/api/jobs/*/events', route => {
    reads++;
    return reads === 1 ? route.fulfill({ contentType: 'application/x-ndjson', body: '{"type":"token","content":"temporary partial"}\n' }) : route.continue();
  });
  const { cid } = await send(page, 'background test: reconnect observation');
  await expect(page.locator('.run-status')).toContainText('Reconnecting');
  await expect(page.getByRole('button', { name: 'Send message', exact: true })).toBeVisible({ timeout: 10000 });
  expect(reads).toBeGreaterThan(1); expect(cancellations).toBe(0);
  const c = await (await page.request.get('/api/chats/' + cid)).json();
  expect(await page.locator('.message.assistant .message-body').innerText()).toContain('Small steps make room');
  expect((await page.locator('.message.assistant .message-body').innerText()).match(/Small steps/g)).toHaveLength(1);
  expect(c.messages).toHaveLength(2); expect(c.messages.at(-1).status).toBe('complete');
});

test('failure reason and partial answer survive closing, reopening, reload and both themes', async ({ page, context }, info) => {
  const { cid } = await send(page, 'failure test: explain the failure');
  await page.close();
  await expect.poll(async () => (await (await context.request.get('/api/chats/' + cid)).json()).messages.at(-1).status).toBe('error');
  const back = await context.newPage(); await back.goto('/#chat=' + cid);
  await expect(back.locator('.response-error')).toContainText('Model needs 6 GB memory; only 2 GB is available');
  await expect(back.locator('.response-error')).toContainText('Ollama reported a problem');
  await expect(back.locator('.message.assistant .message-body')).toContainText('A partial response.');
  for (const theme of ['light', 'dark']) {
    await sidebar(back); await back.getByRole('button', { name: 'Workspace menu', exact: true }).click();
    await back.getByRole('button', { name: theme + ' theme', exact: true }).click(); await back.keyboard.press('Escape');
    if (info.project.name === 'phone') await back.getByRole('button', { name: 'Close sidebar', exact: true }).click();
    await back.screenshot({ path: 'screenshots/' + info.project.name + '-' + theme + '-failure.png', fullPage: true, animations: 'disabled' });
    const { violations } = await new AxeBuilder({ page: back }).analyze();
    expect(violations.filter(v => ['serious', 'critical'].includes(v.impact)).map(v => ({ id: v.id, nodes: v.nodes.map(n => n.target) }))).toEqual([]);
    expect(await back.locator('body').evaluate(e => e.scrollWidth)).toBe(await back.evaluate(() => innerWidth));
  }
  await back.reload();
  await expect(back.locator('.response-error')).toContainText('Choose a smaller model');
  await back.getByRole('button', { name: 'Try this response again', exact: true }).click();
  await expect(back.getByRole('button', { name: 'Stop generating', exact: true })).toBeVisible();
  await expect(back.locator('.response-error')).toContainText('Model needs 6 GB', { timeout: 10000 });
  expect((await (await context.request.get('/api/chats/' + cid)).json()).branches).toHaveLength(2);
});

test('sign-out hides private content while the server keeps generating', async ({ page }) => {
  const { cid } = await send(page, 'background test: finish after sign-out');
  await sidebar(page); await page.getByRole('button', { name: 'Workspace menu', exact: true }).click();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByLabel('Workspace password')).toBeVisible();
  expect((await page.request.get('/api/chats/' + cid)).status()).toBe(401);
  expect(await page.locator('.message').count()).toBe(0);
  await page.getByLabel('Workspace password').fill('test-password-long');
  await page.getByRole('button', { name: 'Enter your workspace' }).click();
  await expect(page.locator('.run-status')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send message', exact: true })).toBeVisible({ timeout: 10000 });
  expect((await (await page.request.get('/api/chats/' + cid)).json()).messages.at(-1).status).toBe('complete');
});
