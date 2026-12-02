---
name: FlatMate website
description: The flat drawn as a metro network. Every flatmate is a line, every shared cost a stop.
colors:
  ground: "#ffffff"
  ground-2: "#f2f5f9"
  ink: "#0b2540"
  ink-2: "#3c526c"
  rule: "#d5dee8"
  blue: "#0a78ff"
  green: "#0bba80"
  purple: "#9142e8"
  amber: "#f2a900"
  blue-ink: "#0a5fd1"
  green-ink: "#06784f"
  purple-ink: "#7330c9"
  amber-ink: "#855800"
  on-line: "#ffffff"
  disputed-ink: "#c2410c"
  sign-navy: "#0b2540"
  ground-night: "#0a1728"
  ground-2-night: "#10233a"
  ink-night: "#eaf1f8"
  ink-2-night: "#adbdd0"
  rule-night: "#22395a"
  blue-night: "#3d95ff"
  green-night: "#2fd39a"
  purple-night: "#ae78f2"
  amber-night: "#f5b82e"
  blue-ink-night: "#6fb0ff"
  green-ink-night: "#4fdca9"
  purple-ink-night: "#c39bf6"
  amber-ink-night: "#f7c55a"
  on-line-night: "#06101d"
  disputed-ink-night: "#fb923c"
  sign-navy-night: "#13304f"
typography:
  display:
    fontFamily: "Overpass, system-ui, sans-serif"
    fontSize: "clamp(2.25rem, 4.4vw, 4rem)"
    fontWeight: 800
    lineHeight: 1.04
    letterSpacing: "-0.03em"
  headline:
    fontFamily: "Overpass, system-ui, sans-serif"
    fontSize: "clamp(2rem, 4vw, 3.25rem)"
    fontWeight: 800
    lineHeight: 1.08
    letterSpacing: "-0.025em"
  page-title:
    fontFamily: "Overpass, system-ui, sans-serif"
    fontSize: "clamp(2.5rem, 5vw, 4rem)"
    fontWeight: 800
    lineHeight: 1.08
    letterSpacing: "-0.03em"
  title:
    fontFamily: "Overpass, system-ui, sans-serif"
    fontSize: "clamp(1.5rem, 2.4vw, 1.875rem)"
    fontWeight: 800
    lineHeight: 1.08
    letterSpacing: "-0.02em"
  stop-name:
    fontFamily: "Overpass, system-ui, sans-serif"
    fontSize: "1.1875rem"
    fontWeight: 800
    lineHeight: 1.08
    letterSpacing: "-0.01em"
  lead:
    fontFamily: "Overpass, system-ui, sans-serif"
    fontSize: "clamp(1.125rem, 1.6vw, 1.3125rem)"
    fontWeight: 400
    lineHeight: 1.55
  body:
    fontFamily: "Overpass, system-ui, sans-serif"
    fontSize: "1.0625rem"
    fontWeight: 400
    lineHeight: 1.6
  label:
    fontFamily: "Overpass, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 700
    lineHeight: 1.6
  figure:
    fontFamily: "Overpass, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 800
    fontFeature: "'tnum' 1"
rounded:
  focus: "6px"
  card: "14px"
  frame: "20px"
  board: "32px"
  board-phone: "24px"
  pill: "999px"
spacing:
  u: "8px"
  line: "10px"
  gutter: "clamp(20px, 5vw, 56px)"
  measure: "68ch"
  max: "1200px"
components:
  line-name-board:
    backgroundColor: "{colors.sign-navy}"
    textColor: "{colors.ground}"
    typography: "{typography.display}"
    rounded: "{rounded.board}"
    padding: "24px 36px 26px"
  store-sign-soon:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.card}"
    padding: "10px 20px 12px"
    width: "200px"
  store-sign-live:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.ground}"
    rounded: "{rounded.card}"
    padding: "10px 20px 12px"
    width: "200px"
  get-app-pill:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.ground}"
    rounded: "{rounded.pill}"
    padding: "9px 16px"
  nav-link:
    textColor: "{colors.ink-2}"
    rounded: "{rounded.pill}"
    padding: "8px 12px"
  nav-link-hover:
    backgroundColor: "{colors.ground-2}"
    textColor: "{colors.ink}"
  line-toggle:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "0 16px 0 10px"
    height: "44px"
  step-button:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "0 18px 0 6px"
    height: "48px"
  step-button-active:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.ground}"
  button-outline:
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "0 24px"
    height: "52px"
  line-name-panel:
    backgroundColor: "{colors.purple-ink}"
    textColor: "{colors.on-line}"
    rounded: "{rounded.pill}"
    padding: "6px 16px 4px"
  chip-provisional:
    textColor: "{colors.amber-ink}"
    rounded: "{rounded.pill}"
    padding: "2px 12px 0"
  chip-disputed:
    textColor: "{colors.disputed-ink}"
    rounded: "{rounded.pill}"
    padding: "2px 12px 0"
  chip-final:
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "2px 12px 0"
  readout:
    backgroundColor: "{colors.ground-2}"
    textColor: "{colors.ink}"
    rounded: "{rounded.card}"
    padding: "16px 20px"
