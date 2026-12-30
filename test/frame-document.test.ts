import assert from "node:assert/strict";
import { test } from "node:test";
import { frameDocument } from "../src/scripts/frame-document.ts";

const full = `<!doctype html>
<html lang="en">
<head>
  <title>T</title>
</head>
<body>
  <p>Hi</p>
</body>
</html>`;

test("a fragment gets a doctype, and the style and script follow the example", () => {
  const doc = frameDocument("<p>Hi</p>", "light");
  assert.match(doc, /^<!doctype html><base target="_blank"><p>Hi<\/p><style>:root \{ color-scheme: light \}<\/style><script>/);
  assert.match(doc, /<\/script>$/);
});

test("a full document keeps the style in the head and the script in the body", () => {
  const doc = frameDocument(full, "dark");
  assert.match(doc, /<style>:root \{ color-scheme: dark \}<\/style><\/head>/);
  assert.match(doc, /<\/script><\/body>/);
  assert.match(doc, /<\/html>\s*$/);
  assert.equal(doc.includes("</html><style>"), false);
  assert.equal(doc.includes("</html><script>"), false);
});

test("closing tags inside comments, scripts and attributes are not the document's own", () => {
  const inside = `<!-- before </head> and </body> --><iframe title="T" srcdoc="<body></body>"></iframe><script data-end="</script>">const s = "</body>";</script>`;
  const doc = frameDocument(full.replace("<p>Hi</p>", inside), "light");
  assert.ok(doc.includes(inside));
  assert.match(doc, /<\/title>\n<style>[^<]*<\/style><\/head>/);
  assert.match(doc, /<\/script><\/body>\n<\/html>$/);
});

test("only a real crossorigin attribute counts", () => {
  const track = '<track src="a.vtt"></video>';
  assert.ok(frameDocument(`<video title="1 > 0" crossorigin="use-credentials">${track}`, "light").includes('<video title="1 > 0" crossorigin="use-credentials">'));
  assert.ok(frameDocument(`<video title="uses crossorigin here">${track}`, "light").includes('<video crossorigin title="uses crossorigin here">'));
  assert.ok(frameDocument(`<video src=/crossorigin/a.mp4>${track}`, "light").includes("<video crossorigin src=/crossorigin/a.mp4>"));
  assert.ok(frameDocument(`<script-example><video>${track}</script-example><script>1</script>`, "light").includes("<video crossorigin>"));
});

test("a video with a track gets crossorigin when it has none", () => {
  const doc = frameDocument('<video controls><track src="a.vtt"></video>', "light");
  assert.match(doc, /<video crossorigin controls>/);
  assert.equal(doc.includes("crossorigin crossorigin"), false);
});

test("a video that already has crossorigin does not get a second one", () => {
  const doc = frameDocument('<video controls crossorigin="anonymous"><track src="a.vtt"></video>', "light");
  assert.match(doc, /<video controls crossorigin="anonymous">/);
  assert.equal((doc.match(/crossorigin/gi) ?? []).length, 1);
});

test("an example with its own base does not get another base", () => {
  const doc = frameDocument(
    `<!doctype html><html lang="en"><head><title>T</title><base href="images/" target="_blank"></head><body><p>Hi</p></body></html>`,
    "light",
  );
  assert.match(doc, /<base href="images\/" target="_blank">/);
  assert.equal(doc.includes("<head><base target=\"_blank\">"), false);
});
