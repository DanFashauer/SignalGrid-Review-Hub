# SignalGrid brand style guide

The one page every agent reads before changing anything a person will see. It collects rules that are
already ratified elsewhere; when this page and its source disagree, the source wins and this page is fixed.

## Voice

- Describe SignalGrid by what it does. There is no ratified category name (DR-019, DR-020); never coin one.
- The product sentence is quoted from [`docs/PURPOSE.md`](../PURPOSE.md) § 2, never paraphrased.
- One-line description (DR-070): "The right access for every worker on every shared device, decided at the
  moment of use, with a record you can replay."
- Cold-reader descriptor: "an access-decision service".
- Claims stay inside the `launch` class of `scripts/launch-profile.mjs`; deferred capabilities are not
  mentioned in outward copy (see [`docs/POSITIONING.md`](../POSITIONING.md)).
- Plain, specific, measured. Prefer a number the repository proved over an adjective.
- Words to use, words to avoid and before/after examples: [`VOICE.md`](VOICE.md).

## Palette

Source of truth: `artifacts/signalgrid-web/src/index.css` and
`native/ios/EnterpriseShell/Services/DesignSystem.swift` (must never diverge).

| Token | Hex | Use |
| --- | --- | --- |
| Warm Charcoal 950 (`--background`) | `#15181B` | Page background |
| Warm Charcoal 900 (`--card`) | `#1D2226` | Cards, panels |
| Border Neutral (`--border`, `--muted`) | `#2A3136` | Borders, muted fills |
| Off-White 100 (`--foreground`) | `#F3F1EC` | Primary text |
| Off-White 300 (`--muted-foreground`) | `#D8D4CC` | Secondary text |
| Muted Teal 500 (`--primary`) | `#4F8C87` | Primary actions, brand accent |
| Muted Teal 400 (`--accent`) | `#6FA7A1` | Highlights |

Decision states — only for allow / step-up / deny communication:

| State | Hex | Record |
| --- | --- | --- |
| Allow (`--decision-allow`) | `#639779` | DR-006 |
| Step-up / review (`--decision-review`) | `#B08B57` | matches DesignSystem.swift |
| Deny (`--decision-deny`) | `#C67070` | DR-005 |

WCAG AA is the floor for decision-state colours (DR-005); colour is never the only signal. Check changes
with `pnpm run proof:decision-palette`.

## Type

- Sans: Inter. Mono: IBM Plex Mono (`--app-font-sans`, `--app-font-mono`).
- Radius: 0.375 rem base (`--radius`).

## Assets

- Commit assets with what made them (the SVG/HTML source, or the script and prompt for a generated image).
- Square icon: [`icon.svg`](icon.svg) is the favicon, app-icon and avatar source (the grid-node mark on Warm Charcoal 950).
- No logos, marks or likenesses of other companies beyond factual integration references.
