import assert from "node:assert/strict";
import { test } from "node:test";
import { CODE_LINE, formatExample, preservedLines } from "../src/lib/format-example.ts";

test("keep significant line breaks even after a wrapper or another closing tag", () => {
  const child = "  <span>\n    text\n  </span>";
  for (const prefix of ["<pre>", "<div><pre>", "<textarea>x</textarea><pre>"]) {
    const code = [prefix, child, "</pre>", ...(prefix.startsWith("<div>") ? ["</div>"] : [])].join("\n");
    assert.equal(formatExample(code), code);
  }
  assert.equal(formatExample(child), "  <span>text</span>");
});

test("a preserved element keeps its lines, also behind another opening tag", () => {
  for (const [open, close] of [["<template>", "</template>"], ["<textarea>", "</textarea>"], ["<figure><pre>", "</pre></figure>"]]) {
    const code = [open, "  <p>", "    Hello", "  </p>", "  <img", '    alt="">', close].join("\n");
    assert.equal(formatExample(code), code);
  }
  assert.deepEqual([...preservedLines(["<figure><pre>", "  line 1", "</pre></figure>"])], [1, 2]);
  assert.deepEqual([...preservedLines(["<pre>one line</pre>", "<p>text</p>"])], []);
});

test("a short start tag joins and a line over the limit splits between words", () => {
  assert.equal(formatExample('<img\n  src="a.png"\n  alt="">'), '<img src="a.png" alt="">');
  const text = "word ".repeat(20).trim();
  const lines = formatExample(`<p>${text}</p>`).split("\n");
  assert.ok(lines.length > 3 && lines.every((line) => line.length <= CODE_LINE));
  assert.deepEqual([lines[0], lines.at(-1)], ["<p>", "</p>"]);
  assert.equal(lines.slice(1, -1).map((line) => line.trim()).join(" "), text);
});

test("a preserved element ends at its own end tag, also around one of the same type", () => {
  const child = ["  <p>", "    Hello", "  </p>"];
  for (const inner of ["<template></template>", "<template>", "<svg/>"]) {
    const name = inner.startsWith("<svg") ? "svg" : "template";
    const nested = inner === "<template>" ? ["  <template>", "  </template>"] : [`  ${inner}`];
    const code = [`<${name}>`, ...nested, ...child, `</${name}>`].join("\n");
    assert.equal(formatExample(code), code);
  }
  const after = (code: string) => formatExample(`${code}\n${child.join("\n")}`);
  for (const code of [
    '<svg viewBox="0 0 1 1"/>',
    '<script>\n  const tag = "<script>";\n</script>',
    '<template>\n  <script>const tag = "<template>";</script>\n</template>',
    "<!-- Use <pre> for code -->",
    '<svg>\n  <script href="draw.js"/>\n</svg>',
  ])
    assert.equal(after(code), `${code}\n  <p>Hello</p>`);
  for (const inner of ['<script>const tag = "</template>";</script>', "<!-- </template> -->"]) {
    const code = ["<template>", `  ${inner}`, ...child, "</template>"].join("\n");
    assert.equal(formatExample(code), code);
  }
});

test("a preserved element's own start tag joins, its content stays", () => {
  assert.equal(formatExample('<pre\n  class="demo">\n  <b>\n    Hello\n  </b>\n</pre>'), '<pre class="demo">\n  <b>\n    Hello\n  </b>\n</pre>');
});
