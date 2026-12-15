import AxeBuilder from '@axe-core/playwright';
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
const H = { 'X-Request': 'Gaia' };
async function sidebar(page) {
  const btn = page.getByRole('button', { name: 'Open sidebar', exact: true });
  if (await btn.isVisible()) await btn.click();
}
async function accessible(page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.filter(v => ['serious', 'critical'].includes(v.impact)).map(v => ({ id: v.id, nodes: v.nodes.map(n => ({ target: n.target, reason: n.failureSummary })) }))).toEqual([]);
}
async function finish(page) { await expect(page.getByRole('button', { name: 'Send message', exact: true })).toBeVisible(); }

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Workspace password').fill('test-password-long');
  await page.getByRole('button', { name: 'Enter your workspace' }).click();
  await expect(page.getByLabel('Message Gaia Chat')).toBeVisible();
  // The test fixture's database is shared across browsers; each test starts
  // with a real authenticated API cleanup instead of bypassing login in UI.
  const cs = await (await page.request.get('/api/chats')).json();
  for (const c of cs) await page.request.delete('/api/chats/' + c.id, { headers: H });
  await page.reload();
});

test('empty state, suggestions, settings, themes, and responsive layout', async ({ page }, info) => {
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await expect(page.getByRole('heading', { name: 'What’s on your mind?' })).toBeVisible();
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog', { name: 'Find a conversation' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /Explain something new/ }).click();
  await expect(page.getByLabel('Message Gaia Chat')).toHaveValue(/natural world/);
  await page.getByLabel('Message Gaia Chat').fill('');
  await page.getByRole('button', { name: 'Conversation settings', exact: true }).click();
  await page.getByLabel('System prompt').fill('Keep it thoughtful and concise.');
  await page.getByLabel('Context window').selectOption('4096');
  await page.getByRole('button', { name: 'Save settings', exact: true }).click();
  await expect(page.getByRole('button', { name: /Estimated next prompt/ })).toHaveCount(0);
  await expect(page.locator('.context-meter')).toContainText('4.1k');
  await expect(page.locator('.context-meter>span>span')).toBeVisible();
  await expect(page.locator('body')).toHaveJSProperty('scrollWidth', await page.evaluate(() => innerWidth));
  fs.mkdirSync('screenshots', { recursive: true });
  await page.screenshot({ path: 'screenshots/' + info.project.name + '-workspace.png', fullPage: true });
  await accessible(page);
  await sidebar(page);
  await page.getByRole('button', { name: 'Workspace menu', exact: true }).click();
  await page.getByRole('button', { name: 'dark theme', exact: true }).click();
  await page.keyboard.press('Escape');
  const close = page.getByRole('button', { name: 'Close sidebar', exact: true });
  if (info.project.name === 'phone') await close.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.screenshot({ path: 'screenshots/' + info.project.name + '-dark.png', fullPage: true });
  expect(errors).toEqual([]);
  await accessible(page);
});

