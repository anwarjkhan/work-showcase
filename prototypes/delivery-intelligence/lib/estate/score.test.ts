/** The scoring, gaps and suggestions on hand-made configurations, with no database (packet 08, sections 4, 5 and 6; cases E01 to E12, E19 to E23, E45, E46). */
import { describe, expect, it } from 'vitest';
import { classifyConfiguration } from './classify';
import { gapsOf, gapTargets } from './gaps';

import { perfectConfig } from './perfect';
import type { ConfigSources, ResolvedConfig, ResolvedField } from './resolve';
import { matchNames, percent, scoreConfiguration, type ApprovedChoice, type Finding, type Scored } from './score';
import { CONFIG_DIMENSIONS, type ConfigDimension } from './types';
import { TEMPLATE_ITEMS } from './sample/expected';

const TEXT = 'com.atlassian.jira.plugin.system.customfieldtypes:textfield';
const FLOAT = 'com.atlassian.jira.plugin.system.customfieldtypes:float';
const DELIVERY = ['Story', 'New Feature', 'Improvement'];
const DELIVERABLE_TYPES = ['Tech Deliverable', 'Epic'];

/** A copy of the perfect configuration with one change. */
function edit(change: (c: ResolvedConfig) => void): ResolvedConfig {
  const c = perfectConfig();
  change(c);
  return c;
}
const workflowOf = (c: ResolvedConfig, type: string) => c.workflows.find((w) => w.issueType === type)!;
const field = (c: ResolvedConfig, name: string) => c.fields.find((f) => f.name === name)!;
const score = (c: ResolvedConfig, approved: ApprovedChoice[] = []) => scoreConfiguration(c, approved);
const dims = (s: Scored) => Object.fromEntries(CONFIG_DIMENSIONS.map((d) => [d, [s.dimensions[d].total, s.dimensions[d].items, percent(s.dimensions[d].total, s.dimensions[d].items)]]));
const gaps = (s: Scored) => gapsOf(s.findings);
const brief = (s: Scored) => gaps(s).map((g) => [g.dimension, g.kind, g.item, g.issueTypes]);

/** The Delivery workflow of Story, New Feature and Improvement, with a change. */
function inDelivery(c: ResolvedConfig, change: (w: ResolvedConfig['workflows'][number]) => void) {
  for (const t of DELIVERY) change(workflowOf(c, t));
}
const dropStatus = (name: string) => (w: ResolvedConfig['workflows'][number]) => {
  w.statuses = w.statuses.filter((s) => s.name !== name);
  w.transitions = w.transitions.filter((t) => t.from !== name && t.to !== name);
};

describe('E01: a project exactly as the template', () => {
  const s = score(perfectConfig());
  it('scores 100 in every dimension, on the items the template gives', () => {
    for (const d of CONFIG_DIMENSIONS) expect(s.dimensions[d]).toEqual({ total: TEMPLATE_ITEMS[d], items: TEMPLATE_ITEMS[d] });
    expect(Object.values(dims(s)).map((x) => x[2])).toEqual([100, 100, 100, 100, 100, 100]);
  });
  it('has no gap, no suggestion and is Conformant', () => {
    expect(s.findings).toEqual([]);
    expect(s.suggestions).toEqual([]);
    expect(classifyConfiguration(s)).toEqual({ class: 'conformant', reasons: ['all-match'], notes: [] });
  });
  it('asks nothing about a field written by automation that is on no screen (E11, second half)', () => {
    const stage = field(perfectConfig(), 'Stage Gate Cleared');
    expect(stage.screenTypes).toEqual([]);
    expect(s.findings.filter((f) => f.item === 'Stage Gate Cleared')).toEqual([]);
  });
});

describe('E02: Peer Review for In review', () => {
  const c = edit((x) =>
    inDelivery(x, (w) => {
      w.statuses.find((st) => st.name === 'In review')!.name = 'Peer Review';
      for (const t of w.transitions) {
        if (t.from === 'In review') t.from = 'Peer Review';
        if (t.to === 'In review') t.to = 'Peer Review';
      }
    }),
  );
  const s = score(c);
  it('is Mappable, and workflows are below 100 (the status 0.75 on three types, its transitions 1)', () => {
    expect(s.dimensions.workflows).toEqual({ total: 143.25, items: 144 });
    expect(percent(143.25, 144)).toBe(99);
    expect(classifyConfiguration(s).class).toBe('mappable');
    expect(brief(s)).toEqual([['workflows', 'absorbed', 'In review', DELIVERY]]);
  });
  it('suggests the alias for each issue type that uses the workflow, and no Jira change', () => {
    expect(s.suggestions).toEqual(DELIVERY.map((t) => ({ itemKind: 'status', issueType: t, templateItem: 'In review', candidate: 'Peer Review', match: 'alias', approved: false })));
    expect(gaps(s)[0]!.fix).toEqual({ change: 'none' });
  });
});

