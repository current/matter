/**
 * The "tactile" style register: an optional design_guide topic, adapted for static frames from
 * kosta4a/tactile-design (MIT, see third-party-licenses.config.json). Motion, gestures and
 * framework code are left out; surfaces, layering, tokens, controls and restraint stay.
 */
export const TACTILE_REGISTER = `# Register: tactile

Adapted for Matter Design from tactile-design by the tactile-design authors (github.com/kosta4a/tactile-design), MIT License. Motion, gestures and framework code are left out: frames are static.

Load this register only when the user asks for a tactile, layered or quiet-hardware look, names this register or a skill like it, or your brief picks it. It never applies by default. Like the guide's taste defaults, it sits below the user's own words, their brand and the canvas's existing style: where those set a colour, face or radius, keep theirs and apply only the layering and restraint here. Say in the brief that you are using it.

## The look
Physical but quiet. A soft ground; white surfaces lifted by a fine ring and a crisp one-pixel drop; one dark action that says "do this next". Hierarchy comes from steps of ink and size, not from bold text, big jumps or colour.

## Decide in this order
1. Hierarchy: name the single next step on the surface. That is the one primary action (dark fill), or there is none. Everything else ranks below it: secondary (white, raised), utility (round pill or icon), tertiary (plain text). A destructive action is never the primary.
2. Amount: the least data that answers the question. One strong figure beats six small ones; lists stop at 5–6 rows, then a pager or "View all"; hide empty or finished sections.
3. Placement: a column of 800px to read, 1200px for data, 440px for a form or flow. A section's actions sit right of its title, above what they act on; paging sits below the data, outside its card.
4. Component: plain rows for lists and navigation, a card for one unit of related data, a table-like list of rows for many records. Inline before modal.
5. Surface and layer: pick the ground, then raise or sink each part from it (below).
6. Type and spacing: one weight, hierarchy from a size step plus an ink step. 13/20 body, 16/24 card titles, 20/28 section titles, 32/40 display at -0.02em. A 4px grid: 4–8px inside a control, 12–16px between items, 24–32px between sections.
7. Colour roles: the neutral carries structure; hue carries meaning only (a status or a category), as a pale tint with dark text of the same hue. Hue never ranks importance and fills no button except a final destructive confirm, or a brand accent primary the user asks for.

## Ink: a 12-step neutral
Use the brand's neutral if it has one; otherwise this warm sand (light mode):
ink-1 #FDFDFC page · ink-2 #F9F9F8 app ground · ink-3 #F1F0EF field well, chip, selected row · ink-4 #E9E8E6 hover on a fill · ink-5 #E2E1DE pressed · ink-6 #DAD9D6 hairline · ink-7 #CFCECA strong line · ink-8 #BCBBB5 rare · ink-9 #8D8D86 icons, faint labels · ink-10 #82827C meta, placeholders · ink-11 #63635E secondary text · ink-12 #21201C titles, values, the primary fill.
ink-9 and ink-10 miss 4.5:1 on white: keep them for icons, placeholders and a timestamp beside a value, and set any text the user must read in ink-11 or ink-12.
Dark mode flips the order: ground #080807, panel #111110, raised #191918, controls two steps above their ground, text #B5B3AD and #EEEEEC.

## Surfaces and layering
- Ground: ink-2. Panel (the page body): white, radius 8, inset 8px from the window edge. Raised card: white with a ring and drop, radius 8.
- Every part takes its fill, edge and drop from the surface it sits on, so it reads equally raised on a panel, a card or a tinted row.
- Light raised edge: box-shadow 0 0 0 1px rgba(33,32,28,0.08), 0 1px 2px 0 rgba(33,32,28,0.12). A card adds one short drop, 0 3px 4px -2px rgba(33,32,28,0.08); a menu 0 4px 8px -4px; a modal 0 6px 8px -4px. No big soft blurs, ever.
- Dark raised edge: one solid 0.5px outline lighter than the fill and a tight black drop, 0 1px 2px 0 rgba(0,0,0,0.5). Never a lit top edge or a glow.
- Fields are wells: ink-3 fill, no border.
- Hairlines are 0.5px ink-6. An inner radius is the outer radius minus the border; never stack two borders.
- White on white (a secondary button on a white card) gets its edge from the ring and drop, never from a fill change.

## Buttons and controls
- Primary: ink-12 fill, ink-1 text, a 1px ring in the surface colour; one per surface.
- Secondary: white with the ring and drop, no border. Utility pill: fully round, 28px tall, white with the same edge.
- Badge: fully round; a hue tint fill with that hue's dark text, edged by a ring of its own colour at about 14%.
- Destructive: a white button with red text; only the final confirm is solid red.
- Heights: 36px controls on desktop, 44px on a phone, 32 compact, 28 pills, 20 badges. Radius 6 for controls, full for pills and badges. Padding 12–14px a side.
- Labels at -0.01em; sentence case; "…" not three dots.

## Tables and figures
Rows 38px, cells 12–16px, every cell left-aligned, one typeface, tabular figures; the header and first column in ink-12, the rest ink-11; status as a dot in its hue. A figure is a 24/32 ink-12 number with a 13/20 label under it.

## Never ship
More than one primary on a surface; a grey filled button in light mode; more than one coloured fill on a surface; hierarchy made with bold or colour; double borders or mismatched radii; lines thicker than 0.5px for structure; a big soft shadow; an eyebrow label over a title; actions below the data they act on; fake data; Title Case labels.
`;
