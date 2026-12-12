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
} from "./core.js";

const { PDFDocument } = window.PDFLib;
if (window.pdfjsLib) {
  window.pdfjsLib.GlobalWorkerOptions.workerSrc =
    "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js";
}

const panel = document.getElementById("panel");
const nav = document.getElementById("toolNav");

// --- theme ---
const themeBtn = document.getElementById("themeToggle");
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  themeBtn.textContent = t === "dark" ? "Light" : "Dark";
  try { localStorage.setItem("pit-theme", t); } catch {}
}
setTheme(localStorage.getItem("pit-theme") ||
  (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
themeBtn.addEventListener("click", () =>
  setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark"));

// --- small DOM helpers ---
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

function downloadLink(blob, filename, label) {
  const a = el("a", "dl", label || `Download ${filename}`);
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  return a;
}

function statusBox(parent) {
  const s = el("p", "status");
  parent.append(s);
  return {
    ok(msg) { s.className = "status ok"; s.textContent = msg; },
    err(msg) { s.className = "status err"; s.textContent = msg; },
    busy(msg) { s.className = "status"; s.textContent = msg; },
    clear() { s.textContent = ""; },
  };
}

// A drop zone + file list. `accept` is the input accept string.
// Returns { files, onChange } where files is a live array.
function filePicker(parent, { accept, multiple, hint }) {
  const drop = el("label", "drop");
  drop.innerHTML = `<span class="big">⬆</span>${hint}<br><small>or click to browse</small>`;
  const input = el("input");
  input.type = "file";
  input.accept = accept;
  input.multiple = !!multiple;
  drop.append(input);

  const list = el("ul", "filelist");
  parent.append(drop, list);

  const state = { files: [], onChange: null };

  function render() {
    list.replaceChildren();
    state.files.forEach((f, i) => {
      const li = el("li");
      li.append(el("span", "fname", f.name), el("span", "fsize", formatBytes(f.size)));
      if (multiple && state.files.length > 1) {
        const up = el("button", "icon-btn", "↑");
        up.title = "Move up";
        up.onclick = () => { if (i > 0) { [state.files[i - 1], state.files[i]] = [state.files[i], state.files[i - 1]]; render(); } };
        const down = el("button", "icon-btn", "↓");
        down.title = "Move down";
        down.onclick = () => { if (i < state.files.length - 1) { [state.files[i + 1], state.files[i]] = [state.files[i], state.files[i + 1]]; render(); } };
        li.append(up, down);
      }
      const rm = el("button", "icon-btn", "✕");
      rm.title = "Remove";
      rm.onclick = () => { state.files.splice(i, 1); render(); };
      li.append(rm);
      list.append(li);
    });
    state.onChange?.(state.files);
  }

  function add(fileList) {
    const picked = [...fileList];
    state.files = multiple ? [...state.files, ...picked] : picked.slice(0, 1);
    render();
  }
  input.addEventListener("change", () => { add(input.files); input.value = ""; });
  drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => {
    e.preventDefault();
    drop.classList.remove("over");
    add(e.dataTransfer.files);
  });

  return state;
}

function field(label, control, hint) {
  const wrap = el("label", "field", label);
  wrap.append(control);
  if (hint) wrap.append(el("small", null, hint));
  return wrap;
}
const numInput = (value, min = 1) => {
  const i = el("input");
  i.type = "number"; i.value = value; i.min = min;
  return i;
};
const select = (options, value) => {
  const s = el("select");
  for (const [v, label] of options) {
    const o = el("option", null, label);
    o.value = v;
    s.append(o);
  }
  if (value) s.value = value;
  return s;
};

async function loadImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
    return img;
  } finally {
    // keep the URL alive until the image is drawn; revoke lazily
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}

function canvasBlob(canvas, type, quality) {
  return new Promise((res, rej) =>
    canvas.toBlob((b) => (b ? res(b) : rej(new Error("Could not encode image"))), type, quality));
}

function drawToCanvas(img, width, height, rotateDeg = 0, crop = null) {
  const src = crop || { x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight };
  const swap = rotateDeg % 180 !== 0;
  const canvas = el("canvas");
  canvas.width = swap ? height : width;
  canvas.height = swap ? width : height;
  const ctx = canvas.getContext("2d");
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((rotateDeg * Math.PI) / 180);
  ctx.drawImage(img, src.x, src.y, src.w, src.h, -width / 2, -height / 2, width, height);
  return canvas;
}

// Heavy libraries (encryption, background removal, OCR) load on first use
// only, so the page itself stays light.
const loadedScripts = new Map();
function loadScript(src) {
  if (!loadedScripts.has(src)) {
    loadedScripts.set(src, new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error("Could not load a required library — check your connection and try again."));
      document.head.append(s);
    }));
  }
  return loadedScripts.get(src);
}

