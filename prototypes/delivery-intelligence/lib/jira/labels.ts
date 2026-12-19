import type { StatusCategory } from '@/lib/types';

/** Jira's own names for the three status categories. */
export const CATEGORY_LABEL: Record<StatusCategory, string> = {
  'to-do': 'To Do',
  'in-progress': 'In Progress',
  done: 'Done',
};
