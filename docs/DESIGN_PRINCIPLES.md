# Design principles

## Sources
- The "Talent Workbench" visual pack: tokens (`docs/design/tokens.json`, mapped into `apps/web/app/globals.css`), the logo
  mark, the 24 px line icon sprite, illustrations for empty states, and desktop, tablet and phone mockups.
- impeccable (Operate mode): earned familiarity, one type family, restrained colour, every component with hover, focus,
  disabled, loading, empty and error states, skeletons not spinners, themed browser surfaces (selection, caret, focus ring,
  scrollbars, tabular numerals), no decorative motion.
- designwithintent: no dead ends, errors that say what failed and what to do, no fabricated urgency, AI never presented as
  understanding or deciding, factual labels, undo where reversible, announcements without moving focus.
- The dataviz method: chart palette validated for colour-vision deficiency in light and dark, legends and direct values so
  colour is never the only signal, a table view for every chart, no dual axes.

## Product character
Calm, dense, trustworthy. Dark rail on a cool light canvas; indigo for navigation, selection and deliberate actions; mint
for confirmed evidence and health; amber for review; red only for errors and destructive actions. Tables, timelines,
queues and side panels rather than oversized cards.

## Rules in code
- Semantic tokens only in components (`bg-surface`, `text-muted`, `border-line`, `bg-action`, status tones).
- Desktop rail 240 px with labels, icon rail on tablet, five-item bottom navigation on phones, safe-area insets.
- 38 px controls, 52 px table rows, 44 px touch targets on phones.
- Motion 120 ms hover, 180 ms drawers, 260 ms large overlays; reduced motion respected.
- AI content always carries the banner "AI-generated decision support. Review the source evidence and make an independent
  human decision." Use "evidence coverage", never a suitability or match score. Evidence is more prominent than summaries.
- Sentence case, explicit action labels, no hype.

## Intentional differences from the pack
- The product is named Kestrel. The pack's logo mark is used unchanged; the name is set as text in Inter next to it instead
  of the pack's "Talent Workbench" wordmark images.
- Provider marks (Google, Krisp, OpenAI) are shown as neutral icons and text; approved provider assets can replace them later.
- Mockup copy and people are not reused; seed data is generated and synthetic.
- Dark-mode chart colours for mint and amber are stepped to pass the lightness check against the dark surface.
