import { gunzipSync } from "node:zlib";
import { expect, type Locator, type Page, type Request, test } from "@playwright/test";
import { CHIP_ROW } from "../../src/lib/chips.ts";
import { THEME_KEY } from "../../src/lib/theme-key.ts";
import { BESIDE_A_SCROLLBAR, entry, layOutEveryEntry, liveOutput, nextFrames } from "./helpers.ts";

const topOf = (locator: Locator) => locator.evaluate((element) => element.getBoundingClientRect().top);
// The place src/scripts/keep-place.ts saved in the history entry, once a scroll has ended.
const savedPlace = (page: Page) => page.evaluate(() => (history.state as { place?: { id: string } } | null)?.place?.id);

test.describe("the cheat sheet", () => {
  test("loads without console errors or failed requests", async ({ page }) => {
    const problems: string[] = [];
    // Only the page itself counts here. Inside a live output frame, Chromium's preload scanner
    // fetches an image once before it applies the example's <base>; the next test checks that
    // every image an example shows does load. Failed loads show up in the console without
    // saying which frame made them, so they are judged by the response check below instead.
    page.on("console", (message) => message.type() === "error" && !message.text().startsWith("Failed to load resource") && problems.push(message.text()));
    page.on("pageerror", (error) => problems.push(String(error)));
    page.on("response", (response) => response.status() >= 400 && response.frame() === page.mainFrame() && problems.push(`${response.status()} ${response.url()}`));
    await page.goto("/");
    await liveOutput(page, "strong-b-example-1");
    expect(problems).toEqual([]);
  });

  // The index starts folded on a phone, so the entries come first, and shows without its toggle
  // where there is room, with or without JavaScript.
  for (const javaScriptEnabled of [true, false]) {
    test.describe(javaScriptEnabled ? "with JavaScript" : "without JavaScript", () => {
      test.use({ javaScriptEnabled, viewport: { width: 390, height: 844 } });

      test("folds the index on a phone only", async ({ page }) => {
        await page.goto("/");
        const index = page.getByRole("navigation", { name: "Index" });
        const toggle = index.getByText("Index", { exact: true });
        await expect(toggle).toBeVisible();
        await expect(index.getByRole("link").first()).toBeHidden();
        await page.setViewportSize({ width: 1280, height: 900 });
        await expect(toggle).toBeHidden();
        await expect(index.getByRole("link").first()).toBeVisible();
      });
    });
  }

  test("shows no browser notice in a current browser", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText(/is too old for parts of this page/)).toBeHidden();
  });

  test("links every entry from the index", async ({ page }) => {
    await page.goto("/");
    const ids = await page.locator("article[data-entry]").evaluateAll((articles) => articles.map((article) => article.id));
    // One read of all links: WebKit answers each Playwright call slowly once entries skip rendering
    // with content-visibility, and a call per entry ran past the timeout.
    const linked = await page.locator('nav a[href^="#"]').evaluateAll((links) => links.map((link) => link.getAttribute("href")!.slice(1)));
    expect(ids.filter((id) => !linked.includes(id))).toEqual([]);
  });

  // Entries off screen have only an estimated height until drawn, so a jump far down the page must
  // still end on the entry, not where the estimate put it.
  for (const how of ["from the index", "from the address"] as const) {
    test(`a link to an entry far down lands on it, ${how}`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto("/");
      const ids = await page.locator("article[data-entry]").evaluateAll((articles) => articles.map((article) => article.id));
      for (const id of [ids[Math.floor(ids.length / 2)]!, ids.at(-1)!]) {
        if (how === "from the index") {
          await page.evaluate(() => scrollTo(0, 0));
          await page.locator(`nav a[href="#${id}"]`).first().click();
        } else {
          await page.goto(`/#${id}`);
        }
        const heading = page.locator(`article#${id} h3`).first();
        await expect(heading).toBeInViewport({ ratio: 1 });
        // Entries drawn around it get their real height in the next frames; the heading stays put.
        const top = await topOf(heading);
        await nextFrames(page);
        expect(Math.abs((await topOf(heading)) - top)).toBeLessThan(2);
      }
    });
  }

  // The browser would restore the scroll offset, which points elsewhere once entries above have
  // only an estimated height again: src/scripts/keep-place.ts.
  for (const [width, height] of [[390, 844], [1280, 900]] as const) {
    test(`a reload keeps the reader's place at ${width} pixels`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto("/");
      const entry = page.locator("article[data-entry]").nth(60);
      await entry.evaluate((article) => article.scrollIntoView());
      await expect.poll(() => savedPlace(page)).toBeDefined();
      const before = await entry.evaluate((article) => ({ id: article.id, top: article.getBoundingClientRect().top }));
      await page.reload();
      // After a reload WebKit can stay busy for longer than the usual five seconds before it answers
      // the test. Check the position on each frame in the page, and allow more time.
      await page.waitForFunction(
        ({ id, top }) => {
          const article = document.getElementById(id);
          return article !== null && Math.abs(article.getBoundingClientRect().top - top) < 2;
        },
        before,
        { timeout: 15_000 },
      );
    });
  }

  test("Back after a jump returns to the reader's place", async ({ page }) => {
    await page.goto("/");
    const entries = page.locator("article[data-entry]");
    const entry = entries.nth(30);
    await entry.evaluate((article) => article.scrollIntoView());
    await expect.poll(() => savedPlace(page)).toBeDefined();
    const before = await topOf(entry);
    // A new history entry starts without a place, until its jump ends.
    await page.evaluate((id) => (location.hash = id!), await entries.nth(100).getAttribute("id"));
    await expect.poll(() => savedPlace(page)).toBeDefined();
    await page.goBack();
    await expect.poll(async () => Math.abs((await topOf(entry)) - before)).toBeLessThan(2);
  });

  // SPEC.md section 3: nothing may hide part of the page from find in page, including entries that
  // content-visibility hasn't drawn yet.
  test("find in page reaches the last entry", async ({ page }) => {
    await page.goto("/");
    const last = page.locator("article[data-entry]").last();
    // Words from the entry's longest paragraph. Find starts at the top, so an earlier entry with the
    // same words would stop it there and fail the test.
    const phrase = await last.evaluate((article) => {
      const paragraphs = [...article.querySelectorAll("p")].map((paragraph) => paragraph.textContent!.trim());
      const longest = paragraphs.reduce((a, b) => (b.length > a.length ? b : a));
      return longest.split(/\s+/).slice(2, 7).join(" ");
    });
    expect(await page.evaluate((text) => (window as unknown as { find: (text: string) => boolean }).find(text), phrase)).toBe(true);
    await expect(last).toBeInViewport();
  });

  test("renders an example's markup as live output", async ({ page }) => {
    await page.goto("/");
    const output = await liveOutput(page, "strong-b-example-1");
    await expect(output.locator("p > strong")).toHaveText("Unplug the kettle before cleaning it.");
  });

  test("runs scripts in an example", async ({ page }) => {
    await page.goto("/");
    const output = await liveOutput(page, "dialog-example-2");
    await output.getByRole("button", { name: "Delete file" }).click();
    await output.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(output.locator("#result")).toHaveText("You chose: delete");
  });

  test("the shop adds the unit price only where the parser supports customelementregistry", async ({ page }) => {
    await page.setContent("<div customelementregistry></div>");
    const supported = await page.locator("div").evaluate((el) => "customElementRegistry" in el && el.customElementRegistry === null);
    await page.goto("/");
    const output = await liveOutput(page, "attribute-customelementregistry-example-1");
    const price = output.locator("pack-price");
    await expect(price).toHaveText(supported ? "6 mugs for $30 ($5 each)" : "6 mugs for $30");
    expect(await price.evaluate(() => customElements.get("pack-price") === undefined)).toBe(true);
  });

  // Each <iframe> in the page costs a browsing context while it loads: docs/adr/0012.
  test("creates a live output frame only when its example nears the screen", async ({ page }) => {
    await page.goto("/");
    await liveOutput(page, "strong-b-example-1");
    const boxes = await page.locator("[data-live-output]").count();
    const frames = await page.locator("[data-live-output] > iframe").count();
    expect(frames).toBeGreaterThan(0);
    expect(frames).toBeLessThan(boxes / 10);
  });

  // docs/adr/0003: an example runs in a sandbox that keeps it away from the page.
  test("renders every live output in a sandboxed srcdoc frame without same-origin access", async ({ page }) => {
    await page.goto("/");
    await liveOutput(page, "strong-b-example-1");
    const sandboxes = await page.locator("[data-live-output]").evaluateAll((boxes) =>
      boxes.map((box) => (box.querySelector(":scope > iframe") ?? box.querySelector("template")!.content.querySelector("iframe"))!.getAttribute("sandbox")),
    );
    expect(sandboxes.length).toBeGreaterThan(100);
    for (const sandbox of sandboxes) {
      expect(sandbox).toContain("allow-scripts");
      expect(sandbox).not.toContain("allow-same-origin");
    }
    await expect(page.locator("#strong-b-example-1 [data-live-output] > iframe")).toHaveAttribute("srcdoc", /<strong>/);
  });

  test("titles each live output frame with its example's title as plain text", async ({ page }) => {
    await page.goto("/");
    const titles = await page.locator("[data-live-output] template").evaluateAll((templates) => templates.map((template) => (template as HTMLTemplateElement).content.querySelector("iframe")!.title));
    expect(titles).toContain("Live output: The author's contact details in the footer of a post");
    expect(titles.filter((title) => /&(?:#\d+|quot|amp);/.test(title))).toEqual([]);
  });

  test("has no two elements with the same id", async ({ page }) => {
    await page.goto("/");
    const ids = await page.evaluate(() => [document, ...[...document.querySelectorAll("template")].map((template) => template.content)].flatMap((root) => [...root.querySelectorAll("[id]")].map((element) => element.id)));
    expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([]);
  });

  test("grows the live output to show an open modal dialog whole, and shrinks it after", async ({ page }) => {
    await page.goto("/");
    const output = await liveOutput(page, "dialog-example-1");
    const frame = page.locator("#dialog-example-1 iframe");
    const resting = (await frame.boundingBox())!.height;
    await output.getByRole("button", { name: "Delete file" }).click();
    const dialog = output.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect.poll(async () => (await frame.boundingBox())!.height).toBeGreaterThan(resting);
    const [frameBox, dialogBox] = [(await frame.boundingBox())!, (await dialog.boundingBox())!];
    expect(dialogBox.y).toBeGreaterThanOrEqual(frameBox.y);
    expect(dialogBox.y + dialogBox.height).toBeLessThanOrEqual(frameBox.y + frameBox.height);
    await output.getByRole("button", { name: "Cancel" }).click();
    await expect.poll(async () => (await frame.boundingBox())!.height).toBe(resting);
  });

  test("grows the live output to show an open popover whole, and shrinks it after", async ({ page }) => {
    await page.goto("/");
    const output = await liveOutput(page, "popover-example-1");
    const frame = page.locator("#popover-example-1 iframe");
    // liveOutput waits for the document to mount, not for its first height message to resize the frame.
    await expect
      .poll(async () => {
        const height = (await frame.boundingBox())!.height;
        const contentHeight = await output.locator("html").evaluate((html) => html.getBoundingClientRect().height);
        return Math.abs(height - Math.ceil(contentHeight));
      })
      .toBeLessThan(1);
    const resting = (await frame.boundingBox())!.height;
    const toggle = output.getByRole("button", { name: "What's a popover?" });
    await toggle.click();
    const popover = output.locator(":popover-open");
    await expect(popover).toBeVisible();
    await expect.poll(async () => (await frame.boundingBox())!.height).toBeGreaterThan(resting);
    const [frameBox, popoverBox] = [(await frame.boundingBox())!, (await popover.boundingBox())!];
    expect(popoverBox.y).toBeGreaterThanOrEqual(frameBox.y);
    expect(popoverBox.y + popoverBox.height).toBeLessThanOrEqual(frameBox.y + frameBox.height);
    await toggle.click();
    await expect(popover).toHaveCount(0);
    await expect.poll(async () => (await frame.boundingBox())!.height).toBe(resting);
  });

  for (const width of [BESIDE_A_SCROLLBAR, 320]) {
    test(`a wrapped code line never starts with a row of only indentation at ${width} pixels`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/");
      await layOutEveryEntry(page);
      // The first character that isn't a space sits in the line's first row.
      const split = await page.evaluate(() =>
        [...document.querySelectorAll(".astro-code .line")]
          .filter((line) => {
            const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
              const at = node.textContent!.search(/\S/);
              if (at < 0) continue;
              const range = document.createRange();
              range.setStart(node, at);
              range.setEnd(node, at + 1);
              return range.getBoundingClientRect().top >= line.getBoundingClientRect().top + parseFloat(getComputedStyle(line).lineHeight);
            }
            return false;
          })
          .map((line) => line.textContent),
      );
      expect(split).toEqual([]);
    });
  }

  test("underlines every link inside running text", async ({ page }) => {
    await page.goto("/");
    // A link in a sentence must not depend on color alone (WCAG 1.4.1).
    const plain = await page.evaluate(() =>
      [...document.querySelectorAll(":is(p, li, dd, td) a")]
        .filter((link) => {
          // Running text: the block holds words outside its links, unlike a row of links.
          const block = link.closest("p, li, dd, td")!;
          const linked = [...block.querySelectorAll("a")].map((a) => a.textContent ?? "").join("");
          return (block.textContent ?? "").replace(/\s/g, "").length > linked.replace(/\s/g, "").length;
        })
        .filter((link) => !getComputedStyle(link).textDecorationLine.includes("underline"))
        .map((link) => link.textContent),
    );
    expect(plain).toEqual([]);
  });

  test("code chips on consecutive lines keep a gap between them", async ({ page }) => {
    // At this width a usage note of <menu> puts one chip right above another.
    await page.setViewportSize({ width: 752, height: 701 });
    await page.goto("/");
    await layOutEveryEntry(page);
    const touching = await page.evaluate(() =>
      // A long chip can wrap, so each row it covers is a box of its own.
      [...document.querySelectorAll(":is(p, li, dd) code")].flatMap((chip) =>
        [...chip.getClientRects()].flatMap((box) =>
          [...chip.parentElement!.querySelectorAll(":scope > code")]
            .flatMap((other) => [...other.getClientRects()])
            .filter((other) => other.top > box.bottom - 1 && other.top - box.bottom < 2 && other.left < box.right && other.right > box.left)
            .map(() => chip.textContent),
        ),
      ),
    );
    expect(touching).toEqual([]);
  });

  test("an example title that wraps never leaves one word alone on its last line", async ({ page, browserName }) => {
    // Every resize relayouts the whole page, which WebKit and Firefox do several times slower, so
    // they check fewer widths. Chromium checks every eighth pixel.
    const step = browserName === "chromium" ? 8 : 40;
    test.slow();
    await page.goto("/");
    await layOutEveryEntry(page);
    const orphans: string[] = [];
    for (let width = 320; width <= 1000; width += step) {
      await page.setViewportSize({ width, height: 800 });
      const found = await page.evaluate(() =>
        [...document.querySelectorAll("figcaption [id$='-caption']")].flatMap((title) => {
          // The top of every word, from a range around it; the last row is the largest top.
          const words: { text: string; top: number }[] = [];
          const walker = document.createTreeWalker(title, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            for (const match of node.textContent!.matchAll(/\S+/g)) {
              const range = document.createRange();
              range.setStart(node, match.index!);
              range.setEnd(node, match.index! + match[0].length);
              words.push({ text: match[0], top: Math.round(range.getBoundingClientRect().top) });
            }
          }
          // A code chip's text sits a few pixels off the words next to it, so a row is everything
          // within half a line of the lowest word.
          const half = parseFloat(getComputedStyle(title).lineHeight) / 2;
          const last = Math.max(...words.map((word) => word.top));
          const onLast = words.filter((word) => word.top > last - half);
          return last - Math.min(...words.map((word) => word.top)) > half && onLast.length === 1 ? [`${title.textContent} (last: ${onLast[0]!.text})`] : [];
        }),
      );
      orphans.push(...found.map((text) => `${width}px: ${text}`));
    }
    expect(orphans).toEqual([]);
  });

  // Example code lines are at most 70 characters (src/lib/format-example.ts), and the code column
  // holds that many at the foldable width martinfrancois reads at and on a desktop. martinfrancois
  // reported a short <img> line that wrapped there.
  for (const width of [752, 1440]) {
    test(`no code line wraps at ${width} pixels`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/");
      await layOutEveryEntry(page);
      const wrapped = await page.evaluate(() =>
        [...document.querySelectorAll(".astro-code .line")]
          .filter((line) => line.textContent?.trim() && line.getBoundingClientRect().height > parseFloat(getComputedStyle(line).lineHeight) * 1.5)
          .map((line) => line.textContent),
      );
      expect(wrapped).toEqual([]);
    });
  }

  test("a wrapped code line continues further in than it starts", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto("/");
    await layOutEveryEntry(page);
    const problems = await page.evaluate(() =>
      [...document.querySelectorAll(".astro-code .line")].flatMap((line) => {
        // The left edge of each row's first character.
        const rows = new Map<number, number>();
        const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          for (let at = 0; at < node.textContent!.length; at++) {
            if (/\s/.test(node.textContent![at]!)) continue;
            const range = document.createRange();
            range.setStart(node, at);
            range.setEnd(node, at + 1);
            const box = range.getBoundingClientRect();
            const top = Math.round(box.top);
            if (!rows.has(top)) rows.set(top, box.left);
          }
        }
        const [first, ...rest] = [...rows.values()];
        return rest.some((left) => left <= first!) ? [line.textContent] : [];
      }),
    );
    expect(problems).toEqual([]);
  });

  test("a short attribute with spaces never wraps in the middle", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto("/");
    await layOutEveryEntry(page);
    const split = await page.evaluate(() =>
      [...document.querySelectorAll(".astro-code .attribute")]
        // Chromium returns a box per token inside; a wrap shows as boxes on different rows.
        .filter((attribute) => new Set([...attribute.getClientRects()].map((box) => Math.round(box.top))).size > 1)
        .map((attribute) => attribute.textContent),
    );
    expect(split).toEqual([]);
  });

  // A word breaks only when the piece around it is wider than a row, such as a 22-character nonce
  // on a 320 pixel screen. A piece runs from one break opportunity, a space or a <wbr>, or a place
  // the code should have one, before a tag or after "=", to the next. A name such as
  // prefers-reduced-motion stays whole only where it fits a row (src/lib/code-theme.ts), and in a
  // column of at least 18rem (docs/adr/0027), so only one kept on one row counts at its hyphens.
  for (const width of [BESIDE_A_SCROLLBAR, 320, 360, 390]) {
    test(`a code line never wraps inside a word, a kept name or a closing tag at ${width} pixels`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/");
      await layOutEveryEntry(page);
      const split = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>(".astro-code .line")].flatMap((line) => {
          // Each character with the row it sits on, its width, and the piece it belongs to.
          const characters: { character: string; row: number; width: number; piece: number; kept: boolean }[] = [];
          let piece = 0;
          const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            if (node.nodeName === "WBR") piece++;
            if (node.nodeType !== Node.TEXT_NODE) continue;
            for (let at = 0; at < node.textContent!.length; at++) {
              const character = node.textContent![at]!;
              // A piece also ends where the code should have a seam: before a tag and after "=".
              if (/[\s<]/.test(character) || characters.at(-1)?.character === "=") piece++;
              const range = document.createRange();
              range.setStart(node, at);
              range.setEnd(node, at + 1);
              const box = range.getBoundingClientRect();
              const name = node.parentElement!.closest(".keep");
              characters.push({ character, row: Math.round(box.bottom), width: box.width, piece, kept: !!name && getComputedStyle(name).whiteSpace === "pre" });
            }
          }
          // A wrapped row starts at the line's padding (src/styles/global.css).
          const row = line.clientWidth - parseFloat(getComputedStyle(line).paddingLeft);
          const pieceWidth = (number: number) => characters.filter((character) => character.piece === number).reduce((sum, character) => sum + character.width, 0);
          return characters.flatMap(({ character, row: at, piece, kept }, index) => {
            const previous = characters[index - 1];
            if (!previous || previous.row === at) return [];
            const inWord = /\w/.test(previous.character) && /\w/.test(character) && pieceWidth(piece) <= row;
            const inName = previous.character === "-" && /\w/.test(character) && kept;
            const inClosingTag = previous.character === "/" && characters[index - 2]?.character === "<" && pieceWidth(piece) <= row;
            return inWord || inName || inClosingTag ? [line.textContent!.trim()] : [];
          });
        }),
      );
      expect(split).toEqual([]);
    });
  }

  test("an attribute kept on one row keeps its syntax colours", async ({ page }) => {
    await page.goto("/");
    const plain = await page.locator(".astro-code .attribute").evaluateAll((attributes) =>
      attributes.filter((attribute) => !attribute.querySelector("span[style*='--code-attr']")).map((attribute) => attribute.textContent),
    );
    expect(plain).toEqual([]);
  });

  // A short chip such as (min-width: 30em), and a short word in a longer one such as z-index.
  // "display: table-column-group" is wider than the column next to "Default CSS" on a phone, so
  // it may break after "display:".
  test("a short code chip or word never breaks", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto("/");
    await layOutEveryEntry(page);
    const broken = await page.evaluate((row) =>
      [...document.querySelectorAll("main code:not(.astro-code code, [data-facts] code)")].flatMap((chip) => {
        const text = chip.textContent!;
        const units = text.length <= row ? [{ start: 0, end: text.length }] : [...text.matchAll(/\S+/g)].filter(([word]) => word.length <= row).map(({ 0: word, index }) => ({ start: index, end: index + word.length }));
        return units
          .filter(({ start, end }) => {
            // The rows the unit's characters sit on, measured on the text, which may span several nodes.
            const rows = new Set<number>();
            const walker = document.createTreeWalker(chip, NodeFilter.SHOW_TEXT);
            let offset = 0;
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
              const length = node.textContent!.length;
              for (let at = Math.max(start, offset); at < Math.min(end, offset + length); at++) {
                if (/\s/.test(text[at]!)) continue;
                const range = document.createRange();
                range.setStart(node, at - offset);
                range.setEnd(node, at - offset + 1);
                rows.add(Math.round(range.getBoundingClientRect().bottom));
              }
              offset += length;
            }
            return rows.size > 1;
          })
          .map(({ start, end }) => text.slice(start, end));
      }),
      CHIP_ROW,
    );
    expect(broken).toEqual([]);
  });

  // Text kept on one row, such as an indented line of text glued to its indentation, would stick
  // out of the code block and be cut off.
  for (const width of [BESIDE_A_SCROLLBAR, 320, 360]) {
    test(`every code line fits inside its block at ${width} pixels`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/");
      await layOutEveryEntry(page);
      const overflowing = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>(".astro-code")].filter((code) => code.scrollWidth > code.clientWidth).map((code) => code.textContent!.slice(0, 80)),
      );
      expect(overflowing).toEqual([]);
    });
  }

  // A column narrower than 18rem lets the kept-together pieces wrap, and they would lose the
  // indentation with it: docs/adr/0027-let-kept-together-pieces-wrap-in-a-narrower-column.md
  test("an indented code line keeps its indentation beside a scrollbar", async ({ page }) => {
    await page.setViewportSize({ width: BESIDE_A_SCROLLBAR, height: 800 });
    await page.goto("/");
    await layOutEveryEntry(page);
    const flush = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>(".astro-code .line")]
        .filter((line) => /^ +\S/.test(line.textContent!))
        .filter((line) => {
          const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const index = node.textContent!.search(/\S/);
            if (index === -1) continue;
            const range = document.createRange();
            range.setStart(node, index);
            range.setEnd(node, index + 1);
            return range.getBoundingClientRect().left - line.getBoundingClientRect().left < 1;
          }
          return false;
        })
        .map((line) => line.textContent),
    );
    expect(flush).toEqual([]);
  });

  // Lighthouse counts every shift during load. Two caused them: fonts swapping in after the
  // first paint, and the index opening from a module script after it.
  for (const [width, height] of [[390, 800], [1440, 900]] as const) {
    test(`nothing shifts while the page loads at ${width} pixels`, async ({ page, browserName }) => {
      test.skip(browserName !== "chromium", "only Chromium reports layout shifts");
      await page.setViewportSize({ width, height });
      await page.addInitScript(() => {
        (window as unknown as { shifts: number[] }).shifts = [];
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) {
            if (!entry.hadRecentInput) (window as unknown as { shifts: number[] }).shifts.push(entry.value);
          }
        }).observe({ type: "layout-shift", buffered: true });
      });
      await page.goto("/", { waitUntil: "load" });
      await page.evaluate(() => document.fonts.ready);
      // Both causes happen by the time the fonts are in; two frames let a late shift be reported.
      await page.evaluate(async () => {
        const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
        await nextFrame();
        await nextFrame();
      });
      expect(await page.evaluate(() => (window as unknown as { shifts: number[] }).shifts)).toEqual([]);
    });
  }

  // On a slow connection the fonts arrive after the first paint, and the text, drawn in a fallback
  // font until then, takes a new size. Fallback faces with the web fonts' metrics keep that shift
  // near zero, where it was 0.19 at 412 pixels and 0.41 at 1440. At some widths one line still wraps
  // differently, such as 0.08 at 390, so these two widths are the ones checked: docs/adr/0017.
  for (const [width, height] of [[412, 823], [1440, 900]] as const) {
    test(`late fonts barely move the page at ${width} pixels`, async ({ page, context, browserName }) => {
      test.skip(browserName !== "chromium", "only Chromium reports layout shifts");
      await context.route("**/*.woff2", async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        await route.continue();
      });
      await page.setViewportSize({ width, height });
      await page.addInitScript(() => {
        (window as unknown as { shift: number }).shift = 0;
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) {
            if (!entry.hadRecentInput) (window as unknown as { shift: number }).shift += entry.value;
          }
        }).observe({ type: "layout-shift", buffered: true });
      });
      await page.goto("/", { waitUntil: "load" });
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate(async () => {
        const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
        await nextFrame();
        await nextFrame();
      });
      expect(await page.evaluate(() => document.fonts.check("16px 'Atkinson Hyperlegible Next Variable'"))).toBe(true);
      expect(await page.evaluate(() => (window as unknown as { shift: number }).shift)).toBeLessThan(0.01);
    });
  }

  for (const width of [BESIDE_A_SCROLLBAR, 320]) {
    test(`never scrolls sideways at ${width} pixels`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/");
      await layOutEveryEntry(page);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBe(0);
    });
  }
});

