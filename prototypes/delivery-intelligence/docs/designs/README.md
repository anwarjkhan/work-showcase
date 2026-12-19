# Design mockups: new screens

Mockups of the screens added by the [platform extensions plan](../../Delivery%20Intelligence%20%E2%80%94%20Platform%20Extensions%20Plan.md). Each screen comes in two forms:

- `png/`: a render at 1440 px wide, to look at.
- `html/`: the same screen as one static HTML file with inline styles. Open it in a browser, or give it to Claude Code as the reference for layout, spacing and copy.

Every name, figure and email address is sample data.

| Screen | Files | Plan section | Work package |
| --- | --- | --- | --- |
| Home (front door) | `01-home` | 4. Landing front door | WP21 |
| Account menu by role | `02-account-menu` | 3. Settings and 4. Front door | WP18, WP21 |
| Settings: scope | `03-settings-scope` | 3. Settings and administration | WP18 (data access tab: WP19) |
| Rules: change and preview | `04-rules-change` | 2. Rules engine | WP20 |
| Estate discovery | `05-estate-discovery` | 6. Jira estate discovery | WP08 |
| Write-back queue | `06-writeback-queue` | 1. Jira REST integration; Production readiness, write-back safeguards | WP25 |

## Navigation decision

The side nav keeps the delivery screens everyone uses. The new features live under the user name at the top right, in an account menu grouped and filtered by role, the same pattern as `USER_MENU` in pt-scheduler (`src/content/site.ts`, `src/components/site/account-menu.tsx`) and tessa-suomi. Someone with several roles sees every group they hold, and Sign out is always last. The mockups' side nav is simplified: the existing Adoption and This build groups stay.

## Building from these

The mockups use plain hex values so they open anywhere. In the app, use the theme tokens in `app/theme.css` through the Tailwind classes in `app/globals.css`, and the existing components in `components/`, never the hex values:

| Mockup value | Token | Tailwind class |
| --- | --- | --- |
| `#f3f5f9` | `--di-canvas` | `bg-canvas` |
| `#ffffff`, `#f8fafd` | `--di-surface`, `--di-surface-2` | `bg-surface`, `bg-surface-2` |
| `#e0e6ef` | `--di-line` | `border-line` |
| `#0b1a33`, `#46577a` | `--di-fg`, `--di-fg-muted` | `text-fg`, `text-fg-muted` |
| `#1a5cff` | `--di-accent` | `bg-accent`, `text-accent` |
| Red, amber, green, grey chips | `--di-status-*` | `bg-status-*-soft`, `text-status-*-fg`, `border-status-*-line` |
| `#0a1730` side nav | `--di-nav-bg` | as in `components/shell/SideNav.tsx` |

A prompt that works in Claude Code:

> Build the Settings scope tab from `docs/designs/png/03-settings-scope.png`, using `docs/designs/html/03-settings-scope.html` for layout and copy. Use the theme tokens and existing components, not the mockup's hex values. Follow section 3 of the platform extensions plan.

## Updating

The working copies are artboards on a design canvas. After a change there, re-export the screen and replace both files here under the same name.