describe('E03: In review missing and nothing like it', () => {
  const c = edit((x) => inDelivery(x, (w) => {
    dropStatus('In review')(w);
    w.transitions.push({ from: 'In progress', to: 'In test', global: false });
  }));
  const s = score(c);
  it('is Remediable with the hand-worked workflow score 132 of 138 (95)', () => {
    expect(classifyConfiguration(s).class).toBe('remediable');
    expect(s.dimensions.workflows).toEqual({ total: 132, items: 138 });
    expect(percent(132, 138)).toBe(95);
  });
  it('has the two gaps, the transition named by its ends, on one workflow scheme', () => {
    expect(brief(s)).toEqual([
      ['workflows', 'missing', 'In review', DELIVERY],
      ['workflows', 'wrong', 'In progress > In test', DELIVERY],
    ]);
    expect(gaps(s).map((g) => g.fix)).toEqual([{ change: 'workflow-scheme' }, { change: 'workflow-scheme' }]);
  });
  it('skips the transitions that touch the missing status', () => {
    const plain = edit((x) => inDelivery(x, dropStatus('In review')));
    // Per type: 5 statuses (4 at 1, one at 0) and the 3 transitions whose ends are both there.
    expect(score(plain).dimensions.workflows).toEqual({ total: 144 - 33 + 21, items: 144 - 33 + 24 });
  });
});

describe('E04: In review in category done', () => {
  const s = score(edit((x) => inDelivery(x, (w) => (w.statuses.find((st) => st.name === 'In review')!.category = 'done'))));
  it('is Remediable: the status is 0 and its transitions still count', () => {
    expect(classifyConfiguration(s).class).toBe('remediable');
    expect(s.dimensions.workflows).toEqual({ total: 141, items: 144 });
    expect(percent(141, 144)).toBe(97);
    expect(brief(s)).toEqual([['workflows', 'wrong', 'In review', DELIVERY]]);
  });
});

describe('E05: field deliverable-id, short text', () => {
  const s = score(edit((x) => (field(x, 'Deliverable ID').name = 'deliverable-id')));
  it('is Mappable, "same words", with the field at 0.75', () => {
    expect(classifyConfiguration(s).class).toBe('mappable');
    expect(s.dimensions.fields).toEqual({ total: 40.75, items: 41 });
    expect(percent(40.75, 41)).toBe(99);
    expect(s.suggestions).toEqual([{ itemKind: 'field', issueType: '', templateItem: 'Deliverable ID', candidate: 'deliverable-id', match: 'same-words', approved: false }]);
    expect(brief(s)).toEqual([['fields', 'absorbed', 'Deliverable ID', DELIVERABLE_TYPES]]);
  });
  it('keeps the screens at 29 of 29: the field is present', () => {
    expect(s.dimensions.screens).toEqual({ total: 29, items: 29 });
  });
});

describe('E06: field Deliverable ID, number', () => {
  const s = score(edit((x) => (field(x, 'Deliverable ID').kind = FLOAT)));
  it('is Remediable, wrong kind, and the field is still present for the screens', () => {
    expect(classifyConfiguration(s).class).toBe('remediable');
    expect(s.dimensions.fields).toEqual({ total: 40, items: 41 });
    expect(brief(s)).toEqual([['fields', 'wrong', 'Deliverable ID', DELIVERABLE_TYPES]]);
    expect(s.dimensions.screens).toEqual({ total: 29, items: 29 });
    expect(gaps(s)[0]!.fix).toEqual({ change: 'field-scheme' });
  });
});

describe('E07 and E08: Deliverable IDs and no exact one', () => {
  const c = edit((x) => (field(x, 'Deliverable ID').name = 'Deliverable IDs'));
  const s = score(c);
  it('E07: is Remediable, shown as "may be the same", never absorbed', () => {
    expect(classifyConfiguration(s)).toEqual({ class: 'remediable', reasons: ['required-item-missing-or-wrong'], notes: ['may-be-the-same: Deliverable IDs'] });
    expect(s.dimensions.fields).toEqual({ total: 40, items: 41 });
    expect(s.dimensions.screens).toEqual({ total: 28, items: 28 });
    expect(brief(s)).toEqual([['fields', 'missing', 'Deliverable ID', DELIVERABLE_TYPES]]);
    expect(gaps(s)[0]!.found).toEqual(['Deliverable IDs']);
    expect(s.suggestions).toEqual([{ itemKind: 'field', issueType: '', templateItem: 'Deliverable ID', candidate: 'Deliverable IDs', match: 'similar', approved: false }]);
  });
  it('E08: with that map approved it is Mappable, 40.75 of 41, and the screens are 29 of 29', () => {
    const approved: ApprovedChoice = { itemKind: 'field', issueType: '', templateItem: 'Deliverable ID', candidate: 'Deliverable IDs' };
    const a = score(c, [approved]);
    expect(classifyConfiguration(a).class).toBe('mappable');
    expect(a.dimensions.fields).toEqual({ total: 40.75, items: 41 });
    expect(a.dimensions.screens).toEqual({ total: 29, items: 29 });
    expect(a.suggestions).toEqual([{ itemKind: 'field', issueType: '', templateItem: 'Deliverable ID', candidate: 'Deliverable IDs', match: 'similar', approved: true }]);
    expect(brief(a)).toEqual([['fields', 'absorbed', 'Deliverable ID', DELIVERABLE_TYPES]]);
  });
  it('a map approved for another name or another kind of item changes nothing', () => {
    expect(score(c, [{ itemKind: 'field', issueType: '', templateItem: 'Deliverable ID', candidate: 'Something Else' }]).dimensions.fields.total).toBe(40);
    expect(score(c, [{ itemKind: 'status', issueType: 'Story', templateItem: 'Deliverable ID', candidate: 'Deliverable IDs' }]).dimensions.fields.total).toBe(40);
  });
});

