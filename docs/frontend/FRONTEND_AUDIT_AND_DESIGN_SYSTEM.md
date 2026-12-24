# Frontend audit and design system

**Status: CONFIRMED for the current frontend implementation**  
**Scope:** Next.js App Router UI, shared navigation, theme controls, match discovery, match detail, account and admin views.

## Current route map

| Route | Purpose | Main data / interaction |
| --- | --- | --- |
| `/` | Match centre overview | Uses the canonical match list and links to filtered discovery |
| `/matches` | Match directory | Status and format filters, refresh, match cards |
| `/matches/[id]` | Match detail | Score, timeline, scorecard, commentary, analysis and Ask tabs |
| `/chat` | Match community | Match picker with Predictions, Leaderboard and Chat tabs |
| `/account` | Session and account points | Current session and points ledger; sign-in/out entry points |
| `/login`, `/signup` | Authentication | Existing auth API contracts |
| `/admin` | Admin match operations | Admin-only controls, server authorization remains authoritative |
| `/admin/ai-lab` | AI configuration and diagnostics | Existing admin APIs and controls |

The UI consumes the existing API contracts. It does not calculate authoritative scores, grant roles or add server endpoints as a presentation shortcut. The account route and match directory are frontend routes; the account data uses the existing auth and points endpoints.

## Audit findings and applied direction

- The three-choice theme control made a simple preference look like a settings panel. It is now one labelled Light/Dark switch with an animated thumb and persisted explicit choice.
- Status filters and the mobile primary navigation now have a single sliding active indicator. The mobile destinations are Home, Matches and Account; match status belongs in the match directory.
- Refresh uses the shared oval button treatment and keeps a visible label.
- Inter is used for body/UI text, with Noto Sans Devanagari and platform fallbacks. Bebas Neue remains reserved for the compact cricket wordmark. Larger base/control text and tighter section spacing improve scanability.
- Match list filters persist in the URL, so refresh and browser back/forward restore the selected view. Empty, loading, error and retry states remain distinct.
- Shared session loading avoids each navigation/account surface independently requesting the current user.
- Focus-visible styling, 44px minimum control targets and reduced-motion handling cover the primary interactions.

## Design tokens

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| Primary | `#DC2626` | `#DC2626` | Main action and active state |
| Background | `#F8FAFC` | `#0B1120` | App canvas |
| Surface | `#FFFFFF` | `#111827` | Cards and controls |
| Raised surface | `#F1F5F9` | `#1E293B` | Filter rails and hover surfaces |
| Main text | `#0F172A` | `#F8FAFC` | Headings and body copy |
| Secondary text | `#334155` | `#CBD5E1` | Supporting content |
| Muted text | `#475569` | `#94A3B8` | Metadata and secondary labels |
| Live | `#B91C1C` ink | `#FCA5A5` ink on `#450A0A` | Live badges and status |
| Success | `#15803D` | `#4ADE80` | Completed/success status |
| Warning | `#B45309` | `#FCD34D` | Caution status |
| Border | `#E2E8F0` | `#1E293B` | Card separation |
| Strong border | `#64748B` | `#64748B` | Input and toggle outlines |

Corner radii range from 6px for compact tags to 20px for large panels. Motion uses short 140–180ms transitions; sliding selection uses a smoother eased transform. `prefers-reduced-motion` disables nonessential movement. Scoreboard surfaces remain deliberately dark in both themes to retain the broadcast hierarchy.

## Typography and sizing

- **UI/body:** Inter, 400–700; Noto Sans Devanagari and system fallbacks.
- **Brand wordmark:** Bebas Neue, 400; do not use for paragraphs, controls or score labels.
- **Body and controls:** 16px baseline; compact metadata 12–14px only where secondary.
- **Section titles:** 20px, rising to 24px at wider breakpoints; page titles use a larger responsive scale.
- **Cricket figures:** Inter tabular lining numerals to keep scores aligned.
- **Touch controls:** At least 44px high; mobile bottom navigation reserves safe-area space.

## Component and interaction rules

- Theme switch: two-state switch with `aria-label` and `aria-checked`; one animated thumb, no system/default third choice in the visible UI.
- Match status rail: All, Live, Upcoming and Results; one sliding selection surface, count labels, URL-backed state.
- Match detail tabs: Live, Scorecard, AI Analyst and Ask Match.
- `/chat` tabs: Predictions, Leaderboard and Chat for the selected match.
- Mobile navigation: Home, Matches and Account; one sliding selection surface and accessible route links.
- Refresh: oval button placed to the right of the theme switch in the global header on `/matches`; its icon stays visible on narrow screens and its label appears when space allows. The button has a disabled/pending state while the match request is active.
- Selects and dropdowns: native keyboard behavior, explicit label, visible focus ring and semantic option values.
- Match cards: status, format, teams, score/overs and route action retain clear grouping; score remains the strongest numeric element.
- Ball-by-ball: keep the newest/current over visible and continuous; put earlier overs in keyboard-accessible disclosure rows.
- Match section tabs use the shared oval sliding selector; the Ask Match selector and user message use an orange outline with a surface fill.
- Completed match cards: label the action “View scorecard” and open that match’s own detail route with its scorecard selected.
- Loading, empty and error states: use the shared state components and preserve retry affordances where a request can be repeated.

## Responsive layout

- Mobile: compact header, full-width match content, bottom primary navigation and safe-area padding. Filters wrap or horizontally fit without clipping.
- Tablet: preserve the same content order while allowing two-column card groupings where space permits.
- Desktop: centered content with a bounded reading width and top navigation; match detail may use a main score/timeline column with supporting panels.
- At all widths: controls remain reachable, text does not depend on hover, and horizontal overflow is avoided.

## Contrast review

Token checks use WCAG relative luminance. Representative normal-text pairs exceed 4.5:1: light main text on canvas (about 17:1), light secondary text on white (about 10:1), light muted text on white (about 9.9:1), dark main text on canvas (about 18:1), dark secondary text on surface (about 12:1), and dark muted text on surface (about 6.9:1). The live badge uses a dedicated dark red/light ink pairing in dark mode. Thin decorative borders are not treated as text; keyboard focus has a separate high-contrast ring.

## Ownership and constraints

The authoritative API, database, realtime and security specifications remain the source of truth. Frontend changes must preserve their error states, match lifecycle and role checks. Routes and payloads not documented by those specs must not be invented here. Update this document when a confirmed UI system decision changes; do not create a second overlapping token specification.
