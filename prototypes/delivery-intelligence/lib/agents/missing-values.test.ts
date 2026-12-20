import { describe, expect, it } from 'vitest';
import { computeAll } from '@/lib/engine';
import { baseline, change, CLOCK, raid } from '@/lib/engine/test-fixtures';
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