function showImageResult(out, blob, filename, note) {
  out.replaceChildren();
  const img = el("img", "preview");
  img.src = URL.createObjectURL(blob);
  img.alt = "Result preview";
  out.append(img, el("p", null, note), downloadLink(blob, filename));
}

// --- tools ---

function mergeTool(root) {
  root.append(el("h2", null, "Merge PDFs"), el("p", "sub", "একাধিক PDF এক ফাইলে জোড়া দিন। Order matters — use ↑ ↓ to rearrange."));
  const picker = filePicker(root, { accept: "application/pdf", multiple: true, hint: "Drop PDF files here" });
  const btn = el("button", "primary", "Merge PDFs");
  const status = statusBox(root);
  const out = el("div", "output");
  root.append(btn, out);

  btn.onclick = async () => {
    if (picker.files.length < 2) return status.err("Add at least two PDF files.");
    btn.disabled = true;
    status.busy("Merging…");
    try {
      const merged = await PDFDocument.create();
      for (const f of picker.files) {
        const src = await PDFDocument.load(await f.arrayBuffer());
        const pages = await merged.copyPages(src, src.getPageIndices());
        pages.forEach((p) => merged.addPage(p));
      }
      const bytes = await merged.save();
      const blob = new Blob([bytes], { type: "application/pdf" });
      out.replaceChildren(
        el("p", null, `${merged.getPageCount()} pages · ${formatBytes(blob.size)}`),
        downloadLink(blob, "merged.pdf"));
      status.ok("Done.");
    } catch (e) {
      status.err(`Could not merge: ${e.message}`);
    } finally { btn.disabled = false; }
  };
}

function splitTool(root) {
  root.append(el("h2", null, "Split PDF"), el("p", "sub", "নির্দিষ্ট পৃষ্ঠা আলাদা করুন, যেমন 1-3, 5, 8-10।"));
  const picker = filePicker(root, { accept: "application/pdf", multiple: false, hint: "Drop a PDF here" });
  const range = el("input");
  range.type = "text"; range.placeholder = "1-3,5";
  const separate = el("input");
  separate.type = "checkbox";
  const row = el("div", "row");
  row.append(field("Pages to extract", range),
    (() => { const l = el("label", "check"); l.append(separate, "Every page as a separate file"); return l; })());
  const btn = el("button", "primary", "Split PDF");
  const status = statusBox(root);
  const out = el("div", "output");
  root.append(row, btn, out);

  btn.onclick = async () => {
    const file = picker.files[0];
    if (!file) return status.err("Add a PDF first.");
    btn.disabled = true;
    status.busy("Working…");
    try {
      const src = await PDFDocument.load(await file.arrayBuffer());
      const total = src.getPageCount();
      const base = sanitizeFilename(file.name, "document");
      out.replaceChildren();
      if (separate.checked) {
        for (let i = 0; i < total; i++) {
          const doc = await PDFDocument.create();
          const [page] = await doc.copyPages(src, [i]);
          doc.addPage(page);
          const blob = new Blob([await doc.save()], { type: "application/pdf" });
          out.append(downloadLink(blob, `${base}-page-${i + 1}.pdf`, `Page ${i + 1} (${formatBytes(blob.size)})`));
        }
        status.ok(`Split into ${total} files.`);
      } else {
        const pages = parsePageRanges(range.value, total);
        const doc = await PDFDocument.create();
        const copied = await doc.copyPages(src, pages.map((p) => p - 1));
        copied.forEach((p) => doc.addPage(p));
        const blob = new Blob([await doc.save()], { type: "application/pdf" });
        out.append(el("p", null, `${pages.length} of ${total} pages · ${formatBytes(blob.size)}`),
          downloadLink(blob, `${base}-pages.pdf`));
        status.ok("Done.");
      }
    } catch (e) {
      status.err(e.message);
    } finally { btn.disabled = false; }
  };
}

