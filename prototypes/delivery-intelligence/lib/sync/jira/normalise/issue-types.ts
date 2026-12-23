const norm = (name: string) => name.trim().toLowerCase();

/** The template's id for an issue type name. Case does not matter, and Jira Cloud also calls a Sub-task "Subtask". */
export function issueTypeIds(names: Readonly<Record<string, string>>): (name: unknown) => string | undefined {
  const ids = new Map(Object.entries(names).map(([id, name]) => [norm(name), id]));
  const subTask = ids.get('sub-task');
  if (subTask && !ids.has('subtask')) ids.set('subtask', subTask);
  return (name) => (typeof name === 'string' ? ids.get(norm(name)) : undefined);
}
