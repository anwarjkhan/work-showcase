'use client';

/**
 * The one way to link to another screen (work packet 32, section 6, point 4). The target section comes from the
 * address. When it is hidden, a link in text becomes plain text (`plain="text"`), and a button, a tile or a menu
 * item is not shown (`plain="hide"`). A link to a deliverable is judged by that deliverable's portfolio.
 * An ESLint rule refuses `next/link`, `router.push` and literal internal addresses anywhere else.
 */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, type ComponentProps, type ReactNode } from 'react';
import { useHrefVisible } from '@/lib/sections/hooks';

type LinkProps = Omit<ComponentProps<typeof Link>, 'href'>;

export interface SectionLinkProps extends LinkProps {
  href: string;
  children: ReactNode;
  /** What a hidden target leaves: its text (a link in a sentence) or nothing (a button, a tile, a menu item). */
  plain?: 'text' | 'hide';
  /** Class for the plain text left behind. */
  plainClassName?: string;
  /** For the Approvals screen: a deliverable's workflow address opens its decision view while a decision waits. */
  allowWorkflowDecision?: boolean;
}

export function SectionLink({ href, children, plain = 'text', plainClassName, allowWorkflowDecision, ...rest }: SectionLinkProps) {
  const visible = useHrefVisible();
  if (!visible(href, { allowWorkflowDecision })) {
    if (plain === 'hide') return null;
    return <span className={plainClassName}>{children}</span>;
  }
  return (
    <Link href={href} {...rest}>
      {children}
    </Link>
  );
}

/** For code that moves to an address (a select, a button): refuses an address whose section is hidden. */
export function useSectionNav(): { push: (href: string) => boolean; visible: (href: string) => boolean } {
  const router = useRouter();
  const visible = useHrefVisible();
  const push = useCallback(
    (href: string) => {
      if (!visible(href)) return false;
      router.push(href);
      return true;
    },
    [router, visible],
  );
  return { push, visible: (href) => visible(href) };
}
