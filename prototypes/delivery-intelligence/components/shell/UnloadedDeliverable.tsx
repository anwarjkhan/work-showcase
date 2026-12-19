'use client';

/**
 * Shown in place of "Deliverable not found" when the deliverable belongs to a
 * function the data source can load but has not (for example after a reload,
 * which returns to the default book). Offers to load it there and then.
 */
import { DatabaseZap } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';
import { Button, EmptyState } from '@/components/ui';
import { buildScopeTree } from '@/lib/config/portfolios';
import { useDemoActions, useDemoStore, usePortfolioData } from '@/lib/store';

export function UnloadedDeliverable({ id, fallback }: { id: string; fallback: ReactNode }) {
  const store = useDemoStore();
  const actions = useDemoActions();
  const data = usePortfolioData();
  const owner = useMemo(() => store.unloadedFunctionOf(id), [store, id, data]); // eslint-disable-line react-hooks/exhaustive-deps -- re-check when the data changes
  const name = useMemo(() => (owner ? buildScopeTree(data.portfolios).find((e) => e.id === owner.functionId)?.name : undefined), [owner, data]);
  if (!owner || !name) return <>{fallback}</>;
  return (
    <div data-testid="unloaded-deliverable" data-function={owner.functionId}>
      <EmptyState
        icon={<DatabaseZap />}
        title={`${owner.ref} is in ${name}, which is not loaded`}
        description={`The data source holds ${name} but adds it only on request. Loading it puts its portfolios in the switcher; Reset demo or a reload unloads them.`}
        action={
          <Button variant="primary" data-testid="unloaded-deliverable-load" onClick={() => actions.loadFunction(owner.functionId)}>
            Load {name}
          </Button>
        }
      />
    </div>
  );
}
