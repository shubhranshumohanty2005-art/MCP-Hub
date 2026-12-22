# MCP Hub Design System

> Dark-first security console with optional light theme. Feels like a precise, professional developer/security engineering tool: no template look, decorative gradients, or filler charts.

## 1. Color Tokens

### Dark Theme (Default — `data-theme="dark"`)
| Token | Hex | CSS Variable | Usage |
|---|---|---|---|
| Background | `#0A0C10` | `--bg-canvas` | App background, viewport canvas |
| Surface | `#11151C` | `--bg-surface` | Sidebar, top bar, cards, tables, panels |
| Raised | `#171C26` | `--bg-raised` | Hover states, modals, drawers, popovers, inputs, active rows |
| Border | `#252C39` | `--border-default` | 1px hairlines, table dividers, card outlines |
| Border Strong | `#343D4F` | `--border-strong` | Focus rings (paired with accent), active inputs |
| Text | `#E6EAF2` | `--text-primary` | Primary headings, labels, data values |
| Muted | `#8A94A7` | `--text-muted` | Secondary metadata, timestamps, placeholders, inactive icons |
| Accent | `#6D8CFF` | `--color-accent` | Primary actions, active nav indicator, links, keyboard focus |

### Semantic Risk & Status Colors
| Token | Hex | CSS Variable | Icon (Lucide) | Label |
|---|---|---|---|---|
| Safe | `#34D399` | `--risk-safe` | `ShieldCheck` | `SAFE` |
| Low | `#60A5FA` | `--risk-low` | `Info` | `LOW` |
| Medium | `#FBBF24` | `--risk-medium` | `AlertTriangle` | `MEDIUM` |
| High | `#FB7A3C` | `--risk-high` | `ShieldAlert` | `HIGH` |
| Critical | `#F43F5E` | `--risk-critical` | `ShieldX` | `CRITICAL` |

> **Accessibility invariant:** Risk and decision states **never rely on color alone**. Every badge, chip, graph edge, and table cell must always display **color + icon + text label**.

### Optional Light Theme (`data-theme="light"`)
Preserves identical semantic meaning and WCAG AA (>= 4.5:1 text contrast):
| Token | Hex | CSS Variable |
|---|---|---|
| Background | `#F6F8FB` | `--bg-canvas` |
| Surface | `#FFFFFF` | `--bg-surface` |
| Raised | `#EEF2F7` | `--bg-raised` |
| Border | `#D5DCE6` | `--border-default` |
| Border Strong | `#B5C0D1` | `--border-strong` |
| Text | `#111827` | `--text-primary` |
| Muted | `#4B5563` | `--text-muted` |
| Accent | `#3B5BDB` | `--color-accent` |
| Safe | `#047857` | `--risk-safe` |
| Low | `#1D4ED8` | `--risk-low` |
| Medium | `#B45309` | `--risk-medium` |
| High | `#C2410C` | `--risk-high` |
| Critical | `#BE123C` | `--risk-critical` |

## 2. Typography
- **UI Sans:** `Inter`, system-ui, -apple-system, sans-serif
- **Monospace:** `JetBrains Mono`, ui-monospace, SFMono-Regular, Menlo, monospace — used for code, tool schemas, JSON arguments, SHA-256 hashes, trace IDs, API key prefixes, and hidden-character inspection.
- **Numeric alignment:** Apply `font-variant-numeric: tabular-nums` on all KPIs, timestamps, risk scores, latencies, and table numeric columns.
- **Type Scale:**
  - Page Title: `20px / 28px`, weight `600`, tracking `-0.015em`
  - Section Title: `14px / 20px`, weight `600`
  - Body / Table Cell: `13px / 18px`, weight `400`
  - Label / Badge / Header: `11px / 16px`, weight `500`–`600`
  - Code / Hash / Schema: `12px / 18px`, `JetBrains Mono`