describe('E09: deliverable-id and DELIVERABLE ID, no exact one', () => {
  const s = score(
    edit((x) => {
      const f = field(x, 'Deliverable ID');
      f.name = 'deliverable-id';
      x.fields.push({ ...structuredClone(f), name: 'DELIVERABLE ID' });
    }),
  );
  it('is Remediable, both listed, nothing absorbed, no suggestion', () => {
    expect(classifyConfiguration(s).class).toBe('remediable');
    expect(brief(s)).toEqual([['fields', 'ambiguous', 'Deliverable ID', DELIVERABLE_TYPES]]);
    expect(gaps(s)[0]!.found).toEqual(['deliverable-id', 'DELIVERABLE ID']);
    expect(s.suggestions).toEqual([]);
    expect(s.dimensions.fields).toEqual({ total: 40, items: 41 });
    expect(s.dimensions.screens).toEqual({ total: 28, items: 28 });
  });
});

describe('E10: the exact field, but no context for Epic', () => {
  const s = score(edit((x) => (field(x, 'Deliverable ID').contexts = field(x, 'Deliverable ID').contexts.filter((c) => c.issueType !== 'Epic'))));
  it('is Remediable, with the context named as what to change', () => {
    expect(classifyConfiguration(s).class).toBe('remediable');
    expect(s.dimensions.fields).toEqual({ total: 40, items: 41 });
    expect(brief(s)).toEqual([['fields', 'missing', 'Deliverable ID', ['Epic']]]);
    expect(gaps(s)[0]!.fix.change).toBe('field-context');
  });
});

describe('E11: a field written by people on no screen', () => {
  const s = score(edit((x) => (field(x, 'Governance Mode Advice').screenTypes = [])));
  it('is Remediable in the screens dimension, 28 of 29', () => {
    expect(classifyConfiguration(s).class).toBe('remediable');
    expect(s.dimensions.screens).toEqual({ total: 28, items: 29 });
    expect(percent(28, 29)).toBe(96);
    expect(brief(s)).toEqual([['screens', 'missing', 'Governance Mode Advice', ['Tech Deliverable']]]);
    expect(gaps(s)[0]!.fix).toEqual({ change: 'screen', siteTypes: ['Tech Deliverable'] });
  });
  it('a type missing from one of several is the only one named', () => {
    const only = score(edit((x) => (field(x, 'Risk Tier').screenTypes = field(x, 'Risk Tier').screenTypes.filter((t) => t !== 'Bug'))));
    expect(brief(only)).toEqual([['screens', 'missing', 'Risk Tier', ['Bug']]]);
  });
});

describe('E12: an extra issue type', () => {
  const s = score(edit((x) => x.issueTypes.push({ name: 'Customer Request', level: 0 })));
  it('is not scored, and the configuration stays Conformant with a note', () => {
    expect(s.dimensions['issue-types']).toEqual({ total: 18, items: 18 });
    expect(s.findings).toEqual([]);
    expect(classifyConfiguration(s)).toEqual({ class: 'conformant', reasons: ['all-match'], notes: ['extra-type: Customer Request'] });
  });
});

describe('E19: the Evidence type is missing', () => {
  const s = score(
    edit((x) => {
      x.issueTypes = x.issueTypes.filter((t) => t.name !== 'Evidence');
      x.workflows = x.workflows.filter((w) => w.issueType !== 'Evidence');
      for (const f of x.fields) f.contexts = f.contexts.filter((c) => c.issueType !== 'Evidence');
      x.fields = x.fields.filter((f) => f.contexts.length > 0);
    }),
  );
  it('is Remediable with one gap, not one for each field', () => {
    expect(classifyConfiguration(s).class).toBe('remediable');
    expect(brief(s)).toEqual([['issue-types', 'missing', 'Evidence', ['Evidence']]]);
  });
  it('skips everything else for the missing type, as hand-worked for configuration L', () => {
    expect(dims(s)).toEqual({
      'issue-types': [17, 18, 94],
      hierarchy: [17, 17, 100],
      fields: [35, 35, 100],
      workflows: [143, 143, 100],
      links: [4, 4, 100],
      screens: [28, 28, 100],
    });
  });
});

