/** Classes and their reasons for a project (packet 08, section 6; cases E12 to E18, E24, E38 to E40), with no database. */
import { describe, expect, it } from 'vitest';
import { classifyProject, reasonRows, withDependents, type Classed, type ConfigClassName, type ProjectInput } from './classify';
import { isLowUsage, USAGE_FIELDS, usagePlans } from './usage';
import { perfectConfig } from './perfect';
import { scoreConfiguration } from './score';
import { siteWarnings } from './warnings';
import type { ConfigSources } from './resolve';

const SCAN_AT = '2026-12-20T09:00:00.000Z';
const conformant: Classed<ConfigClassName> = { class: 'conformant', reasons: ['all-match'], notes: [] };
const remediable: Classed<ConfigClassName> = { class: 'remediable', reasons: ['required-item-missing-or-wrong'], notes: [] };

/** A healthy project of a Conformant configuration. */
function project(over: Partial<ProjectInput['facts']> = {}, rest: Partial<ProjectInput> = {}): ProjectInput {
  return {
    facts: { style: 'company', archived: false, issueCount: 104, epicLevelCount: 10, extraTypeCount: 0, lastIssueUpdate: '2026-12-19T10:00:00.000Z', ...over },
    scanAt: SCAN_AT,
    config: conformant,
    notRead: [],
    count: 'ok',
    ...rest,
  };
}
const verdict = (p: ProjectInput) => {
  const c = classifyProject(p);
  return [c.class, c.reasons];
};

describe('E12: one configuration and an extra type', () => {
  it('a project with 5 issues of it is Mappable, one with none Conformant', () => {
    expect(verdict(project({ extraTypeCount: 5 }))).toEqual(['mappable', ['extra-type-issues']]);
    expect(verdict(project({ extraTypeCount: 1 }))).toEqual(['mappable', ['extra-type-issues']]);
    expect(verdict(project({ extraTypeCount: 0 }))).toEqual(['conformant', ['all-match']]);
  });
  it('an extra-type issue does not hide a Remediable configuration, and is said beside it', () => {
    expect(verdict(project({ extraTypeCount: 5 }, { config: remediable }))).toEqual(['remediable', ['required-item-missing-or-wrong', 'extra-type-issues']]);
  });
});

describe('E13 and E14: team-managed, archived', () => {
  it('are Incompatible whatever else is true', () => {
    expect(verdict(project({ style: 'team' }, { config: null }))).toEqual(['incompatible', ['team-managed']]);
    expect(verdict(project({ archived: true }))).toEqual(['incompatible', ['archived']]);
  });
});

describe('E15: 365 days, then 366, by UTC calendar date', () => {
  it('is Conformant at 365 days even when more than 365 x 24 hours have passed', () => {
    expect(verdict(project({ lastIssueUpdate: '2025-12-20T01:00:00.000Z' }))).toEqual(['conformant', ['all-match']]);
  });
  it('is Incompatible at 366', () => {
    expect(verdict(project({ lastIssueUpdate: '2025-12-19T10:00:00.000Z' }))).toEqual(['incompatible', ['stale']]);
  });
});

describe('E16: no issues; issues but no Epic-level one; one Epic', () => {
  it('is Incompatible, Incompatible, Conformant', () => {
    expect(verdict(project({ issueCount: 0, epicLevelCount: 0, lastIssueUpdate: null }))).toEqual(['incompatible', ['no-issues']]);
    expect(verdict(project({ issueCount: 30, epicLevelCount: 0 }))).toEqual(['incompatible', ['no-epic-level-issues']]);
    expect(verdict(project({ issueCount: 6, epicLevelCount: 1 }))).toEqual(['conformant', ['all-match']]);
  });
});

describe('E17, E18 and E38: a part that could not be read', () => {
  it('E17: is Not assessed, never Remediable or Conformant', () => {
    expect(verdict(project({}, { config: null, notRead: ['workflows'] }))).toEqual(['not-assessed', ['not-read:workflows']]);
  });
  it('E18: and archived is Incompatible, with the one reason', () => {
    expect(verdict(project({ archived: true }, { config: null, notRead: ['workflows'] }))).toEqual(['incompatible', ['archived']]);
  });
  it('E38: a missing field and an unreadable workflow is Not assessed', () => {
    expect(verdict(project({}, { config: null, notRead: ['workflows'] }))[0]).toBe('not-assessed');
  });
  it('a dimension nobody could read hides what depends on it', () => {
    expect(withDependents(['workflows'])).toEqual(['workflows']);
    expect(withDependents(['fields'])).toEqual(['fields', 'screens']);
    expect(withDependents(['issue-types'])).toEqual(['issue-types', 'hierarchy', 'fields', 'workflows', 'screens']);
    expect(withDependents(['links'])).toEqual(['links']);
    expect(withDependents([])).toEqual([]);
    expect(verdict(project({}, { config: null, notRead: ['fields'] }))).toEqual(['not-assessed', ['not-read:fields', 'not-read:screens']]);
  });
  it('is judged only on what was read: Incompatible rules ignore a count that is not there', () => {
    expect(verdict(project({ issueCount: null, epicLevelCount: null, extraTypeCount: null, lastIssueUpdate: null }))).toEqual(['not-assessed', ['issue-count-not-read']]);
  });
});

