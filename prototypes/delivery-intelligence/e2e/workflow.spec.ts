import { expect, test } from '@playwright/test';
import { expectClean, FLOW, hydrated, open, resetDemo, watch } from './helpers';

test('workflow walk-through: the Core Four take a deliverable from the first stage to Ready, with the test failing before launch and the move back to Build; reset returns to the start', async ({ page }) => {
  // About 37 steps, five of them an agent playing its steps at their set pace (about 2.5 s each, waited out below),
  // so the walk takes 22 to 30 s with the suite running in parallel: too close to the 30 s default. Its own budget.
  test.setTimeout(90_000);
  const w = watch(page);
  // The final approvals ask for confirmation; the presenter says yes.
  page.on('dialog', (dialog) => void dialog.accept());
  await open(page, `/lifecycle/${FLOW}/`);

  const screen = page.getByTestId('workflow-screen');
  const next = page.getByTestId('next-step');
  const measures = page.getByTestId('workflow-measures');
  const forward = page.getByTestId('move-forward');
  const actingAs = page.getByTestId('acting-as');
  await expect(next).toBeVisible();
  await expect(screen).toHaveAttribute('data-stage', 'ideation-requirements');

  // The beat is the Core Four review: each confirmation as a row, the Product Manager's gate last and distinct.
  const panel = page.getByTestId('review-panel');
  await expect(panel).toContainText('The Core Four review');
  const rows = panel.locator('li[data-testid^="review-"]');
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toHaveAttribute('data-testid', 'review-risk-lead');
  await expect(rows.last()).toHaveAttribute('data-testid', 'review-product-manager');
  await expect(rows.last()).toHaveAttribute('data-gate', 'true');
  await expect(rows.last()).toContainText('Gate · Product Manager');
  await expect(page.getByTestId('review-holder-risk-lead')).not.toHaveText('');

  // Forward is disabled until the reviews are decided, and says who must still confirm.
  await expect(forward).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByTestId('forward-reason')).toContainText(/needs the In-Business Risk Lead to name the obligations/);

  // The "Acting as" list leads with the Core Four, with their roles.
  await expect(actingAs.locator('optgroup').first()).toHaveAttribute('label', 'Core Four');
  const coreOptions = actingAs.locator('optgroup').first().locator('option');
  await expect(coreOptions).toHaveCount(4);
  await expect(coreOptions.filter({ hasText: 'PM' })).toHaveCount(1);

  // Follow the highlighted control (stage agent, then its stories) until the first Core Four confirmation is next.
  let clicks = 0;
  for (let guard = 0; guard < 10 && (await next.getAttribute('data-next-target')) !== 'approve-review:risk-lead'; guard++) {
    const before = await next.getAttribute('data-next-target');
    await page.locator('[data-next="true"]').first().click({ timeout: 3000 }).catch(() => undefined);
    if (before !== 'skip-playback') clicks++;
    await page.waitForTimeout(150);
  }
  await expect(next).toHaveAttribute('data-next-target', 'approve-review:risk-lead');
  await expect(next).toContainText(/Confirm as In-Business Risk Lead \(/);

  // The Product Manager cannot take the gate while a confirmation is outstanding: switch persona by hand and try.
  const pmName = (await page.getByTestId('review-holder-product-manager').innerText()).trim();
  const pmOption = actingAs.locator('option', { hasText: `${pmName} · PM` });
  await actingAs.selectOption(await pmOption.getAttribute('value') as string);
  await expect(page.getByTestId('acting-as-note')).toContainText('Product Manager');
  await panel.getByTestId('review-product-manager').getByRole('button', { name: 'Approve the gate' }).click();
  const notice = page.getByTestId('workflow-notice');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText(/Refused\./);
  await expect(notice).toContainText(/Waiting on the In-Business Risk Lead/);
  await expect(page.getByTestId('review-product-manager')).toHaveAttribute('data-state', /not-requested|pending/);
  await expect(page.getByTestId('review-risk-lead')).not.toHaveAttribute('data-state', 'approved');

  // Follow the highlighted control to the end: each click does everything the step names, persona switch included.
  const signature = async (): Promise<string> =>
    [await screen.getAttribute('data-stage'), await next.getAttribute('data-next-target'), await measures.innerText(), await next.innerText(), await actingAs.inputValue()].join('|');

  const started = Date.now();
  let sawFailure = false;
  let sawRecovery = false;
  const stages = new Set<string>();
  const roleOrder = new Map<string, string[]>();
  for (let guard = 0; guard < 80; guard++) {
    // While an agent's steps play, the presenter can skip ahead; if playback ends first, carry on.
    if ((await next.getAttribute('data-next-target')) === 'skip-playback') {
      await page.locator('[data-next="true"]').first().click({ timeout: 1500 }).catch(() => undefined);
      await expect(next).not.toHaveAttribute('data-next-target', 'skip-playback');
    }
    const target = (await next.getAttribute('data-next-target')) ?? '';
    const stage = (await screen.getAttribute('data-stage')) ?? '';
    stages.add(stage);
    if (target === 'ready') break;
    const before = await signature();
    const control = page.locator('[data-next="true"]').first();
    await expect(control, `highlighted control for ${target}`).toBeVisible();
    await control.click();
    clicks++;
    await expect.poll(signature, { message: `state change after ${target}` }).not.toBe(before);

    if (target.startsWith('approve-review:')) {
      const role = target.split(':')[1]!;
      roleOrder.set(stage, [...(roleOrder.get(stage) ?? []), role]);
      // The persona is now the role holder (the click switched it): the select shows that person.
      const holder = (await page.getByTestId(`review-holder-${role}`).innerText()).trim();
      await expect(actingAs.locator('option:checked')).toContainText(holder);
    }
    if (target === 'simulate:test-result:fail') {
      sawFailure = true;
      // The failure surfaces at Delivery & Launch, and the offer is to go back to Build, Test & Validate.
      expect(stage).toBe('delivery-launch');
      await expect(measures).toContainText('Not ready');
      await expect(page.getByTestId('move-back-offer')).toBeVisible();
      await expect(page.getByTestId('move-back-offer')).toContainText('Move back to Build & test');
    }
    if (target === 'move-back-offer') await expect(screen).toHaveAttribute('data-stage', 'build-test-validate');
    if (target === 'simulate:test-result:pass') {
      if (sawFailure) sawRecovery = true;
      await expect(measures).not.toContainText('Not ready');
      await expect(page.getByTestId('move-back-offer')).toHaveCount(0);
    }
  }
  const elapsed = Date.now() - started;
  console.log(`walk-through: ${clicks} clicks of the highlighted control, ${(elapsed / 1000).toFixed(1)} s`);

  expect(sawFailure, 'the walk-through meets the simulated failing test').toBe(true);
  expect(sawRecovery, 'the walk-through reruns the test and it passes').toBe(true);
  expect(stages.size, 'stages visited').toBeGreaterThanOrEqual(4);
  // Specialists first, the Product Manager's gate last, at every stage.
  expect(roleOrder.get('ideation-requirements')).toEqual(['risk-lead', 'ux-lead', 'product-manager']);
  expect(roleOrder.get('design-specifications')).toEqual(['tech-lead', 'ux-lead', 'product-manager']);
  expect(roleOrder.get('risk-control-compliance')).toEqual(['risk-lead', 'product-manager']);
  // Build twice: the move back from Delivery & Launch returns there.
  expect(roleOrder.get('build-test-validate')).toEqual(['tech-lead', 'product-manager', 'tech-lead', 'product-manager']);
  expect(roleOrder.get('delivery-launch')).toEqual(['tech-lead', 'product-manager']);
  await expect(next).toHaveAttribute('data-next-target', 'ready');
  await expect(measures).toContainText(/100\s*%/);
  await expect(measures).toContainText(/1\s*of\s*1/);
  await expect(measures).toContainText('Ready');
  await expect(measures).not.toContainText(/Not ready|Unknown/);

  // Reset demo returns it to the first stage with nothing left over.
  await resetDemo(page);
  await expect(screen).toHaveAttribute('data-stage', 'ideation-requirements');
  await expect(next).toHaveAttribute('data-next-target', 'run-agent');
  await expect(page.getByTestId('agent-output')).toHaveCount(0);
  await expect(measures).toContainText(/0 of 8 points/);
  await expect(forward).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByTestId('review-risk-lead')).not.toHaveAttribute('data-state', 'approved');
  expectClean(w);
});

