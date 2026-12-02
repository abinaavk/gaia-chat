import AxeBuilder from '@axe-core/playwright';
import { test, expect } from '@playwright/test';
const H = { 'X-Request': 'Gaia' };
async function sidebar(page) {
  const b = page.getByRole('button', { name: 'Open sidebar', exact: true });
  if (await b.isVisible()) await b.click();
}
async function fresh(page) {
  await sidebar(page);
  await page.getByRole('button', { name: /^New conversation/ }).click();
}
async function open(page, title) {
  await sidebar(page);
  await page.locator('.chat-link>button').filter({ hasText: title }).click();
  await expect(page.locator('.skeletons')).toHaveCount(0);
}
async function library(page) {
  await sidebar(page);
  await page.getByRole('button', { name: /Model library/ }).click();
}
async function create(page, title) {
  const c = await (await page.request.post('/api/chats', { headers: H, data: { model: 'llama3.2:3b' } })).json();
  await page.request.patch('/api/chats/' + c.id, { headers: H, data: { title } });
  return c;
}
async function login(page) {
  await page.getByLabel('Workspace password').fill('test-password-long');
  await page.getByRole('button', { name: 'Enter your workspace' }).click();
  await expect(page.getByLabel('Message Gaia')).toBeVisible();
}
async function signout(page) {
  await sidebar(page);
  await page.getByRole('button', { name: 'Workspace menu', exact: true }).click();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByLabel('Workspace password')).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/'); await login(page);
  const cs = await (await page.request.get('/api/chats')).json();
  for (const c of cs) await page.request.delete('/api/chats/' + c.id, { headers: H });
  await page.reload();
});

test('unsent drafts survive chat switches and regeneration without browser storage', async ({ page }) => {
  const a = await create(page, 'Draft A');
  await create(page, 'Draft B');
  await page.reload();
  const input = page.getByLabel('Message Gaia');
  await input.fill('private unsent new draft');
  await open(page, 'Draft A');
  await input.fill('private unsent A draft');
  await open(page, 'Draft B');
  await expect(input).toHaveValue('');
  await input.fill('private unsent B draft');
  await open(page, 'Draft A');
  await expect(input).toHaveValue('private unsent A draft');
  await fresh(page); await expect(input).toHaveValue('private unsent new draft');
  await open(page, 'Draft A');
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Stop generating', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Regenerate response', exact: true })).toBeVisible();
  await input.fill('private next turn draft');
  await page.getByRole('button', { name: 'Regenerate response', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Stop generating', exact: true })).toBeVisible();
  await expect(input).toBeEnabled();
  await expect(input).toHaveValue('private next turn draft');
  const storage = await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }));
  expect(storage).not.toContain('private unsent'); expect(storage).not.toContain('private next turn');
  await signout(page); await login(page);
  await open(page, 'Draft A'); await expect(input).toHaveValue('');
  await fresh(page); await expect(input).toHaveValue('');
  expect((await (await page.request.get('/api/chats/' + a.id)).json()).messages.length).toBeGreaterThan(0);
});

test('image and edit drafts return to their conversation and reload clears unsent drafts', async ({ page }) => {
  await page.locator('.model-picker').click();
  await page.locator('.model-menu').getByRole('button', { name: /gemma3/ }).click();
  await expect(page.getByRole('button', { name: 'Attach images', exact: true })).toBeEnabled();
  await page.locator('.composer input[type=file]').setInputFiles({ name: 'draft.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==', 'base64') });
  await page.getByLabel('Message Gaia').fill('An image draft');
  await library(page);
  await page.getByRole('button', { name: 'Chat with gemma3:4b', exact: true }).click();
  await expect(page.locator('.attachment-previews img')).toBeVisible();
  await expect(page.getByLabel('Message Gaia')).toHaveValue('An image draft');
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit and branch', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Edit and branch', exact: true }).click();
  await page.getByLabel('Message Gaia').fill('Edited image draft');
  await fresh(page);
  await expect(page.locator('.attachment-previews img')).toHaveCount(0);
  await open(page, 'A garden of small ideas');
  await expect(page.getByLabel('Message Gaia')).toHaveValue('Edited image draft');
  await expect(page.locator('.edit-note')).toContainText('Editing creates a new branch');
  await expect(page.locator('.attachment-previews img')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Message Gaia')).toHaveValue('');
  await expect(page.locator('.attachment-previews img')).toHaveCount(0);
});

