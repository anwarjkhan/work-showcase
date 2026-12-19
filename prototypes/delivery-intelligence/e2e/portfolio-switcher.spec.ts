import { expect, test, type Page } from '@playwright/test';
import { expectClean, horizontalOverflow, open, resetDemo, watch } from './helpers';

const switcher = (page: Page) => page.getByTestId('portfolio-switcher');
const menu = (page: Page) => page.getByTestId('portfolio-menu');
const preview = (page: Page) => page.getByTestId('portfolio-preview');
const search = (page: Page) => page.getByRole('searchbox', { name: 'Search portfolios' });
const headline = (page: Page) => page.getByTestId('headline-sentence');
/** Opens the menu, expands `parents` (outermost first) if they are closed, and picks `id`. */
const choose = async (page: Page, id: string, parents: string[] = []) => {
  await switcher(page).click();
  for (const parent of parents) {
    if ((await page.getByTestId(`portfolio-option-${parent}`).getAttribute('aria-expanded')) !== 'true') await page.getByTestId(`portfolio-toggle-${parent}`).click();
  }
  await page.getByTestId(`portfolio-option-${id}`).click();
};

test('the app opens on Risk and Capital Technology, under Markets Technology, with its own figures', async ({ page }) => {
  const w = watch(page);
  await open(page, '/');
  await expect(page.getByTestId('portfolio-switcher-name')).toHaveText('Risk and Capital Technology');
  await expect(page.getByTestId('portfolio-switcher-parent')).toHaveText('Markets Technology');
  await expect(page.getByTestId('topbar-eyebrow')).toContainText('Risk and Capital Technology');
  await expect(page.getByTestId('scope-banner-count')).toHaveText('22 deliverables');
  await expect(headline(page)).toContainText('5 of 22');
  // Its three portfolios are compared side by side.
  await expect(page.getByTestId('portfolio-comparison-row')).toHaveCount(3);
  await expect(menu(page)).toHaveCount(0);
  expectClean(w);
});

test('the menu is a tree, opens by click and keyboard, and closes with Escape returning focus', async ({ page }) => {
  await open(page, '/');
  await switcher(page).click();
  await expect(menu(page)).toBeVisible();
  // Opens with the path to the current scope expanded; other functions are closed.
  await expect(page.getByRole('menuitemradio')).toHaveCount(11);
  await expect(page.getByTestId('portfolio-option-markets')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByTestId('portfolio-option-finance')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('portfolio-option-risk-capital')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('portfolio-option-markets')).toHaveAttribute('data-depth', '0');
  await expect(page.getByTestId('portfolio-option-risk-capital')).toHaveAttribute('data-depth', '1');
  for (const id of ['pf-ccr', 'pf-mrc', 'pf-rdp']) await expect(page.getByTestId(`portfolio-option-${id}`)).toHaveAttribute('data-depth', '2');
  await expect(page.getByTestId('portfolio-option-finance')).toHaveAttribute('data-status', 'partial');
  await expect(page.getByTestId('portfolio-option-services')).toHaveAttribute('data-status', 'not-loaded');
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
  await expect(switcher(page)).toBeFocused();

  await page.keyboard.press('ArrowDown');
  await expect(search(page)).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('portfolio-option-markets')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('portfolio-option-risk-capital')).toBeFocused();
  await page.keyboard.press('End');
  await expect(page.getByTestId('portfolio-option-all')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByTestId('portfolio-option-infrastructure')).toBeFocused();
  await page.keyboard.press('Home');
  await expect(page.getByTestId('portfolio-option-markets')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(switcher(page)).toBeFocused();
});

test('the tree opens and closes by click and with Right and Left', async ({ page }) => {
  await open(page, '/');
  await switcher(page).click();
  const finance = page.getByTestId('portfolio-option-finance');
  const ledger = page.getByTestId('portfolio-option-pf-ledger');
  await expect(ledger).toHaveCount(0);
  await page.getByTestId('portfolio-toggle-finance').click();
  await expect(finance).toHaveAttribute('aria-expanded', 'true');
  await expect(ledger).toHaveAttribute('data-status', 'loaded');
  await expect(page.getByTestId('portfolio-option-treasury')).toBeVisible();
  await page.getByTestId('portfolio-toggle-finance').click();
  await expect(ledger).toHaveCount(0);
  // Clicking the chevron does not choose the node or close the menu.
  await expect(menu(page)).toBeVisible();
  await expect(page.getByTestId('portfolio-switcher-name')).toHaveText('Risk and Capital Technology');

  // Keyboard: Right opens, Right again moves to the first child, Left goes to the parent, Left again closes it.
  await finance.focus();
  await page.keyboard.press('ArrowRight');
  await expect(finance).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('portfolio-option-treasury')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(finance).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(finance).toHaveAttribute('aria-expanded', 'false');
  await expect(ledger).toHaveCount(0);

  // Collapsing Markets hides Risk and Capital and its portfolios.
  await page.getByTestId('portfolio-toggle-markets').click();
  await expect(page.getByTestId('portfolio-option-risk-capital')).toHaveCount(0);
  await expect(page.getByTestId('portfolio-option-pf-ccr')).toHaveCount(0);
});

