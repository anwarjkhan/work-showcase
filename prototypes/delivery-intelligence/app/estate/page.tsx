import { EstateScreen } from '@/components/estate/EstateScreen';
import { routeMetadata } from '@/components/shell/metadata';

export const metadata = routeMetadata('estate');

export default function Page() {
  return <EstateScreen />;
}
