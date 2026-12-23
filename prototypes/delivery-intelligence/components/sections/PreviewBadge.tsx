/** Marks a screen that is visible only because previews are on. Shown in the navigation and in the screen's header. */
export function PreviewBadge({ className }: { className?: string }) {
  return (
    <span data-testid="preview-badge" className={`inline-flex items-center rounded-pill border border-status-amber-line bg-status-amber-soft px-2 py-0.5 text-[10.5px] font-semibold tracking-wide text-status-amber-fg uppercase ${className ?? ''}`}>
      Preview
    </span>
  );
}