describe('E20: the PDLC workflow with a transition from any status', () => {
  const s = score(edit((x) => workflowOf(x, 'Tech Deliverable').transitions.push({ from: null, to: 'Ideation & Requirements', global: true })));
  it('is Remediable: one extra item at 0, 144 of 145', () => {
    expect(classifyConfiguration(s).class).toBe('remediable');
    expect(s.dimensions.workflows).toEqual({ total: 144, items: 145 });
    expect(percent(144, 145)).toBe(99);
    expect(brief(s)).toEqual([['workflows', 'wrong', 'any status > Ideation & Requirements', ['Tech Deliverable']]]);
  });
});

describe('E22: no Theme or Initiative level', () => {
  const s = score(edit((x) => (x.issueTypes = x.issueTypes.filter((t) => t.name !== 'Theme' && t.name !== 'Initiative'))));
  it('is Conformant, with a note, and nothing scored lower', () => {
    expect(classifyConfiguration(s)).toEqual({ class: 'conformant', reasons: ['all-match'], notes: ['optional-types-absent'] });
    for (const d of CONFIG_DIMENSIONS) expect(s.dimensions[d]).toEqual({ total: TEMPLATE_ITEMS[d], items: TEMPLATE_ITEMS[d] });
  });
});

describe('E23: the scoring function with 199 of 200 items matching', () => {
  it('is 99, never 100', () => {
    expect(percent(199, 200)).toBe(99);
    expect(percent(200, 200)).toBe(100);
    expect(percent(199.75, 200)).toBe(99);
  });
  it('has no percentage at 0 items, and none when not read', () => {
    expect(percent(0, 0)).toBeNull();
    expect(percent(null, null)).toBeNull();
    expect(percent(3, null)).toBeNull();
  });
  it('rounds down and never up, at the quarter points', () => {
    expect(percent(143.25, 144)).toBe(99); // 99.48
    expect(percent(1, 3)).toBe(33);
    expect(percent(2.75, 3)).toBe(91); // 91.66
  });
});

describe('E45: two custom fields both named exactly Deliverable ID', () => {
  const s = score(edit((x) => x.fields.push(structuredClone(field(x, 'Deliverable ID')))));
  it('is Remediable and wrong, both listed, and the field is not present for the screens', () => {
    expect(classifyConfiguration(s).class).toBe('remediable');
    expect(brief(s)).toEqual([['fields', 'wrong', 'Deliverable ID', DELIVERABLE_TYPES]]);
    expect(gaps(s)[0]!.found).toEqual(['Deliverable ID', 'Deliverable ID']);
    expect(s.dimensions.fields).toEqual({ total: 40, items: 41 });
    expect(s.dimensions.screens).toEqual({ total: 28, items: 28 });
  });
});

describe('E46: the field scheme gives Risk Tier to Epics only', () => {
  const s = score(edit((x) => (field(x, 'Risk Tier').schemeTypes = ['Epic'])));
  it('is Remediable; the types that lose the field are named', () => {
    expect(classifyConfiguration(s).class).toBe('remediable');
    expect(brief(s)).toEqual([['fields', 'missing', 'Risk Tier', ['Tech Deliverable', 'Story', 'New Feature', 'Task', 'Bug', 'Improvement', 'Spike', 'Production Issue']]]);
    expect(gaps(s)[0]!.fix).toEqual({ change: 'field-scheme' });
  });
});

describe('N: Risk Tier has no option T4', () => {
  it('is one gap over the types that miss it, and extra options are ignored', () => {
    const s = score(edit((x) => field(x, 'Risk Tier').contexts.forEach((c) => (c.options = ['T1', 'T2', 'T3']))));
    expect(s.dimensions.fields).toEqual({ total: 40, items: 41 });
    expect(brief(s)).toEqual([['fields', 'missing', 'Risk Tier', ['Tech Deliverable', 'Epic', 'Story', 'New Feature', 'Task', 'Bug', 'Improvement', 'Spike', 'Production Issue']]]);
    const extra = score(edit((x) => field(x, 'Risk Tier').contexts.forEach((c) => (c.options = ['T1', 'T2', 'T3', 'T4', 'T5']))));
    expect(extra.findings).toEqual([]);
  });
  it('a template with an empty option list accepts any (Pod)', () => {
    expect(score(edit((x) => field(x, 'Pod').contexts.forEach((c) => (c.options = ['Alpha'])))).findings).toEqual([]);
  });
  it('options in two contexts of one type are taken together', () => {
    const s = score(
      edit((x) => {
        const f = field(x, 'Risk Tier');
        const epic = f.contexts.find((c) => c.issueType === 'Epic')!;
        epic.options = ['T1', 'T2'];
        f.contexts.push({ issueType: 'Epic', options: ['T3', 'T4'] });
      }),
    );
    expect(s.findings).toEqual([]);
  });
});

