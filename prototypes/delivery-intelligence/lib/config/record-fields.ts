/**
 * Fields the record panel shows for each level, in display order, and which of
 * them an authorised person may edit. `sourceField` is the field in the source
 * system. The Jira ids for custom fields are PLACEHOLDERS: set them to the
 * firm's field ids after import (design section 18).
 */
import type { SourceSystemId } from '@/lib/types';
import { terms } from './terminology';

export type RecordLevel = 'epic' | 'story' | 'sub-task' | 'outcome';

/** How a field is shown and, when editable, which input it uses. */
export type FieldInput =
  | 'text'
  | 'textarea'
  | 'status'
  | 'person'
  | 'assignee'
  | 'outcome'
  | 'sprint'
  | 'number'
  | 'date'
  | 'risk-tier'
  | 'labels'
  | 'reported-status'
  | 'deliverable-id'
  | 'readonly-datetime'
  | 'readonly-key';

export interface RecordField {
  /** Property on the record (WorkItem or Outcome). */
  key: string;
  label: string;
  sourceField: string;
  input: FieldInput;
  editable: boolean;
  /** Shown under a read-only field in edit mode, saying why it cannot change here. */
  lockedReason?: string;
}

const f = (key: string, label: string, sourceField: string, input: FieldInput, editable = true, lockedReason?: string): RecordField => ({ key, label, sourceField, input, editable, lockedReason });

const CREATED = f('created', 'Created', 'created', 'readonly-datetime', false, 'Set by the source system');
const UPDATED = f('updated', 'Last updated', 'updated', 'readonly-datetime', false, 'Set by the source system');

export const RECORD_FIELDS: Record<RecordLevel, readonly RecordField[]> = {
  epic: [
    f('summary', 'Summary', 'summary', 'text'),
    f('status', 'Status', 'status', 'status'),
    f('deliverableId', terms.hierarchy.deliverableIdField, 'customfield_10101', 'deliverable-id'),
    f('ownerId', 'Epic owner', 'customfield_10102', 'person'),
    f('startDate', 'Start date', 'customfield_10015', 'date'),
    f('targetDate', 'Target date', 'customfield_10016', 'date'),
    f('labels', 'Labels', 'labels', 'labels'),
    CREATED,
    UPDATED,
  ],
  story: [
    f('summary', 'Summary', 'summary', 'text'),
    f('status', 'Status', 'status', 'status'),
    f('assigneeId', 'Assignee', 'assignee', 'assignee'),
    f('reviewerId', 'Named reviewer', 'customfield_10103', 'person'),
    f('outcomeId', terms.hierarchy.outcomeIdField, 'customfield_10104', 'outcome'),
    f('sprintId', 'Sprint', 'customfield_10020', 'sprint'),
    f('points', 'Story points', 'customfield_10026', 'number'),
    f('riskTier', 'Risk tier', 'customfield_10105', 'risk-tier'),
    f('due', 'Due date', 'duedate', 'date'),
    f('labels', 'Labels', 'labels', 'labels'),
    f('parentKey', `Parent ${terms.hierarchy.epic}`, 'parent', 'readonly-key', false, 'Move the item in Jira to change its parent'),
    CREATED,
    UPDATED,
  ],
  'sub-task': [
    f('summary', 'Summary', 'summary', 'text'),
    f('status', 'Status', 'status', 'status'),
    f('assigneeId', 'Assignee', 'assignee', 'assignee'),
    f('due', 'Due date', 'duedate', 'date'),
    f('parentKey', 'Parent item', 'parent', 'readonly-key', false, 'Move the sub-task in Jira to change its parent'),
    CREATED,
    UPDATED,
  ],
  outcome: [
    f('title', 'Title', 'outcome.title', 'text'),
    f('description', 'Description', 'outcome.description', 'textarea'),
    f('weight', 'Weight', 'outcome.weight', 'number'),
    f('dueDate', 'Due date', 'outcome.dueDate', 'date'),
    f('reportedStatus', 'Reported status', 'outcome.reportedStatus', 'reported-status'),
    f('acceptanceOwnerId', 'Acceptance owner', 'outcome.acceptanceOwner', 'person', false, 'Always the deliverable’s Product Manager'),
  ],
};

/** The system that holds each level. */
export const RECORD_SOURCE: Record<RecordLevel, SourceSystemId> = {
  epic: 'work-tracker',
  story: 'work-tracker',
  'sub-task': 'work-tracker',
  outcome: 'portfolio-system',
};