describe('E39 and E40: the counts', () => {
  it('E39: an issue count that was not read is Not assessed', () => {
    expect(verdict(project({ issueCount: null }))).toEqual(['not-assessed', ['issue-count-not-read']]);
  });
  it('E39: an Epic count that was refused is Not assessed', () => {
    expect(verdict(project({ epicLevelCount: null, extraTypeCount: null }, { count: 'not-read' }))).toEqual(['not-assessed', ['epic-count-not-read']]);
  });
  it('E40: insight says 40 and the count says 0 is Not assessed, with that one reason', () => {
    expect(verdict(project({ issueCount: 40, epicLevelCount: null, extraTypeCount: null }, { count: 'mismatch' }))).toEqual(['not-assessed', ['count-mismatch']]);
  });
  it('an Epic count of 0 with issues is not a refusal: it is Incompatible', () => {
    expect(verdict(project({ issueCount: 40, epicLevelCount: 0 }))).toEqual(['incompatible', ['no-epic-level-issues']]);
  });
  it('the counts need not be read for a project whose issue types could not be', () => {
    expect(verdict(project({ epicLevelCount: null, extraTypeCount: null }, { config: null, notRead: ['issue-types'] }))[1]).not.toContain('epic-count-not-read');
  });
});

describe('E22: notes', () => {
  it('a project carries only the note about optional types, beside its class', () => {
    const c = classifyProject(project({}, { config: { ...conformant, notes: ['optional-types-absent', 'extra-type: Customer Request'] } }));
    expect(c).toEqual({ class: 'conformant', reasons: ['all-match'], notes: ['optional-types-absent'] });
  });
  it('are stored after the reasons, marked `note:`', () => {
    const rows = reasonRows({ class: 'conformant', reasons: ['all-match'], notes: ['optional-types-absent', 'extra-type: Customer Request', 'may-be-the-same: Deliverable IDs'] });
    expect(rows.map((r) => r.code)).toEqual(['all-match', 'note:optional-types-absent', 'note:extra-type: Customer Request', 'note:may-be-the-same: Deliverable IDs']);
    expect(rows.every((r) => r.text.length > 10)).toBe(true);
  });
  it('the scan can say why in its own words', () => {
    const rows = reasonRows({ class: 'not-assessed', reasons: ['not-read:workflows'], notes: [] }, new Map([['not-read:workflows', 'Jira refused access (403).']]));
    expect(rows).toEqual([{ code: 'not-read:workflows', text: 'Jira refused access (403).' }]);
  });
});

describe('E24: usage', () => {
  it('is a gap when 2 x filled is less than the total: 49 of 100, not 50', () => {
    expect(isLowUsage(49, 100)).toBe(true);
    expect(isLowUsage(50, 100)).toBe(false);
  });
  it('is not measured with nothing to count or nothing read', () => {
    expect(isLowUsage(0, 0)).toBe(false);
    expect(isLowUsage(null, null)).toBe(false);
    expect(isLowUsage(0, null)).toBe(false);
  });
  it('never changes the class: it is no input to it', () => {
    expect(verdict(project({}))).toEqual(['conformant', ['all-match']]);
  });
});