function imagesToPdfTool(root) {
  root.append(el("h2", null, "Images to PDF"), el("p", "sub", "ছবিগুলোকে একটা PDF বানান। Each image becomes one page."));
  const picker = filePicker(root, { accept: "image/*", multiple: true, hint: "Drop images here" });
  const pageSize = select([["fit", "Fit image"], ["a4", "A4"], ["letter", "Letter"]], "fit");
  const margin = numInput(24, 0);
  const row = el("div", "row");
  row.append(field("Page size", pageSize), field("Margin (pt)", margin));
  const btn = el("button", "primary", "Create PDF");
  const status = statusBox(root);
  const out = el("div", "output");
  root.append(row, btn, out);

  btn.onclick = async () => {
    if (!picker.files.length) return status.err("Add at least one image.");
    btn.disabled = true;
    status.busy("Building PDF…");
    try {
      const doc = await PDFDocument.create();
      const sizes = { a4: [595.28, 841.89], letter: [612, 792] };
      const m = Math.max(0, Number(margin.value) || 0);
      for (const f of picker.files) {
        let embedded;
        if (f.type === "image/jpeg") embedded = await doc.embedJpg(await f.arrayBuffer());
        else if (f.type === "image/png") embedded = await doc.embedPng(await f.arrayBuffer());
        else {
          // WebP/GIF/etc: re-encode through canvas first
          const img = await loadImage(f);
          const blob = await canvasBlob(drawToCanvas(img, img.naturalWidth, img.naturalHeight), "image/png");
          embedded = await doc.embedPng(await blob.arrayBuffer());
        }
        let pageW, pageH, drawW, drawH;
        if (pageSize.value === "fit") {
          pageW = embedded.width + m * 2;
          pageH = embedded.height + m * 2;
          drawW = embedded.width; drawH = embedded.height;
        } else {
          [pageW, pageH] = sizes[pageSize.value];
          const scale = Math.min((pageW - m * 2) / embedded.width, (pageH - m * 2) / embedded.height);
          drawW = embedded.width * scale; drawH = embedded.height * scale;
        }
        const page = doc.addPage([pageW, pageH]);
        page.drawImage(embedded, { x: (pageW - drawW) / 2, y: (pageH - drawH) / 2, width: drawW, height: drawH });
      }
      const blob = new Blob([await doc.save()], { type: "application/pdf" });
      out.replaceChildren(el("p", null, `${doc.getPageCount()} pages · ${formatBytes(blob.size)}`),
        downloadLink(blob, "images.pdf"));
      status.ok("Done.");
    } catch (e) {
      status.err(`Could not create PDF: ${e.message}`);
    } finally { btn.disabled = false; }
  };
}

