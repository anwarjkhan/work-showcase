import { expect, test, type Page } from '@playwright/test';
import { expectClean, horizontalOverflow, open, watch } from './helpers';

const panel = (page: Page) => page.getByTestId('record-panel');

test('hierarchy: clicking an Epic key opens its record, naming Jira as the source', async ({ page }) => {
  const w = watch(page);
  await open(page, '/hierarchy/');
  const tree = page.getByRole('tree').first();
  const row = tree.getByRole('treeitem', { name: /Counterparty exposure — stress scenario reconciliation/ }).first();
  await row.scrollIntoViewIfNeeded();
  await row.focus();
  await page.keyboard.press('Enter');
  await tree.locator('button[data-record-key="CCR-100"]').click();

  await expect(panel(page)).toBeVisible();
  await expect(panel(page)).toHaveAttribute('data-record-key', 'CCR-100');
  await expect(page.getByTestId('record-source')).toHaveAttribute('data-source', 'work-tracker');
  await expect(page.getByTestId('record-source')).toContainText('Source: Jira');
  // The click opened the record without toggling the row.
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  await expect(row).toHaveAttribute('aria-expanded', 'true');
  expectClean(w);
});

test('hierarchy: the I key opens the record of the focused row', async ({ page }) => {
  await open(page, '/hierarchy/');
  const tree = page.getByRole('tree').first();
  const row = tree.getByRole('treeitem', { name: /Counterparty exposure — stress scenario reconciliation/ }).first();
  await row.scrollIntoViewIfNeeded();
  await row.focus();
  await page.keyboard.press('Enter');
  const epic = tree.getByRole('treeitem', { name: /CCR-200/ }).first();
  await epic.focus();
  await page.keyboard.press('i');
  await expect(panel(page)).toHaveAttribute('data-record-key', 'CCR-200');
});

test('an outcome names the portfolio system as its source', async ({ page }) => {
  await open(page, '/hierarchy/#record=OC-1001-1');
  await expect(panel(page)).toHaveAttribute('data-record-key', 'OC-1001-1');
  await expect(page.getByTestId('record-source')).toHaveAttribute('data-source', 'portfolio-system');
  await expect(page.getByTestId('record-source')).toContainText('Portfolio system');
  await expect(page.getByTestId('record-edit')).toHaveText('Edit in Portfolio system');
});

test('an authorised viewer edits, reviews and is told nothing was sent; figures do not move', async ({ page }) => {
  const w = watch(page);
  await open(page, '/hierarchy/#record=LIM-10');
  await expect(page.getByTestId('record-access')).toHaveAttribute('data-can-edit', 'true');
  await expect(page.getByTestId('record-access-reason')).toContainText('Product Manager on TD-2001');
  await expect(page.getByTestId('record-guidance')).toHaveCount(0);

  await page.getByTestId('record-edit').click();
  await expect(panel(page)).toHaveAttribute('data-mode', 'edit');
  // The guidance line shows in edit mode, whatever the labels toggle says.
  await expect(page.getByTestId('record-guidance')).toBeVisible();
  await expect(page.getByTestId('record-guidance')).toContainText('thrown away');
  const summary = page.getByTestId('record-form').locator('[data-field="summary"] input');
  const before = await summary.inputValue();
  await summary.fill(`${before} (edited)`);

  await page.getByTestId('record-review').click();
  await expect(panel(page)).toHaveAttribute('data-mode', 'review');
  await expect(page.getByTestId('record-changes')).toContainText(`${before} (edited)`);
  await expect(page.getByTestId('record-guidance')).toBeVisible();

  await page.getByTestId('record-send').click();
  await expect(page.getByTestId('record-not-sent')).toContainText('Not sent: this is a prototype');
  await expect(page.getByTestId('record-not-sent')).toContainText('Nothing was sent to Jira');
  await page.getByTestId('record-close').click();
  await expect(panel(page)).toHaveCount(0);

  // Reopening shows the unchanged record.
  await page.evaluate(() => (window.location.hash = '#record=CCR-100'));
  await page.evaluate(() => (window.location.hash = '#record=LIM-10'));
  await expect(panel(page)).toHaveAttribute('data-record-key', 'LIM-10');
  await expect(page.getByTestId('record-fields').locator('[data-field="summary"] dd')).toHaveText(before);
  expectClean(w);
});

test('a viewer without a seat sees no edit button, and switching to a seat holder shows it', async ({ page }) => {
  await open(page, '/hierarchy/#record=CCR-409');
  await expect(page.getByTestId('record-access')).toHaveAttribute('data-can-edit', 'false');
  await expect(page.getByTestId('record-access-reason')).toContainText('needs a Core Four seat or the delivery lead role');
  await expect(page.getByTestId('record-edit')).toHaveCount(0);

  const select = page.getByTestId('record-viewing-as');
  const holder = await select.locator('option', { hasText: 'Product Manager' }).getAttribute('value');
  await select.selectOption(holder!);
  await expect(page.getByTestId('record-access')).toHaveAttribute('data-can-edit', 'true');
  await expect(page.getByTestId('record-edit')).toBeVisible();
});

test('a story with no Outcome ID shows its R9 finding next to the field', async ({ page }) => {
  await open(page, '/hierarchy/#record=CCR-420');
  await expect(page.getByTestId('record-fields').locator('[data-field="outcomeId"] dt')).toContainText('R9');
  await expect(page.getByTestId('record-findings')).toContainText('R9');
});

test('plan: the deliverable panel lists its Epics, and a key opens the record', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const w = watch(page);
  await open(page, '/plan/');
  await page.getByRole('tab', { name: 'Quarter' }).click();
  await page.locator('[data-plan-bar="td-1001"]').first().click();
  const epics = page.getByTestId('plan-drawer-epics');
  await expect(epics).toContainText('CCR-100');
  await epics.locator('button[data-record-key="CCR-300"]').click();
  await expect(panel(page)).toHaveAttribute('data-record-key', 'CCR-300');
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  expectClean(w);
});