---

# Design System: FlatMate website

This documents the public website in `web/`. The mobile app in `app/` follows HeroUI Native's theme and shares only the logo and the three line colours with this world.

## Overview

**Creative North Star: "The Flat Network Map"**

The site draws a shared flat as a schematic metro map. Each flatmate is a line in one of the logo's three colours, each shared cost is a stop that the lines sharing it pass through, and settling up is the network getting simpler. White ground, navy ink, thick line work running only flat, vertical or at 45 degrees, station dots, terminus bars and painted navy signs. Dark mode is the same map at night: deep navy ground, lines lifted in lightness, signs still navy.

Density is calm and wayfinding-like. Large headings in a road-signage face, generous vertical rhythm on one 8px baseline unit, and figures set in tabular numerals like a timetable. The map is the proof: the system shows the product's mechanism (accepted by default, the objection window, traceable balances) as drawing, never as adjectives. It refuses the category default of a split hero with a phone mockup over a row of feature cards.

Amber is the only colour outside the three lines and navy. It belongs to the objection window: "provisional", nothing else.

**Key Characteristics:**
- One baseline unit (8px) sets every gap, padding and label offset.
- Three line colours from the logo (blue, green, purple), one amber for provisional, navy for ink and signs.
- Schematic geometry: lines at 0, 45 and 90 degrees with round caps; stops, stations and terminus bars.
- A route spine runs down the left of every long page; each section heading is a station on it.
- Overpass throughout, heavy (800) for anything that is a sign or a name.
- Flat surfaces; depth comes from navy panels and borders, with one soft shadow for raised signs.
- Every motion is optional: the map is complete under reduced motion.

## Colors

Navy and white carry the page; three saturated line colours carry meaning by person or group; amber marks the one temporary state.

### Primary
- **Network Navy** (ink, `#0b2540`; night `#eaf1f8`): all text, station rings, the route spine, terminus bars, the filled step button, the get-app pill. In dark mode ink inverts to pale so stations and spine stay the strongest marks on the map.
- **Sign Navy** (sign-navy, `#0b2540`; night `#13304f`): painted panels that stay navy in both themes: the hero line-name board (night `#17385e`), the "never touches the money" sign section, and the footer (night `#06101d`). Also the manifest theme colour.

### Secondary
- **Line Blue** (blue, `#0a78ff`; night `#3d95ff`): the first flatmate's line, the first feature line, the focus ring, the text caret, the active nav underline.
- **Line Green** (green, `#0bba80`; night `#2fd39a`): the second line, and the check marks on the navy sign.
- **Line Purple** (purple, `#9142e8`; night `#ae78f2`): the third line.
- **Line inks** (blue-ink `#0a5fd1`, green-ink `#06784f`, purple-ink `#7330c9`; night `#6fb0ff`, `#4fdca9`, `#c39bf6`): the line colours darkened (or lifted at night) to hold 4.5:1 as text. Links in reading pages and text links use blue-ink.

### Tertiary
- **Provisional Amber** (amber, `#f2a900`; night `#f5b82e`): the objection-window progress ring on a stop, the provisional key underline, the provisional chip tint, text selection. **amber-ink** (`#855800`; night `#f7c55a`) is its text form: "3 days left to object", the provisional chip label.
- **Disputed Orange** (disputed-ink, `#c2410c`; night `#fb923c`): only the Disputed status chip, on a 12% tint of `#ea580c`.