test('an empty Core Four seat is shown plainly, with no control that could decide the review', async ({ page }) => {
  const w = watch(page);
  // TD-1014 has no In-Business Risk Lead named and sits in the stage where that role confirms.
  await open(page, '/lifecycle/td-1014/');
  const risk = page.getByTestId('review-risk-lead');
  await expect(risk).toBeVisible();
  await expect(page.getByTestId('review-holder-risk-lead')).toHaveText('Not named');
  await expect(page.getByTestId('review-blocked-risk-lead')).toContainText(/no In-Business Risk Lead named/);
  await expect(risk.getByRole('button')).toHaveCount(0);
  await expect(page.getByTestId('next-step')).toContainText(/In-Business Risk Lead/);
  await expect(page.getByTestId('next-step')).toHaveAttribute('data-next-target', 'core-four-gap');
  expectClean(w);
});

test('the persona can be preselected from a link and still be changed by hand', async ({ page }) => {
  const w = watch(page);
  await open(page, `/lifecycle/${FLOW}/`);
  const actingAs = page.getByTestId('acting-as');
  const coreOptions = actingAs.locator('optgroup').first().locator('option');
  const riskOption = coreOptions.filter({ hasText: 'Risk Lead' });
  const riskId = (await riskOption.getAttribute('value')) as string;
  await open(page, '/about/');
  await page.goto(`/lifecycle/${FLOW}/#act-as=${riskId}`);
  await expect(page.getByTestId('page-title')).toBeVisible();
  await expect(actingAs).toHaveValue(riskId);
  const pmId = (await coreOptions.filter({ hasText: 'PM' }).getAttribute('value')) as string;
  await actingAs.selectOption(pmId);
  await expect(actingAs).toHaveValue(pmId);
  expectClean(w);
});

