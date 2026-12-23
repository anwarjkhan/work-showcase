import { expect, test } from '@playwright/test';

// Built with NEXT_PUBLIC_SECTIONS_PROFILE=test: evidence off, plan.dependencies off, global.map on except pf-ccr.

test('a hidden screen says Not available and nothing links to it', async ({ page }) => {
  await page.goto('/evidence/');
  await expect(page.getByTestId('not-available')).toBeVisible();
  await expect(page.getByTestId('not-available-home')).toBeVisible();
  for (const path of ['/', '/plan/', '/about/']) {
    await page.goto(path);
    await expect(page.locator('a[href="/evidence/"]')).toHaveCount(0);
  }
  await expect(page.getByTestId('nav-evidence')).toHaveCount(0);
});

test('a hidden part is gone, with its screen still standing', async ({ page }) => {
  await page.goto('/plan/');
  await expect(page.getByTestId('not-available')).toHaveCount(0);
  await expect(page.getByTestId('plan-summary')).toBeVisible();
  await expect(page.getByTestId('plan-knock-ons')).toHaveCount(0);
});

test('a portfolio left out of the map: the note says so, the map shows the others', async ({ page }) => {
  await page.goto('/global/');
  await expect(page.getByTestId('global-map-view')).toBeVisible();
  await expect(page.getByTestId('scope-banner-left-out')).toContainText('Counterparty');
});

test('with agents on, the Approvals screen is not in the navigation and its address still works', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('a[href="/approvals/"]')).toHaveCount(0);
  await page.goto('/approvals/');
  await expect(page.getByTestId('approvals-screen')).toBeVisible();
});