test('model search, empty results, and Chat open a new conversation with that model', async ({ page }, info) => {
  await library(page);
  await page.getByLabel('Search models').fill('gemma');
  await expect(page.locator('.installed-card')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Chat with gemma3:4b', exact: true })).toBeVisible();
  await page.getByLabel('Search models').fill('no-such-model');
  await expect(page.getByText(/No installed models match/)).toBeVisible();
  await page.getByRole('button', { name: 'Clear model search', exact: true }).click();
  await page.getByRole('tab', { name: 'Discover', exact: true }).click();
  await page.getByLabel('Show too large').check();
  await page.getByLabel('Search models').fill('coder');
  await expect(page.locator('.model-card')).toHaveCount(1);
  await page.getByLabel('Search models').fill('no-such-model');
  await expect(page.getByRole('button', { name: 'Reset filters', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Reset filters', exact: true }).click();
  await expect(page.locator('.model-card')).toHaveCount(8);
  await page.getByRole('tab', { name: /Installed/ }).click();
  await page.screenshot({ path: 'screenshots/' + info.project.name + '-improved-library.png', fullPage: true });
  await expect(page.locator('body')).toHaveJSProperty('scrollWidth', await page.evaluate(() => innerWidth));
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.filter(v => ['serious', 'critical'].includes(v.impact))).toEqual([]);
  await page.getByRole('button', { name: 'Chat with gemma3:4b', exact: true }).click();
  await expect(page.locator('.model-picker')).toContainText('gemma3');
  await expect(page.getByRole('button', { name: 'Attach images', exact: true })).toBeEnabled();
});

test('first-model discovery opens directly and an offline daemon can be retried', async ({ page }) => {
  await page.route('**/api/models', route => route.fulfill({ json: [] }));
  await page.reload();
  await page.getByRole('button', { name: 'Find a model', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Discover', exact: true })).toHaveAttribute('aria-selected', 'true');
  await page.unroute('**/api/models');
  await page.route('**/api/models', route => route.fulfill({ status: 502, json: { error: 'Ollama unavailable' } }));
  await page.reload();
  await expect(page.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send message', exact: true })).toBeDisabled();
  await page.unroute('**/api/models');
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.locator('.connection-note')).toHaveCount(0);
  await page.getByLabel('Message Gaia').fill('Ready again');
  await expect(page.getByRole('button', { name: 'Send message', exact: true })).toBeEnabled();
});

test('reading older messages exposes Jump to latest and resumes following the response', async ({ page }) => {
  for (let i = 0; i < 3; i++) {
    await page.getByLabel('Message Gaia').fill('A longer conversation ' + i);
    await page.getByRole('button', { name: 'Send message', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Stop generating', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send message', exact: true })).toBeVisible();
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('.conversation').evaluate(e => { e.scrollTop = 0; e.dispatchEvent(new Event('scroll')); });
  await expect(page.getByRole('button', { name: 'Jump to latest', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Jump to latest', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Jump to latest', exact: true })).toHaveCount(0);
  await expect.poll(() => page.locator('.conversation').evaluate(e => e.scrollHeight - e.scrollTop - e.clientHeight)).toBeLessThan(140);
});

test('a failed send keeps the draft and a truncated stream reports recovery guidance', async ({ page }) => {
  await page.route('**/api/chats/*/generate', route => route.fulfill({ status: 502, json: { error: 'Try again shortly' } }));
  await page.getByLabel('Message Gaia').fill('Keep this on failure');
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Try again shortly');
  await expect(page.getByLabel('Message Gaia')).toHaveValue('Keep this on failure');
  await page.unroute('**/api/chats/*/generate');
  await page.route('**/api/jobs/*/events', route => route.fulfill({ contentType: 'application/x-ndjson', body: '{"type":"token","content":"A partial answer"}\n' }));
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Connection lost before completion' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send message', exact: true })).toBeVisible();
});

test('a late chat read cannot restore private state after sign-out and sign-in', async ({ page }) => {
  const c = await create(page, 'Private delayed chat');
  await page.reload();
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  await page.route('**/api/chats/' + c.id, async route => { const response = await route.fetch(); await waiting; await route.fulfill({ response }); });
  await sidebar(page);
  await page.locator('.chat-link>button').filter({ hasText: 'Private delayed chat' }).click();
  await expect(page.locator('.skeletons')).toBeVisible();
  await signout(page);
  release();
  await login(page);
  await expect(page.locator('.top-title')).toHaveText('New conversation');
  await expect(page.getByLabel('Message Gaia')).toHaveValue('');
  await expect(page.locator('.skeletons')).toHaveCount(0);
});