test('a persona link on the same workflow page switches the persona at once (B12)', async ({ page }) => {
  const w = watch(page);
  await open(page, `/lifecycle/${FLOW}/`);
  const actingAs = page.getByTestId('acting-as');
  const coreOptions = actingAs.locator('optgroup').first().locator('option');
  const riskId = (await coreOptions.filter({ hasText: 'Risk Lead' }).getAttribute('value')) as string;
  const pmId = (await coreOptions.filter({ hasText: 'PM' }).getAttribute('value')) as string;
  await hydrated(page);
  // What the Next router does for a same-path link: history.pushState, with no hashchange event.
  await page.evaluate((id) => window.history.pushState(null, '', `#act-as=${id}`), riskId);
  await expect(actingAs).toHaveValue(riskId);
  // A persona chosen by hand afterwards holds when the router rewrites the URL without changing the hash.
  await actingAs.selectOption(pmId);
  await page.evaluate(() => window.history.replaceState(window.history.state, '', window.location.href));
  await expect(actingAs).toHaveValue(pmId);
  expectClean(w);
});

test('governance mode (B1): TD-1008 runs Light-touch against the advice; only its Product Manager can change it', async ({ page }) => {
  const w = watch(page);
  await open(page, '/lifecycle/td-1008/');
  const panel = page.getByTestId('governance-mode');
  await expect(page.getByTestId('governance-mode-value')).toHaveText('Light-touch');
  await expect(page.getByTestId('workflow-governance-mode')).toHaveText('Light-touch');
  await expect(page.getByTestId('governance-mode-advice')).toContainText('Standard');
  await expect(page.getByTestId('governance-mode-advice')).toContainText('not followed');
  await expect(page.getByTestId('governance-mode-flag')).toContainText('R17');

  // Acting as the Risk Lead, setting the mode is refused with a sentence naming the Product Manager.
  const actingAs = page.getByTestId('acting-as');
  const coreOptions = actingAs.locator('optgroup').first().locator('option');
  await actingAs.selectOption((await coreOptions.filter({ hasText: 'Risk Lead' }).getAttribute('value')) as string);
  await panel.getByTestId('governance-mode-select').selectOption('standard');
  await panel.getByTestId('governance-mode-set').click();
  await expect(page.getByTestId('workflow-notice')).toContainText(/Only the Product Manager of TD-1008, .+, can set a governance mode/);
  await expect(page.getByTestId('governance-mode-value')).toHaveText('Light-touch');

  // As the Product Manager it is set, and the R17 flag goes.
  await actingAs.selectOption((await coreOptions.filter({ hasText: 'PM' }).getAttribute('value')) as string);
  await panel.getByTestId('governance-mode-set').click();
  await expect(page.getByTestId('governance-mode-value')).toHaveText('Standard');
  await expect(page.getByTestId('workflow-governance-mode')).toHaveText('Standard');
  await expect(page.getByTestId('governance-mode-flag')).toHaveCount(0);
  await expect(page.getByTestId('governance-mode-set-by')).toContainText('8 Mar 2027');

  // The Pod tab shows the same (reached in the app, so the session's change is kept), and reset puts the seeded mode back.
  await page.getByTestId('workflow-screen').getByRole('link', { name: 'Deliverable detail' }).click();
  await page.getByRole('tab', { name: /Pod/ }).click();
  await expect(page.getByTestId('pod-governance-mode')).toContainText(/Set by .+ on 8 Mar 2027/);
  await expect(page.getByTestId('pod-governance-mode')).not.toContainText('R17');
  await resetDemo(page);
  await expect(page.getByTestId('pod-governance-mode')).toContainText('raises rule R17');
  expectClean(w);
});