## 3. Spacing, Radius, Borders & Elevation
- **Spacing scale:** Strict `4px` base unit (`4, 8, 12, 16, 20, 24, 32, 40, 48px`).
- **Border radius:** `8px` default for cards, inputs, modals, buttons; `6px` for badges/chips; `4px` for inline code and hidden-char pills; `9999px` only for live connection status dot and avatars.
- **Borders:** `1px solid var(--border-default)` everywhere. No thick borders except `2px` active nav bar or focus indicator.
- **Elevation:** Minimal shadow only on floating overlays (command palette, dropdown menus, drawers, modals): `0 8px 24px rgba(0, 0, 0, 0.35)`. Flat cards rely on surface contrast + `1px` border.
- **No decorative gradients, neon glows, or glassmorphism blur bloat.**

## 4. Domain Components
- **RiskBadge:** Color tint (10–14% alpha background) + 1px matching border (30% alpha) + Lucide icon + uppercase label + optional numeric score (`CRITICAL · 92`).
- **DecisionBadge:** `ALLOW` (Safe + `CheckCircle2`), `NEEDS_APPROVAL` (Medium + `Clock`), `BLOCK` (Critical + `Ban`).
- **CapabilityChip:** `read`, `write`, `network`, `destructive` with distinct icon (`Eye`, `Pencil`, `Globe`, `Trash2`). `destructive` and `network` visually emphasize caution.
- **HiddenCharRenderer:** Renders untrusted strings strictly as text nodes while highlighting invisible Unicode (`ZWSP`, `ZWJ`, `ZWNJ`, `BOM`), bidirectional override controls (`RLO`, `LRO`, `PDF`, `RLI`, `LRI`), control characters, and flagged homoglyphs as inline pill tokens (`[U+202E RLO]`). Never uses `dangerouslySetInnerHTML`.
- **HashChip:** Truncated SHA-256 (`sha256:9f2a…c81b`) in `JetBrains Mono` with one-click copy and mismatch diff indicator.
- **State Panels:** Every view implements Loading (structural skeletons matching layout), Empty (actionable explanation), Error (retry + requestId), and Permission Denied (required role shown).

## 5. Layout & Navigation
- **Shell:** Collapsible left sidebar (`240px` expanded, `56px` collapsed, drawer on `< 768px`), top bar (`52px`) containing global search trigger (`Ctrl+K`), live WebSocket connection indicator, pending approvals bell with badge count, theme toggle, and user menu.
- **Responsive:** Usable from `360px` mobile width up to ultrawide consoles; dense tables scroll horizontally inside bordered containers without overflowing the viewport.
- **Keyboard Support:**
  - `Ctrl+K` / `Cmd+K`: Command palette (search servers, jump to pages, toggle theme)
  - `Esc`: Close modals, drawers, palette
  - Visible focus ring: `2px solid var(--color-accent)` with `2px` offset on all interactive elements
  - Proper roving tabindex in menus, tabs, and 6-digit OTP input (paste supported)
- **Motion:** Transitions `120–180ms` ease-out only for drawer/sidebar/hover feedback. Respect `@media (prefers-reduced-motion: reduce)` by disabling non-essential transitions and animations.
- **WCAG AA:** Contrast >= 4.5:1 for normal text and >= 3:1 for large text, icons, and borders. Semantic landmarks (`<header>`, `<nav>`, `<main>`), ARIA labels on icon buttons, `aria-live="polite"` for scan progress and approval notifications.

## 6. Charting & Graph Rules
- **Recharts:** Muted gridlines (`--border-default`), monospace axis ticks, no pie-chart clutter, interactive tooltips using `--bg-raised` + `--border-default`. All summary KPIs and chart segments click through to filtered views.
- **React Flow (Permission Graph):** Hierarchical left-to-right layout (`Agent → Server → Tool`). Edge color + stroke style + icon label reflect policy decision (`allow` solid Safe, `needs_approval` dashed Medium, `block` solid Critical). Clicking any node or edge opens the detail drawer.
