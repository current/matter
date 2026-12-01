/**
 * The "motion" design_guide topic: animation, hover states and transitions on Matter Design
 * frames, loaded when a design moves. The canvas shows the still design until the user plays
 * it, so screenshots at chosen times are how an agent reviews motion.
 */
export const MOTION_GUIDE = `# Motion

Frames can move: CSS animations with @keyframes, hover states and transitions. The canvas shows the still design (every layer's own style, no animation applied) until the user presses play or previews interactions; exports can be MP4 or WebM video.

## When motion carries the concept
Motion is part of the idea, never decoration added at the end. Use it when it shows what the product does or feels like:
- The concept's motif comes alive: an onboarding mark that breathes, a progress ring that fills, a card that settles into a stack.
- The hero result plays: the chart draws in, the total counts up, the message slides into the thread, the photo develops.
- An interaction answers: a button presses, a row lifts on hover, a toggle slides.
One motion idea per screen. If two things move, one leads and the other follows it (a stagger of 40–80 ms), or one of them stops moving. Everything else stays still. Nothing loops forever except an idle motif or a loading state, and those stay slow (2–6 s) and small.

## Timing and easing
- UI responses (hover, press, toggle): 120–200 ms. Entrances and exits: 200–400 ms. A hero moment: 600–1200 ms. Nothing over 2 s except a slow ambient loop.
- Entrances ease out (cubic-bezier(0.2, 0, 0, 1) or ease-out), exits ease in, things that move across the screen ease in-out. linear only for spins, progress and loops that must not breathe.
- Springs: write the spring as linear() with enough points, e.g. linear(0, 0.39 8%, 0.78 17%, 1.03 29%, 1.09 36%, 1.06 45%, 0.99 60%, 1) over 500–700 ms for a settle with a small overshoot.
- Move little: translate 4–24 px, scale 0.96–1.04, opacity from 0 or 0.6. Animate transform, translate, scale, rotate, opacity, clip-path and colours; never width, height, top or margin.

## Writing it
- The layer's own style is its rest state: what the canvas shows when nothing plays and what a reduced-motion viewer sees. An entrance animates FROM a keyframe into that rest state, so use fill-mode both or backwards and write only a from step: @keyframes rise { from { opacity: 0; translate: 0 16px } } with animation: rise 320ms cubic-bezier(0.2, 0, 0, 1) both. Never set opacity:0 on the layer itself and animate it to 1.
- Keyframes go in a @keyframes rule in the css of design_put_frame or insert_html, or in set_keyframes (css with @keyframes rules; remove to delete by name). A frame's keyframes are its own; reuse a name across frames by writing the rule in each (an <x-clone> or component instance from another frame brings the rules its layers run). Names are plain identifiers, not animation keywords.
- Stagger with animation-delay on each item, the same keyframes for all of them.
- Hover: a :hover rule in your css becomes the layer's hover state (data-hover-style), and ".card:hover .arrow" a hover the card's descendants answer (data-group-hover-style, with data-hover-group on the card). Give the layer a transition for the properties its hover changes: transition: background-color 160ms ease-out, translate 160ms ease-out. A transition without a hover state does nothing. :focus, :active and other states are still dropped.
- ignoredStyles in each write result lists motion that cannot play (keyframes the frame does not have, an animation with no duration, a transition with nothing to move to); fix each line.

## Review it
- design_screenshot shows the still design. Pass time (ms from the start) to see the motion paused there: review at least the start (time 0), the middle of the main moment and its end, and fix what fails (a layer that starts off-frame and never arrives, overlap mid-way, a jump at the end).
- The still design must stand on its own: it is the first and last thing the user sees and every thumbnail.

## Reduced motion
Viewers who ask for reduced motion see the still design and hover states without transitions. So the rest state must hold everything the screen means: never hide content until an animation shows it, never put a message only in motion.`;