function pdfToImagesTool(root) {
  root.append(el("h2", null, "PDF to Images"), el("p", "sub", "প্রতিটা পৃষ্ঠা ছবি হিসেবে নামান।"));
  const picker = filePicker(root, { accept: "application/pdf", multiple: false, hint: "Drop a PDF here" });
  const scale = select([["1", "Normal (1×)"], ["2", "High (2×)"], ["3", "Very high (3×)"]], "2");
  const format = select([["image/png", "PNG"], ["image/jpeg", "JPG"]], "image/png");
  const row = el("div", "row");
  row.append(field("Quality", scale), field("Format", format));
  const btn = el("button", "primary", "Convert pages");
  const status = statusBox(root);
  const out = el("div", "output");
  root.append(row, btn, out);

  btn.onclick = async () => {
    const file = picker.files[0];
    if (!file) return status.err("Add a PDF first.");
    if (!window.pdfjsLib) return status.err("PDF renderer failed to load — check your connection and reload.");
    btn.disabled = true;
    out.replaceChildren();
    try {
      const pdf = await window.pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
      const base = sanitizeFilename(file.name, "document");
      const ext = format.value === "image/png" ? "png" : "jpg";
      const grid = el("div", "thumbs");
      out.append(grid);
      for (let i = 1; i <= pdf.numPages; i++) {
        status.busy(`Rendering page ${i} of ${pdf.numPages}…`);
        const page = await pdf.getPage(i);
        const viewport = page.getViewport({ scale: Number(scale.value) });
        const canvas = el("canvas");
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
        const blob = await canvasBlob(canvas, format.value, 0.92);
        const card = el("div", "thumb");
        const img = el("img");
        img.src = URL.createObjectURL(blob);
        img.alt = `Page ${i}`;
        card.append(img, el("div", null, `Page ${i} · ${formatBytes(blob.size)}`),
          downloadLink(blob, `${base}-page-${i}.${ext}`, "Download"));
        grid.append(card);
      }
      status.ok(`Done — ${pdf.numPages} pages.`);
    } catch (e) {
      status.err(`Could not convert: ${e.message}`);
    } finally { btn.disabled = false; }
  };
}

// Shared shell for the single-image tools: picker, controls, run button.
function imageTool(root, { title, sub, controls, run }) {
  root.append(el("h2", null, title), el("p", "sub", sub));
  const picker = filePicker(root, { accept: "image/*", multiple: false, hint: "Drop an image here" });
  const row = el("div", "row");
  const fields = controls(row);
  const btn = el("button", "primary", "Apply");
  const status = statusBox(root);
  const out = el("div", "output");
  root.append(row, btn, out);

  picker.onChange = async (files) => {
    if (!files[0]) return;
    try {
      const img = await loadImage(files[0]);
      fields.onImage?.(img, files[0]);
      status.ok(`${files[0].name} · ${img.naturalWidth}×${img.naturalHeight} · ${formatBytes(files[0].size)}`);
    } catch { status.err("That file could not be read as an image."); }
  };

  btn.onclick = async () => {
    const file = picker.files[0];
    if (!file) return status.err("Add an image first.");
    btn.disabled = true;
    status.busy("Working…");
    try {
      const img = await loadImage(file);
      const { blob, filename, note } = await run(img, file, fields);
      showImageResult(out, blob, filename, note);
      status.ok("Done.");
    } catch (e) {
      status.err(e.message);
    } finally { btn.disabled = false; }
  };
}

const extFor = (type) => ({ "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" }[type] || "png");

function resizeTool(root) {
  imageTool(root, {
    title: "Resize Image",
    sub: "ছবির মাপ বদলান। Leave one side empty to keep the shape.",
    controls(row) {
      const width = numInput("");
      const height = numInput("");
      const keep = el("input");
      keep.type = "checkbox"; keep.checked = true;
      const format = select([["image/png", "PNG"], ["image/jpeg", "JPG"], ["image/webp", "WebP"]], "image/png");
      row.append(field("Width (px)", width), field("Height (px)", height),
        (() => { const l = el("label", "check"); l.append(keep, "Keep aspect ratio"); return l; })(),
        field("Format", format));
      return { width, height, keep, format,
        onImage(img) { width.value = img.naturalWidth; height.value = img.naturalHeight; } };
    },
    async run(img, file, f) {
      const { width, height } = computeResizeDimensions(
        img.naturalWidth, img.naturalHeight, f.width.value, f.height.value, f.keep.checked);
      const blob = await canvasBlob(drawToCanvas(img, width, height), f.format.value, 0.92);
      return { blob, filename: `${sanitizeFilename(file.name, "image")}-${width}x${height}.${extFor(f.format.value)}`,
        note: `${img.naturalWidth}×${img.naturalHeight} → ${width}×${height} · ${formatBytes(blob.size)}` };
    },
  });
}