test('choosing a portfolio filters the screens for real, and the banner goes back', async ({ page }) => {
  const w = watch(page);
  await open(page, '/');
  const before = await headline(page).innerText();

  await choose(page, 'pf-mrc');
  await expect(menu(page)).toHaveCount(0);
  await expect(preview(page)).toHaveCount(0);
  await expect(page.getByTestId('portfolio-switcher-name')).toHaveText('Market Risk & Capital');
  await expect(page.getByTestId('portfolio-switcher-parent')).toHaveText('Risk and Capital Technology');
  await expect(page.getByTestId('scope-banner-count')).toHaveText('8 deliverables');
  await expect(headline(page)).not.toHaveText(before);
  await expect(page.getByTestId('portfolio-comparison')).toHaveCount(0);

  // The scope carries across screens.
  await page.getByRole('link', { name: 'Hierarchy' }).first().click();
  await expect(page.getByTestId('scope-banner-name')).toHaveText('Market Risk & Capital');
  await expect(page.locator('[data-portfolio-row]')).toHaveCount(1);
  await page.getByRole('link', { name: 'Portfolio', exact: true }).first().click();

  await page.getByTestId('scope-banner-reset').click();
  await expect(page.getByTestId('portfolio-switcher-name')).toHaveText('Risk and Capital Technology');
  await expect(headline(page)).toHaveText(before);
  expectClean(w);
});

test('Finance Technology is partly loaded: it shows the ledger portfolio and says what is missing', async ({ page }) => {
  await open(page, '/');
  await choose(page, 'finance');
  await expect(page.getByTestId('scope-banner-count')).toHaveText('4 deliverables');
  await expect(page.getByTestId('scope-banner-partial')).toContainText('Treasury & Liquidity Technology is not');
  await expect(headline(page)).toContainText('1 of 4');
});

test('All portfolios covers every loaded portfolio', async ({ page }) => {
  await open(page, '/');
  await choose(page, 'all');
  await expect(page.getByTestId('scope-banner-count')).toHaveText('26 deliverables');
  await expect(headline(page)).toContainText('6 of 26');
  await expect(page.getByTestId('portfolio-comparison-row')).toHaveCount(4);
});

