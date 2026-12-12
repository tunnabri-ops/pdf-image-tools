import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parsePageRanges,
  computeResizeDimensions,
  fitWithin,
  formatBytes,
  sanitizeFilename,
  joinTextItems,
  pageTextLooksScanned,
  validatePassword,
  buildTextDocument,
} from "../core.js";

test("parsePageRanges: ranges, singles, dedupe, sort", () => {
  assert.deepEqual(parsePageRanges("1-3,5", 10), [1, 2, 3, 5]);
  assert.deepEqual(parsePageRanges(" 8-10, 2, 2-3 ", 10), [2, 3, 8, 9, 10]);
  assert.deepEqual(parsePageRanges("4", 4), [4]);
  assert.deepEqual(parsePageRanges("3-1", 5), [1, 2, 3]);
});

test("parsePageRanges: rejects bad input", () => {
  assert.throws(() => parsePageRanges("", 10));
  assert.throws(() => parsePageRanges("abc", 10));
  assert.throws(() => parsePageRanges("0", 10));
  assert.throws(() => parsePageRanges("11", 10));
  assert.throws(() => parsePageRanges("1-99", 10));
});

test("computeResizeDimensions: aspect kept", () => {
  assert.deepEqual(computeResizeDimensions(1600, 900, 800, "", true), { width: 800, height: 450 });
  assert.deepEqual(computeResizeDimensions(1600, 900, "", 450, true), { width: 800, height: 450 });
  assert.deepEqual(computeResizeDimensions(1600, 900, 800, 800, true), { width: 800, height: 450 });
});

test("computeResizeDimensions: exact and invalid", () => {
  assert.deepEqual(computeResizeDimensions(1600, 900, 500, 500, false), { width: 500, height: 500 });
  assert.throws(() => computeResizeDimensions(1600, 900, "", "", true));
});

test("fitWithin never upscales", () => {
  assert.deepEqual(fitWithin(4000, 3000, 1920), { width: 1920, height: 1440 });
  assert.deepEqual(fitWithin(800, 600, 1920), { width: 800, height: 600 });
  assert.deepEqual(fitWithin(800, 600, 0), { width: 800, height: 600 });
});

test("formatBytes", () => {
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(1536), "1.5 KB");
  assert.equal(formatBytes(5 * 1024 * 1024), "5.0 MB");
});

test("sanitizeFilename", () => {
  assert.equal(sanitizeFilename("My Report (final).pdf"), "My-Report-final");
  assert.equal(sanitizeFilename(""), "output");
  assert.equal(sanitizeFilename("photo.JPG"), "photo");
});

const item = (str, x, y, hasEOL = false) => ({ str, transform: [1, 0, 0, 1, x, y], hasEOL });

test("joinTextItems groups by line and orders left to right", () => {
  const items = [
    item("world", 60, 700), item("Hello", 10, 700),
    item("Second line", 10, 680),
    item("  spaced   out ", 10, 660),
  ];
  assert.equal(joinTextItems(items), "Hello world\nSecond line\nspaced out");
  assert.equal(joinTextItems([]), "");
  assert.equal(joinTextItems(null), "");
});

test("joinTextItems respects hasEOL", () => {
  const items = [item("one", 10, 700, true), item("two", 10, 700)];
  assert.equal(joinTextItems(items), "one\ntwo");
});

test("pageTextLooksScanned", () => {
  assert.equal(pageTextLooksScanned(""), true);
  assert.equal(pageTextLooksScanned("  \n 12 "), true);
  assert.equal(pageTextLooksScanned("This page has plenty of real embedded text."), false);
});

test("validatePassword", () => {
  assert.match(validatePassword("", ""), /Enter/);
  assert.match(validatePassword("abc", "abc"), /at least 4/);
  assert.match(validatePassword("abcd", "abce"), /do not match/);
  assert.equal(validatePassword("abcd", "abcd"), null);
  assert.equal(validatePassword("abcd"), null);
});

test("buildTextDocument adds page markers", () => {
  const doc = buildTextDocument([
    { page: 1, text: " First " },
    { page: 2, text: "" },
  ]);
  assert.equal(doc, "--- Page 1 ---\nFirst\n\n--- Page 2 ---");
  assert.equal(buildTextDocument([]), "");
});