function compressTool(root) {
  imageTool(root, {
    title: "Compress Image",
    sub: "ছবির সাইজ কমান। Lower quality = smaller file.",
    controls(row) {
      const quality = el("input");
      quality.type = "range"; quality.min = 10; quality.max = 95; quality.value = 75;
      const qLabel = el("span", null, "75%");
      quality.oninput = () => qLabel.textContent = `${quality.value}%`;
      const maxSide = select([["0", "Keep size"], ["1920", "Max 1920px"], ["1280", "Max 1280px"], ["800", "Max 800px"]], "0");
      const format = select([["image/jpeg", "JPG"], ["image/webp", "WebP"]], "image/jpeg");
      row.append(field("Quality", quality), qLabel, field("Resize", maxSide), field("Format", format));
      return { quality, maxSide, format };
    },
    async run(img, file, f) {
      const { width, height } = fitWithin(img.naturalWidth, img.naturalHeight, Number(f.maxSide.value));
      const blob = await canvasBlob(drawToCanvas(img, width, height), f.format.value, Number(f.quality.value) / 100);
      const saved = Math.max(0, Math.round((1 - blob.size / file.size) * 100));
      return { blob, filename: `${sanitizeFilename(file.name, "image")}-compressed.${extFor(f.format.value)}`,
        note: `${formatBytes(file.size)} → ${formatBytes(blob.size)} (${saved}% smaller) · ${width}×${height}` };
    },
  });
}

function convertTool(root) {
  imageTool(root, {
    title: "Convert Image",
    sub: "PNG, JPG আর WebP-র মধ্যে বদলান।",
    controls(row) {
      const format = select([["image/png", "PNG"], ["image/jpeg", "JPG"], ["image/webp", "WebP"]], "image/webp");
      const quality = el("input");
      quality.type = "range"; quality.min = 10; quality.max = 100; quality.value = 90;
      row.append(field("Convert to", format), field("Quality (JPG/WebP)", quality));
      return { format, quality };
    },
    async run(img, file, f) {
      const canvas = drawToCanvas(img, img.naturalWidth, img.naturalHeight);
      if (f.format.value === "image/jpeg") {
        // JPG has no transparency; flatten onto white instead of black.
        const flat = el("canvas");
        flat.width = canvas.width; flat.height = canvas.height;
        const ctx = flat.getContext("2d");
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, flat.width, flat.height);
        ctx.drawImage(canvas, 0, 0);
        const blob = await canvasBlob(flat, f.format.value, Number(f.quality.value) / 100);
        return { blob, filename: `${sanitizeFilename(file.name, "image")}.jpg`,
          note: `${formatBytes(file.size)} → ${formatBytes(blob.size)}` };
      }
      const blob = await canvasBlob(canvas, f.format.value, Number(f.quality.value) / 100);
      return { blob, filename: `${sanitizeFilename(file.name, "image")}.${extFor(f.format.value)}`,
        note: `${formatBytes(file.size)} → ${formatBytes(blob.size)}` };
    },
  });
}

function rotateCropTool(root) {
  imageTool(root, {
    title: "Rotate & Crop",
    sub: "ছবি ঘোরান বা কেটে নিন। Crop values are percentages of the original.",
    controls(row) {
      const rotate = select([["0", "No rotation"], ["90", "90° right"], ["180", "180°"], ["270", "90° left"]], "0");
      const left = numInput(0, 0), top = numInput(0, 0), width = numInput(100, 1), height = numInput(100, 1);
      for (const i of [left, top, width, height]) i.max = 100;
      row.append(field("Rotate", rotate), field("Crop left %", left), field("Crop top %", top),
        field("Crop width %", width), field("Crop height %", height));
      return { rotate, left, top, width, height };
    },
    async run(img, file, f) {
      const pct = (v, total) => Math.round((Math.min(100, Math.max(0, Number(v) || 0)) / 100) * total);
      const crop = {
        x: pct(f.left.value, img.naturalWidth),
        y: pct(f.top.value, img.naturalHeight),
        w: Math.max(1, pct(f.width.value, img.naturalWidth)),
        h: Math.max(1, pct(f.height.value, img.naturalHeight)),
      };
      crop.w = Math.min(crop.w, img.naturalWidth - crop.x);
      crop.h = Math.min(crop.h, img.naturalHeight - crop.y);
      if (crop.w < 1 || crop.h < 1) throw new Error("Crop area is outside the image.");
      const type = file.type === "image/jpeg" ? "image/jpeg" : "image/png";
      const canvas = drawToCanvas(img, crop.w, crop.h, Number(f.rotate.value), crop);
      const blob = await canvasBlob(canvas, type, 0.92);
      return { blob, filename: `${sanitizeFilename(file.name, "image")}-edited.${extFor(type)}`,
        note: `Result ${canvas.width}×${canvas.height} · ${formatBytes(blob.size)}` };
    },
  });
}

