import { expect, test } from '@playwright/test';

// Built with previews off. Estate discovery is a preview, so the ordinary build has nothing of it: hidden means hidden.

test('the estate address says Not available and holds none of the screen', async ({ page }) => {
  await page.goto('/estate/');
  await expect(page.getByTestId('not-available')).toBeVisible();
  await expect(page.getByTestId('estate-screen')).toHaveCount(0);
  const body = (await page.locator('body').innerText()) + (await page.content());
  for (const word of ['Projects scanned', 'Conformance by silo', 'Export gap report', 'Rescan now', 'Distinct configurations']) expect(body).not.toContain(word);
});

test('no page links to it and the navigation has no entry or group for it', async ({ page }) => {
  for (const path of ['/', '/about/', '/plan/', '/agents/', '/approvals/']) {
    await page.goto(path);
    await expect(page.locator('a[href="/estate/"], a[href="/estate"]')).toHaveCount(0);
    await expect(page.getByTestId('nav-estate')).toHaveCount(0);
    await expect(page.getByText('Administration', { exact: true })).toHaveCount(0);
  }
});
