import { NOT_RECORDED } from '@/lib/recorded';
import { cx } from './cx';

/** Keep missing values visible and readable without assigning a status colour. */
export function NotRecorded({ className }: { className?: string }) {
  return <span className={cx('inline-block text-sm font-normal text-fg-muted', className)}>{NOT_RECORDED}</span>;
}
