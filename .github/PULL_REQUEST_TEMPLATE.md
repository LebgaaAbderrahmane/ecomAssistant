## Summary

<!-- What changed and why. Link the issue (Closes #123). -->

## Checks

- [ ] `pnpm --filter @ecomassistant/front test` (includes the axe accessibility gate and keyboard smoke)
- [ ] `pnpm --filter @ecomassistant/front build`
- [ ] `pnpm --filter @ecomassistant/back test` when the backend or contracts changed

## Accessibility rules

- [ ] Every icon-only button has an accessible name (`aria-label` or visible text).
- [ ] New dialogs and drawers use the shared `Dialog` / `DrawerContent` primitives (focus trap, Escape, focus restore).
- [ ] No `outline-none` without a `focus-visible` style.
- [ ] Interactive elements are buttons/links, or have role + tabIndex + keyboard handling.
- [ ] New tables include a caption; sortable headers set `aria-sort`.
- [ ] New strings are localized in French, English and Arabic (RTL-safe logical utilities).