function passwordTool(root) {
  root.append(el("h2", null, "PDF Password"),
    el("p", "sub", "PDF-এ পাসওয়ার্ড দিন অথবা পাসওয়ার্ড খুলুন। Protection uses AES-256 encryption. Removing a password needs the current password — this tool cannot crack or guess one."));
  const picker = filePicker(root, { accept: "application/pdf", multiple: false, hint: "Drop a PDF here" });
  const mode = select([["add", "Add password"], ["remove", "Remove password"]], "add");
  const password = el("input");
  password.type = "password";
  password.autocomplete = "new-password";
  const confirm = el("input");
  confirm.type = "password";
  confirm.autocomplete = "new-password";
  const confirmField = field("Repeat password", confirm);
  const row = el("div", "row");
  row.append(field("Action", mode), field("Password", password), confirmField);
  mode.onchange = () => { confirmField.style.display = mode.value === "add" ? "" : "none"; };
  const btn = el("button", "primary", "Apply");
  const status = statusBox(root);
  const out = el("div", "output");
  root.append(row, btn, out);

  btn.onclick = async () => {
    const file = picker.files[0];
    if (!file) return status.err("Add a PDF first.");
    if (mode.value === "add") {
      const problem = validatePassword(password.value, confirm.value);
      if (problem) return status.err(problem);
    }
    btn.disabled = true;
    status.busy("Loading encryption library…");
    try {
      // @cantoo/pdf-lib is a pdf-lib fork with real AES-256 encryption.
      // It replaces window.PDFLib, but the other tools already captured
      // their own reference at page load, so they are unaffected.
      await loadScript("https://cdn.jsdelivr.net/npm/@cantoo/pdf-lib@2.11.1/dist/pdf-lib.min.js");
      const CantooPDF = window.PDFLib.PDFDocument;
      const bytes = await file.arrayBuffer();
      const base = sanitizeFilename(file.name, "document");
      status.busy("Working…");
      let blob, filename, note;
      if (mode.value === "add") {
        const probe = await CantooPDF.load(bytes, { ignoreEncryption: true });
        if (probe.isEncrypted) throw new Error("This PDF is already password-protected. Remove its password first.");
        const doc = await CantooPDF.load(bytes);
        doc.encrypt({ userPassword: password.value, ownerPassword: password.value });
        blob = new Blob([await doc.save()], { type: "application/pdf" });
        filename = `${base}-protected.pdf`;
        note = `${doc.getPageCount()} pages · ${formatBytes(blob.size)} · keep the password safe, it cannot be recovered`;
      } else {
        const probe = await CantooPDF.load(bytes, { ignoreEncryption: true });
        if (!probe.isEncrypted) throw new Error("This PDF has no password to remove.");
        let doc;
        try {
          doc = await CantooPDF.load(bytes, { password: password.value });
        } catch {
          throw new Error("Wrong password — the PDF could not be opened.");
        }
        // Saving a decrypted document keeps its encryption, so copy the
        // pages into a fresh document instead. Bookmarks and form fields
        // do not carry over.
        const unlocked = await CantooPDF.create();
        const pages = await unlocked.copyPages(doc, doc.getPageIndices());
        pages.forEach((p) => unlocked.addPage(p));
        blob = new Blob([await unlocked.save()], { type: "application/pdf" });
        filename = `${base}-unlocked.pdf`;
        note = `${unlocked.getPageCount()} pages · ${formatBytes(blob.size)} · bookmarks/form fields are not kept`;
      }
      out.replaceChildren(el("p", null, note), downloadLink(blob, filename));
      status.ok("Done.");
    } catch (e) {
      status.err(e.message);
    } finally { btn.disabled = false; }
  };
}

