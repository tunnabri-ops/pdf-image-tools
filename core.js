// Pure helpers shared by the browser app and the Node tests.

/**
 * Parse a page-range string like "1-3, 5, 8-10" into sorted unique
 * 1-based page numbers. Throws on invalid input.
 */
export function parsePageRanges(input, totalPages) {
  if (!input || !String(input).trim()) throw new Error("Enter page numbers, e.g. 1-3,5");
  const pages = new Set();
  for (const part of String(input).split(",")) {
    const p = part.trim();
    if (!p) continue;
    const m = p.match(/^(\d+)\s*(?:-\s*(\d+))?$/);
    if (!m) throw new Error(`Invalid page range: "${p}"`);
    let start = parseInt(m[1], 10);
    let end = m[2] ? parseInt(m[2], 10) : start;
    if (start > end) [start, end] = [end, start];
    if (start < 1 || end > totalPages) {
      throw new Error(`Pages must be between 1 and ${totalPages} (got ${p})`);
    }
    for (let i = start; i <= end; i++) pages.add(i);
  }
  if (!pages.size) throw new Error("No pages selected");
  return [...pages].sort((a, b) => a - b);
}

/** Compute output size for a resize, optionally keeping aspect ratio. */
export function computeResizeDimensions(origW, origH, targetW, targetH, keepAspect = true) {
  if (!(origW > 0 && origH > 0)) throw new Error("Invalid original size");
  let w = Math.round(Number(targetW) || 0);
  let h = Math.round(Number(targetH) || 0);
  if (w <= 0 && h <= 0) throw new Error("Enter a width or height");
  if (keepAspect) {
    if (w > 0 && h <= 0) h = Math.round((origH * w) / origW);
    else if (h > 0 && w <= 0) w = Math.round((origW * h) / origH);
    else {
      const scale = Math.min(w / origW, h / origH);
      w = Math.round(origW * scale);
      h = Math.round(origH * scale);
    }
  } else {
    if (w <= 0) w = origW;
    if (h <= 0) h = origH;
  }
  return { width: Math.max(1, w), height: Math.max(1, h) };
}

/** Scale dimensions so the longest side is at most maxSide (never upscale). */
export function fitWithin(width, height, maxSide) {
  if (!maxSide || maxSide <= 0) return { width, height };
  const longest = Math.max(width, height);
  if (longest <= maxSide) return { width, height };
  const s = maxSide / longest;
  return { width: Math.max(1, Math.round(width * s)), height: Math.max(1, Math.round(height * s)) };
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${units[i]}`;
}

/**
 * Join PDF.js text items into readable lines. Items carry a transform
 * matrix; transform[4]/[5] are the x/y position. Items on (nearly) the
 * same y form one line, ordered left to right.
 */
export function joinTextItems(items) {
  const lines = [];
  for (const item of items || []) {
    if (!item || typeof item.str !== "string") continue;
    const x = item.transform?.[4] ?? 0;
    const y = item.transform?.[5] ?? 0;
    let line = lines.find((l) => Math.abs(l.y - y) <= 2);
    if (!line) {
      line = { y, parts: [] };
      lines.push(line);
    }
    line.parts.push({ x, str: item.str });
    if (item.hasEOL) line.y = Number.NEGATIVE_INFINITY; // next item starts a new line
  }
  return lines
    .map((l) => l.parts.sort((a, b) => a.x - b.x).map((p) => p.str).join(" ").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

/** A page with almost no embedded text is probably a scan that needs OCR. */
export function pageTextLooksScanned(text) {
  return String(text || "").replace(/\s/g, "").length < 20;
}

/** Returns an error message, or null when the password pair is acceptable. */
export function validatePassword(password, confirm) {
  if (!password) return "Enter a password.";
  if (password.length < 4) return "Password must be at least 4 characters.";
  if (confirm != null && password !== confirm) return "Passwords do not match.";
  return null;
}

/** Combine per-page text into one document with page markers. */
export function buildTextDocument(pages) {
  return (pages || [])
    .map((p) => `--- Page ${p.page} ---\n${String(p.text || "").trim()}`)
    .join("\n\n")
    .trim();
}

export function sanitizeFilename(name, fallback = "output") {
  const clean = String(name || "")
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(/[^\w\- ]+/g, "")
    .trim()
    .replace(/\s+/g, "-");
  return clean || fallback;
}
