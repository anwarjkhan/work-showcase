import { describe, expect, it } from 'vitest';
import { computeAll } from '@/lib/engine';
import { baseline, change, CLOCK, evidence, milestone, raid } from '@/lib/engine/test-fixtures';
import { emptyValuesBook } from '@/lib/engine/sparse-fixture';
import { checkEvidenceBeforeReview } from './governance';
import { describeWorkflow } from './workflow';
import { buildHistory } from '@/components/workflow/model';
import type { AgentId, AgentRunOutput, PortfolioData } from '@/lib/types';
import { stageDefinition } from '@/lib/config/pdlc';
import { WORKFLOW_DELIVERABLE_ID as TD } from '@/lib/config/story';
import { createSyntheticPortfolio } from '@/lib/data/synthetic';
import { createDemoActions } from '@/lib/store/actions';
import { createDemoStore } from '@/lib/store/store';
import type { CoreRole, Severity } from '@/lib/types';
import { bySeverity } from './kit';
import { applyPatch } from './patches';
import { runAgent } from './registry';
import { setWorkProduct } from './workflow';
import type { AgentRunScope } from './types';

function run(agentId: AgentId, scope: AgentRunScope, data: PortfolioData): AgentRunOutput {
  const r = runAgent(agentId, scope, { data, results: computeAll(data, CLOCK), clock: CLOCK });
  if (!r.ok) throw new Error(r.reason);
  return r.output;
}
const td1: AgentRunScope = { kind: 'deliverable', deliverableId: 'td-1' };
const sentences = (o: AgentRunOutput) => (o.draft?.sections ?? []).flatMap((s) => s.sentences.map((x) => x.text));

describe('unrated RAID items in status reports (S6)', () => {
  const book = () =>
    change(baseline(), (d) => {
      d.raid = [raid('r-1', 'td-1', { severity: 'medium' }), raid('r-2', 'td-1', { severity: null }), raid('r-3', 'td-1', { severity: null })];
    });

  it('counts them as not rated in a deliverable report', () => {
    expect(sentences(run('status-reporting', td1, book()))).toContain('3 RAID items are open: 1 medium and 2 not rated.');
  });

  it('counts them as not rated in a portfolio report', () => {
    expect(sentences(run('status-reporting', { kind: 'portfolio' }, book())).join('\n')).toContain('3 RAID items are open, 0 of them high or critical and 2 not rated.');
  });
});

describe('a missing risk tier in the readiness checklist and control evidence check (S6)', () => {
  const noTier = () => change(baseline(), (d) => void (d.deliverables[0]!.riskTier = null));

  it('names it in the release readiness checklist', () => {
    expect(sentences(run('release-readiness', td1, noTier())).some((t) => t.startsWith('Exception: The risk tier is not recorded'))).toBe(true);
  });

  it('names it in the control evidence check, and never reads No field gaps', () => {
    const text = sentences(run('control-evidence-check', td1, noTier()));
    expect(text.some((t) => t.includes('no risk tier recorded'))).toBe(true);
    expect(text.some((t) => t.includes('The risk tier is not recorded'))).toBe(true);
    expect(text.join('\n')).not.toContain('No field gaps');
  });
});

describe('unrated RAID items at T3 and T4 in the control evidence check (S6)', () => {
  it.each(['T3', 'T4'] as const)('reports an unrated, unowned item on a %s deliverable', (tier) => {
    const data = change(baseline(), (d) => {
      d.deliverables[0]!.riskTier = tier;
      d.raid = [raid('r-1', 'td-1', { severity: null, ownerId: null })];
    });
    const text = sentences(run('control-evidence-check', td1, data)).join('\n');
    expect(text).not.toContain('No field gaps');
    expect(text).toContain('1 RAID item is not rated and lacks an owner or mitigation date: R-1.');
  });

  it('still reads No field gaps when nothing is missing', () => {
    const data = change(baseline(), (d) => {
      d.deliverables[0]!.riskTier = 'T3';
      d.raid = [raid('r-1', 'td-1', { severity: 'low' })];
    });
    const text = sentences(run('control-evidence-check', td1, data)).join('\n');
    expect(text).toContain('No field gaps for');
    expect(text).not.toContain('not rated');
  });
});