test('a not-loaded function opens a preview and leaves the scope and figures alone', async ({ page }) => {
  const w = watch(page);
  await open(page, '/');
  const before = await headline(page).innerText();
  await choose(page, 'services');
  const dialog = page.getByRole('dialog', { name: 'Services Technology' });
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId('portfolio-preview-status')).toHaveText('Not loaded in this prototype');
  await expect(dialog.getByText('Expected estate (round placeholder figures)')).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'View the connection plan' })).toHaveAttribute('href', '/about/#plugging-in');
  await expect(dialog.getByRole('button', { name: 'Return to Risk and Capital Technology' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Return to Risk and Capital Technology' }).click();
  await expect(preview(page)).toHaveCount(0);
  await expect(switcher(page)).toBeFocused();
  await expect(page.getByTestId('portfolio-switcher-name')).toHaveText('Risk and Capital Technology');
  await expect(headline(page)).toHaveText(before);
  expectClean(w);
});

test('search keeps a match’s parents, and the preview names the parent', async ({ page }) => {
  await open(page, '/');
  await switcher(page).click();
  await search(page).fill('treasury');
  await expect(page.getByRole('menuitemradio')).toHaveCount(2);
  await expect(page.getByTestId('portfolio-option-finance')).toBeVisible();
  await page.getByTestId('portfolio-option-treasury').click();
  await expect(page.getByTestId('portfolio-preview-parent')).toHaveText('Part of Finance Technology');
});

test('Reset demo returns to Risk and Capital Technology', async ({ page }) => {
  await open(page, '/');
  await choose(page, 'pf-ledger', ['finance']);
  await expect(page.getByTestId('portfolio-switcher-name')).toHaveText('Finance Ledger');
  await resetDemo(page);
  await expect(page.getByTestId('portfolio-switcher-name')).toHaveText('Risk and Capital Technology');
  await expect(page.getByTestId('scope-banner-count')).toHaveText('22 deliverables');
});

test('the connection plan link lands on the plugging-in section of About', async ({ page }) => {
  await open(page, '/');
  await choose(page, 'treasury', ['finance']);
  await page.getByTestId('portfolio-preview-plan').click();
  await expect(page).toHaveURL(/\/about\/#plugging-in$/);
  await expect(preview(page)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Plugging in' })).toBeVisible();
});

test('no horizontal overflow at 1366 with the menu or the preview open', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const w = watch(page);
  await open(page, '/');
  await switcher(page).click();
  await expect(menu(page)).toBeVisible();
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  await page.getByTestId('portfolio-toggle-infrastructure').click();
  await page.getByTestId('portfolio-option-shared-data').click();
  await expect(preview(page)).toBeVisible();
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  expectClean(w);
});

test('B14: Treasury & Liquidity loads through the data source, then filters like any loaded function', async ({ page }) => {
  const w = watch(page);
  await open(page, '/');
  const before = await headline(page).innerText();

  // A function the source cannot supply offers no load.
  await choose(page, 'services');
  await expect(page.getByTestId('portfolio-preview-load')).toHaveCount(0);
  await page.getByTestId('portfolio-preview-return').click();

  // Treasury can be loaded from its preview.
  await choose(page, 'treasury', ['finance']);
  const dialog = page.getByRole('dialog', { name: 'Treasury & Liquidity Technology' });
  await expect(dialog.getByTestId('portfolio-preview-load-note')).toBeVisible();
  await dialog.getByTestId('portfolio-preview-load').click();
  await expect(preview(page)).toHaveCount(0);
  await expect(page.getByTestId('portfolio-switcher-name')).toHaveText('Treasury & Liquidity Technology');
  await expect(page.getByTestId('scope-banner-count')).toHaveText('4 deliverables');
  await expect(page.getByTestId('scope-banner-partial')).toHaveCount(0);
  await expect(headline(page)).not.toHaveText(before);

  // Its node and Finance Technology above it are now loaded; choosing it filters instead of opening a preview.
  await switcher(page).click();
  await expect(page.getByTestId('portfolio-option-treasury')).toHaveAttribute('data-status', 'loaded');
  await expect(page.getByTestId('portfolio-option-finance')).toHaveAttribute('data-status', 'loaded');
  await page.getByTestId('portfolio-option-all').click();
  await expect(page.getByTestId('scope-banner-count')).toHaveText('30 deliverables');
  await expect(page.getByTestId('portfolio-comparison-row')).toHaveCount(5);
  await expect(page.getByTestId('scope-banner-partial')).toContainText('Risk and Capital Technology and Finance Technology');

  // The other screens follow: Hierarchy lists the new portfolio.
  await choose(page, 'treasury', ['finance']);
  await expect(preview(page)).toHaveCount(0);
  await page.getByRole('link', { name: 'Hierarchy' }).first().click();
  await expect(page.getByTestId('scope-banner-name')).toHaveText('Treasury & Liquidity Technology');
  await expect(page.locator('[data-portfolio-row]')).toHaveCount(1);

  // Reset demo unloads it again.
  await resetDemo(page);
  await expect(page.getByTestId('portfolio-switcher-name')).toHaveText('Risk and Capital Technology');
  await switcher(page).click();
  await expect(page.getByTestId('portfolio-option-finance')).toHaveAttribute('data-status', 'partial');
  expectClean(w);
});

test('B14: a Treasury deliverable opened before Treasury is loaded offers to load it', async ({ page }) => {
  const w = watch(page);
  const loaded = {
    '/deliverables/td-3003/': page.getByTestId('page-title'),
    '/lifecycle/td-3003/': page.getByTestId('workflow-screen'),
  };
  for (const [path, screen] of Object.entries(loaded)) {
    await page.goto(path);
    const state = page.getByTestId('unloaded-deliverable');
    await expect(state).toContainText('TD-3003 is in Treasury & Liquidity Technology, which is not loaded');
    await state.getByTestId('unloaded-deliverable-load').click();
    await expect(state).toHaveCount(0);
    await expect(screen).toContainText('Liquidity coverage ratio return automation');
  }
  expectClean(w);
});