### Neutral
- **Ground** (ground, `#ffffff`; night `#0a1728`): the page, station fills, button fills.
- **Platform Grey** (ground-2, `#f2f5f9`; night `#10233a`): quiet panels: the map readout, the phone table of contents, nav hover.
- **Slate Ink** (ink-2, `#3c526c`; night `#adbdd0`): secondary text, leads, descriptions under stops, table headings.
- **Rule** (rule, `#d5dee8`; night `#22395a`): hairlines, outline borders, the "coming soon" sign border, the table-of-contents track, unfilled window rings.
- **On Line** (on-line, `#ffffff`; night `#06101d`): text set on a line fill. A panel that carries text fills with the line's -ink shade, so the pair holds 4.5:1 in both themes (5.5:1 to 11:1).

### Named Rules
**The Three Lines Rule.** Blue, green and purple are people or groups of things, never decoration. The logo's three flatmates are the source, and the order is always blue, green, purple (the footer terminus bar, the hero track). People are only ever these three; a group of features may also run on the amber line (the objection window) or a navy ink line, as on Features.

**The Amber Means Provisional Rule.** Amber appears only where the objection window is the subject: a provisional stop's ring, the provisional chip and key, the Provisional stop of the journey line, the Objections and disputes line (and as selection). It is never a highlight, a warning or a call to action.

**The Painted Sign Rule.** A navy sign stays navy in both themes. Inside it the section re-maps its own `--ink`, `--ink-2`, `--ground` and `--rule` rather than introducing new colours, so stations and text keep working on the panel.

## Typography

**Display Font:** Overpass (with system-ui, sans-serif), loaded through `next/font` at 400, 600, 700 and 800.

**Character:** A road-signage face, made for reading at a glance, which is what a line map asks for. One family does everything; hierarchy comes from weight and size, with 800 for anything that names a place, a person or a line.

### Hierarchy
- **Display** (800, `clamp(2.25rem, 4.4vw, 4rem)`, 1.04, -0.03em): the hero headline only, set inside the line-name board, max 17ch.
- **Page title** (800, `clamp(2.5rem, 5vw, 4rem)`, -0.03em): reading-page titles, max 18ch. Features uses a larger `clamp(2.75rem, 6vw, 4.75rem)`; the 404 uses `clamp(2.25rem, 5vw, 3.75rem)`.
- **Headline** (800, `clamp(2rem, 4vw, 3.25rem)`, 1.08, -0.025em): route-section headings, the stations on the spine, max 20ch, balanced wrapping.
- **Title** (800, `clamp(1.5rem, 2.4vw, 1.875rem)`, -0.02em): section headings on reading pages.
- **Stop name** (800, 1.1875rem to 1.375rem, -0.01em): names of stops on a line (journey stops at 1.375rem, feature stops and reading-page h3 at 1.1875rem). In the SVG map, stop names are 16px 800 and line names 17px 800.
- **Lead** (400, `clamp(1.125rem, 1.6vw, 1.3125rem)`, 1.55, slate ink, max 52ch): the paragraph under a big heading.
- **Body** (400, 1.0625rem, 1.6): running text, at most 68ch (the measure). Pretty wrapping on paragraphs.
- **Label** (600 to 700, 0.8125rem to 0.9375rem): map title, "Last updated", table-of-contents entries, the "Coming soon to" line on store signs (0.8125rem, 700, +0.02em). Footer column headings are the one uppercase use (0.8125rem, 700, +0.06em).

### Named Rules
**The Timetable Figures Rule.** Body text uses proportional figures (`tnum` off); every amount, count or date in a table, readout or map label switches to tabular numerals (the `num` utility, or `font-variant-numeric: tabular-nums` in the SVG), so columns of money line up like departure times.

**The Heavy Names Rule.** Names of things on the map (people, stops, lines, stores, sections) are 800. Explanations are 400 to 600 in slate ink. If it would be painted on a sign, it is heavy.

## Layout

Everything is measured in the baseline unit `u` (8px), written as `calc(var(--u) * n)`; half and quarter steps (0.75u, 1.25u, 1.5u) are used for tight label offsets. Content sits in a centred wrap of max 1200px plus a fluid gutter (`clamp(20px, 5vw, 56px)`) each side. Running text stops at 68ch.