test('requirements validation (B1): the first gate waits for it, and a Conditional pass needs its conditions', async ({ page }) => {
  const w = watch(page);
  await open(page, `/lifecycle/${FLOW}/`);
  const next = page.getByTestId('next-step');
  const gate = page.getByTestId('review-product-manager');
  await expect(page.getByTestId('review-needs-product-manager')).toContainText('requirements validation');
  // Follow the highlighted control until the validation is the step.
  for (let guard = 0; guard < 12 && (await next.getAttribute('data-next-target')) !== 'record:requirements-validation'; guard++) {
    await page.locator('[data-next="true"]').first().click({ timeout: 3000 }).catch(() => undefined);
    await page.waitForTimeout(150);
  }
  await expect(next).toHaveAttribute('data-next-target', 'record:requirements-validation');
  await expect(next).toContainText('Record the requirements validation as');
  await expect(gate.getByRole('button', { name: /Approve the gate/ })).toHaveAttribute('aria-disabled', 'true');

  const row = page.getByTestId('evidence-requirements-validation');
  await expect(row).toContainText('Needed before the Product Manager');
  await row.getByTestId('evidence-conditional-requirements-validation').click();
  await expect(row.getByRole('button', { name: 'Record conditional pass' })).toHaveAttribute('aria-disabled', 'true');
  await row.getByTestId('evidence-conditions-input-requirements-validation').fill('Name the desk owner for each saved filter.');
  await row.getByRole('button', { name: 'Record conditional pass' }).click();
  await expect(row).toContainText('Conditional pass');
  await expect(page.getByTestId('evidence-conditions-requirements-validation')).toContainText('Name the desk owner');
  await expect(next).toHaveAttribute('data-next-target', 'approve-review:product-manager');
  await page.locator('[data-next="true"]').first().click();
  await expect(gate).toHaveAttribute('data-state', 'approved');
  expectClean(w);
});
