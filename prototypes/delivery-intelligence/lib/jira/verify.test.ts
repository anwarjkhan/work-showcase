import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CUSTOM_FIELDS, FIELD_KIND_SCHEMA, ISSUE_TYPES, LINK_TYPES, WORKFLOWS } from './template';
import { summarize, verifyExports, type JiraExports } from './verify';

const CATEGORY_KEY = { 'to-do': 'new', 'in-progress': 'indeterminate', done: 'done' } as const;

/** Exports shaped like Jira's responses, for a site built exactly to the template. */
function perfectExports() {
  const statusNames = new Map<string, keyof typeof CATEGORY_KEY>();
  for (const wf of WORKFLOWS) for (const st of wf.statuses) statusNames.set(st.name, st.category);
  const statuses = [...statusNames].map(([name, category], i) => ({
    id: String(10000 + i),
    name,
    statusCategory: { key: CATEGORY_KEY[category] },
  }));
  const ref = (name: string) => statuses.find((s) => s.name === name)!.id;
  return {
    issuetypes: ISSUE_TYPES.map((t, i) => ({ id: String(i + 1), name: t.name, hierarchyLevel: t.level, subtask: t.level === -1 })),
    fields: [
      { id: 'summary', name: 'Summary', custom: false, schema: { type: 'string', system: 'summary' } },
      ...CUSTOM_FIELDS.map((f, i) => ({
        id: `customfield_${10400 + i}`,
        name: f.name,
        custom: true,
        schema: { type: 'any', custom: FIELD_KIND_SCHEMA[f.kind][0] },
      })),
    ],
    statuses,
    linktypes: { issueLinkTypes: LINK_TYPES.map((l, i) => ({ id: String(i), name: l.name, inward: l.inward, outward: l.outward })) },
    workflows: {
      statuses: statuses.map((s) => ({ name: s.name, statusReference: s.id })),
      values: WORKFLOWS.map((wf) => ({
        id: { name: wf.name },
        transitions: [
          { name: 'Create', type: 'INITIAL', toStatusReference: ref(wf.statuses[0]!.name), links: [] },
          ...wf.transitions.map((t) => ({
            name: t.name,
            type: 'DIRECTED',
            toStatusReference: ref(t.to),
            links: [{ fromStatusReference: ref(t.from) }],
          })),
        ],
      })),
    },
  };
}

const failsFor = (exports: JiraExports) => verifyExports(exports).filter((r) => r.status === 'fail');

