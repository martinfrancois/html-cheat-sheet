---
status: accepted
date: 2026-12-23
decision-makers: [implementing coding agent]
consulted: []
informed: [Future maintainers and agents working on this repository]
---

# Keep the element Tab focuses in view while the page settles

## Context and Problem Statement

An entry has only an estimated height until it is drawn
([ADR 0018](0018-skip-rendering-entries-off-screen.md)), and a live output frame gets its height
once its document has loaded ([ADR 0012](0012-create-live-output-frames-near-the-screen.md)). Both
can happen above the element that Tab focuses, after the browser has scrolled to it. Browsers mostly
hold the screen in place then, but not when their own jump is what gets the entry above drawn. When
Tab goes to the second link of the `dialog` entry from the top of a 390 by 844 pixel screen, the
entry above turns out about 800 pixels taller than its estimate, and the link starts 1351 pixels
down in Chromium, 1404 in Firefox and 1394 in WebKit. WCAG 2.4.11 Focus Not Obscured rules that out.

A rare failure of "Tab never moves focus to a place out of sight" in WebKit led to this
([CI run 51397791625](https://github.com/martinfrancois/html-cheat-sheet/actions/runs/51397791625)).
Its trace shows the page moving after the first Tab press while the entry above was drawn, which
left the button that had focus at 799 to 843 of 844 pixels. How should the page keep focus in view?

## Decision Drivers

* What Tab focuses stays in view in Chromium, Firefox and WebKit.
* A reader who scrolls away is never pulled back.
* The estimated heights and the frames created near the screen stay, since they make the page fast.

## Considered Options

* Hold the element Tab focused in view until the reader does something else
* Check once after each Tab
* Let the test accept it

## Decision Outcome

Chosen option: "Hold the element Tab focused in view until the reader does something else", because
it covers a change of height at any time after the key, not only one the check happens to see.

`src/scripts/focus-in-view.ts` takes over the check for frames from
[ADR 0025](0025-scroll-a-live-output-frame-that-tab-focuses-into-view.md) and extends it to every
element in the entries. A task after Tab, and again whenever the page's height changes, it scrolls
the focused element into view if none of it is between the page's scroll paddings. It stops at the
next key, press, wheel or touch, when focus moves, and when a scroll takes the element out of view.
A scroll event after the page itself moved the element doesn't count: at its last place on the page,
the element would still be in view.

### Consequences

* Good, because focus stays in view in all three browsers, however late an entry or a frame above it
  gets its height.
* Good, because it does nothing while the element is in view, so the browser's own scrolling stays
  as it is.
* Bad, because the page watches its own height from a Tab press until the reader's next action.
* Bad, because the page doesn't see a key pressed inside a frame, so a Tab that leaves a frame
  starts no check.

### Confirmation

"what Tab focuses stays in view while the entry above it is drawn, until the reader scrolls" in
`test/e2e/accessibility.spec.ts` runs in Chromium, Firefox and WebKit, and fails in all three
without the script. Once it passes in all three without it, only the check for frames from ADR 0025
is needed.

## Pros and Cons of the Options

### Hold the element Tab focused in view until the reader does something else

A `ResizeObserver` on the page's body repeats the check for the focused element, the way
`src/scripts/keep-place.ts` holds the reader's place after a reload.

* Good, because the observer runs before the browser draws the frame, so the element doesn't jump.
* Bad, because it has to notice every way a reader can move on.

### Check once after each Tab

The check for frames from ADR 0025, for every element, with nothing after it.

* Good, because it's the smallest change.
* Bad, because an entry or a frame that gets its height later still pushes the element out of view.

### Let the test accept it

The test scrolls less far, waits for the page to settle before it presses Tab, or runs again.

* Good, because the page needs no code.
* Bad, because a keyboard reader still loses sight of the focus.

## More Information

Measured on 2026-12-23 with Playwright 1.66.0's Chromium, Firefox and WebKit in the
`mcr.microsoft.com/playwright:v1.66.0` image. The CI failure itself didn't come back in local runs,
so that it has this cause is read from its trace, not reproduced.
