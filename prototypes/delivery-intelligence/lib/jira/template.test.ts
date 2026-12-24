import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CORE_ROLES, GATE_ROLE, PDLC_STAGES } from '@/lib/config/pdlc';
import { buildGuide } from './guide';
import {
  AUTOMATIONS,
  CORE_ROLE_FIELD_NAMES,
  CUSTOM_FIELDS,
  ISSUE_TYPES,
  LINK_TYPES,
  REVIEW_ORDER,
  SANDBOX_TESTS,
  STORY_LEVEL_WORK,
  WORKFLOWS,
  WORK_ITEM_TYPES,
} from './template';

const typeIds = new Set(ISSUE_TYPES.map((t) => t.id));
const pdlc = WORKFLOWS.find((w) => w.id === 'pdlc')!;

describe('issue types', () => {
  it('have unique names', () => {
    const names = ISSUE_TYPES.map((t) => t.name.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
  });

  it('only name parents that exist, one level up', () => {
    for (const t of ISSUE_TYPES) {
      for (const p of t.parents) {
        const parent = ISSUE_TYPES.find((x) => x.id === p);
        expect(parent, `${t.name} parent ${p}`).toBeDefined();
        expect(parent!.level, `${t.name} under ${parent!.name}`).toBe(t.level + 1);
      }
    }
  });

  it('each belong to exactly one workflow', () => {
    for (const t of ISSUE_TYPES) {
      const owners = WORKFLOWS.filter((w) => w.issueTypes.includes(t.id));
      expect(owners.map((w) => w.name), t.name).toHaveLength(1);
    }
  });

  it('put PDLC Review where Jira allows it: a child of the Epic-level Tech Deliverable, so not a sub-task', () => {
    const review = ISSUE_TYPES.find((t) => t.id === 'pdlc-review')!;
    expect(review.level).toBe(0);
    expect(review.parents).toEqual(['tech-deliverable']);
  });
});

describe('custom fields', () => {
  it('have unique names and keys', () => {
    const names = CUSTOM_FIELDS.map((f) => f.name.toLowerCase());
    const keys = CUSTOM_FIELDS.map((f) => f.key);
    expect(new Set(names).size).toBe(names.length);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('are scoped to issue types that exist', () => {
    for (const f of CUSTOM_FIELDS) for (const t of f.on) expect(typeIds.has(t), `${f.name} on ${t}`).toBe(true);
  });

  it('give every select its options, without duplicates (Pod is filled per site)', () => {
    for (const f of CUSTOM_FIELDS.filter((x) => x.kind === 'select' || x.kind === 'checkbox')) {
      expect(f.options, f.name).toBeDefined();
      if (f.key !== 'pod') expect(f.options!.length, f.name).toBeGreaterThan(0);
      expect(new Set(f.options).size, f.name).toBe(f.options!.length);
    }
  });

  it('offer the Core Four as review roles, four of them', () => {
    const reviewRole = CUSTOM_FIELDS.find((f) => f.key === 'reviewRole')!;
    expect(reviewRole.options).toEqual(CORE_ROLES.map((r) => CORE_ROLE_FIELD_NAMES[r]));
    expect(reviewRole.options).toHaveLength(4);
  });

  it('give every Core Four role a seat on the Tech Deliverable', () => {
    for (const role of CORE_ROLES) {
      const seat = CUSTOM_FIELDS.find((f) => f.key === `core.${role}`);
      expect(seat?.kind, role).toBe('user');
      expect(seat?.on, role).toEqual(['tech-deliverable']);
    }
  });

  it('list the PDLC stages by name wherever a stage is chosen', () => {
    for (const key of ['pdlcStage', 'stageGate']) {
      expect(CUSTOM_FIELDS.find((f) => f.key === key)!.options).toEqual(PDLC_STAGES.map((s) => s.name));
    }
  });

  it('keep reported RAG out of people\'s hands', () => {
    expect(CUSTOM_FIELDS.find((f) => f.key === 'reportedRag')!.writer).toBe('portfolio-feed');
  });
});

describe('workflows', () => {
  it('only use their own statuses in transitions', () => {
    for (const wf of WORKFLOWS) {
      const names = new Set(wf.statuses.map((s) => s.name));
      for (const t of wf.transitions) {
        expect(names.has(t.from), `${wf.name}: ${t.from}`).toBe(true);
        expect(names.has(t.to), `${wf.name}: ${t.to}`).toBe(true);
      }
    }
  });

  it('give a shared status name the same category in every workflow', () => {
    const seen = new Map<string, string>();
    for (const wf of WORKFLOWS) {
      for (const st of wf.statuses) {
        const key = st.name.toLowerCase();
        const prev = seen.get(key);
        if (prev) expect(st.category, `${st.name} in ${wf.name}`).toBe(prev);
        else seen.set(key, st.category);
      }
    }
  });

  it('make the PDLC statuses the five stages in order, then Closed', () => {
    expect(pdlc.statuses.map((s) => s.name)).toEqual([...PDLC_STAGES.map((s) => s.name), 'Closed']);
  });

  it('move a deliverable only to a neighbouring stage', () => {
    const order = pdlc.statuses.map((s) => s.name);
    for (const t of pdlc.transitions) {
      expect(Math.abs(order.indexOf(t.to) - order.indexOf(t.from)), `${t.from} → ${t.to}`).toBe(1);
    }
    expect(pdlc.noGlobalTransitions).toBe(true);
  });

  it('gate every forward move on the Stage Gate field, and every back move on a reason', () => {
    const order = pdlc.statuses.map((s) => s.name);
    for (const t of pdlc.transitions) {
      const forward = order.indexOf(t.to) > order.indexOf(t.from);
      const text = t.rules.map((r) => r.text).join(' ');
      if (forward) expect(text, t.name).toContain('Stage Gate Cleared');
      else expect(text, t.name).toContain('Return Reason');
    }
  });

  it('require all four seats before a deliverable leaves the first stage', () => {
    const first = pdlc.transitions.find((t) => t.from === PDLC_STAGES[0]!.name && t.to === PDLC_STAGES[1]!.name)!;
    const text = first.rules.map((r) => r.text).join(' ');
    for (const role of CORE_ROLES) expect(text).toContain(CORE_ROLE_FIELD_NAMES[role]);
  });
});

describe('work products', () => {
  const type = ISSUE_TYPES.find((t) => t.id === 'work-product')!;
  const workflow = WORKFLOWS.find((w) => w.id === 'work-product')!;
  const products = PDLC_STAGES.flatMap((s) => s.workProducts);

  it('have their own story-level type, only under a Tech Deliverable', () => {
    expect(type).toMatchObject({ name: 'Work Product', level: 0, standard: false, parents: ['tech-deliverable'], mapsTo: 'PdlcWorkProductState' });
  });

  it('are not counted as delivery work', () => {
    expect(WORK_ITEM_TYPES).not.toContain('work-product');
    expect(STORY_LEVEL_WORK).not.toContain('work-product');
  });

  it('carry a type and a link, both written by people, and no PDLC Stage', () => {
    const own = CUSTOM_FIELDS.filter((f) => f.on.includes('work-product'));
    expect(own.map((f) => [f.key, f.name, f.kind, f.writer, f.on])).toEqual([
      ['workProductType', 'Work Product Type', 'select', 'people', ['work-product']],
      ['documentLink', 'Document Link', 'url', 'people', ['work-product']],
    ]);
  });

  it('offer the work products in pdlc.ts as types, in stage order', () => {
    expect(CUSTOM_FIELDS.find((f) => f.key === 'workProductType')!.options).toEqual(products.map((wp) => wp.label));
  });

  it('have an id and a label no other stage uses, since the type alone decides the stage', () => {
    const ids = products.map((wp) => wp.id.toLowerCase());
    const labels = products.map((wp) => wp.label.trim().toLowerCase());
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('go from To do to Drafted to Complete, read as missing, drafted and complete', () => {
    expect(workflow.issueTypes).toEqual(['work-product']);
    expect(workflow.statuses).toEqual([
      { name: 'To do', category: 'to-do', mapsTo: "WorkProductState 'missing'" },
      { name: 'Drafted', category: 'in-progress', mapsTo: "WorkProductState 'drafted'" },
      { name: 'Complete', category: 'done', mapsTo: "WorkProductState 'complete'" },
    ]);
    expect(workflow.transitions.map((t) => [t.name, t.from, t.to])).toEqual([
      ['Draft', 'To do', 'Drafted'],
      ['Complete', 'Drafted', 'Complete'],
      ['Reopen', 'Complete', 'Drafted'],
    ]);
    expect(workflow.noGlobalTransitions).toBe(true);
  });

  it('need a type to be created, and an owner and a link to be complete, with no other rule', () => {
    expect(workflow.createRules).toHaveLength(1);
    expect(workflow.createRules![0]!.enforcement).toBe('validator');
    expect(workflow.createRules![0]!.text).toContain('Work Product Type');
    const ruled = workflow.transitions.filter((t) => t.rules.length);
    expect(ruled.map((t) => t.name)).toEqual(['Complete']);
    expect(ruled[0]!.rules).toHaveLength(1);
    expect(ruled[0]!.rules[0]!.enforcement).toBe('validator');
    expect(ruled[0]!.rules[0]!.text).toContain('Assignee');
    expect(ruled[0]!.rules[0]!.text).toContain('Document Link');
  });

  it('have sandbox tests T18 to T20', () => {
    const ids = SANDBOX_TESTS.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.slice(-3)).toEqual(['T18', 'T19', 'T20']);
  });
});

describe('reviews and automation', () => {
  it('follow the stage review order from pdlc.ts, the Product Manager last', () => {
    expect(REVIEW_ORDER).toHaveLength(PDLC_STAGES.length);
    for (const [i, stage] of PDLC_STAGES.entries()) {
      expect(REVIEW_ORDER[i]!.order).toEqual(stage.reviews.map((r) => CORE_ROLE_FIELD_NAMES[r]));
      expect(REVIEW_ORDER[i]!.order.at(-1)).toBe(CORE_ROLE_FIELD_NAMES[GATE_ROLE]);
    }
  });

  it('have unique ids', () => {
    const ids = AUTOMATIONS.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('link types', () => {
  it('join issue types that exist', () => {
    for (const l of LINK_TYPES) for (const t of [...l.from, ...l.to]) expect(typeIds.has(t), `${l.name}: ${t}`).toBe(true);
  });
});

describe('build guide', () => {
  it('names every issue type, field and automation', () => {
    const guide = buildGuide();
    for (const t of ISSUE_TYPES) expect(guide).toContain(t.name);
    for (const f of CUSTOM_FIELDS) expect(guide).toContain(f.name);
    for (const a of AUTOMATIONS) expect(guide).toContain(`${a.id}. ${a.name}`);
  });

  it('says which stage each Work Product Type option belongs to', () => {
    const guide = buildGuide();
    for (const s of PDLC_STAGES) expect(guide).toContain(`| ${s.name} | ${s.workProducts.map((wp) => wp.label).join('; ')} |`);
  });

  it('is committed up to date (run `npm run jira:template -- guide` after changing the template)', () => {
    const file = path.resolve(__dirname, '../../../../jira/pm-simplification/BUILD.md');
    expect(readFileSync(file, 'utf8').replace(/\r\n/g, '\n')).toBe(buildGuide());
  });
});