function bgRemoveTool(root) {
  root.append(el("h2", null, "Remove Background"),
    el("p", "sub", "ছবির ব্যাকগ্রাউন্ড মুছে স্বচ্ছ PNG বানান। Works best with a clear person or object in front."));
  const note = el("p", "note",
    "First use downloads an AI model (about 55 MB for Fast, 95 MB for Quality) — after that it is cached in your browser. " +
    "Large images can take a while, especially on phones. The image itself is never uploaded.");
  const picker = filePicker(root, { accept: "image/*", multiple: false, hint: "Drop an image here" });
  const quality = select([["isnet_quint8", "Fast (smaller download)"], ["isnet_fp16", "Quality (bigger download)"]], "isnet_quint8");
  const row = el("div", "row");
  row.append(field("Model", quality));
  const btn = el("button", "primary", "Remove background");
  const status = statusBox(root);
  const out = el("div", "output");
  root.append(note, row, btn, out);

  btn.onclick = async () => {
    const file = picker.files[0];
    if (!file) return status.err("Add an image first.");
    btn.disabled = true;
    status.busy("Loading background-removal library…");
    try {
      const { removeBackground } = await import(
        "https://cdn.jsdelivr.net/npm/@imgly/background-removal@1.7.0/+esm");
      const blob = await removeBackground(file, {
        model: quality.value,
        output: { format: "image/png" },
        progress: (key, current, total) => {
          if (total > 0) {
            const pct = Math.round((current / total) * 100);
            status.busy(key.startsWith("fetch")
              ? `Downloading model… ${pct}%`
              : `Removing background… ${pct}%`);
          }
        },
      });
      out.replaceChildren();
      const img = el("img", "preview checker");
      img.src = URL.createObjectURL(blob);
      img.alt = "Image with background removed";
      out.append(img,
        el("p", null, `Transparent PNG · ${formatBytes(blob.size)}`),
        downloadLink(blob, `${sanitizeFilename(file.name, "image")}-no-bg.png`));
      status.ok("Done.");
    } catch (e) {
      status.err(`Background removal failed: ${e.message}. Try a smaller image, or reload and try again — the model download needs a stable connection.`);
    } finally { btn.disabled = false; }
  };
}

