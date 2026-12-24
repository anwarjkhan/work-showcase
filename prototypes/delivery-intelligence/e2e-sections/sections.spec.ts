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

// Estate discovery (task 08.8): a preview, so this build (previews on) shows it, marked as a preview.
test('estate discovery: in the navigation as a preview, marked as sample data, with counts that add up', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('nav-estate').getByTestId('preview-badge')).toBeVisible();
  await page.getByTestId('nav-estate').click();
  await expect(page.getByTestId('page-title')).toHaveText('Estate discovery');
  await expect(page.getByTestId('estate-sample')).toHaveText('Sample data');
  const tile = (await page.getByTestId('estate-projects-scanned').innerText()).replace('Projects scanned', '');
  const scanned = Number(/\d[\d,]*/.exec(tile)![0].replace(/,/g, ''));
  expect(scanned).toBeGreaterThan(0);
  let total = 0;
  let share = 0;
  for (const k of ['conformant', 'mappable', 'remediable', 'incompatible', 'not-assessed']) {
    const t = await page.getByTestId(`estate-class-${k}`).innerText();
    total += Number(/([\d,]+) projects?/.exec(t)![1]!.replace(/,/g, ''));
    share += Number(/(\d+)%/.exec(t)![1]);
  }
  expect(total).toBe(scanned);
  expect(share).toBe(100);
});

test('estate discovery: a configuration opens its detail, Rescan and Approve are off with their reason, and the report downloads', async ({ page }) => {
  await page.goto('/estate/');
  await expect(page.getByTestId('estate-rescan')).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByTestId('estate-server-note')).toContainText('need the server');
  await page.locator('[data-testid^="estate-config-open-"]').first().click();
  await expect(page.getByTestId('estate-detail')).toBeVisible();
  await expect(page.getByTestId('estate-detail-scores')).toContainText('Usage');
  await page.keyboard.press('Escape');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('estate-export').click()]);
  expect(download.suggestedFilename()).toMatch(/\.csv$/);
});

// Freshness label (packet 12, section 5, F08 and F11): in the top bar of every screen, whatever the switches; sample data is never stale.
test('the freshness label is in the top bar of every screen, even of a hidden one, and adds no stale words to sample data', async ({ page }) => {
  for (const path of ['/', '/plan/', '/global/', '/evidence/', '/approvals/', '/about/']) {
    await page.goto(path);
    const label = page.getByRole('banner').getByTestId('freshness-label');
    await expect(label, path).toBeAttached();
    await expect(label, path).toHaveAttribute('data-state', 'sample');
    await expect(label, path).toHaveText('');
    await expect(page.getByRole('navigation', { name: 'Main navigation' }).getByText('Synthetic data for demonstration only'), path).toBeVisible();
  }
});