**The route spine.** Long pages (home, features) are a sequence of route sections. A 6px navy line runs down the left gutter through every section, aligned to the wrap edge, and section content is indented 8u to its right (5u on phones). Each heading carries a station on the spine. Sections are spaced 12u above and 4u below (9u and 3u on phones). The last section ends the spine: the line stops 14u in and a terminus bar crosses it.

**The hero.** The headline board sits top left. Below it the lead rides a three-colour track that ends at a terminus bar, and the store signs wait at that terminus. The network map follows in a bordered frame. Under 1080px the track drops and lead and signs stack; on phones the order becomes board, signs, map, lead.

**The reading page.** Support, Privacy, Terms and Delete account share one layout: a title block (title, lead, "Last updated") closed by a hairline, then a two-column grid of a 15rem contents column and the article (8u gap). The contents is a station list: section names as stations down a thin rule-coloured line, sticky 12u from the top. Under 900px it collapses into a Platform Grey panel above the article. Article sections are spaced 7u apart; tables run full width with hairline rows.

**Feature lines.** On Features each group is one continuous line with its stops in a row and labels alternating above and below, so each label can span two columns. Under 900px the line runs down the page with labels to its right.

Breakpoints observed: 640px (phone), 760px (map switches to strip, comparison stacks), 860px (two-column splits and the journey stack), 900px (reading-page contents, feature lines), 1080px (hero route).

## Elevation & Depth

Flat by default. Depth is carried by navy panels against white (or deeper navy at night), by 1px and 2px borders in the rule colour, and by the sticky header's 92% ground with a 12px backdrop blur and a hairline. There is one shadow.

### Shadow Vocabulary
- **Sign lift** (`box-shadow: 0 1px 2px rgb(11 37 64 / 0.06), 0 8px 24px rgb(11 37 64 / 0.08)`; night `0 1px 2px rgb(0 0 0 / 0.3), 0 10px 30px rgb(0 0 0 / 0.35)`): the hero line-name board and a live (linked) store sign. Nothing else is raised.

### Named Rules
**The Painted, Not Floating Rule.** Panels read as painted enamel or printed paper. Only a sign you can act on, or the headline board, gets the sign lift; cards and frames use a border instead.

## Shapes

The form language is the transit diagram's.

- **Lines** are thick strokes with round caps and joins: 10px on the map (`--line`), 9px for settle-up routes, 8px for feature lines, 6px for the route spine. Lines run only horizontally, vertically or at 45 degrees; settle-up stations sit on a grid where every route between them is flat or diagonal.
- **Stations** are white circles with a heavy navy ring, the ring about a fifth of the diameter: 28px with a 6px ring on the spine (22/5 on phones), 34/6 on the journey, 26/5 on feature lines, 16/4 on home line guides and FAQ markers, 14/3 in the reading contents.
- **Stops on the map** are interchange capsules: a fully rounded pill stretched across exactly the lines that share the cost, ringed navy when final and ringed in a grey track with an amber progress arc while provisional.
- **Terminus bars** end every line: a short bar perpendicular to the line (32 by 6px with 3px radius on the spine, 6 by 38px on the hero track, 28px end ticks on map lines, a perpendicular bar at the creditor end of each settle-up route).
- **Corners**: pills (999px) for every button, toggle, chip and line-name panel; 14px for store signs and quiet panels; 20px for the map frame; 32px for the headline board (24px on phones); 6px on the focus ring.
- **Icons** are drawn on a 24px grid with one 2px round-capped stroke, inline SVG.

## Components

### Line-name board (headline)
Character: a painted platform sign. Sign Navy panel, white Display text, 32px corners, padding 3u by 4.5u, sign lift, max 17ch. Only one per page, only for the hero headline.

### Store signs
Character: platform signs that say where the line goes next. Two signs, Google Play and App Store, each a 14px-corner block of two lines: a small label ("Coming soon to", 0.8125rem 700) over the store name (1.25rem 800; 1.5rem in the large size).
- **Coming soon** (no store URL): a ground-2 tint with a 2px solid rule border, not a link.
- **Live** (store URL set): solid ink with ground text, sign lift, rises 2px on hover.
- On phones the two signs share one row at equal width.

