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

Decision states — only for allow / step-up / restrict / deny communication:

| State | Hex | Record |
| --- | --- | --- |
| Allow (`--decision-allow`) | `#639779` | DR-006 |
| Step-up / review (`--decision-review`) | `#B08B57` | matches DesignSystem.swift |
| Restrict (`--decision-deny`) | `#C67070` | uses the deny tone; the label and the mark distinguish it (`artifacts/signalgrid-web/src/index.css:147-148`, `native/ios/EnterpriseShell/Services/DesignSystem.swift:124`) |
| Deny (`--decision-deny`) | `#C67070` | DR-005 |

WCAG AA is the floor for decision-state colours (DR-005); colour is never the only signal. Check changes
with `pnpm run proof:decision-palette`.

### Light appearance

The tables above are the dark set. The web console is dark only: `index.css` forces it
(`artifacts/signalgrid-web/src/index.css:119-121`, `color-scheme: dark`). The iOS shell follows the device's
Light/Dark setting, and its light values below are the starting tokens for light-ground work (print, email, the
`wordmark.svg#light` variant). Every hex is copied from `native/ios/EnterpriseShell/Services/DesignSystem.swift`
at the line named. Ratios are WCAG 2.x, measured as in [`palette.html`](palette.html), on Background `#F3F1EC` /
Card `#FFFFFF`. This records tokens; it changes none.

| Token (`SG.`) | Light hex | Dark hex | Source | On `#F3F1EC` | On `#FFFFFF` |
| --- | --- | --- | --- | --- | --- |
| `background` | `#F3F1EC` | `#15181B` | DesignSystem.swift:25 | ground | 1.13:1 |
| `card` | `#FFFFFF` | `#1D2226` | DesignSystem.swift:26 | ground | ground |
| `foreground` | `#15181B` | `#F3F1EC` | DesignSystem.swift:27 | 15.79:1 | 17.82:1 |
| `mutedFg` | `#55606B` | `#D8D4CC` | DesignSystem.swift:28 | 5.69:1 | 6.42:1 |
| `border` | `#DDD8D0` | `#2A3136` | DesignSystem.swift:29 | 1.26:1, dividers only | 1.42:1, dividers only |
| `primary` | `#3A6E6A` | `#4F8C87` | DesignSystem.swift:30 | 5.14:1 | 5.80:1 |
| `accent` | `#2F5C58` | `#6FA7A1` | DesignSystem.swift:31 | 6.66:1 | 7.52:1 |
| `allow` | `#3F6B52` | `#639779` | DesignSystem.swift:69 (DR-006) | 5.41:1 | 6.11:1 |
| `review` | `#7A5B2E` | `#B08B57` | DesignSystem.swift:70 | 5.53:1 | 6.24:1 |
| `deny` | `#8A3F3F` | `#C67070` | DesignSystem.swift:71 (DR-005) | 6.50:1 | 7.33:1 |
| `onDeny` | `#FFFFFF` | `#15181B` | DesignSystem.swift:79 | on light deny fill: 7.33:1 | |
| `onAllow` | `#FFFFFF` | `#15181B` | DesignSystem.swift:84 | on light allow fill: 6.11:1 | |

Every light text token clears 4.5:1 on both light grounds. On the light `border` fill (`#DDD8D0`) `primary`
(4.09:1), `allow` (4.31:1) and `review` (4.40:1) are large text or graphics only. The light `wordmark.svg`
variant's mark (grid lines and the three unlit nodes) uses the light `primary` `#3A6E6A`, measured at 5.14:1
on `#F3F1EC` (up from 3.42:1 for the dark teal `#4F8C87` it replaced); the dark variant is unchanged.

## Type

- Sans: Inter. Mono: IBM Plex Mono (`--app-font-sans`, `--app-font-mono`).
- Radius: 0.375 rem base (`--radius`).

## Using the logo

Every rule here is drawn on [`logo-usage.html`](logo-usage.html).

- **Which file.** On a dark ground use `wordmark.svg#dark`; on a light ground use `wordmark.svg#light`. In a square or
  small place use [`icon.svg`](icon.svg). Never use [`wordmark.svg`](wordmark.svg) on its own: without `#dark` or `#light` it shows both
  versions, one above the other.
- **Clear space.** Keep 14.75 units free on every side of the drawing, at the 64-unit height (about 23% of the height).
  The file already has this space on all four sides, so do not crop it.
- **Smallest size.** 128 px wide on screen. Below that use `icon.svg`, which thickens its lines at 32 px and under.
- **Centring.** Centre the drawing, not the file. The file has about 52 units free on the right and 14.75 on the left.
- **Do not** recolour, stretch or rotate the logo, add effects, set the name in another font, or put a version on the
  wrong ground: on `#F3F1EC` the dark version's name disappears and its nodes reach only 2.41:1.
- **Known limits.** The name is live text in Inter, so a device without Inter shows it in a system font. There is no
  one-colour version.

## Assets

- Commit assets with what made them (the SVG/HTML source, or the script and prompt for a generated image).
- Square icon: [`icon.svg`](icon.svg) is the favicon, app-icon and avatar source (the grid-node mark on Warm Charcoal 950).
- Wordmark: [`wordmark.svg`](wordmark.svg) holds the dark-ground and the light-ground version; the rules are in [Using the logo](#using-the-logo).
- Print one-pager: [`one-pager-print.html`](one-pager-print.html) is the light-ground template for a one-page
  A4 or Letter handout (light tokens only, placeholder slots, a cited-sources footer; its contrast pairs are listed at the top).
- Email signature: [`email-signature.html`](email-signature.html) is the light-ground signature block to paste into Gmail (table layout, inline styles, no images, the DR-070 line only, a plain-text variant; its contrast pairs are listed at the top).
- Decision states: [`decision-states.svg`](decision-states.svg) is the reference sheet for the four verdicts (Allow, Step-Up, Restrict, Deny) on the dark and the light card, each with its word label and its own mark (check, up-arrow, half-filled ring, cross), so restrict and deny differ in shape as well as in label (its contrast pairs are listed at the top).
- Pitch deck: [`pitch-deck.html`](../pitch-deck.html) is token-built (scope banner excepted). On page/card: light text 15.79/17.82, muted 5.69/6.42, teal 5.14/5.80; dark text 15.79/14.21, muted 12.06/10.85, teal 6.55/5.90. On page, allow/step-up/deny: light 5.41/5.53/6.50, dark 5.29/5.67/5.05.
- No logos, marks or likenesses of other companies beyond factual integration references.
