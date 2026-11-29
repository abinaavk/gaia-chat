import AxeBuilder from '@axe-core/playwright';
import { test, expect } from '@playwright/test';
import fs from 'node:fs';

// Login and setup render outside .app, so workspace-only checks miss their
// inherited text colors. Exercise the actual screens before authentication.
for (const theme of ['light', 'dark']) {
  for (const state of ['setup', 'login', 'offline']) {
    test(theme + ' ' + state + ' keeps text readable', async ({ page }, info) => {
      // A saved preference must win over the opposite operating-system theme.
      await page.emulateMedia({ colorScheme: theme === 'dark' ? 'light' : 'dark' });
      await page.addInitScript(t => localStorage.setItem('gaia-theme', t), theme);
      await page.route('**/api/session', route => state === 'offline'
        ? route.abort()
        : route.fulfill({ json: { authenticated: false, configured: state === 'login' } }));
      await page.goto('/');
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await page.evaluate(() => document.fonts.ready);
      if (state === 'setup') await expect(page.getByRole('heading', { name: 'Make yourself at home' })).toBeVisible();
      if (state === 'login') await expect(page.getByLabel('Workspace password')).toBeVisible();
      if (state === 'offline') await expect(page.getByRole('heading', { name: 'Your workspace is offline' })).toBeVisible();
      const { violations } = await new AxeBuilder({ page }).include('.login').analyze();
      expect(violations.filter(v => ['serious', 'critical'].includes(v.impact)).map(v => ({
        id: v.id, nodes: v.nodes.map(n => ({ target: n.target, reason: n.failureSummary })),
      }))).toEqual([]);
      fs.mkdirSync('screenshots', { recursive: true });
      await page.screenshot({ path: 'screenshots/' + info.project.name + '-' + theme + '-' + state + '.png', fullPage: true });
    });
  }
}

test('system appearance follows live OS changes before sign-in', async ({ page }) => {
  await page.addInitScript(() => localStorage.removeItem('gaia-theme'));
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  await expect(page.getByLabel('Workspace password')).toBeVisible();
  for (const theme of ['dark', 'light', 'dark']) {
    await page.emulateMedia({ colorScheme: theme });
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const { violations } = await new AxeBuilder({ page }).include('.login').withRules(['color-contrast']).analyze();
    expect(violations).toEqual([]);
  }
});