describe('RAID quality skips (S6)', () => {
  it('counts and explains each skipped proposal', () => {
    const data = change(baseline(), (d) => {
      d.raid = [
        raid('r-1', 'td-1', { ownerId: null }),
        raid('r-2', 'td-1', { severity: null, mitigationDue: null, title: 'Unrelated vendor contract' }),
      ];
      d.deliverables.push({ ...d.deliverables[0]!, id: 'td-2', ref: 'TD-2', riskTier: null, epicKeys: [] });
      d.raid.push(raid('r-3', 'td-2', { ownerId: null, mitigationDue: null, title: 'Network capacity limit' }), raid('r-4', 'td-2', { title: 'Network capacity limit' }));
    });
    const out = run('raid-quality', { kind: 'portfolio' }, data);
    const step = out.steps.find((s) => s.label.startsWith('Skipped'))!;
    expect(step.label).toBe('Skipped 4 proposals');
    expect(step.detail).toBe('3 because the deliverable has no risk tier recorded and 1 because the item has no severity rating.');
    expect(out.summary).toContain('4 skipped');
    expect(out.proposals.map((p) => p.target.id)).toEqual(['r-1']);
  });

  it('explains an owner proposal skipped because the deliverable has no owner', () => {
    const data = change(baseline(), (d) => {
      d.deliverables[0]!.ownerId = null;
      d.raid = [raid('r-1', 'td-1', { ownerId: null })];
    });
    const step = run('raid-quality', { kind: 'portfolio' }, data).steps.find((s) => s.label.startsWith('Skipped'))!;
    expect(step.label).toBe('Skipped 1 proposal');
    expect(step.detail).toBe('1 because the deliverable has no owner to propose.');
  });

  it('adds no step when nothing is skipped', () => {
    const data = change(baseline(), (d) => void (d.raid = [raid('r-1', 'td-1', { ownerId: null })]));
    expect(run('raid-quality', { kind: 'portfolio' }, data).steps.some((s) => s.label.startsWith('Skipped'))).toBe(false);
  });
});

describe('Jira work products keep their Jira state during local review simulations', () => {
  const stageId = 'ideation-requirements' as const;

  it('setWorkProduct leaves a Jira-backed product alone and updates one without Jira', () => {
    const stage = {
      workProducts: [
        { id: 'a', state: 'missing', jira: { key: 'X-1', ownerId: null, documentLink: null }, ref: null },
        { id: 'b', state: 'missing', ref: null },
      ],
    } as unknown as Parameters<typeof setWorkProduct>[0];
    const next = setWorkProduct(stage, 'a', 'drafted', null);
    expect(next.workProducts[0]!.state).toBe('missing');
    expect(setWorkProduct(stage, 'b', 'drafted', null).workProducts[1]!.state).toBe('drafted');
  });

  it('approving every review completes drafted products without Jira, never those with it', () => {
    const data = createSyntheticPortfolio();
    const run = data.pdlcRuns.find((r) => r.deliverableId === TD)!;
    const [jiraProduct, localProduct] = run.stages[stageId].workProducts;
    Object.assign(jiraProduct!, { state: 'drafted', jira: { key: 'X-1', ownerId: null, documentLink: null } });
    Object.assign(localProduct!, { state: 'drafted' });
    const store = createDemoStore({ sourceId: 'synthetic', label: 'Synthetic', data, loadable: [] });
    const actions = createDemoActions(store);
    const holder = (role: CoreRole) => store.getState().data.deliverables.find((d) => d.id === TD)!.coreTeam[role]!.personId;
    for (const role of stageDefinition(stageId).reviews) {
      const needed = stageDefinition(stageId).evidenceRequiredBefore?.[role];
      if (needed) expect(actions.recordEvidence({ deliverableId: TD, kind: needed, result: 'pass', title: 'Validated', recordedById: holder(role), simulated: false }).ok).toBe(true);
      expect(actions.approveReview(TD, stageId, role, holder(role)).ok).toBe(true);
    }
    const products = store.getState().data.pdlcRuns.find((r) => r.deliverableId === TD)!.stages[stageId].workProducts;
    expect(products.find((p) => p.id === localProduct!.id)!.state).toBe('complete');
    expect(products.find((p) => p.id === jiraProduct!.id)!.state).toBe('drafted');
  });
});

describe('RAID items with no severity', () => {
  it('sort after every rated item', () => {
    const items = [{ id: 'a', severity: null }, { id: 'b', severity: 'low' as const }, { id: 'c', severity: null }, { id: 'd', severity: 'critical' as const }];
    expect([...items].sort(bySeverity).map((i) => i.id)).toEqual(['d', 'b', 'a', 'c']);
  });

  it('merge by keeping the recorded severity, never inventing one', () => {
    const merge = (keep: Severity | null, dup: Severity | null) => {
      const data = change(baseline(), (d) => {
        d.raid = [raid('keep', 'td-1', { severity: keep }), raid('dup', 'td-1', { severity: dup })];
      });
      const result = applyPatch(data, { op: 'merge-raid', keepId: 'keep', duplicateId: 'dup' }, CLOCK.now);
      if (!result.ok) throw new Error(result.reason);
      return result.data.raid.find((r) => r.id === 'keep')!.severity;
    };
    expect(merge(null, 'high')).toBe('high');
    expect(merge('low', null)).toBe('low');
    expect(merge('low', 'high')).toBe('high');
    expect(merge(null, null)).toBeNull();
  });
});

