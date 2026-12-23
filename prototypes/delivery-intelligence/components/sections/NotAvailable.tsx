import Link from 'next/link';

/**
 * What a hidden screen shows at its own address: not a 404 and not a redirect (work packet 32, section 6, point 2).
 * It says only that the screen is not available here; it never says why, and never hints at access control.
 */
export function NotAvailable({ what }: { what?: string }) {
  return (
    <div className="di-card mx-auto mt-10 max-w-xl p-8 text-center" data-testid="not-available">
      <h2 className="font-display text-xl font-semibold text-heading">Not available for this portfolio</h2>
      <p className="mt-2 text-fg-muted">{what ? `${what} is not available here.` : 'This screen is not available here.'}</p>
      <Link href="/" data-testid="not-available-home" className="mt-5 inline-flex rounded-pill bg-accent px-4 py-2 text-sm font-medium text-on-accent hover:bg-accent-strong">
        Back to the portfolio
      </Link>
    </div>
  );
}