describe('verifyExports', () => {
  it('passes a site built exactly to the template', () => {
    const results = verifyExports(perfectExports());
    expect(results.filter((r) => r.status !== 'pass')).toEqual([]);
    expect(summarize(results).ok).toBe(true);
  });

  it('rejects a short text Document Link and a shortcut to Complete', () => {
    const e = perfectExports();
    const field = e.fields.find((f) => f.name === 'Document Link')!;
    field.schema = { type: 'string', custom: FIELD_KIND_SCHEMA['short-text'][0] };
    const ref = (name: string) => e.statuses.find((s) => s.name === name)!.id;
    const workflow = e.workflows.values.find((w) => w.id.name === 'Work Product')!;
    workflow.transitions.push({
      name: 'Skip',
      type: 'DIRECTED',
      toStatusReference: ref('Complete'),
      links: [{ fromStatusReference: ref('To do') }],
    });
    expect(failsFor(e)).toMatchObject([
      { subject: 'Document Link' },
      { subject: 'Work Product workflow', detail: expect.stringContaining('extra To do → Complete') },
    ]);
  });

  it('verifies a 0.3.0 export through the CLI and identifies the 0.2.0 gaps', () => {
    const folder = mkdtempSync(join(tmpdir(), 'di-verify-'));
    const e = perfectExports();
    function verify() {
      for (const [name, value] of Object.entries(e)) writeFileSync(join(folder, name + '.json'), JSON.stringify(value));
      return spawnSync(process.execPath, ['scripts/jira-template.mjs', 'verify', '--from', folder], { encoding: 'utf8' });
    }
    try {
      const current = verify();
      expect(current.status, current.stderr + current.stdout).toBe(0);
      e.issuetypes = e.issuetypes.filter((t) => t.name !== 'Work Product');
      e.fields = e.fields.filter((f) => !['Work Product Type', 'Document Link'].includes(f.name));
      e.workflows.values = e.workflows.values.filter((w) => w.id.name !== 'Work Product');
      e.statuses = e.statuses.filter((s) => !['Drafted', 'Complete'].includes(s.name));
      e.workflows.statuses = e.workflows.statuses.filter((s) => !['Drafted', 'Complete'].includes(s.name));
      const legacy = verify();
      expect(legacy.status).toBe(1);
      for (const name of ['Work Product', 'Work Product Type', 'Document Link']) expect(legacy.stdout).toContain('FAIL  ' + name + ':');
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }, 15000);

  it('fails a missing field and a duplicate one', () => {
    const e = perfectExports();
    const fields = (e.fields as Array<{ id: string; name: string }>).filter((f) => f.name !== 'Outcome ID');
    fields.push({ ...fields.find((f) => f.name === 'Risk Tier')!, id: 'customfield_99999' });
    const fails = failsFor({ ...e, fields });
    expect(fails.map((f) => f.subject)).toEqual(expect.arrayContaining(['Outcome ID', 'Risk Tier']));
  });

  it('fails a field of the wrong type', () => {
    const e = perfectExports();
    const fields = (e.fields as Array<{ name: string; schema: { custom?: string } }>).map((f) =>
      f.name === 'Weight' ? { ...f, schema: { custom: 'com.atlassian.jira.plugin.system.customfieldtypes:textfield' } } : f,
    );
    expect(failsFor({ ...e, fields }).map((f) => f.subject)).toEqual(['Weight']);
  });

  it('fails an issue type at the wrong level, and says when only a team-managed one exists', () => {
    const e = perfectExports();
    const types = (e.issuetypes as Array<{ name: string; hierarchyLevel: number }>).map((t) =>
      t.name === 'PDLC Review' ? { ...t, hierarchyLevel: -1 } : t,
    );
    const withoutOutcome = types.filter((t) => t.name !== 'Outcome');
    withoutOutcome.push({ name: 'Outcome', hierarchyLevel: 0, scope: { type: 'PROJECT' } } as never);
    const fails = failsFor({ ...e, issuetypes: withoutOutcome });
    expect(fails.find((f) => f.subject === 'PDLC Review')?.detail).toContain('level -1');
    expect(fails.find((f) => f.subject === 'Outcome')?.detail).toContain('team-managed');
  });

  it('fails a status in the wrong category', () => {
    const e = perfectExports();
    const statuses = (e.statuses as Array<{ name: string; statusCategory: { key: string } }>).map((s) =>
      s.name === 'Accepted' ? { ...s, statusCategory: { key: 'indeterminate' } } : s,
    );
    expect(failsFor({ ...e, statuses }).map((f) => f.subject)).toEqual(['Accepted']);
  });

  it('fails a link type whose direction reads the wrong way', () => {
    const e = perfectExports();
    const linktypes = {
      issueLinkTypes: LINK_TYPES.map((l) => (l.name === 'Provides' ? { name: l.name, inward: l.outward, outward: l.inward } : l)),
    };
    expect(failsFor({ ...e, linktypes }).map((f) => f.subject)).toEqual(['Provides']);
  });

  it('fails a PDLC workflow that skips a stage or allows a move from any status', () => {
    const e = perfectExports();
    const pdlc = e.workflows.values.find((w) => (w as { id: { name: string } }).id.name === 'PDLC') as { transitions: unknown[] };
    const ref = (name: string) => (e.statuses as Array<{ id: string; name: string }>).find((s) => s.name === name)!.id;
    pdlc.transitions.push({
      name: 'Skip',
      type: 'DIRECTED',
      toStatusReference: ref('Build, Test & Validate'),
      links: [{ fromStatusReference: ref('Design & Specifications') }],
    });
    pdlc.transitions.push({ name: 'Anywhere', type: 'GLOBAL', toStatusReference: ref('Closed'), links: [] });
    const fail = failsFor(e).find((f) => f.subject === 'PDLC workflow');
    expect(fail?.detail).toContain('extra Design & Specifications → Build, Test & Validate');
    expect(fail?.detail).toContain('global transition "Anywhere"');
  });

  it('fails a workflow missing a designed transition', () => {
    const e = perfectExports();
    const review = e.workflows.values.find((w) => (w as { id: { name: string } }).id.name === 'Review') as {
      transitions: Array<{ name: string }>;
    };
    review.transitions = review.transitions.filter((t) => t.name !== 'Return');
    expect(failsFor(e).find((f) => f.subject === 'Review workflow')?.detail).toContain('missing Pending → Returned');
  });

  it('warns, and still passes, when the workflows export is not supplied', () => {
    const { workflows: _omit, ...rest } = perfectExports();
    const results = verifyExports(rest);
    expect(results.find((r) => r.subject === 'workflows.json')?.status).toBe('warn');
    expect(summarize(results).ok).toBe(true);
  });

  it('fails clearly on a file that is not the expected response', () => {
    const fails = failsFor({ ...perfectExports(), fields: { errorMessages: ['You are not logged in'] } });
    expect(fails.map((f) => f.subject)).toEqual(['fields.json']);
  });
});