describe('score and gap details', () => {
  it('a status in the wrong category scores 0 even when a map absorbs its name, and its transitions still count', () => {
    const s = score(
      edit((x) =>
        inDelivery(x, (w) => {
          const st = w.statuses.find((y) => y.name === 'In review')!;
          st.name = 'Peer Review';
          st.category = 'done';
          for (const t of w.transitions) {
            if (t.from === 'In review') t.from = 'Peer Review';
            if (t.to === 'In review') t.to = 'Peer Review';
          }
        }),
      ),
    );
    expect(s.dimensions.workflows).toEqual({ total: 141, items: 144 });
    expect(brief(s)).toEqual([['workflows', 'wrong', 'In review', DELIVERY]]);
  });
  it('a missing transition is a gap named by its ends', () => {
    const s = score(edit((x) => inDelivery(x, (w) => (w.transitions = w.transitions.filter((t) => !(t.from === 'In review' && t.to === 'In test'))))));
    expect(s.dimensions.workflows).toEqual({ total: 141, items: 144 });
    expect(brief(s)).toEqual([['workflows', 'missing', 'In review > In test', DELIVERY]]);
  });
  it('where the template allows global transitions, one to a status satisfies every required transition to it', () => {
    const s = score(
      edit((x) => {
        workflowOf(x, 'Task').transitions = [
          { from: null, to: 'In progress', global: true },
          { from: null, to: 'Done', global: true },
        ];
      }),
    );
    expect(s.findings).toEqual([]);
    expect(s.dimensions.workflows).toEqual({ total: 144, items: 144 });
  });
  it('a global transition that reaches only some of the required ends leaves the rest missing', () => {
    const s = score(edit((x) => (workflowOf(x, 'Task').transitions = [{ from: null, to: 'Done', global: true }])));
    expect(brief(s)).toEqual([
      ['workflows', 'missing', 'To do > In progress', ['Task']],
      ['workflows', 'missing', 'Done > In progress', ['Task']],
    ]);
  });
  it('an extra status where global transitions are allowed adds 0.75 and stays Mappable', () => {
    const s = score(edit((x) => workflowOf(x, 'Task').statuses.push({ name: 'Blocked', category: 'in-progress' })));
    expect(s.dimensions.workflows).toEqual({ total: 144.75, items: 145 });
    expect(percent(144.75, 145)).toBe(99);
    expect(classifyConfiguration(s).class).toBe('mappable');
    expect(brief(s)).toEqual([['workflows', 'absorbed', 'Blocked', ['Task']]]);
  });
  it('an extra status where the template allows no global transition costs nothing by itself', () => {
    const s = score(edit((x) => workflowOf(x, 'Tech Deliverable').statuses.push({ name: 'Parked', category: 'to-do' })));
    expect(s.findings).toEqual([]);
  });
  it('a status with two exact names is wrong, and two same-words names are ambiguous', () => {
    const dup = score(edit((x) => workflowOf(x, 'Outcome').statuses.push({ name: 'Defined', category: 'to-do' })));
    expect(brief(dup)).toEqual([['workflows', 'wrong', 'Defined', ['Outcome']]]);
    const amb = score(
      edit((x) => {
        const w = workflowOf(x, 'Outcome');
        w.statuses.find((s) => s.name === 'Defined')!.name = 'defined';
        for (const tr of w.transitions) if (tr.from === 'Defined') tr.from = 'defined';
        w.statuses.push({ name: 'DEFINED', category: 'to-do' });
      }),
    );
    expect(brief(amb)).toEqual([['workflows', 'ambiguous', 'Defined', ['Outcome']]]);
  });
  it('a type at another level is one hierarchy gap, and the type is still counted as present', () => {
    const s = score(edit((x) => (x.issueTypes.find((t) => t.name === 'Epic')!.level = 0)));
    expect(s.dimensions.hierarchy).toEqual({ total: 17, items: 18 });
    expect(s.dimensions['issue-types']).toEqual({ total: 18, items: 18 });
    expect(brief(s)).toEqual([['hierarchy', 'wrong', 'Epic', ['Epic']]]);
    expect(gaps(s)[0]!.fix).toEqual({ change: 'site' });
  });
  it('an issue type with the same words is absorbed, and its workflow is found under the site name', () => {
    const s = score(
      edit((x) => {
        x.issueTypes.find((t) => t.name === 'New Feature')!.name = 'new feature';
        workflowOf(x, 'New Feature').issueType = 'new feature';
        for (const f of x.fields) for (const c of f.contexts) if (c.issueType === 'New Feature') c.issueType = 'new feature';
        for (const f of x.fields) f.screenTypes = f.screenTypes.map((t) => (t === 'New Feature' ? 'new feature' : t));
      }),
    );
    expect(s.dimensions['issue-types']).toEqual({ total: 17.75, items: 18 });
    expect(s.dimensions.workflows).toEqual({ total: 144, items: 144 });
    expect(s.dimensions.fields).toEqual({ total: 41, items: 41 });
    expect(brief(s)).toEqual([['issue-types', 'absorbed', 'New Feature', ['New Feature']]]);
    expect(s.suggestions[0]).toMatchObject({ itemKind: 'issue-type', templateItem: 'New Feature', candidate: 'new feature', match: 'same-words' });
  });
  it('links: a missing link type, wrong words and same-words names', () => {
    const none = score(edit((x) => (x.linkTypes = x.linkTypes.filter((l) => l.name !== 'Needs'))));
    expect(none.dimensions.links).toEqual({ total: 3, items: 4 });
    expect(brief(none)).toEqual([['links', 'missing', 'Needs', []]]);
    expect(gaps(none)[0]!.fix).toEqual({ change: 'site' });
    const words = score(edit((x) => (x.linkTypes.find((l) => l.name === 'Needs')!.inward = 'is wanted by')));
    expect(words.dimensions.links).toEqual({ total: 3, items: 4 });
    expect(brief(words)).toEqual([['links', 'wrong', 'Needs', []]]);
    const same = score(edit((x) => (x.linkTypes.find((l) => l.name === 'Needs')!.name = 'needs')));
    expect(same.dimensions.links).toEqual({ total: 3.75, items: 4 });
    expect(same.suggestions).toEqual([{ itemKind: 'link-type', issueType: '', templateItem: 'Needs', candidate: 'needs', match: 'same-words', approved: false }]);
  });
  it('one site name stands for one template item: an exact name is not offered to another', () => {
    // A field named exactly Pod is for Pod; a second item cannot take it as a same-words match.
    const s = score(edit((x) => x.fields.push({ ...structuredClone(field(x, 'Pod')), name: 'pod' })));
    expect(s.findings.filter((f) => f.item === 'Pod')).toEqual([]);
    expect(s.fields.get('Pod')).toBe(CUSTOM_NAMES.indexOf('Pod'));
  });
  it('one problem is one gap: three types without a context are one gap; two problems of one field are two', () => {
    const s = score(
      edit((x) => {
        const f = field(x, 'Risk Tier');
        f.contexts = f.contexts.filter((c) => !['Bug', 'Task', 'Spike'].includes(c.issueType));
        f.screenTypes = [];
      }),
    );
    expect(brief(s)).toEqual([
      ['fields', 'missing', 'Risk Tier', ['Task', 'Bug', 'Spike']],
      ['screens', 'missing', 'Risk Tier', ['Tech Deliverable', 'Epic', 'Story', 'New Feature', 'Task', 'Bug', 'Improvement', 'Spike', 'Production Issue']],
    ]);
  });
  it('a similar field of another kind is not offered as "may be the same"', () => {
    const s = score(edit((x) => { const f = field(x, 'Deliverable ID'); f.kind = FLOAT; f.name = 'Deliverable IDs'; }));
    expect(s.suggestions).toEqual([]);
    expect(s.maybe).toEqual([]);
  });
  it('a dimension that was not read has no score and no gap', () => {
    const s = scoreConfiguration(
      edit((x) => (field(x, 'Governance Mode Advice').screenTypes = [])),
      [],
      new Set<ConfigDimension>(['screens']),
    );
    expect(s.dimensions.screens).toEqual({ total: null, items: null });
    expect(s.findings).toEqual([]);
    expect(classifyConfiguration(s).class).toBe('conformant');
  });
});

