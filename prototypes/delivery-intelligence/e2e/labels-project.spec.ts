import { expect, test } from '@playwright/test';
import { open } from './helpers';

// The suite runs twice, with the labels on and off. Browser storage belongs to one address and port, so a
// wrong address in the stored state would quietly run the second pass with the labels on.
test('this pass runs with the labels it is named for', async ({ page }, testInfo) => {
  await open(page, '/');
  await expect(page.locator('html')).toHaveAttribute('data-labels', testInfo.project.name.endsWith('labels-off') ? 'off' : 'on');
});