test('stream markdown, edit branches, regenerate, rename, search, and export', async ({ page }, info) => {
  const input = page.getByLabel('Message Gaia Chat');
  await input.fill('Help me make room for a new creative habit.');
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Stop generating', exact: true })).toBeVisible();
  await finish(page);
  await expect(page.locator('.message.assistant table')).toBeVisible();
  await expect(page.locator('.message.assistant .katex')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy code', exact: true })).toBeVisible();
  await page.screenshot({ path: 'screenshots/' + info.project.name + '-conversation.png', fullPage: true });
  await page.getByRole('button', { name: 'Edit and branch', exact: true }).click();
  await input.fill('Let’s try a small kitchen garden.');
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await finish(page);
  await expect(page.getByLabel('Conversation branch')).toBeVisible();
  await expect(page.getByLabel('Conversation branch').locator('option')).toHaveCount(2);
  await page.getByRole('button', { name: 'Regenerate response', exact: true }).click();
  await finish(page);
  await expect(page.getByLabel('Conversation branch').locator('option')).toHaveCount(3);
  await sidebar(page);
  const row = page.locator('.chat-link').first();
  await row.hover();
  await row.getByRole('button', { name: /^Rename / }).click();
  await page.getByLabel('Conversation title').fill('My garden of ideas');
  await page.getByRole('button', { name: 'Save title', exact: true }).click();
  await page.getByRole('button', { name: /^Search conversations/ }).click();
  await page.getByRole('textbox', { name: 'Search conversations', exact: true }).fill('garden');
  await expect(page.locator('.search-results')).toContainText('My garden of ideas');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Workspace menu', exact: true }).click();
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export conversations', exact: true }).click();
  const download = await dl;
  expect(download.suggestedFilename()).toBe('gaia-chats.json');
});

test('model library, device fit, vision attachments, and discovery', async ({ page }, info) => {
  await sidebar(page);
  await page.getByRole('button', { name: /Model library/ }).click();
  await expect(page.getByRole('tab', { name: /Installed/ })).toBeVisible();
  await expect(page.getByRole('tabpanel', { name: 'Installed models' })).toContainText('Q4_K_M');
  await page.getByRole('tab', { name: 'Discover', exact: true }).click();
  await page.getByLabel('Show too large').check();
  await expect(page.locator('.model-card').first()).toBeVisible();
  await expect(page.locator('.model-card .fit').first()).toContainText(/Runs great|Runs slowly|Too large/);
  await expect(page.locator('.model-card')).toHaveCount(8);
  await page.screenshot({ path: 'screenshots/' + info.project.name + '-library.png', fullPage: true });
  await accessible(page);
  await sidebar(page);
  await page.getByRole('button', { name: /^New conversation/ }).click();
  await page.locator('.model-picker').click();
  await page.locator('.model-menu').getByRole('button', { name: /gemma3/ }).click();
  await expect(page.getByRole('button', { name: 'Attach images', exact: true })).toBeEnabled();
  await page.locator('input[type=file]').nth(1).setInputFiles({ name: 'tiny.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==', 'base64') });
  await expect(page.locator('.attachment-previews img')).toBeVisible();
  await page.getByRole('button', { name: 'Remove tiny.png', exact: true }).click();
  await expect(page.locator('.attachment-previews')).toHaveCount(0);
});

test('Stop cancels generation and preserves partial turn', async ({ page }) => {
  await page.getByLabel('Message Gaia Chat').fill('slow test');
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await page.getByRole('button', { name: 'Stop generating', exact: true }).click();
  await finish(page);
  await expect(page.locator('.message-actions')).toContainText(['', 'Stopped']);
  await expect(page.getByRole('button', { name: 'Regenerate response', exact: true })).toBeVisible();
});

test('download pause, resume, and model deletion', async ({ page }) => {
  const name = 'qwen2.5-coder:7b';
  const installed = await (await page.request.get('/api/models')).json();
  if (installed.some(m => m.name === name)) await page.request.delete('/api/models', { headers: H, data: { name } });
  await sidebar(page);
  await page.getByRole('button', { name: /Model library/ }).click();
  await page.getByRole('tab', { name: 'Discover', exact: true }).click();
  await page.getByLabel('Show too large').check();
  const card = page.locator('.model-card').filter({ has: page.getByRole('heading', { name: 'Qwen 2.5 Coder', exact: true }) });
  await card.getByRole('button', { name: 'Install', exact: true }).click();
  await expect(page.locator('.download-card')).toContainText('pulling model layer');
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Resume', exact: true }).click();
  await expect(page.getByRole('tab', { name: /Installed/ })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Delete model ' + name, exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Delete model ' + name, exact: true })).toHaveCount(0);
});

test.describe('installable shell', () => {
  test.use({ serviceWorkers: 'allow' });
  test('PWA caches the shell and never private API data', async ({ page, context }) => {
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    const manifest = await (await page.request.get('/manifest.webmanifest')).json();
    expect(manifest.display).toBe('standalone');
    for (const icon of manifest.icons) {
      const r = await page.request.get(icon.src);
      expect(r.headers()['content-type']).toContain('image/png');
    }
    await page.evaluate(async () => { await fetch('/api/chats'); await fetch('/api/models'); });
    const cached = await page.evaluate(async () => {
      const ks = await caches.keys();
      return (await Promise.all(ks.map(async k => (await (await caches.open(k)).keys()).map(r => new URL(r.url).pathname)))).flat();
    });
    expect(cached).toContain('/');
    expect(cached.some(s => s.startsWith('/api/'))).toBe(false);
    await sidebar(page);
    await page.getByRole('button', { name: 'Workspace menu', exact: true }).click();
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page.getByLabel('Workspace password')).toBeVisible();
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Your workspace is offline', exact: true })).toBeVisible();
    await context.setOffline(false);
  });
});