const CUSTOM_NAMES = perfectConfig().fields.map((f) => f.name);

describe('gap targets (E28)', () => {
  const sources = (ws: string): ConfigSources => ({
    schemes: { 'issue-type-scheme': 'its1', 'workflow-scheme': ws, 'field-scheme': 'fs1', 'issue-type-screen-scheme': 'itss1' },
    issueTypes: [{ name: 'Tech Deliverable', id: '7', workflowId: null, screenSchemeId: 'ss', createScreenId: 'sc-create', editScreenId: 'sc-edit' }],
    fields: [{ name: 'X', fieldId: 'customfield_1', contextIds: [] }, { name: 'Y', fieldId: 'customfield_2', contextIds: ['c1', 'c2'] }],
  });
  const projects = [
    { projectId: 'p1', sources: sources('1') },
    { projectId: 'p2', sources: sources('1') },
    { projectId: 'p3', sources: sources('2') },
  ];
  it('names the workflow scheme each project is on, so one configuration on two schemes has two things to change', () => {
    expect(gapTargets({ change: 'workflow-scheme' }, projects)).toEqual([
      { kind: 'workflow-scheme', externalId: '1', projectId: 'p1' },
      { kind: 'workflow-scheme', externalId: '1', projectId: 'p2' },
      { kind: 'workflow-scheme', externalId: '2', projectId: 'p3' },
    ]);
  });
  it('names the site, the screen, and the context (or the field when it has none)', () => {
    expect(gapTargets({ change: 'site' }, projects.slice(0, 1))).toEqual([{ kind: 'site', externalId: 'site', projectId: 'p1' }]);
    expect(gapTargets({ change: 'screen', siteTypes: ['Tech Deliverable', 'Nothing'] }, projects.slice(0, 1))).toEqual([{ kind: 'screen', externalId: 'sc-edit', projectId: 'p1' }]);
    expect(gapTargets({ change: 'field-context', field: 1 }, projects.slice(0, 1)).map((t) => [t.kind, t.externalId])).toEqual([['field-context', 'c1'], ['field-context', 'c2']]);
    expect(gapTargets({ change: 'field-context', field: 0 }, projects.slice(0, 1)).map((t) => [t.kind, t.externalId])).toEqual([['field', 'customfield_1']]);
    expect(gapTargets({ change: 'issue-type-scheme' }, projects.slice(0, 1))[0]).toMatchObject({ kind: 'issue-type-scheme', externalId: 'its1' });
    expect(gapTargets({ change: 'field-scheme' }, projects.slice(0, 1))[0]).toMatchObject({ kind: 'field-scheme', externalId: 'fs1' });
  });
  it('has no target when a map is enough', () => {
    expect(gapTargets({ change: 'none' }, projects)).toEqual([]);
  });
});

