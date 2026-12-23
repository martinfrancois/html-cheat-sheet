// Keeps the element that Tab focuses in view (WCAG 2.4.11). Browsers don't scroll to a live output
// frame with nothing focusable inside: docs/adr/0025-scroll-a-live-output-frame-that-tab-focuses-into-view.md.
// They do scroll to everything else, but an entry above it that is drawn only then gets its real
// height afterwards, which can push it out of sight in every browser:
// docs/adr/0029-keep-the-element-tab-focuses-in-view-while-the-page-settles.md.
let release = () => {};

export function setupFocusInView(): void {
  addEventListener("keydown", (event) => {
    release();
    // Focus moves after the keydown event, so the check waits a task.
    if (event.key === "Tab") setTimeout(keepFocusInView);
  });
  for (const type of ["pointerdown", "wheel", "touchstart"]) addEventListener(type, () => release(), { passive: true });
}

function keepFocusInView(): void {
  release();
  const focused = document.activeElement;
  // The header and the back-to-top link stay on screen by themselves.
  if (!focused?.closest("main")) return;
  const placeOnPage = () => focused.getBoundingClientRect().top + scrollY;
  let place = placeOnPage();
  const show = () => {
    if (isOutOfView(focused)) focused.scrollIntoView({ block: "nearest" });
    place = placeOnPage();
  };
  // The page's height changes whenever something above the element does.
  const hold = new ResizeObserver(() => (focused === document.activeElement ? show() : release()));
  // A reader who scrolls the element away, with the scroll bar for example, isn't pulled back. If
  // it would still be in view at its last place, the page moved it instead, and the observer runs
  // next.
  const onScroll = () => isOutOfView(focused) && isOutOfView(focused, place - placeOnPage()) && release();
  release = () => {
    hold.disconnect();
    removeEventListener("scroll", onScroll);
    release = () => {};
  };
  show();
  hold.observe(document.body);
  addEventListener("scroll", onScroll, { passive: true });
}

// The sticky header and the back-to-top link take these margins (src/styles/global.css).
// `shift` moves the element down by that many pixels first.
function isOutOfView(element: Element, shift = 0): boolean {
  const root = getComputedStyle(document.documentElement);
  const { top, bottom } = element.getBoundingClientRect();
  return bottom + shift <= parseFloat(root.scrollPaddingTop) || top + shift >= innerHeight - parseFloat(root.scrollPaddingBottom);
}
