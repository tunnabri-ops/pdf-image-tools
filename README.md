# PDF & Image Tools

Free PDF and image tools that run entirely in your browser. No uploads, no
sign-up, no watermark — your files never leave your device.

**Use it here:** https://tunnabri-ops.github.io/pdf-image-tools/

## Tools

PDF
- Merge several PDFs into one (reorder before merging)
- Split a PDF by page range (`1-3, 5, 8-10`) or into single pages
- Images to PDF (fit-to-image, A4, or Letter pages)
- PDF to images (PNG/JPG, up to 3x rendering quality)
- Add a password (AES-256) or remove one you know
- Extract text — embedded text directly, scanned pages via OCR
  (Bangla + English), copy or download as `.txt`

Images
- Resize with optional aspect-ratio lock
- Compress with quality and max-size controls
- Convert between PNG, JPG and WebP
- Rotate and crop
- Remove the background (transparent PNG)

The interface is English with Bangla labels, works on mobile, and has a
dark mode.

## How it works

Plain HTML/CSS/JavaScript, no build step. PDF editing uses
[pdf-lib](https://pdf-lib.js.org/), PDF rendering uses
[PDF.js](https://mozilla.github.io/pdf.js/), both loaded from a CDN.
Everything else is the Canvas API. Because all processing is local, the
only limit on file size is your device's memory — very large PDFs
(hundreds of MB) may fail on low-end phones.

Three tools load extra libraries on first use only:

- **PDF Password** uses [@cantoo/pdf-lib](https://www.npmjs.com/package/@cantoo/pdf-lib),
  a pdf-lib fork with real AES-256 encryption. Removing a password
  requires knowing it (there is no cracking), and the unlocked copy is
  rebuilt page by page, so bookmarks and form fields do not carry over.
- **Remove Background** uses
  [@imgly/background-removal](https://www.npmjs.com/package/@imgly/background-removal).
  First use downloads the model — about 55 MB (Fast) or 95 MB (Quality)
  including the runtime — then the browser caches it. Large images can
  take a while, especially on phones.
- **PDF to Text** reads embedded text with PDF.js; pages that look like
  scans go through [Tesseract.js](https://tesseract.projectnaptha.com/)
  OCR with Bangla + English language data (a few MB on first use).
  Handwriting and blurry scans will not read well.

## Run locally

Any static server works:

```bash
npx serve .
# or
python3 -m http.server
```

Then open the printed URL. Opening `index.html` directly from disk also
works in most browsers, but a local server is more reliable for modules.

## Tests

Core helpers (page-range parsing, resize math, formatting, text joining,
password validation) are covered by Node's built-in test runner:

```bash
node --test "tests/*.test.mjs"
```

## License

MIT — see [LICENSE](LICENSE).