describe('types of the field kinds', () => {
  it('a field that is short text where the template wants short text is right (TEXT)', () => {
    const f: ResolvedField = field(perfectConfig(), 'Deliverable ID');
    expect(f.kind).toBe(TEXT);
  });
});

describe('matching one template name at a time', () => {
  const named = (...names: string[]) => names.map((name, i) => ({ name, ref: i }));
  it('keeps an exact name for its own template item, so no other takes it as same words', () => {
    const m = matchNames('field', ['Risk Tier', 'risk-tier'], named('Risk Tier'));
    expect(m.get('Risk Tier')).toEqual({ state: 'exact', item: 0 });
    expect(m.get('risk-tier')).toEqual({ state: 'missing', similar: [] });
  });
  it('offers a name once: the one that is absorbed for a template item is not absorbed again for another', () => {
    const m = matchNames('field', ['Risk Tier', 'risk-tier'], named('RISK TIER'));
    expect(m.get('Risk Tier')).toMatchObject({ state: 'absorbed', item: 0, how: 'same-words' });
    expect(m.get('risk-tier')).toEqual({ state: 'missing', similar: [] });
  });
  it('does not take an approved candidate that the site does not list', () => {
    expect(matchNames('field', ['Pod'], named('Squad'), () => 'Team').get('Pod')).toEqual({ state: 'missing', similar: [] });
  });
});

describe('more than one problem with one field, and an approval for one issue type', () => {
  it('gives each problem its own gap: not given to the type, no context, a missing option', () => {
    const s = score(
      edit((x) => {
        const f = field(x, 'Risk Tier');
        f.schemeTypes = ['Tech Deliverable', 'Epic', 'Story', 'New Feature', 'Task', 'Improvement', 'Spike', 'Production Issue'];
        f.contexts = f.contexts.filter((c) => c.issueType !== 'Task');
        f.contexts.find((c) => c.issueType === 'Epic')!.options = ['T1', 'T2', 'T3'];
      }),
    );
    expect(brief(s)).toEqual([
      ['fields', 'missing', 'Risk Tier', ['Bug']],
      ['fields', 'missing', 'Risk Tier', ['Task']],
      ['fields', 'missing', 'Risk Tier', ['Epic']],
    ]);
  });
  it('a map approved for the status of one issue type does not apply to the workflow of another', () => {
    const c = edit((x) => {
      for (const type of ['Story', 'New Feature']) {
        const w = workflowOf(x, type);
        w.statuses.find((st) => st.name === 'In review')!.name = 'Review';
        for (const tr of w.transitions) {
          if (tr.from === 'In review') tr.from = 'Review';
          if (tr.to === 'In review') tr.to = 'Review';
        }
      }
    });
    const s = score(c, [{ itemKind: 'status', issueType: 'Story', templateItem: 'In review', candidate: 'Review' }]);
    expect(brief(s)).toEqual([
      ['workflows', 'absorbed', 'In review', ['Story']],
      ['workflows', 'missing', 'In review', ['New Feature']],
    ]);
    // Only the Story one is a map; the New Feature one is still just "may be the same".
    expect(s.suggestions.map((x) => [x.issueType, x.candidate, x.match, x.approved])).toEqual([
      ['Story', 'Review', 'similar', true],
      ['New Feature', 'Review', 'similar', false],
    ]);
  });
  it('a similar status name is not also counted as an extra status where global transitions are allowed', () => {
    const s = score(
      edit((x) => {
        const w = workflowOf(x, 'Task');
        w.statuses.find((st) => st.name === 'In progress')!.name = 'In progres';
        w.transitions = [];
      }),
    );
    expect(brief(s)).toEqual([['workflows', 'missing', 'In progress', ['Task']]]);
    expect(s.hasAbsorbed).toBe(false);
  });
});

