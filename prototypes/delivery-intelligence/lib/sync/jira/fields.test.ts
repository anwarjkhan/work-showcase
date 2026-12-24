import { describe, expect, it } from 'vitest';
import { JIRA_CONFIG } from '@/lib/config/jira';
import { CUSTOM_FIELDS } from '@/lib/jira/template';
import { fields, fieldsSiteB } from './fixtures';
import { resolveFieldMap } from './fields';
import type { JiraFieldDefinition } from './types';

const without = (list: JiraFieldDefinition[], ...names: string[]) => list.filter((f) => !names.includes(f.name));
const field = (id: string, name: string): JiraFieldDefinition => ({ id, name, custom: true });

describe('resolveFieldMap', () => {
  it('resolves every required field on site A, with no missing and no ambiguous names', () => {
    const r = resolveFieldMap(JIRA_CONFIG, fields);
    expect(r.missing).toEqual([]);
    expect(r.ambiguous).toEqual([]);
    for (const key of JIRA_CONFIG.requiredFields) expect(r.map[key], key).toBeTruthy();
    expect(r.map.deliverableId).toBe('customfield_10100');
    expect(r.map['core.product-manager']).toBe('customfield_10108');
    expect(r.map.startDate).toBe('customfield_10015');
    expect(r.map.sprint).toBe('customfield_10020');
  });

  it('does not take the near-miss name Deliverable Id', () => {
    const r = resolveFieldMap(JIRA_CONFIG, fields);
    expect(Object.values(r.map)).not.toContain('customfield_10199');
    const onlyNearMiss = resolveFieldMap(JIRA_CONFIG, without(fields, 'Deliverable ID'));
    expect(onlyNearMiss.missing).toEqual(['Deliverable ID']);
    expect(onlyNearMiss.map.deliverableId).toBeUndefined();
  });

  it('matches names case sensitively', () => {
    const r = resolveFieldMap(JIRA_CONFIG, [...without(fields, 'Risk Tier'), field('customfield_20000', 'risk tier')]);
    expect(r.missing).toEqual(['Risk Tier']);
  });

  it('takes Story point estimate when the site has both names (N07)', () => {
    const r = resolveFieldMap(JIRA_CONFIG, fields);
    expect(r.map.points).toBe('customfield_10201');
  });

  it('takes Story Points when that is the only name (N07)', () => {
    const r = resolveFieldMap(JIRA_CONFIG, fieldsSiteB);
    expect(r.map.points).toBe('customfield_10200');
    expect(r.missing).toEqual([]);
    expect(r.ambiguous).toEqual([]);
  });

  it('reports Story point estimate as missing when the site has neither', () => {
    const r = resolveFieldMap(JIRA_CONFIG, without(fields, 'Story point estimate', 'Story Points'));
    expect(r.missing).toEqual(['Story point estimate']);
    expect(r.map.points).toBeUndefined();
  });

  it('reports a missing required field by name', () => {
    const r = resolveFieldMap(JIRA_CONFIG, without(fields, 'Outcome ID', 'Pod'));
    expect(r.missing.sort()).toEqual(['Outcome ID', 'Pod']);
    expect(r.map.outcomeId).toBeUndefined();
  });

  it('puts two fields with one name in ambiguous with both ids, and leaves them out of the map', () => {
    const r = resolveFieldMap(JIRA_CONFIG, [...fields, field('customfield_30000', 'Risk Tier')]);
    expect(r.ambiguous).toEqual(['Risk Tier: customfield_10103, customfield_30000']);
    expect(r.map.riskTier).toBeUndefined();
    expect(r.missing).toEqual([]);
  });

  it('reports a duplicated story points name instead of falling back', () => {
    const r = resolveFieldMap(JIRA_CONFIG, [...fields, field('customfield_30001', 'Story point estimate')]);
    expect(r.ambiguous).toEqual(['Story point estimate: customfield_10201, customfield_30001']);
    expect(r.map.points).toBeUndefined();
    expect(r.missing).toEqual([]);
  });

  it('reports a duplicated built-in field name', () => {
    const r = resolveFieldMap(JIRA_CONFIG, [...fields, field('customfield_30002', 'Sprint')]);
    expect(r.ambiguous.length).toBe(1);
    expect(r.ambiguous[0]).toContain('Sprint');
  });

  it('does not require built-in fields', () => {
    const r = resolveFieldMap(JIRA_CONFIG, without(fields, 'Start date', 'Sprint'));
    expect(r.missing).toEqual([]);
    expect(r.map.startDate).toBeUndefined();
    expect(r.absent).toEqual(['Start date', 'Sprint']);
  });

  it('has an empty absent list when the site has every built-in field', () => {
    expect(resolveFieldMap(JIRA_CONFIG, fields).absent).toEqual([]);
    expect(resolveFieldMap(JIRA_CONFIG, fieldsSiteB).absent).toEqual([]);
  });

  it('reports every built-in field the site lacks, by name', () => {
    const r = resolveFieldMap(JIRA_CONFIG, without(fields, 'Start date', 'Due date', 'Sprint', 'Assignee'));
    expect(r.absent).toEqual(['Start date', 'Due date', 'Sprint', 'Assignee']);
    expect(r.missing).toEqual([]);
  });

  it('finds Due date and Assignee by their built-in ids when the name differs', () => {
    const renamed = fields.map((f) => (f.id === 'duedate' ? { ...f, name: 'Due Date' } : f.id === 'assignee' ? { ...f, name: 'Owner' } : f));
    const r = resolveFieldMap(JIRA_CONFIG, renamed);
    expect(r.map.dueDate).toBe('duedate');
    expect(r.map.assignee).toBe('assignee');
    expect(r.absent).toEqual([]);
  });

  it('does not fail the run for a duplicate of a field the sync never reads', () => {
    const r = resolveFieldMap(JIRA_CONFIG, [...fields, field('customfield_30003', 'Stage Gate Cleared')]);
    expect(r.ambiguous).toEqual([]);
    expect(r.missing).toEqual([]);
  });

  it('still fails the run for a duplicate of a field the sync reads', () => {
    const r = resolveFieldMap(JIRA_CONFIG, [...fields, field('customfield_30004', 'Deliverable ID')]);
    expect(r.ambiguous).toEqual(['Deliverable ID: customfield_10100, customfield_30004']);
  });
});

