import { expect, test } from "@playwright/test";
import { entry, fontsReady, liveOutput } from "./helpers.ts";

// Screenshots catch what the functional tests can't: a dependency update that shifts layout,
// colours, fonts or highlighting. When one fails, look at the diff images in the report before
// updating: docs/agents/testing.md.
for (const colorScheme of ["light", "dark"] as const) {
  for (const [device, viewport] of [
    ["desktop", { width: 1280, height: 900 }],
    ["phone", { width: 390, height: 844 }],
  ] as const) {
    test.describe(`${colorScheme} ${device}`, () => {
      test.use({ colorScheme, viewport });

      test("top of the page", async ({ page }) => {
        await page.goto("/");
        await fontsReady(page);
        await expect(page).toHaveScreenshot(`top-${colorScheme}-${device}.png`);
      });

      for (const id of ["strong-b", "dialog", "attr-popover", "center"]) {
        test(`entry ${id}`, async ({ page }) => {
          await page.goto("/");
          await fontsReady(page);
          // Keep the sticky header and the back-to-top link out of the entry. The scroll padding
          // reserved for them would push the start of a tall entry above the viewport.
          await page.addStyleTag({
            content: `
              body > header { position: static !important; }
              .to-top { display: none !important; }
              html { scroll-padding: 0 !important; }
            `,
          });
          const article = entry(page, id);
          const examples = await article.locator("[data-example]").evaluateAll((figures) => figures.map((figure) => figure.id));
          for (const example of examples) await liveOutput(page, example);
          // Support badges show usage shares that change with every caniuse-lite release. The mask
          // below hides a share but not the badge's width, which changes with the share's digits,
          // so every badge shows the same share before the screenshot.
          await article.locator("[data-support]").evaluateAll((badges) => {
            for (const badge of badges) {
              const walker = document.createTreeWalker(badge, NodeFilter.SHOW_TEXT);
              for (let text = walker.nextNode(); text; text = walker.nextNode()) text.textContent = text.textContent!.replace(/\d+%/, "50%");
            }
          });
          // Chromium captures an element taller than the viewport with its frames blank and its
          // masks missing, so the viewport grows to hold the whole entry.
          const { height } = (await article.boundingBox())!;
          await page.setViewportSize({ width: viewport.width, height: Math.max(viewport.height, Math.ceil(height)) });
          await expect(article).toHaveScreenshot(`entry-${id}-${colorScheme}-${device}.png`, { mask: [article.locator("[data-support]")] });
        });
      }
    });
  }
}