describe('gaps, in a stable order', () => {
  const finding = (dimension: Finding['dimension'], item: string): Finding => ({ dimension, kind: 'missing', item, problem: '', types: [], found: [], action: '', fix: { change: 'site' } });
  it('are ordered by dimension whatever order they were found in, and keep that order within it', () => {
    const gaps = gapsOf([finding('screens', 's1'), finding('fields', 'f1'), finding('workflows', 'w1'), finding('fields', 'f2'), finding('issue-types', 'i1')]);
    expect(gaps.map((g) => g.item)).toEqual(['i1', 'f1', 'f2', 'w1', 's1']);
  });
  it('a screen shared by two issue types is one thing to change for a project', () => {
    const shared = {
      schemes: { 'issue-type-scheme': 'a', 'workflow-scheme': 'b', 'field-scheme': 'c', 'issue-type-screen-scheme': 'd' },
      issueTypes: [
        { name: 'Story', id: '1', workflowId: null, screenSchemeId: 's', createScreenId: 'x', editScreenId: 'shared' },
        { name: 'Task', id: '2', workflowId: null, screenSchemeId: 's', createScreenId: 'x', editScreenId: 'shared' },
      ],
      fields: [],
    } satisfies ConfigSources;
    expect(gapTargets({ change: 'screen', siteTypes: ['Story', 'Task'] }, [{ projectId: 'p', sources: shared }])).toEqual([{ kind: 'screen', externalId: 'shared', projectId: 'p' }]);
  });
});

describe('an approval for a name that was never suggested (review of 08.6, b2)', () => {
  /** A configuration without Bug, with an issue type outside the template that has no workflow. */
  const withoutBug = () =>
    edit((x) => {
      x.issueTypes = x.issueTypes.filter((t) => t.name !== 'Bug').concat({ name: 'Customer Request', level: 0 } as ResolvedConfig['issueTypes'][number]);
      x.workflows = x.workflows.filter((w) => w.issueType !== 'Bug');
      for (const f of x.fields) f.contexts = f.contexts.filter((c) => c.issueType !== 'Bug');
    });
  const approved: ApprovedChoice = { itemKind: 'issue-type', issueType: '', templateItem: 'Bug', candidate: 'Customer Request' };

  it('does not throw, is not used, and is reported as not applied', () => {
    const plain = score(withoutBug());
    const s = score(withoutBug(), [approved]);
    expect(s.ignoredApprovals).toEqual([approved]);
    expect(s.types.has('bug')).toBe(false);
    expect(s.dimensions).toEqual(plain.dimensions);
    expect(s.findings).toEqual(plain.findings);
    expect(s.suggestions.some((x) => x.approved)).toBe(false);
  });
  it('is reported once however often the item is matched, and a suggested candidate is not reported', () => {
    expect(score(perfectConfig(), []).ignoredApprovals).toEqual([]);
    const c = edit((x) => (field(x, 'Deliverable ID').name = 'Deliverable IDs'));
    const ok = score(c, [{ itemKind: 'field', issueType: '', templateItem: 'Deliverable ID', candidate: 'Deliverable IDs' }]);
    expect(ok.ignoredApprovals).toEqual([]);
    expect(matchNames('field', ['Pod'], [{ name: 'Squad', ref: 0 }], () => 'Squad').get('Pod')).toEqual({ state: 'missing', similar: [] });
  });
  it('a status approved with a name nothing suggests applies to nothing, and does not change the workflow', () => {
    const c = edit((x) => {
      const w = workflowOf(x, 'Task');
      dropStatus('Done')(w);
      w.statuses.push({ name: 'Archived forever', category: 'done' });
    });
    const plain = score(c);
    const s = score(c, [{ itemKind: 'status', issueType: 'Task', templateItem: 'Done', candidate: 'Archived forever' }]);
    expect(s.ignoredApprovals).toHaveLength(1);
    expect(s.dimensions.workflows).toEqual(plain.dimensions.workflows);
  });
});

describe('a global transition where the template allows none (review of 08.6, b4)', () => {
  it('does not stand in for the directed transition the template requires', () => {
    const s = score(
      edit((x) => {
        const w = workflowOf(x, 'Tech Deliverable');
        const gone = w.transitions.find((t) => t.from !== null && !t.global)!;
        w.transitions = w.transitions.filter((t) => t !== gone);
        w.transitions.push({ from: null, to: gone.to, global: true });
      }),
    );
    const missing = s.findings.filter((f) => f.kind === 'missing' && f.item.includes(' > '));
    expect(missing).toHaveLength(1);
    expect(s.findings.some((f) => f.kind === 'wrong')).toBe(true);
    expect(classifyConfiguration(s).class).toBe('remediable');
  });
});