function pdfTextTool(root) {
  root.append(el("h2", null, "PDF to Text"),
    el("p", "sub", "PDF থেকে লেখা তুলুন। Normal PDFs give their text directly; scanned pages are read with OCR (Bangla + English)."));
  const note = el("p", "note",
    "OCR runs in your browser. First OCR use downloads language data (a few MB) and each scanned page takes some seconds. " +
    "Handwriting and blurry scans will not read well.");
  const picker = filePicker(root, { accept: "application/pdf", multiple: false, hint: "Drop a PDF here" });
  const lang = select([["eng+ben", "Bangla + English"], ["ben", "Bangla only"], ["eng", "English only"]], "eng+ben");
  const forceOcr = el("input");
  forceOcr.type = "checkbox";
  const row = el("div", "row");
  row.append(field("OCR language", lang),
    (() => { const l = el("label", "check"); l.append(forceOcr, "Use OCR for every page"); return l; })());
  const btn = el("button", "primary", "Extract text");
  const status = statusBox(root);
  const out = el("div", "output");
  root.append(note, row, btn, out);

  btn.onclick = async () => {
    const file = picker.files[0];
    if (!file) return status.err("Add a PDF first.");
    if (!window.pdfjsLib) return status.err("PDF renderer failed to load — check your connection and reload.");
    btn.disabled = true;
    out.replaceChildren();
    let worker = null;
    try {
      let pdf;
      try {
        pdf = await window.pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
      } catch (e) {
        if (e?.name === "PasswordException") {
          throw new Error("This PDF is password-protected. Remove its password with the PDF Password tool first.");
        }
        throw e;
      }
      const pages = [];
      let ocrPages = 0;
      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        let text = "";
        if (!forceOcr.checked) {
          status.busy(`Reading page ${i} of ${pdf.numPages}…`);
          const content = await page.getTextContent();
          text = joinTextItems(content.items);
        }
        if (forceOcr.checked || pageTextLooksScanned(text)) {
          if (!worker) {
            status.busy("Loading OCR engine and language data…");
            await loadScript("https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js");
            worker = await window.Tesseract.createWorker(lang.value, 1, {
              workerPath: "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/worker.min.js",
              corePath: "https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1",
              langPath: "https://tessdata.projectnaptha.com/4.0.0",
            });
          }
          status.busy(`OCR page ${i} of ${pdf.numPages}…`);
          const viewport = page.getViewport({ scale: 2 });
          const canvas = el("canvas");
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
          const { data } = await worker.recognize(canvas);
          text = data.text.trim();
          ocrPages++;
        }
        pages.push({ page: i, text });
      }
      const full = buildTextDocument(pages);
      const area = el("textarea", "textout");
      area.value = full;
      area.rows = 14;
      area.readOnly = true;
      const copyBtn = el("button", "secondary", "Copy text");
      copyBtn.onclick = async () => {
        try {
          await navigator.clipboard.writeText(full);
          status.ok("Text copied.");
        } catch {
          area.select();
          status.err("Copy was blocked by the browser — the text is selected, press Ctrl+C.");
        }
      };
      const blob = new Blob([full], { type: "text/plain;charset=utf-8" });
      const btnRow = el("div", "btnrow");
      btnRow.append(copyBtn, downloadLink(blob, `${sanitizeFilename(file.name, "document")}.txt`, "Download .txt"));
      out.append(area, btnRow);
      status.ok(ocrPages
        ? `Done — ${pdf.numPages} pages (${ocrPages} read with OCR).`
        : `Done — ${pdf.numPages} pages, text taken directly from the PDF.`);
    } catch (e) {
      status.err(e.message);
    } finally {
      if (worker) await worker.terminate().catch(() => {});
      btn.disabled = false;
    }
  };
}

const TOOLS = [
  { id: "merge", icon: "⧉", name: "Merge PDF", bn: "PDF জোড়া দিন", run: mergeTool },
  { id: "split", icon: "✂", name: "Split PDF", bn: "PDF আলাদা করুন", run: splitTool },
  { id: "img2pdf", icon: "▦", name: "Images to PDF", bn: "ছবি থেকে PDF", run: imagesToPdfTool },
  { id: "pdf2img", icon: "▤", name: "PDF to Images", bn: "PDF থেকে ছবি", run: pdfToImagesTool },
  { id: "password", icon: "⛨", name: "PDF Password", bn: "পাসওয়ার্ড দিন / খুলুন", run: passwordTool },
  { id: "pdftext", icon: "Aa", name: "PDF to Text", bn: "PDF থেকে লেখা", run: pdfTextTool },
  { id: "resize", icon: "⇲", name: "Resize", bn: "মাপ বদলান", run: resizeTool },
  { id: "compress", icon: "◍", name: "Compress", bn: "সাইজ কমান", run: compressTool },
  { id: "convert", icon: "⇄", name: "Convert", bn: "ফরম্যাট বদলান", run: convertTool },
  { id: "rotate", icon: "⟳", name: "Rotate & Crop", bn: "ঘোরান / কাটুন", run: rotateCropTool },
  { id: "bgremove", icon: "◐", name: "Remove Background", bn: "ব্যাকগ্রাউন্ড মুছুন", run: bgRemoveTool },
];

function openTool(id) {
  const tool = TOOLS.find((t) => t.id === id) || TOOLS[0];
  for (const b of nav.children) b.classList.toggle("active", b.dataset.id === tool.id);
  panel.replaceChildren();
  tool.run(panel);
  history.replaceState(null, "", `#${tool.id}`);
}

for (const tool of TOOLS) {
  const b = el("button", "tool-btn");
  b.dataset.id = tool.id;
  b.append(el("span", "ico", tool.icon), el("span", "name", tool.name), el("span", "bn", tool.bn));
  b.onclick = () => openTool(tool.id);
  nav.append(b);
}
openTool(location.hash.slice(1) || "merge");