test.describe("search", () => {
  test("sits in a search landmark", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("search").getByLabel("Search elements and attributes")).toBeVisible();
  });

  test("searches link labels and replacements without indexing link targets", async ({ page }) => {
    await page.goto("/");
    const search = page.getByLabel("Search elements and attributes");
    await search.fill("WCAG");
    await expect(entry(page, "attr-draggable")).toBeVisible();
    await search.fill("https");
    await expect(entry(page, "attr-draggable")).toBeHidden();
    await search.fill("prefers-reduced-motion");
    await expect(entry(page, "marquee")).toBeVisible();
  });

  test("filters a query typed before the search script loads", async ({ page }) => {
    // Hold the main module script back, type while it is still loading, then let it run:
    // setupSearch must apply the query that is already in the box.
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/*.js", async (route) => {
      await held;
      await route.continue();
    });
    await page.goto("/", { waitUntil: "commit" });
    const search = page.getByLabel("Search elements and attributes");
    await search.fill("dialog");
    release();
    await expect(entry(page, "dialog")).toBeVisible();
    await expect(entry(page, "strong-b")).toBeHidden();
    await expect(page.getByRole("status")).toHaveText(/^\d+ (entry matches|entries match)\.$/);
  });

  test("filters entries and tolerates a typo", async ({ page }) => {
    await page.goto("/");
    await page.getByLabel("Search elements and attributes").fill("dialgo");
    await expect(entry(page, "dialog")).toBeVisible();
    await expect(entry(page, "strong-b")).toBeHidden();
    await expect(page.getByRole("status")).toHaveText(/^\d+ (entry matches|entries match)\.$/);
  });

  test("matches every word in any order", async ({ page }) => {
    await page.goto("/");
    // In the dialog entry "box" comes before every "modal", so only a search that ignores the order finds it.
    await page.getByLabel("Search elements and attributes").fill("modal box");
    await expect(entry(page, "dialog")).toBeVisible();
    await expect(entry(page, "strong-b")).toBeHidden();
    await expect(page.getByRole("status")).toHaveText("1 entry matches.");
  });

  test("hides chapters and index items without matches", async ({ page }) => {
    await page.goto("/");
    await page.getByLabel("Search elements and attributes").fill("box dialog");
    await expect(page.getByRole("region", { name: "Interactive elements" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Text-level semantics" })).toBeHidden();
    const index = page.getByRole("navigation", { name: "Index" });
    await expect(index.getByRole("link", { name: "<dialog>", exact: true })).toBeVisible();
    await expect(index.getByRole("link", { name: "<strong>", exact: true })).toBeHidden();
    await expect(index.locator("[data-index-chapter]:visible")).toHaveCount(1);
    await expect(index.locator("[data-index-entry]:visible")).toHaveCount(1);
  });

  test("finds an element by name with angle brackets", async ({ page }) => {
    await page.goto("/");
    await page.getByLabel("Search elements and attributes").fill("<b>");
    await expect(entry(page, "strong-b")).toBeVisible();
  });

  test("says so when nothing matches, and shows everything again when cleared", async ({ page }) => {
    await page.goto("/");
    const search = page.getByLabel("Search elements and attributes");
    await search.fill("qqqqzzzz");
    await expect(page.getByRole("status")).toHaveText('Nothing matches "qqqqzzzz".');
    await expect(page.locator("article[data-entry]:visible")).toHaveCount(0);
    await search.fill("");
    await expect(page.locator("article[data-entry]:visible")).toHaveCount(await page.locator("article[data-entry]").count());
  });

  test("is focused by the slash key", async ({ page }) => {
    await page.goto("/");
    await page.keyboard.press("/");
    await expect(page.getByLabel("Search elements and attributes")).toBeFocused();
  });

  test("types the slash key in an open editor instead of focusing search", async ({ page }) => {
    await page.goto("/");
    const example = page.locator("#strong-b-example-1");
    await example.getByRole("button", { name: "Edit code" }).click();
    const editor = example.getByRole("textbox", { name: /Edit example/ });
    await expect(editor).toBeFocused();
    await page.keyboard.press("ControlOrMeta+End");
    const before = await editor.textContent();
    await page.keyboard.press("/");
    await expect.poll(() => editor.textContent()).toBe(`${before}/`);
    await expect(editor).toBeFocused();
    const search = page.getByLabel("Search elements and attributes");
    await expect(search).not.toBeFocused();
    await expect(search).toHaveValue("");
  });
});

// Rocket Loader, which Cloudflare can run in front of the site, holds back any script without this
// attribute before its src until after the first paint: docs/adr/0014.
test("every script on the page opts out of Rocket Loader", async ({ page }) => {
  await page.goto("/");
  const scripts = await page.locator("script").evaluateAll((elements) => elements.map((script) => script.outerHTML.slice(0, 80)));
  expect(scripts.length).toBeGreaterThan(0);
  expect(scripts.filter((script) => !/^<script(?: [^>]*?)? data-cfasync="false"(?: |>)/.test(script) || /\bsrc=[^>]*data-cfasync/.test(script))).toEqual([]);
});

test.describe("back to top", () => {
  const scrollDown = (page: Page) => page.evaluate(() => scrollTo(0, innerHeight * 3));

  test("appears after the first screen and jumps back to the top", async ({ page }) => {
    await page.goto("/");
    const link = page.getByRole("link", { name: "Back to top" });
    await expect(link).toBeHidden();
    await scrollDown(page);
    await expect(link).toBeVisible();
    await link.click();
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
    await expect(link).toBeHidden();
  });

  test("leaves keyboard focus on the site name, so the next Tab reaches the search box", async ({ page }) => {
    await page.goto("/");
    await scrollDown(page);
    await page.getByRole("link", { name: "Back to top" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("link", { name: "html cheat sheet", exact: true })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByLabel("Search elements and attributes")).toBeFocused();
  });

  test("sits above the update notice instead of under it", async ({ page }) => {
    await page.goto("/");
    await scrollDown(page);
    await page.evaluate(() => (document.getElementById("update-notice")!.hidden = false));
    const link = page.getByRole("link", { name: "Back to top" });
    await expect(link).toBeVisible();
    const [linkBox, noticeBox] = [(await link.boundingBox())!, (await page.getByText("A new version is ready.").locator("..").boundingBox())!];
    expect(linkBox.y + linkBox.height).toBeLessThanOrEqual(noticeBox.y);
  });
});

test.describe("theme", () => {
  test("switches on click and keeps the choice after a reload", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Switch to dark mode" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(page.getByRole("button", { name: "Switch to light mode" })).toBeVisible();
  });

  test("renders live output with the browser's dark defaults in dark mode", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Switch to dark mode" }).click();
    const output = await liveOutput(page, "strong-b-example-1");
    await expect(output.locator("html")).toHaveCSS("color-scheme", "dark");
  });

  test("re-renders an edited live output in dark mode without losing the edit", async ({ page }) => {
    await page.goto("/");
    const example = page.locator("#strong-b-example-1");
    const output = await liveOutput(page, "strong-b-example-1");
    await expect(output.locator("html")).toHaveCSS("color-scheme", "light");
    await example.getByRole("button", { name: "Edit code" }).click();
    const editor = example.getByRole("textbox", { name: /Edit example/ });
    await expect(editor).toBeFocused();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("<p><strong>Edited before switching themes</strong></p>");
    await expect(output.getByText("Edited before switching themes")).toBeVisible();

    await page.getByRole("button", { name: "Switch to dark mode" }).click();
    await expect(output.locator("html")).toHaveCSS("color-scheme", "dark");
    await expect(output.getByText("Edited before switching themes")).toBeVisible();
    await expect(editor).toContainText("Edited before switching themes");
  });

  test("follows the system setting and stores nothing until clicked", async ({ browser }) => {
    const context = await browser.newContext({ colorScheme: "dark" });
    const page = await context.newPage();
    await page.goto("/");
    await expect(page.locator("html")).not.toHaveAttribute("data-theme");
    await expect(page.getByRole("button", { name: "Switch to light mode" })).toBeVisible();
    // The page is dark: every channel of its background is near black, whatever the exact color.
    const background = await page.locator("body").evaluate((body) => getComputedStyle(body).backgroundColor);
    expect(background.match(/\d+/g)!.slice(0, 3).map(Number).every((channel) => channel < 48)).toBe(true);
    expect(await page.evaluate((key) => localStorage.getItem(key), THEME_KEY)).toBeNull();
    await context.close();
  });
});

test.describe("editing an example", () => {
  test("updates the live output as you type and resets to the original", async ({ page }) => {
    await page.goto("/");
    const example = page.locator("#strong-b-example-1");
    const output = await liveOutput(page, "strong-b-example-1");
    await example.getByRole("button", { name: "Edit code" }).click();
    const editor = example.getByRole("textbox", { name: /Edit example/ });
    await expect(editor).toBeFocused();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("<p><strong>Edited</strong></p>");
    await expect(output.getByText("Edited")).toBeVisible();

    await example.getByRole("button", { name: "Reset example" }).click();
    await expect(output.getByText("Edited")).toHaveCount(0);
    await expect(example.getByRole("button", { name: "Edit code" })).toBeFocused();
  });

  // docs/adr/0004: readers who never edit never download the editor.
  test("loads the editor only when Edit is clicked", async ({ page }) => {
    const editorChunk = /\/editor\.[\w-]+\.js$/;
    const scripts: string[] = [];
    page.on("request", (request) => scripts.push(request.url()));
    await page.goto("/");
    await liveOutput(page, "strong-b-example-1");
    expect(scripts.filter((url) => editorChunk.test(url))).toEqual([]);
    const example = page.locator("#strong-b-example-1");
    const loaded = page.waitForRequest(editorChunk);
    await example.getByRole("button", { name: "Edit code" }).click();
    await loaded;
    await expect(example.getByRole("textbox", { name: /Edit example/ })).toBeFocused();
  });
});

// docs/adr/0013: PostHog, cookieless, is the page's only third-party request. Test builds have
// no key, so the test hands the page one, and PostHog's host answers from the test.
test.describe("analytics", () => {
  // In WebKit the page's requests go through the service worker, where page.route doesn't see them,
  // so PostHog's host would get real requests and a blocked one would still go out.
  test.use({ serviceWorkers: "block" });
  const posthogHost = "https://eu.i.posthog.com";
  const posthog = `${posthogHost}/**`;
  // PostHog drops events from a browser that says it's automated, through navigator.webdriver or,
  // in headless Chromium, a "HeadlessChrome" brand.
  // The key goes on <body> as soon as it exists, before the page's script runs, as a real build has it.
  const withKey = (page: Page) =>
    page.addInitScript(() => {
      Object.defineProperty(navigator, "webdriver", { get: () => false });
      Object.defineProperty(navigator, "userAgentData", { get: () => undefined });
      new MutationObserver((_, observer) => {
        if (!document.body) return;
        document.body.dataset.posthogKey = "phc_test";
        observer.disconnect();
      }).observe(document, { childList: true, subtree: true });
    });

  // Runs in the page. Hands sendBeacon the bytes of a Blob instead of the Blob, because Playwright's
  // WebKit gives a route no body for a Blob: https://github.com/microsoft/playwright/issues/6479.
  // Recheck that issue on each Playwright update; the test "Playwright's WebKit still hides Blob
  // request bodies" fails once this can go.
  function sendBeaconBlobsAsBytes(): void {
    const send = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = (url, data) => {
      if (!(data instanceof Blob)) return send(url, data);
      // Unlike the real call, this returns true at once and sends a moment later.
      data.arrayBuffer().then(
        (bytes) => send(url, new Uint8Array(bytes)),
        () => send(url, data),
      );
      return true;
    };
  }

  // PostHog sends what it holds when the page is hidden with sendBeacon and a Blob body.
  async function readBeaconBodiesInWebKit(page: Page, browserName: string): Promise<void> {
    if (browserName === "webkit") await page.addInitScript(sendBeaconBlobsAsBytes);
  }

  type Sent = { event: string; properties: Record<string, unknown> };
  // Every event the page sends PostHog, unpacked from its gzipped batches; PostHog itself isn't reached.
  async function collectEvents(page: Page): Promise<Sent[]> {
    const events: Sent[] = [];
    await page.route(posthog, async (route) => {
      const body = route.request().postDataBuffer();
      try {
        if (body) {
          const text = (body[0] === 0x1f && body[1] === 0x8b ? gunzipSync(body) : body).toString();
          events.push(...[JSON.parse(text)].flat().flatMap((data) => data.batch ?? [data]));
        }
      } finally {
        await route.fulfill({ json: { status: 1 } });
      }
    });
    return events;
  }

  async function useThePage(page: Page, { reload = true } = {}): Promise<void> {
    if (reload) await page.goto("/");
    await liveOutput(page, "strong-b-example-1");
    await page.getByLabel("Search elements and attributes").fill("dialog");
    await expect(entry(page, "dialog")).toBeVisible();
    await page.getByLabel("Search elements and attributes").fill("");
    const example = page.locator("#strong-b-example-1");
    await example.getByRole("button", { name: "Copy code" }).click();
    await example.getByRole("button", { name: "Edit code" }).click();
    await expect(example.getByRole("textbox", { name: /Edit example/ })).toBeFocused();
  }

  test("sends requests only to the site and PostHog's EU host, and stores nothing", async ({ page, context, baseURL }) => {
    const hosts = new Set<string>();
    page.on("request", (request) => request.frame() === page.mainFrame() && !request.url().startsWith("data:") && hosts.add(new URL(request.url()).origin));
    await withKey(page);
    await page.route(posthog, (route) => route.fulfill({ json: { status: 1 } }));
    const sent = page.waitForRequest((request) => request.url().startsWith("https://eu.i.posthog.com/"));
    await useThePage(page);
    await sent;
    expect([...hosts].sort()).toEqual([new URL(baseURL!).origin, "https://eu.i.posthog.com"].sort());
    expect(await context.cookies()).toEqual([]);
    expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);
  });

  test("reports the reader's web vitals once the page is hidden", async ({ page, browserName }) => {
    await withKey(page);
    await readBeaconBodiesInWebKit(page, browserName);
    const events = await collectEvents(page);
    await page.goto("/");
    // web-vitals reports LCP at the first click or key press after PostHog starts, or when the page
    // is hidden. The hiding below is the test's own event, which web-vitals ignores for LCP, so the
    // clicks wait for PostHog.
    await expect.poll(() => events.some((event) => event.event === "$pageview")).toBe(true);
    await useThePage(page, { reload: false });
    // Leaving the page hides it, which is when the browser settles CLS and INP.
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { get: () => "hidden", configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    const vitals = () =>
      events
        .filter((event) => event.event === "$web_vitals")
        .flatMap((event) => Object.keys(event.properties).filter((key) => key.endsWith("_value")))
        .sort();
    // Only Chromium measures layout shifts, so Firefox and WebKit readers send no CLS.
    const expected = ["$web_vitals_FCP_value", "$web_vitals_INP_value", "$web_vitals_LCP_value"];
    if (browserName === "chromium") expected.unshift("$web_vitals_CLS_value");
    await expect.poll(vitals, { timeout: 15_000 }).toEqual(expected);
  });

  // Loads the page and clicks the search box before PostHog starts: PostHog's scripts wait until the
  // click is done. The hold is in place before the page loads, so a slow runner can't let them
  // through before the click.
  async function clickBeforePostHogStarts(page: Page): Promise<void> {
    let clickDone = () => {};
    const clicked = new Promise<void>((resolve) => (clickDone = resolve));
    const held: string[] = [];
    await page.route(/\/_astro\/(module|web-vitals|exception-autocapture)\.[\w-]+\.js$/, async (route) => {
      held.push(new URL(route.request().url()).pathname.split("/").at(-1)!.split(".")[0]);
      await clicked;
      await route.continue();
    });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.getByLabel("Search elements and attributes").click();
    clickDone();
    // PostHog's client and its web-vitals code went through the hold, so the click came first.
    await expect.poll(() => held).toEqual(expect.arrayContaining(["module", "web-vitals"]));
  }

  const hasLCP = (events: Sent[]) => events.some((event) => event.event === "$web_vitals" && "$web_vitals_LCP_value" in event.properties);

  // https://github.com/martinfrancois/html-cheat-sheet/issues/24: the browser stops recording LCP at
  // the reader's first click, and PostHog still gets the LCP it recorded before.
  test("reports LCP when the reader clicks before PostHog starts", async ({ page }) => {
    await withKey(page);
    const events = await collectEvents(page);
    await clickBeforePostHogStarts(page);
    await expect.poll(() => events.some((event) => event.event === "$pageview")).toBe(true);
    // Typing, a further click, or leaving the page tells web-vitals that LCP is final.
    await page.getByLabel("Search elements and attributes").pressSequentially("dialog");
    await expect.poll(() => hasLCP(events), { timeout: 15_000 }).toBe(true);
  });

  test("reports LCP when the reader clicks before PostHog starts and then leaves", async ({ page, browserName }) => {
    test.skip(browserName !== "firefox", "Playwright doesn't see the requests a closing page sends in Chromium and WebKit");
    await withKey(page);
    const events = await collectEvents(page);
    await clickBeforePostHogStarts(page);
    await expect.poll(() => events.some((event) => event.event === "$pageview")).toBe(true);
    // Leaving hides the page for real, an event from the reader, unlike a dispatched visibilitychange.
    await page.goto("about:blank");
    await expect.poll(() => hasLCP(events), { timeout: 15_000 }).toBe(true);
  });

  // Every body Playwright lets a route read: the three getters 1.64.1 has, and any body getter a later
  // version adds, as the closed pull requests microsoft/playwright#38718 and microsoft/playwright#41888
  // proposed.
  async function readableBodies(request: Request): Promise<string[]> {
    const getters = request as unknown as Record<string, () => unknown>;
    const later = Object.getOwnPropertyNames(Object.getPrototypeOf(request)).filter((name) => name.startsWith("body"));
    const bodies = [request.postData(), request.postDataBuffer(), request.postDataJSON(), ...(await Promise.all(later.map((name) => getters[name]())))];
    return bodies.filter((body) => body != null).map(asText);
  }

  function asText(body: unknown): string {
    if (typeof body === "string") return body;
    if (Buffer.isBuffer(body)) return body.toString();
    return JSON.stringify(body);
  }

  // sendBeaconBlobsAsBytes exists only because of https://github.com/microsoft/playwright/issues/6479.
  // Once this fails, a route can read a Blob body in WebKit, and the workaround can go.
  test("Playwright's WebKit still hides Blob request bodies", async ({ page, browserName }) => {
    test.skip(browserName !== "webkit", "only Playwright's WebKit hides a Blob body from the test");
    const bodies = new Map<string, string[]>();
    await page.route(posthog, async (route) => {
      bodies.set(new URL(route.request().url()).search, await readableBodies(route.request()));
      await route.fulfill({ json: { status: 1 } });
    });
    await page.goto("/");
    const beacon = (url: string) => page.evaluate((target) => navigator.sendBeacon(target, new Blob(['{"sent":true}'], { type: "text/plain" })), url);
    await beacon(`${posthogHost}/e/?blob`);
    await page.evaluate(sendBeaconBlobsAsBytes);
    await beacon(`${posthogHost}/e/?bytes`);
    await expect.poll(() => bodies.size).toBe(2);
    expect(bodies.get("?blob")).toEqual([]);
    // The same beacon through the workaround, so the check above can't pass by losing the beacon.
    expect(bodies.get("?bytes")).toContain('{"sent":true}');
  });

  // docs/adr/0021: a reader whose browser lacks a feature the page needs learns which browsers work,
  // and PostHog learns which features were missing.
  test("tells a reader whose browser is too old, and reports what it lacks", async ({ page }) => {
    await withKey(page);
    await page.addInitScript(() => delete (Set.prototype as { intersection?: unknown }).intersection);
    const events = await collectEvents(page);
    await page.goto("/");
    await expect(page.getByText(/is too old for parts of this page/)).toHaveText(/^Your browser, \S.* \d+(\.\d+)?, is too old for parts of this page\. It works in .+ or newer\.$/);
    await expect
      .poll(() => events.find((event) => event.event === "unsupported_browser")?.properties.missing)
      .toBe("javascript.builtins.Set.intersection");
  });

  test("sends nothing without a PostHog key, also for a browser that's too old", async ({ page }) => {
    const sent: string[] = [];
    const scripts: string[] = [];
    page.on("request", (request) => {
      if (request.url().startsWith("https://eu.i.posthog.com/")) sent.push(request.url());
      if (request.resourceType() === "script") scripts.push(request.url());
    });
    await page.clock.install();
    await page.addInitScript(() => delete (Set.prototype as { intersection?: unknown }).intersection);
    await page.goto("/");
    await expect(page.getByText(/is too old for parts of this page/)).toBeVisible();
    const scriptsBeforeStart = scripts.length;
    // Past the two seconds at which PostHog would start. With a key, the page requests PostHog's
    // scripts before this marker; networkidle can hang here: docs/adr/0023.
    await page.clock.runFor(2_000);
    const marker = "/?after-start";
    await Promise.all([page.waitForRequest(`**${marker}`), page.evaluate((url) => void fetch(url), marker)]);
    expect(scripts.slice(scriptsBeforeStart)).toEqual([]);
    expect(sent).toEqual([]);
  });

  test("reports script errors, also ones from before PostHog started", async ({ page }) => {
    await withKey(page);
    // Thrown by a script in the page just after its own has run, two seconds before PostHog starts.
    // WebKit reports an error from an init script itself only as "Script error.".
    await page.addInitScript(() =>
      addEventListener("DOMContentLoaded", () => {
        const script = document.createElement("script");
        script.textContent = 'throw new Error("thrown before PostHog")';
        document.head.append(script);
      }),
    );
    const events = await collectEvents(page);
    await page.goto("/");
    await expect.poll(() => events.some((event) => event.event === "$pageview")).toBe(true);
    await page.evaluate(() => {
      const script = document.createElement("script");
      script.textContent = 'throw new Error("thrown after PostHog")';
      document.head.append(script);
    });
    const messages = () =>
      events
        .filter((event) => event.event === "$exception")
        .flatMap((event) => (event.properties.$exception_list as { value: string }[]).map((exception) => exception.value))
        .sort();
    await expect.poll(messages).toEqual(["thrown after PostHog", "thrown before PostHog"]);
  });

  test("leaves the page working when PostHog can't be reached", async ({ page }) => {
    const problems: string[] = [];
    page.on("pageerror", (error) => problems.push(String(error)));
    await withKey(page);
    await page.route(posthog, (route) => route.abort());
    const blocked = page.waitForRequest((request) => request.url().startsWith("https://eu.i.posthog.com/"));
    await useThePage(page);
    await blocked;
    expect(problems).toEqual([]);
  });

  // docs/adr/0013: the page works the same when the bundled PostHog chunk can't load. A failed
  // dynamic import must not leave keepError attached or let track() reject unhandled.
  test("cleans up error listeners when the bundled PostHog chunk fails to load", async ({ page }) => {
    const problems: string[] = [];
    page.on("pageerror", (error) => problems.push(String(error)));
    await withKey(page);
    await page.route(/\/_astro\/module\.[\w-]+\.js$/, (route) => route.abort());
    const chunkBlocked = page.waitForRequest(/\/_astro\/module\.[\w-]+\.js$/);
    await useThePage(page);
    await chunkBlocked;
    // Two frames, so an unhandled rejection from the failed import has time to surface.
    await nextFrames(page);
    expect(problems).toEqual([]);
  });
});

test.describe("copying an example", () => {
  test("puts the code on the clipboard", async ({ page, context, browserName }) => {
    test.skip(browserName !== "chromium", "only Chromium lets a test grant clipboard access");
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/");
    const example = page.locator("#strong-b-example-1");
    await example.getByRole("button", { name: "Copy code" }).click();
    await expect(example.getByRole("button", { name: "Copied" })).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain("<b>Aurora 3</b>");
  });
});
