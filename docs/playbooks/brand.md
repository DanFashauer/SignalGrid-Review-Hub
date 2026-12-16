# Brand & creative playbook

Roles: brand-design, accessibility-specialist (see [`docs/agent/org-roster.json`](../agent/org-roster.json)).

## Rules

- Everything visual follows [`docs/brand/BRAND_STYLE.md`](../brand/BRAND_STYLE.md); tokens live in
  `artifacts/signalgrid-web/src/index.css` and `native/ios/EnterpriseShell/Services/DesignSystem.swift`,
  which must never diverge.
- Assets are code: SVG, HTML/CSS or generated images committed with the script or prompt that made them,
  so they can be regenerated.
- Decision-state colours (allow, step-up, deny) are for decision communication only, never decoration.

## Merge gate

The asset renders cleanly in light and dark, passes `pnpm run proof:decision-palette` where colours change,
and matches the brand style guide.

## Lessons

- 2026-08-20 — Colour is never the only signal; pair it with text or an icon. Evidence: DR-005.
