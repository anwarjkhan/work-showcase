import { ApprovalsScreen } from '@/components/agents/ApprovalsScreen';
import { routeMetadata } from '@/components/shell/metadata';

export const metadata = routeMetadata('approvals');

export default function Page() {
  return <ApprovalsScreen />;
}
