import { PDLC_STAGES } from '@/lib/config/pdlc';
import { documentUrl } from '@/lib/work-product';
import { idOf, type Context } from './context';
import { lowerHeldProducts } from './held';
import type { JiraIssue } from '../types';
import type { CoreRows } from './types';

type Product = CoreRows['pdlcWorkProduct'][number];
const definitions = PDLC_STAGES.flatMap((stage) =>
  stage.workProducts.map(({ id, label }, position) => ({ stageId: stage.id, position, id, label })),
);

/** Resolve the type against the configured stage, independently of the deliverable's current stage. */
export function workProducts(c: Context) {
  const runs = new Set(c.rows.pdlcRun.map((r) => r.id));
  const slots = new Map<string, Product>();
  for (const run of c.rows.pdlcRun) {
    for (const { label, ...definition } of definitions) {
      const row: Product = { runId: run.id, ...definition, state: 'missing' };
      c.rows.pdlcWorkProduct.push(row);
      slots.set(run.id + '/' + label, row);
    }
  }

  const claims = new Map<Product, JiraIssue[]>();
  function claim(issue: JiraIssue) {
    const parent = c.parent(issue);
    if (!parent || c.type(parent) !== 'tech-deliverable' || !runs.has(idOf(parent))) {
      c.unresolved(issue, 'pdlcWorkProduct');
      return;
    }
    const label = c.get(issue, 'workProductType');
    const row = slots.get(idOf(parent) + '/' + label);
    if (!row) {
      c.error(issue, label ? 'unknown-option' : 'missing-required', 'workProductType');
      c.skip('pdlcWorkProduct');
      return;
    }
    const matches = claims.get(row) ?? [];
    matches.push(issue);
    claims.set(row, matches);
  }
  for (const issue of c.issues) if (c.type(issue) === 'work-product') c.attempt(issue, () => claim(issue));

  function complete(row: Product, matches: JiraIssue[]) {
    // Conflicting issues must not turn an ambiguous product into a completed one.
    if (matches.length > 1) {
      for (const issue of matches) {
        c.error(issue, 'duplicate-ref', 'workProductType');
        c.skip('pdlcWorkProduct');
      }
      return;
    }
    const issue = matches[0]!;
    const state = c.status(issue, 'work-product');
    const ownerId = c.person(issue.fields.assignee);
    const rawLink = c.get(issue, 'documentLink');
    const documentLink = documentUrl(rawLink);
    if (rawLink && !documentLink) c.error(issue, 'invalid-pattern', 'documentLink', null);
    if (state === 'complete') {
      if (!ownerId) c.error(issue, 'missing-required', 'assignee', null);
      if (!rawLink) c.error(issue, 'missing-required', 'documentLink');
    }
    c.used.add(issue.id);
    row.issueKey = issue.key;
    row.ownerId = ownerId;
    row.documentLink = documentLink;
    if (state === 'drafted' || (state === 'complete' && ownerId && documentLink)) row.state = state;
  }
  for (const [row, matches] of claims) c.attempt(matches[0]!, () => complete(row, matches));
  // A slot held after a purge shows no better than it did before it (packet 13, 6.4).
  lowerHeldProducts(c.rows, c.input.heldSlots);
}
