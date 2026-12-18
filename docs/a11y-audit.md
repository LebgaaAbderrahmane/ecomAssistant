# Accessibility audit

**Date:** 2026-12-18  
**Scope:** dashboard shell, login/auth, orders, settings, inbox, design-system page, shared primitives and overlays.  
**Tools:** live Chromium `axe-core` audit (WCAG rules), `axe-core` Vitest gate (`front/tests/a11y.test.tsx`), keyboard smoke tests (`front/tests/keyboard.test.tsx`), token contrast tests (`front/tests/contrast.test.ts`), and code/manual review.  
**Severity scale:** Critical = blocks assistive tech; Serious = major barrier; Moderate = friction; Minor = polish.

## Result after fixes

Live `axe-core` audit reports **0 violations** on login, overview, orders, settings/agent, inbox and design. The CI gate in `.github/workflows/ci.yml` runs axe on the shell, login, orders, settings and inbox (critical/serious fail the build), plus keyboard smoke tests for login and dashboard → orders → order drawer. Because jsdom has no paint, `color-contrast` is disabled in the Vitest axe run and covered by `front/tests/contrast.test.ts` (all token pairs in light and dark are ≥ 4.5:1) and by the live Chromium audit.

## Findings and fixes

| Screen / area | Finding | Severity | Fix | Owner |
|---|---|---|---|---|
| Shell / AppHeader | `⌘K` shortcut chip used `text-ink-faint` on `bg-surface-sunken`; failed live axe `color-contrast` (serious). | Serious | Changed shortcut chip to `text-ink-muted`; verified in live axe and added colour-pair checks in `contrast.test.ts`. | UI |
| Shell / Sidebar + Settings + Inbox | Multiple `<aside>` complementary landmarks without unique names (`landmark-unique`). | Moderate | Labelled the main sidebar `<aside>`; replaced internal settings/inbox layout panes with neutral containers; inner `<nav>` keeps its label. | UI |
| Shell / Sidebar | Collapsed icons relied on `title` only. | Serious | `IconButton` requires `aria-label`; nav links keep visible labels or titles with accessible names. Verified by axe button-name. | UI |
| Global overlays | Legacy `DisconnectModal` was a clickable `div` overlay with no focus trap, Escape close or focus restore. | Serious | Rebuilt on the shared `Dialog` / `DialogContent` primitive (focus trap, Escape, restore focus) and pointed reconnect at `/dashboard/settings/whatsapp`. | UI |
| Global overlays | Unreferenced legacy `Topbar` had clickable backdrop `div`s without keyboard handlers. | Moderate | Removed the dead component. | UI |
| Auth screens | `AuthShell` lacked a skip link; keyboard users had to traverse the page. | Moderate | Added the localized skip link to `main#auth-content`. | UI |
| Orders | Status filter trigger had `aria-label="Status"` while visible text showed the selected value; failed axe `label-content-name-mismatch` (serious). | Serious | Removed overriding `aria-label`; added an `sr-only` label prefix so the accessible name includes the visible selection. | UI |
| Orders | Table had no caption. | Minor | Added a visually hidden `<caption>` via `TableCaption`. | UI |
| Orders | Desktop rows and mobile cards opened the drawer on click only. | Serious | Rows/cards are focusable (`tabIndex=0`) and activate with Enter/Space; covered by the keyboard smoke test. | UI |
| Settings / Agent, Account, Templates; Notifications | Radix Tabs triggers emitted `aria-controls` for panels that do not exist; live axe `aria-valid-attr-value` (critical). | Critical | Replaced tab-less filter/selector controls with a shared `SegmentedControl` (`role="group"`, `aria-pressed` buttons). Kept Radix Tabs only where `TabsContent` panels exist. | UI |
| Settings / Agent + Account | Duplicate aside landmark (see shell row). | Moderate | Internal settings nav is a labelled `<nav>` inside a neutral container. | UI |
| Tables (Customers, Catalog, Escalations, Wilaya) | Missing captions; clickable `DataTable` rows were mouse-only. | Serious → Minor | `DataTable` accepts a hidden caption prop and supports Enter/Space row activation; Wilaya table gained a hidden caption. `scope="col"` and `aria-sort` already existed on sortable headers. | UI |
| Design page | No `<main>` landmark (`landmark-one-main`, moderate) and regions outside landmarks; table had no caption. | Moderate | Wrapped content in `<main id="main-content">` and added a hidden table caption. | UI |
| Global focus styles | `outline-none` on Radix menu/select items without paired focus-visible rules. | Moderate | Paired with `focus-visible:ring-2 focus-visible:ring-brand-500`. Global `:focus-visible` outline exists in `index.css`. | UI |
| Toasts | Merchant actions needed live announcements. | Serious | Verified Sonner Toaster renders `aria-live="polite"`; danger `Banner` and field errors use `role="alert"`. | UI |
| Motion | `prefers-reduced-motion` could be ignored by animations. | Moderate | Verified global reduced-motion rule in `index.css` reduces animation/transition durations and disables smooth scroll. | UI |
| Skip link / landmarks | Auth and dashboard pages. | Moderate | `AppLayout` and onboarding already have skip links and `<main>`; added skip link to `AuthShell`; labelled sidebar; single main landmark on each product page. | UI |
| Focus visibility / keyboard | Login, navigation and order drawer smoke paths. | Serious | Keyboard smoke tests cover tabbing login, submitting, skip link, dashboard → Orders via sidebar, opening an order row with Enter, closing with Escape (Radix restores focus). | UI |

## Manual / remaining notes

- A screen-reader pass with NVDA/VoiceOver was not run in this environment; the automated axe + keyboard checks cover the structural and keyboard criteria. Recommend a short manual pass before production.
- `color-contrast` in jsdom is disabled in the CI axe test by design; token contrast is enforced in unit tests and was verified live in Chromium during this audit.
- `aria-sort` exists on sortable `DataTable` and Orders headers; non-sortable tables use captions and column scopes.