describe('JIRA_CONFIG', () => {
  it('takes its field names from the template', () => {
    expect(Object.keys(JIRA_CONFIG.fields).length).toBe(CUSTOM_FIELDS.length);
    for (const f of CUSTOM_FIELDS) expect(JIRA_CONFIG.fields[f.key]).toBe(f.name);
  });

  it('requires every custom field except the automation fields that are not read', () => {
    const notRequired = CUSTOM_FIELDS.filter((f) => !JIRA_CONFIG.requiredFields.includes(f.key)).map((f) => f.key);
    expect(notRequired).toEqual(['stageGate']);
    expect(JIRA_CONFIG.requiredFields).toContain('acceptedBy');
  });

  it('F13 polls every 10 minutes and calls data stale at 15', () => {
    expect(JIRA_CONFIG.pollMinutes).toBe(10);
    expect(JIRA_CONFIG.staleAfterMinutes).toBe(15);
    // A healthy schedule never reaches the stale limit.
    expect(JIRA_CONFIG.pollMinutes).toBeLessThan(JIRA_CONFIG.staleAfterMinutes);
  });

  it('holds the sync settings', () => {
    expect(JIRA_CONFIG.boards).toEqual([]);
    expect(JIRA_CONFIG.overlapMinutes).toBe(5);
    expect(JIRA_CONFIG.themeLevel).toBe('programme');
    expect(JIRA_CONFIG.defaultHubId).toBe('hub-ldn');
    expect(JIRA_CONFIG.pdlcStatuses['Ideation & Requirements']).toBe('ideation-requirements');
    expect(Object.keys(JIRA_CONFIG.pdlcStatuses).length).toBe(5);
    expect(JIRA_CONFIG.pdlcClosedStatus).toBe('Closed');
    expect(JIRA_CONFIG.issueTypes['tech-deliverable']).toBe('Tech Deliverable');
  });

  it('holds nothing site specific', () => {
    expect(JSON.stringify(JIRA_CONFIG)).not.toMatch(/atlassian|https?:|@/i);
  });
});