### Buttons
- **Shape:** pills (999px), 2px borders, 44 to 52px tall.
- **Get-app pill** (header): solid ink, ground text, 700, a phone icon; rises 1px on hover; hidden on phones.
- **Outline** ("View the source"): 2px rule border, ink 800 text, 52px; border turns ink on hover.
- **Line toggle** (map legend): 2px rule border with a 22 by 8px line swatch; hover borders in the line's colour; pressed fills with a 12% tint of the line colour. `aria-pressed` carries the state.
- **Step button** (settle-up): 48px, a circled count of debts at the start; pressed fills ink with ground text.
- **Text link:** blue-ink 800 with a trailing arrow, underline on hover.

### Status chips
Pills with a 2px border in the text colour: Provisional (amber-ink on a 14% amber tint), Disputed (disputed-ink on a 12% orange tint), Final (ink, no fill). They appear wherever a figure's status needs saying.

### Line-name panel
A pill filled with a line's colour, text in on-line, naming a group of stops (home feature guide). Below it, the group's stops hang on a vertical 8px line in the same colour.

### Navigation
Sticky header, 8u tall: the logo mark and wordmark (800, 1.25rem) left; Features, Support and Source as 600 slate pill links; the get-app pill right. The current page drops the pill and gains a 3px blue underline. On phones Source and the get-app pill hide.

The footer is the end of the line: a 10px terminus band split blue, green, purple in thirds, then a Sign Navy panel with the brand column and three link columns (collapsing to two under 860px).

### Network map (signature)
An SVG schematic of an example flat: three lines (Ayesha blue, Bilal green, Chen purple) running at 0 and 45 degrees, stops as interchange capsules with name and "who paid" labels alternating above and below. Under 760px it becomes a vertical strip map, one row per stop. Picking a person in the legend keeps their line at full strength (3px thicker) and drops every other line to 16% and unrelated stops to 22% opacity; their paid, share and debts read out in the Platform Grey readout below, live to screen readers. A visually hidden caption lists every cost in words.

### Settle-up diagram (signature)
Three stations on a 45-degree triangle; each debt is a route from debtor to creditor in the debtor's colour, offset 12px to its right so both directions show, ending in a terminus bar at the person owed, amount labelled in tabular 800 with a ground halo. Beside it the same debts as a timetable: names left in slate, amounts right in tabular 800, hairline rows. Three step buttons switch between every debt, net off and simplify.

### Reading-page contents (station list)
An ordered list of section names, each a 14px station with a 3px ink ring, threaded on a 4px rule-coloured line. Sticky beside the article; a grey panel above it on narrow screens.

### FAQ
Disclosure rows with hairlines; the marker is a 16px station that fills ink when open.

### Motion
One easing, `cubic-bezier(0.16, 1, 0.3, 1)`, for everything. Hovers and state changes take 160ms; line isolation fades over 320ms; the objection-window ring draws in over 1600ms after a 400ms delay; settle-up routes fade in from a 4px blur over 700ms; FAQ markers fill in 200ms; anchor links scroll smoothly. Under `prefers-reduced-motion` every animation and transition is cut to 1ms, smooth scrolling is turned off, and each drawing lands in its final state. State changes are driven by buttons, never by scroll position.

## Do's and Don'ts

### Do:
- **Do** measure every gap and padding in multiples of the 8px unit (`calc(var(--u) * n)`).
- **Do** draw lines flat, vertical or at 45 degrees, with round caps, ending in a terminus bar.
- **Do** put long pages on the route spine, with each section heading as a station.
- **Do** colour by person or group in the order blue, green, purple, and keep amber for the objection window only.
- **Do** set every amount and count in tabular numerals.
- **Do** use the -ink variant of a line colour whenever that colour is text.
- **Do** put text on a line's -ink shade, never on the bright line colour: white on blue (4.08:1) and green (2.52:1) fails, while white on blue-ink, green-ink and purple-ink holds 5.5:1 and above.
- **Do** show "coming soon" signs as solid, tinted non-link signs until a store URL exists.
- **Do** keep the map complete and readable with all motion stopped.

### Don't:
- **Don't** use a split hero with a phone mockup over a row of feature cards.
- **Don't** draw curved or free-angle connectors; the map is schematic.
- **Don't** draw a line in any colour beyond blue, green, purple, amber and navy ink, or use the line colours as decoration.
- **Don't** add shadows beyond the sign lift; cards and frames take a border.
- **Don't** let a navy sign turn light in dark mode.
- **Don't** drive state from scroll position; use buttons that work by keyboard.
- **Don't** invent testimonials, ratings or counts to fill a section; the drawing is the proof.