describe('the fields counted for usage', () => {
  const sources = (types: string[], fields: string[]): ConfigSources => ({
    schemes: { 'issue-type-scheme': 'a', 'workflow-scheme': 'b', 'field-scheme': 'c', 'issue-type-screen-scheme': 'd' },
    issueTypes: types.map((name, i) => ({ name, id: `${100 + i}`, workflowId: null, screenSchemeId: null, createScreenId: null, editScreenId: null })),
    fields: fields.map((name, i) => ({ name, fieldId: `customfield_${i}`, contextIds: [] })),
  });
  const config = perfectConfig();
  const scored = scoreConfiguration(config);
  const plan = (c = config, s = scored) =>
    usagePlans(s, c, sources(c.issueTypes.map((t) => t.name), c.fields.map((f) => f.name)), (id) => Number(id.replace('customfield_', '')) + 10000);

  it('are Deliverable ID, Outcome ID, Pod, Risk Tier and the four Core Four seats', () => {
    expect(USAGE_FIELDS.map((f) => f.name)).toEqual(['Deliverable ID', 'Outcome ID', 'Pod', 'Risk Tier', 'Product Manager', 'Tech Lead', 'Risk Lead', 'UX Design Lead']);
  });
  it('count only Epics for Deliverable ID, Tech Deliverable for the Core Four, and the types the field applies to', () => {
    const byField = Object.fromEntries(plan().map((p) => [p.field, p.types]));
    expect(byField['Deliverable ID']).toEqual(['Epic']);
    expect(byField['Product Manager']).toEqual(['Tech Deliverable']);
    expect(byField['Outcome ID']).toEqual(['Story', 'New Feature', 'Task', 'Bug', 'Improvement', 'Spike', 'Production Issue']);
    expect(byField['Pod']).toEqual(['Epic', 'Story', 'New Feature', 'Task', 'Bug', 'Improvement', 'Spike', 'Production Issue']);
    expect(byField['Risk Tier']).toHaveLength(9);
  });
  it('says a Mappable configuration needs no Jira change, not that a map absorbed it (review of 08.6, b2 minor)', () => {
    expect(reasonRows({ class: 'mappable', reasons: ['differences-absorbed'], notes: [] })).toEqual([{ code: 'differences-absorbed', text: 'Every difference is absorbed, and no Jira change is needed.' }]);
  });
  it('count only the issue types the field scheme gives the field (review of 08.6, b3)', () => {
    const c = perfectConfig();
    c.fields.find((f) => f.name === 'Risk Tier')!.schemeTypes = ['Epic'];
    const p = plan(c, scoreConfiguration(c)).find((x) => x.field === 'Risk Tier')!;
    expect(p.types).toEqual(['Epic']);
    expect(p.issueTypeIds).toHaveLength(1);
    // A field the scheme gives to every type is counted on all of them.
    expect(plan().find((x) => x.field === 'Risk Tier')!.types).toHaveLength(9);
  });
  it('count a field that is present under another name, and give its number', () => {
    const c = perfectConfig();
    c.fields.find((f) => f.name === 'Deliverable ID')!.name = 'deliverable-id';
    const p = plan(c, scoreConfiguration(c)).find((x) => x.field === 'Deliverable ID')!;
    expect(p.customId).toBe(10000);
  });
  it('do not measure a field whose issue type is not in the project, even if a context names a similar one', () => {
    const c = perfectConfig();
    c.issueTypes.find((t) => t.name === 'Epic')!.name = 'Epics';
    for (const f of c.fields) for (const x of f.contexts) if (x.issueType === 'Epic') x.issueType = 'Epics';
    c.workflows.find((w) => w.issueType === 'Epic')!.issueType = 'Epics';
    expect(plan(c, scoreConfiguration(c)).find((p) => p.field === 'Deliverable ID')).toBeUndefined();
  });
  it('do not measure a field that is not present, or has no context for the type', () => {
    const missing = perfectConfig();
    missing.fields = missing.fields.filter((f) => f.name !== 'Deliverable ID');
    expect(plan(missing, scoreConfiguration(missing)).map((p) => p.field)).not.toContain('Deliverable ID');
    const noEpic = perfectConfig();
    const f = noEpic.fields.find((x) => x.name === 'Deliverable ID')!;
    f.contexts = f.contexts.filter((x) => x.issueType !== 'Epic');
    expect(plan(noEpic, scoreConfiguration(noEpic)).map((p) => p.field)).not.toContain('Deliverable ID');
  });
});

describe('site warnings (section 5)', () => {
  it('names each template field name that two or more fields share, with how many', () => {
    const w = siteWarnings([{ name: 'Deliverable ID' }, { name: 'Deliverable ID' }, { name: 'Deliverable ID' }, { name: 'Risk Tier' }, { name: 'Pod' }, { name: 'Pod' }, { name: 'Unrelated' }, { name: 'Unrelated' }]);
    expect(w.map((x) => x.code)).toEqual(['duplicate-field-name', 'duplicate-field-name']);
    expect(w[0]!.text).toContain('3 fields are named exactly "Deliverable ID"');
    expect(w[1]!.text).toContain('2 fields are named exactly "Pod"');
  });
  it('says nothing when names differ only in case, or the fields were not read', () => {
    expect(siteWarnings([{ name: 'Deliverable ID' }, { name: 'deliverable id' }])).toEqual([]);
    expect(siteWarnings(null)).toEqual([]);
    expect(siteWarnings([])).toEqual([]);
  });
});