describe('values the Jira sync left empty', () => {
  const book = emptyValuesBook;

  it('puts a missed milestone with no date first in a status report, in words', () => {
    const text = sentences(run('status-reporting', td1, book()));
    const milestones = text.filter((t) => t.startsWith('“Milestone ms-'));
    expect(milestones[0]).toMatch(/^“Milestone ms-miss” \(regulatory\) was missed, date not recorded;/);
    expect(milestones.at(-1)).toMatch(/^“Milestone ms-plan” \(regulatory\) is planned, date not recorded;/);
    expect(text.join('\n')).toContain('hub not recorded');
    expect(text.join('\n')).toContain('1 outcome has no weight');
  });

  it('never counts evidence with no date as new this week, and says how much there is', () => {
    const text = sentences(run('executive-briefing', { kind: 'portfolio' }, book())).join('\n');
    expect(text).toContain('6 evidence records have no date (1 failing), so it is not known whether they are new.');
    expect(text).not.toMatch(/new evidence record/);
  });

  it('reports evidence with no date as an exception in the checklist and the control check', () => {
    expect(sentences(run('release-readiness', td1, book())).join('\n')).toContain('has no date, so it cannot be called current');
    expect(sentences(run('control-evidence-check', td1, book())).join('\n')).toContain('with no date');
  });

  it('counts undated evidence as an exception for one deliverable and for a portfolio', () => {
    const one = change(baseline(), (d) => void (d.evidence.find((e) => e.id === 'ev-rel')!.observedAt = null));
    expect(run('release-readiness', td1, one).summary).toContain('with 1 exception.');
    const two = change(one, (d) => void d.deliverables.push({ ...structuredClone(d.deliverables[0]!), id: 'td-9', ref: 'TD-9', riskTier: null, epicKeys: [] }));
    const before = change(two, (d) => void (d.evidence.find((e) => e.id === 'ev-rel')!.observedAt = CLOCK.now));
    const total = (d: PortfolioData) => Number(/with (\d+) exception/.exec(sentences(run('release-readiness', { kind: 'portfolio' }, d)).join('\n'))![1]);
    expect(total(two)).toBe(total(before) + 1);
    expect(sentences(run('control-evidence-check', { kind: 'portfolio' }, two)).join('\n')).toContain('stale or undated control evidence');
    expect(sentences(run('control-evidence-check', { kind: 'portfolio' }, before)).join('\n')).toContain('missing, failing or stale control evidence');
  });

  it('never names a milestone with no date as the next one', () => {
    const data = change(baseline(), (d) => void (d.milestones = [milestone('ms-met', 'td-1', { date: null, status: 'met' })]));
    expect(sentences(run('status-reporting', td1, data))).toContain(`No upcoming milestones are recorded for ${data.deliverables[0]!.ref}.`);
  });

  it('leaves no empty value in any agent output', () => {
    for (const id of ['status-reporting', 'executive-briefing', 'release-readiness', 'control-evidence-check', 'raid-quality', 'dependency-discovery'] as const)
      expect(JSON.stringify([sentences(run(id, { kind: 'portfolio' }, book())), run(id, { kind: 'portfolio' }, book()).steps]), id).not.toMatch(/\bnull\b|undefined|NaN|Invalid Date|1970/);
  });

  it('does not let a pass with no date open the first gate', () => {
    const data = change(baseline(), (d) => void d.evidence.push(evidence('ev-rv', 'td-1', 'requirements-validation', { observedAt: null })));
    const check = () => checkEvidenceBeforeReview(data, 'td-1', 'ideation-requirements', 'product-manager');
    expect(check()).toMatchObject({ ok: false, code: 'evidence-required' });
    expect(JSON.stringify(check())).toContain('has no date recorded, so it cannot be called current');
    data.evidence.at(-1)!.observedAt = CLOCK.now;
    expect(check()).toEqual({ ok: true });
  });

  it('shows undated evidence as undated in the workflow, and last in the history', () => {
    const data = book();
    const view = describeWorkflow(data, computeAll(data, CLOCK), 'td-1')!;
    const results = view.stages.flatMap((s) => s.evidence).filter((e) => e.latest);
    expect(results.find((e) => e.kind === 'test-result')!.result).toBe('fail');
    expect(results.find((e) => e.kind === 'release-checklist')!.result).toBe('undated');
    data.evidence.push(evidence('ev-new', 'td-1', 'design-review'));
    const history = buildHistory({ data, deliverableId: 'td-1', run: undefined, audit: [], proposals: [] }).filter((h) => h.kind === 'evidence');
    expect(history[0]!.id).toBe('ev-new');
    expect(history.slice(1).every((h) => h.at === null && h.tone !== 'green')).toBe(true);
  });
});
