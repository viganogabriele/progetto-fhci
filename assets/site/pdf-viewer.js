/*
  Visualizzatore PDF del sito, adattato da quello di polinetworkorg/web
  (src/components/documents/pdf-viewer.tsx, React + react-pdf) a JavaScript senza build.

  Le pagine scorrono una sotto l'altra; si disegnano solo quelle vicine allo schermo, e il testo
  selezionabile e i link si aggiungono quando lo scorrimento si ferma. Ci sono le miniature, tre
  adattamenti (dimensione reale, larghezza, pagina intera), lo zoom, due pagine affiancate quando
  c'è spazio e la ricerca nel testo. Scorciatoie con Ctrl/Cmd: F cerca, G risultato successivo
  (con Maiusc il precedente), + − 0 zoom.

  pdf.js è in assets/site/pdfjs (build «legacy» 6.3.289, la stessa versione del sito di PoliNetwork:
  la build moderna usa API che solo i browser più recenti hanno).
*/
import * as pdfjs from "./pdfjs/pdf.min.mjs";

pdfjs.GlobalWorkerOptions.workerSrc = new URL("./pdfjs/pdf.worker.min.mjs", import.meta.url).href;

// Servono solo ai PDF con font non incorporati o in alfabeti non latini: li prendo dal CDN, alla stessa versione
const CDN = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdfjs.version}/`;
const DOC_OPTIONS = {
  cMapUrl: CDN + "cmaps/",
  cMapPacked: true,
  standardFontDataUrl: CDN + "standard_fonts/",
  wasmUrl: CDN + "wasm/",
};

/** Il margine attorno alle pagine e lo spazio fra l'una e l'altra, come nel CSS (.pdfv-pages) */
const PAGE_MARGIN = 12;
const PAGE_GAP = 12;
/** Finché una pagina non è letta, si suppone A4 verticale */
const ESTIMATED = { width: 595, height: 842 };
const ZOOM_MIN = 0.25;
const ZOOM_MAX = 3;
const ZOOM_STEP = 0.25;
const ZOOM_KEYS = { "+": 1, "=": 1, "-": -1, _: -1, 0: 0 };
/** Quanto aspetta la ricerca dopo l'ultimo tasto */
const SEARCH_DELAY = 250;
/** Dopo quanto lo scorrimento si considera fermo */
const SCROLL_SETTLE = 150;

const $ = (root, sel) => root.querySelector(sel);

function getPageWidth(page, view, fit, zoom, columns) {
  const width = Math.max(1, (view.width - 2 * PAGE_MARGIN - (columns - 1) * PAGE_GAP) / columns);
  const height = Math.max(1, view.height - 2 * PAGE_MARGIN);
  const base =
    fit === "actual" ? page.width : fit === "height" ? Math.min(width, (height * page.width) / page.height) : width;
  return Math.max(1, base * zoom);
}

/** Due pagine intere affiancate, ciascuna grande almeno l'80% di una pagina da sola: sotto, si leggono male */
function fitsTwoPages(view, page) {
  const width = view.width - 2 * PAGE_MARGIN;
  const height = view.height - 2 * PAGE_MARGIN;
  const alone = Math.min(width / page.width, height / page.height);
  const paired = Math.min((width - PAGE_GAP) / 2 / page.width, height / page.height);
  return paired >= 0.8 * alone;
}

/** Limita le dimensioni del canvas: pagine grandi o molto zoomate restano entro i limiti dei telefoni */
function pixelRatio(width, height) {
  return Math.min(window.devicePixelRatio || 1, 2, 4096 / Math.max(width, height));
}

/** Indice della pagina che si trova a `offset` dall'alto: le caselle hanno la loro altezza anche se non disegnate */
function pageAtOffset(slots, offset) {
  let first = 0;
  let last = slots.length - 1;
  while (first < last) {
    const middle = Math.ceil((first + last) / 2);
    if (slots[middle].offsetTop <= offset) first = middle;
    else last = middle - 1;
  }
  return first;
}

// ---------- ricerca (da pdf-search.ts) ----------
function escapeHtml(text) {
  return text.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}

/**
 * Cerca il termine nel testo di una pagina, letterale e senza distinguere le maiuscole. I pezzi di testo sono uniti
 * prima, così si trova anche un risultato diviso fra due pezzi; ogni risultato è numerato da `firstMatch` e diviso
 * nelle parti che ogni pezzo contiene.
 */
function findMatches(items, query, firstMatch = 0) {
  const segments = new Map();
  if (!query) return { count: 0, segments };
  const starts = [];
  let text = "";
  for (const item of items) {
    starts.push(text.length);
    text += item.str + (item.hasEOL ? "\n" : "");
  }
  const expression = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
  let count = 0;
  let index = 0;
  for (const found of text.matchAll(expression)) {
    const match = firstMatch + count++;
    const end = found.index + found[0].length;
    while (index < items.length - 1 && starts[index + 1] <= found.index) index++;
    for (let item = index; item < items.length && starts[item] < end; item++) {
      const from = Math.max(found.index - starts[item], 0);
      const to = Math.min(end - starts[item], items[item].str.length);
      if (to > from) segments.set(item, [...(segments.get(item) || []), { start: from, end: to, match }]);
    }
  }
  return { count, segments };
}

function highlight(text, segments = []) {
  let result = "";
  let offset = 0;
  for (const { start, end, match } of segments) {
    result += `${escapeHtml(text.slice(offset, start))}<mark data-match="${match}">${escapeHtml(text.slice(start, end))}</mark>`;
    offset = end;
  }
  return result + escapeHtml(text.slice(offset));
}

/**
 * Collega il visualizzatore al suo markup (index.html, #pdfv).
 * `onClose` viene chiamato quando chi legge chiede di chiuderlo (pulsante, Esc): decide la pagina, con la cronologia.
 */
export function createPdfViewer(root, { onClose }) {
  const el = {
    title: $(root, "#pdfv-title"),
    close: $(root, "#pdfv-close"),
    thumbsToggle: $(root, "#pdfv-thumbs-toggle"),
    thumbs: $(root, "#pdfv-thumbs"),
    fit: $(root, "#pdfv-fit"),
    two: $(root, "#pdfv-two"),
    zoomIn: $(root, "#pdfv-zoom-in"),
    zoomOut: $(root, "#pdfv-zoom-out"),
    zoomReset: $(root, "#pdfv-zoom-reset"),
    searchToggle: $(root, "#pdfv-search-toggle"),
    searchForm: $(root, "#pdfv-search"),
    searchInput: $(root, "#pdfv-search-input"),
    searchStatus: $(root, "#pdfv-search-status"),
    searchPrev: $(root, "#pdfv-search-prev"),
    searchNext: $(root, "#pdfv-search-next"),
    searchClose: $(root, "#pdfv-search-close"),
    download: $(root, "#pdfv-download"),
    newTab: $(root, "#pdfv-new"),
    viewport: $(root, "#pdfv-viewport"),
    pages: $(root, "#pdfv-pages"),
    message: $(root, "#pdfv-message"),
    prev: $(root, "#pdfv-prev"),
    next: $(root, "#pdfv-next"),
    count: $(root, "#pdfv-count"),
    matchStyle: $(root, "#pdfv-match-style"),
  };

  const wideScreen = matchMedia("(min-width: 64rem)");
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

  // ---------- stato ----------
  let task = null; // caricamento in corso di pdf.js
  let pdf = null;
  let url = null;
  let run = 0; // cresce a ogni documento aperto: i lavori asincroni del precedente si fermano
  let sizes = []; // dimensioni di ogni pagina a scala 1
  let textCache = new Map(); // numero → testo della pagina (per ricerca e livello di testo)
  /** @type {{slot: HTMLElement, box: HTMLElement, number: number, width: number, drawnWidth: number, rendering: any, textLayer: any, layersWidth: number, links: boolean}[]} */
  let pages = [];
  let thumbs = [];
  let fit = "width";
  let zoom = 1;
  let twoChosen = false;
  let twoPages = false;
  let sidebarChosen = null;
  let current = 1;
  let lastVisible = 1;
  let view = { width: 0, height: 0 };
  let nearby = new Set();
  let scrolling = false;
  let scrollFrame = 0;
  let scrollEnd = 0;
  let anchor = null;
  let resizeFrom = null;
  // ricerca
  let searchRun = 0;
  let searched = "";
  let searching = false;
  let searchError = false;
  let matches = []; // la pagina di ogni risultato
  let matchSegments = new Map(); // pagina → (pezzo di testo → parti)
  let chosenMatch = 0;
  let searchTimer = 0;

  const sidebarOpen = () => sidebarChosen ?? wideScreen.matches;
  const columns = () => (twoPages ? 2 : 1);
  const firstSize = () => sizes[0] || ESTIMATED;
  const ready = () => !!pdf && pages.length > 0;

  // ---------- osservatori ----------
  const resizeObserver = new ResizeObserver(([entry]) => {
    if (!entry || !pdf) return;
    const { width, height } = entry.contentRect;
    const next = { width: el.viewport.clientWidth, height: el.viewport.clientHeight };
    if (!width || (next.width === view.width && next.height === view.height)) return;
    saveReadingPosition();
    view = next;
    layout();
  });

  const pageObserver = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        const number = Number(target.dataset.page);
        if (isIntersecting) nearby.add(number);
        else nearby.delete(number);
      }
      syncDrawing();
    },
    // uno schermo e mezzo sopra e sotto: le pagine sono pronte prima di arrivarci, e ancora lì tornando indietro
    { root: el.viewport, rootMargin: "150% 0px" }
  );

  const thumbObserver = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        if (isIntersecting) drawThumb(thumbs[Number(target.dataset.page) - 1]);
      }
    },
    { root: el.thumbs, rootMargin: "160px 0px" }
  );

  // ---------- apertura e chiusura ----------
  async function open(nextUrl, title) {
    if (nextUrl === url) return;
    reset();
    url = nextUrl;
    const mine = ++run;
    el.title.textContent = title;
    el.download.href = url;
    el.download.download = decodeURIComponent(url.split("/").pop() || "documento.pdf");
    el.newTab.href = url;
    setMessage("Carico il PDF…", true);
    // su uno schermo più largo che alto si vede la pagina intera; su un telefono, la sua larghezza
    fit = matchMedia("(min-aspect-ratio: 1/1)").matches ? "height" : "width";
    zoom = 1;
    syncControls();
    resizeObserver.observe(el.viewport);
    try {
      task = pdfjs.getDocument({ url, ...DOC_OPTIONS });
      const loaded = await task.promise;
      if (mine !== run) return;
      pdf = loaded;
      // tutte le dimensioni subito: le caselle hanno già la forma giusta e la pagina non salta mentre si scorre
      sizes = await Promise.all(
        Array.from({ length: pdf.numPages }, (_, i) =>
          pdf.getPage(i + 1).then((p) => {
            const { width, height } = p.getViewport({ scale: 1 });
            return { width, height };
          })
        )
      );
      if (mine !== run) return;
    } catch (error) {
      if (mine !== run) return;
      console.error(error);
      setMessage("Non riesco a mostrare il PDF. Potete aprirlo in una nuova scheda o scaricarlo con i pulsanti in alto.");
      return;
    }
    setMessage("");
    view = { width: el.viewport.clientWidth, height: el.viewport.clientHeight };
    buildPages();
    if (sidebarOpen()) buildThumbs();
    syncControls();
    el.viewport.scrollTop = 0;
    el.viewport.focus({ preventScroll: true });
  }

  function reset() {
    run++;
    searchRun++;
    clearTimeout(searchTimer);
    clearTimeout(scrollEnd);
    cancelAnimationFrame(scrollFrame);
    resizeObserver.disconnect();
    pageObserver.disconnect();
    thumbObserver.disconnect();
    for (const p of pages) cancelPage(p);
    for (const t of thumbs) t.task?.cancel();
    task?.destroy();
    task = null;
    pdf = null;
    url = null;
    sizes = [];
    textCache = new Map();
    pages = [];
    thumbs = [];
    nearby = new Set();
    current = lastVisible = 1;
    anchor = resizeFrom = null;
    scrolling = false;
    el.pages.replaceChildren();
    el.thumbs.replaceChildren();
    closeSearch();
    view = { width: 0, height: 0 };
  }

  function setMessage(text, busy = false) {
    el.message.hidden = !text;
    el.message.classList.toggle("busy", busy);
    el.message.querySelector("span").textContent = text;
    el.message.setAttribute("role", busy || !text ? "status" : "alert");
  }

  // ---------- pagine ----------
  function buildPages() {
    const fragment = document.createDocumentFragment();
    pages = sizes.map((_, i) => {
      const slot = document.createElement("div");
      slot.className = "pdfv-slot";
      slot.dataset.page = String(i + 1);
      const box = document.createElement("div");
      box.className = "pdfv-page";
      slot.append(box);
      fragment.append(slot);
      return { slot, box, number: i + 1, width: 0, drawnWidth: 0, rendering: null, textLayer: null, layersWidth: 0, links: false };
    });
    el.pages.append(fragment);
    layout();
    for (const p of pages) pageObserver.observe(p.slot);
  }

  /** Ricalcola la misura di ogni pagina: dopo un cambio di adattamento, zoom, finestra o colonne */
  function layout() {
    if (!pages.length) return;
    twoPages = twoChosen && twoAvailable();
    el.pages.classList.toggle("two", twoPages);
    const cols = columns();
    for (const p of pages) {
      const size = sizes[p.number - 1];
      const width = getPageWidth(size, view, fit, zoom, cols);
      const height = (width * size.height) / size.width;
      p.width = width;
      p.box.style.width = `${width}px`;
      p.box.style.height = `${height}px`;
      p.box.style.setProperty("--total-scale-factor", String(width / size.width));
      // l'ultima pagina arriva in cima come le altre
      p.slot.style.minHeight = p.number === pages.length ? `${view.height - 2 * PAGE_MARGIN}px` : "";
    }
    restoreReadingPosition();
    syncControls();
    syncDrawing();
  }

  function saveReadingPosition() {
    const slots = el.pages.children;
    if (!slots.length) return;
    const offset = el.viewport.scrollTop + slots[0].offsetTop;
    const slot = slots[pageAtOffset(slots, offset)];
    anchor = { slot, fraction: Math.min(1, (offset - slot.offsetTop) / slot.offsetHeight) };
  }

  function restoreReadingPosition() {
    const saved = anchor;
    anchor = null;
    const first = el.pages.firstElementChild;
    if (!saved || !first) return;
    el.viewport.scrollTop = saved.slot.offsetTop + saved.slot.offsetHeight * saved.fraction - first.offsetTop;

    // le pagine si allargano dal punto dove erano a quello nuovo, come le miniature che si aprono: tutto il blocco
    // è spostato e scalato dove stava, poi lasciato andare. Una trasformazione, senza ricalcolare il layout
    const from = resizeFrom;
    resizeFrom = null;
    if (!from || reducedMotion.matches) return;
    const to = saved.slot.firstElementChild.getBoundingClientRect();
    const scale = from.width / to.width;
    const x = from.left - to.left;
    const y = from.top - to.top;
    if (Math.abs(scale - 1) < 0.005 && Math.abs(x) < 1 && Math.abs(y) < 1) return;
    const origin = el.pages.getBoundingClientRect();
    const transformOrigin = `${to.left - origin.left}px ${to.top - origin.top}px`;
    el.viewport.style.overflowX = "hidden";
    el.pages
      .animate(
        [
          { transformOrigin, transform: `translate(${x}px, ${y}px) scale(${scale})` },
          { transformOrigin, transform: "none" },
        ],
        { duration: 240, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" }
      )
      .finished.catch(() => {})
      .finally(() => el.viewport.style.removeProperty("overflow-x"));
  }

  /** Disegna le pagine vicine allo schermo alla misura giusta e libera le altre */
  function syncDrawing() {
    for (const p of pages) {
      if (!nearby.has(p.number)) {
        if (p.drawnWidth || p.rendering) cancelPage(p, true);
        continue;
      }
      if (p.drawnWidth !== p.width && p.rendering?.width !== p.width) drawPage(p);
      else if (!scrolling && p.drawnWidth === p.width) addLayers(p);
    }
  }

  function cancelPage(p, clear = false) {
    p.rendering?.task.cancel();
    p.rendering = null;
    p.textLayer?.cancel();
    p.textLayer = null;
    if (!clear) return;
    p.drawnWidth = 0;
    p.layersWidth = 0;
    p.links = false;
    // svuota i canvas: decine di pagine disegnate pesano parecchio sui telefoni
    for (const canvas of p.box.querySelectorAll("canvas")) canvas.width = canvas.height = 0;
    p.box.replaceChildren();
  }

  async function drawPage(p) {
    p.rendering?.task.cancel();
    const mine = run;
    const width = p.width;
    const size = sizes[p.number - 1];
    const height = (width * size.height) / size.width;
    // segnaposto finché pdf.js non ha la pagina: la stessa misura non si chiede due volte
    const pending = { width, task: { cancel() {}, promise: null } };
    p.rendering = pending;
    let page;
    try {
      page = await pdf.getPage(p.number);
    } catch {
      return;
    }
    if (mine !== run || p.rendering !== pending || !nearby.has(p.number) || p.width !== width) {
      if (p.rendering === pending) p.rendering = null;
      return;
    }
    const ratio = pixelRatio(width, height);
    const viewport = page.getViewport({ scale: width / size.width });
    const canvas = document.createElement("canvas");
    canvas.className = "pdfv-canvas";
    canvas.width = Math.floor(viewport.width * ratio);
    canvas.height = Math.floor(viewport.height * ratio);
    canvas.setAttribute("aria-hidden", "true");
    const renderTask = page.render({ canvas, viewport, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : null });
    pending.task = renderTask;
    try {
      await renderTask.promise;
    } catch (error) {
      if (p.rendering === pending) p.rendering = null;
      if (mine === run && error?.name !== "RenderingCancelledException") showPageError(p);
      return;
    }
    if (p.rendering !== pending) return;
    p.rendering = null;
    // il disegno precedente resta sotto, allungato, finché non è pronto il nuovo: la pagina non resta mai vuota
    for (const old of p.box.querySelectorAll(".pdfv-canvas")) {
      old.width = old.height = 0;
      old.remove();
    }
    p.box.querySelector(".pdfv-page-error")?.remove();
    p.box.prepend(canvas);
    p.drawnWidth = width;
    if (p.layersWidth !== width) removeLayers(p);
    if (!scrolling) addLayers(p);
  }

  function showPageError(p) {
    if (p.box.querySelector(".pdfv-page-error")) return;
    const note = document.createElement("p");
    note.className = "pdfv-page-error";
    note.setAttribute("role", "alert");
    note.textContent = "Non riesco a mostrare questa pagina a questo zoom. Provate a ridurlo o a scaricare il PDF.";
    p.box.append(note);
  }

  async function getText(number) {
    if (!textCache.has(number)) {
      textCache.set(
        number,
        pdf.getPage(number).then((page) => page.getTextContent())
      );
    }
    return textCache.get(number);
  }

  function removeLayers(p) {
    p.textLayer?.cancel();
    p.textLayer = null;
    p.box.querySelector(".textLayer")?.remove();
    p.box.querySelector(".pdfv-links")?.remove();
    p.layersWidth = 0;
    p.links = false;
    p.textDivs = p.textStrings = null;
    p.painted = false;
  }

  /**
   * Il testo selezionabile e i link costano più del disegno, sullo stesso thread che scorre: si aggiungono quando lo
   * scorrimento si ferma, poi restano finché resta la pagina
   */
  async function addLayers(p) {
    if (p.layersWidth === p.drawnWidth || p.textLayer) return;
    const mine = run;
    const width = p.drawnWidth;
    const size = sizes[p.number - 1];
    let page, content;
    try {
      page = await pdf.getPage(p.number);
      if (mine !== run) return;
      content = await getText(p.number);
    } catch {
      return;
    }
    if (mine !== run || p.drawnWidth !== width || p.layersWidth === width || p.textLayer) return;
    removeLayers(p);
    const container = document.createElement("div");
    container.className = "textLayer";
    const viewport = page.getViewport({ scale: width / size.width });
    const textLayer = new pdfjs.TextLayer({ textContentSource: content, container, viewport });
    p.textLayer = textLayer;
    p.box.append(container);
    try {
      await textLayer.render();
    } catch {
      return;
    }
    if (p.textLayer !== textLayer) return;
    p.textLayer = null;
    p.layersWidth = width;
    p.textDivs = textLayer.textDivs;
    p.textStrings = textLayer.textContentItemsStr;
    paintMatches(p);
    if (!p.links) addLinks(p, page);
  }

  /** I link del PDF, in percentuale della pagina: restano giusti a ogni zoom */
  async function addLinks(p, page) {
    p.links = true;
    const mine = run;
    let annotations;
    try {
      annotations = await page.getAnnotations({ intent: "display" });
    } catch {
      return;
    }
    if (mine !== run || !p.box.isConnected) return;
    const links = annotations.filter((a) => a.subtype === "Link" && (a.url || a.dest));
    if (!links.length) return;
    const [x0, y0, x1, y1] = page.view;
    const w = x1 - x0;
    const h = y1 - y0;
    const layer = document.createElement("div");
    layer.className = "pdfv-links";
    for (const link of links) {
      const [a0, b0, a1, b1] = pdfjs.Util.normalizeRect(link.rect);
      const a = document.createElement("a");
      a.style.left = `${((a0 - x0) / w) * 100}%`;
      a.style.top = `${((y1 - b1) / h) * 100}%`;
      a.style.width = `${((a1 - a0) / w) * 100}%`;
      a.style.height = `${((b1 - b0) / h) * 100}%`;
      if (link.url) {
        a.href = link.url;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.title = link.url;
      } else {
        a.href = "#";
        a.addEventListener("click", (e) => {
          e.preventDefault();
          goToDestination(link.dest);
        });
      }
      layer.append(a);
    }
    p.box.append(layer);
  }

  async function goToDestination(dest) {
    try {
      const explicit = typeof dest === "string" ? await pdf.getDestination(dest) : dest;
      const ref = explicit?.[0];
      const index = typeof ref === "number" ? ref : await pdf.getPageIndex(ref);
      goToPage(index + 1);
    } catch {
      /* destinazione non valida: il link non fa niente */
    }
  }

  // ---------- scorrimento ----------
  function goToPage(number) {
    const target = pages[number - 1];
    const first = el.pages.firstElementChild;
    if (!target || !first) return;
    el.viewport.scrollTo({ top: target.slot.offsetTop - first.offsetTop, behavior: "instant" });
    setCurrent(number);
  }

  function syncPage() {
    scrollFrame = 0;
    const slots = el.pages.children;
    if (!slots.length) return;
    const cols = columns();
    const top = el.viewport.scrollTop + slots[0].offsetTop;
    const index = pageAtOffset(slots, top + 1);
    // le pagine di una riga hanno la stessa cima: la riga conta come la sua pagina di sinistra
    setCurrent(index - (index % cols) + 1);
    const bottom = pageAtOffset(slots, top + el.viewport.clientHeight - 1);
    lastVisible = Math.min(slots.length, bottom - (bottom % cols) + cols);
    syncSearchStatus();
  }

  function setCurrent(number) {
    if (number === current && el.count.dataset.page === String(number)) return;
    thumbs[current - 1]?.button.removeAttribute("aria-current");
    current = number;
    el.count.dataset.page = String(number);
    el.count.textContent = `Pagina ${number} di ${pages.length || "–"}`;
    el.prev.disabled = !ready() || number <= 1;
    el.next.disabled = !ready() || number >= pages.length;
    const thumb = thumbs[number - 1];
    if (thumb) {
      thumb.button.setAttribute("aria-current", "page");
      const top = thumb.button.offsetTop - el.thumbs.offsetTop;
      if (top < el.thumbs.scrollTop || top + thumb.button.offsetHeight > el.thumbs.scrollTop + el.thumbs.clientHeight)
        el.thumbs.scrollTop = Math.max(0, top - 64);
    }
  }

  el.viewport.addEventListener(
    "scroll",
    () => {
      if (!scrollFrame) scrollFrame = requestAnimationFrame(syncPage);
      scrolling = true;
      clearTimeout(scrollEnd);
      scrollEnd = setTimeout(() => {
        scrolling = false;
        syncDrawing();
      }, SCROLL_SETTLE);
    },
    { passive: true }
  );

  // ---------- miniature ----------
  function buildThumbs() {
    if (thumbs.length || !pdf) return;
    const aspect = firstSize().width / firstSize().height;
    const fragment = document.createDocumentFragment();
    thumbs = sizes.map((_, i) => {
      const number = i + 1;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "pdfv-thumb";
      button.dataset.page = String(number);
      button.setAttribute("aria-label", `Vai a pagina ${number}`);
      const frame = document.createElement("span");
      frame.className = "pdfv-thumb-frame";
      frame.style.aspectRatio = String(aspect);
      const label = document.createElement("span");
      label.className = "pdfv-thumb-num";
      label.setAttribute("aria-hidden", "true");
      label.textContent = String(number);
      button.append(frame, label);
      button.addEventListener("click", () => goToPage(number));
      fragment.append(button);
      return { button, frame, number, drawn: false, task: null };
    });
    el.thumbs.append(fragment);
    for (const t of thumbs) thumbObserver.observe(t.button);
    thumbs[current - 1]?.button.setAttribute("aria-current", "page");
  }

  async function drawThumb(t) {
    if (!t || t.drawn || t.task) return;
    const mine = run;
    const width = Math.floor(t.frame.clientWidth);
    if (!width) return;
    t.task = { cancel() {} };
    let page;
    try {
      page = await pdf.getPage(t.number);
    } catch {
      t.task = null;
      return;
    }
    if (mine !== run) return;
    const size = sizes[t.number - 1];
    const viewport = page.getViewport({ scale: width / size.width });
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width * ratio);
    canvas.height = Math.floor(viewport.height * ratio);
    t.task = page.render({ canvas, viewport, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : null });
    try {
      await t.task.promise;
      if (mine !== run) return;
      t.frame.append(canvas);
      t.drawn = true;
    } catch {
      /* annullata o non disegnabile: resta il riquadro bianco */
    }
    t.task = null;
  }

  function toggleSidebar() {
    // aprirle può rimpicciolire le pagine, che ci stanno accanto
    saveReadingPosition();
    const box = anchor?.slot.firstElementChild;
    resizeFrom = box ? box.getBoundingClientRect() : null;
    sidebarChosen = !sidebarOpen();
    if (sidebarChosen) buildThumbs();
    syncControls();
    // il ResizeObserver ricalcola le pagine e ripristina la posizione salvata
  }

  // ---------- adattamento, zoom, due pagine ----------
  function twoAvailable() {
    return wideScreen.matches && view.width > 0 && fitsTwoPages(view, firstSize());
  }

  function relayout() {
    saveReadingPosition();
    layout();
  }

  function changeFit(next) {
    if (next === fit && zoom === 1) return;
    fit = next;
    zoom = 1;
    relayout();
  }

  function changeZoom(next) {
    next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, next));
    if (next === zoom) return;
    zoom = next;
    relayout();
  }

  function syncControls() {
    const on = ready();
    root.classList.toggle("thumbs-open", sidebarOpen());
    el.thumbsToggle.setAttribute("aria-expanded", String(sidebarOpen()));
    for (const b of el.fit.querySelectorAll("button")) {
      b.setAttribute("aria-pressed", String(b.dataset.fit === fit));
      b.disabled = !on;
    }
    el.two.hidden = !twoAvailable();
    el.two.disabled = !on;
    el.two.setAttribute("aria-pressed", String(twoPages));
    el.zoomIn.disabled = !on || zoom >= ZOOM_MAX;
    el.zoomOut.disabled = !on || zoom <= ZOOM_MIN;
    el.zoomReset.disabled = !on;
    const shown = pages[current - 1] || pages[0];
    const size = sizes[(shown?.number || 1) - 1];
    el.zoomReset.textContent = shown && size ? `${Math.round((shown.width / size.width) * 100)}%` : "100%";
    el.searchToggle.disabled = !on;
    el.searchInput.disabled = !on;
    el.prev.disabled = !on || current <= 1;
    el.next.disabled = !on || current >= pages.length;
    el.count.textContent = `Pagina ${current} di ${pages.length || "–"}`;
  }

  // ---------- ricerca ----------
  function openSearch(select = false) {
    el.searchForm.hidden = false;
    el.searchToggle.setAttribute("aria-expanded", "true");
    el.searchInput.focus();
    if (select) el.searchInput.select();
  }

  function closeSearch() {
    searchRun++;
    clearTimeout(searchTimer);
    el.searchForm.hidden = true;
    el.searchToggle.setAttribute("aria-expanded", "false");
    el.searchInput.value = "";
    searched = "";
    searching = false;
    searchError = false;
    matches = [];
    setSegments(new Map());
    syncSearchStatus();
  }

  async function search(term) {
    if (!pdf) return;
    const mine = ++searchRun;
    searched = term;
    matches = [];
    searchError = false;
    searching = !!term;
    setSegments(new Map());
    syncSearchStatus();
    if (!term) return;
    try {
      const found = [];
      const segments = new Map();
      for (let number = 1; number <= pdf.numPages; number++) {
        const content = await getText(number);
        if (mine !== searchRun) return;
        const items = content.items.map((item) => ("str" in item ? item : { str: "" }));
        const page = findMatches(items, term, found.length);
        for (let n = page.count; n > 0; n--) found.push(number);
        if (page.count) segments.set(number, page.segments);
      }
      matches = found;
      chosenMatch = 0;
      setSegments(segments);
      if (found[0]) goToPage(found[0]);
    } catch {
      if (mine === searchRun) searchError = true;
    }
    if (mine !== searchRun) return;
    searching = false;
    syncSearchStatus();
  }

  /** Segna i risultati nel testo delle pagine già pronte; le altre li segnano quando arrivano */
  function setSegments(next) {
    matchSegments = next;
    el.pages.classList.toggle("searching", next.size > 0);
    for (const p of pages) paintMatches(p);
  }

  function paintMatches(p) {
    if (!p.textDivs) return;
    const segments = matchSegments.get(p.number);
    if (!segments && !p.painted) return;
    p.textDivs.forEach((div, i) => {
      const str = p.textStrings[i] ?? "";
      const parts = segments?.get(i);
      if (parts) div.innerHTML = highlight(str, parts);
      else if (div.firstElementChild) div.textContent = str;
    });
    p.painted = !!segments;
  }

  // il risultato scelto con le frecce, finché una parte della sua pagina si vede; se ci si è spostati, il primo visibile
  function matchIndex() {
    const inView = (n) => n >= current && n <= Math.max(current, lastVisible);
    const chosen = matches[chosenMatch];
    return chosen && inView(chosen) ? chosenMatch : matches.findIndex(inView);
  }

  function nextMatch(direction) {
    if (!matches.length) return;
    const shown = matchIndex();
    const after = matches.findIndex((n) => n > current);
    const from = matches.findIndex((n) => n >= current);
    const before = (from < 0 ? matches.length : from) - 1;
    const index =
      shown >= 0
        ? (shown + direction + matches.length) % matches.length
        : direction > 0
          ? Math.max(after, 0)
          : before >= 0
            ? before
            : matches.length - 1;
    const number = matches[index];
    chosenMatch = index;
    // dentro la pagina, fino al risultato se il suo testo c'è già; altrimenti alla cima della pagina
    const mark = el.viewport.querySelector(`.textLayer mark[data-match="${index}"]`);
    if (mark) {
      mark.scrollIntoView({ block: "center", behavior: "instant" });
      setCurrent(number);
    } else if (number !== current) goToPage(number);
    syncSearchStatus();
  }

  function syncSearchStatus() {
    const index = matchIndex();
    // tutti i risultati in tinta leggera; quello scelto, più forte
    el.matchStyle.textContent =
      index >= 0 ? `.pdfv .textLayer mark[data-match="${index}"]{background-color:var(--pdfv-match-current)}` : "";
    const has = !searching && matches.length > 0;
    el.searchPrev.hidden = el.searchNext.hidden = !has;
    el.searchStatus.textContent = !searched
      ? ""
      : searching
        ? "Cerco…"
        : searchError
          ? "Non riesco a cercare nel documento."
          : matches.length
            ? `${index >= 0 ? index + 1 : "–"} di ${matches.length}`
            : "Nessun risultato";
  }

  el.searchInput.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      const term = el.searchInput.value.trim();
      if (term !== searched) search(term);
    }, SEARCH_DELAY);
  });
  // Invio cerca subito; di nuovo, sullo stesso testo, passa al risultato successivo (con Maiusc al precedente)
  el.searchForm.addEventListener("submit", (e) => {
    e.preventDefault();
    clearTimeout(searchTimer);
    const term = el.searchInput.value.trim();
    if (term && term === searched && !searching) nextMatch(1);
    else search(term);
  });
  el.searchInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.shiftKey && el.searchInput.value.trim() === searched && !searching) {
      e.preventDefault();
      nextMatch(-1);
    } else if (e.key === "Escape") {
      // Esc nel campo chiude la ricerca, non il visualizzatore
      e.preventDefault();
      e.stopPropagation();
      closeSearch();
      el.searchToggle.focus();
    }
  });
  el.searchPrev.addEventListener("click", () => nextMatch(-1));
  el.searchNext.addEventListener("click", () => nextMatch(1));
  el.searchClose.addEventListener("click", () => {
    closeSearch();
    el.searchToggle.focus();
  });
  el.searchToggle.addEventListener("click", () => (el.searchForm.hidden ? openSearch() : closeSearch()));

  // ---------- comandi ----------
  el.close.addEventListener("click", () => onClose());
  el.thumbsToggle.addEventListener("click", toggleSidebar);
  el.fit.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-fit]");
    if (b) changeFit(b.dataset.fit);
  });
  el.two.addEventListener("click", () => {
    twoChosen = !twoPages;
    relayout();
  });
  el.zoomIn.addEventListener("click", () => changeZoom(zoom + ZOOM_STEP));
  el.zoomOut.addEventListener("click", () => changeZoom(zoom - ZOOM_STEP));
  el.zoomReset.addEventListener("click", () => changeZoom(1));
  el.prev.addEventListener("click", () => goToPage(Math.max(1, current - columns())));
  el.next.addEventListener("click", () => goToPage(Math.min(pages.length, current + columns())));
  wideScreen.addEventListener("change", () => {
    if (root.hidden) return;
    if (sidebarOpen()) buildThumbs();
    syncControls();
  });

  // Con il visualizzatore aperto, Ctrl/Cmd con + − 0 zoomano il documento e non la pagina, F cerca nel documento
  addEventListener("keydown", (e) => {
    if (root.hidden) return;
    if (e.key === "Escape" && !e.defaultPrevented && !document.fullscreenElement) {
      if (!el.searchForm.hidden && document.activeElement === el.searchInput) return;
      e.preventDefault();
      onClose();
      return;
    }
    // ← → sfogliano quando le pagine stanno tutte in larghezza (altrimenti scorrono di lato)
    if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const target = e.target;
      if (target.closest?.("input, textarea") || el.viewport.scrollWidth > el.viewport.clientWidth + 1) return;
      if (!ready()) return;
      e.preventDefault();
      const step = columns();
      goToPage(Math.min(pages.length, Math.max(1, current + (e.key === "ArrowRight" ? step : -step))));
      return;
    }
    if (!(e.ctrlKey || e.metaKey) || e.altKey || !ready()) return;
    const key = e.key.toLowerCase();
    if (key === "f" || key === "g") {
      e.preventDefault();
      if (key === "g" && matches.length && !searching) nextMatch(e.shiftKey ? -1 : 1);
      else openSearch(true);
      return;
    }
    const step = ZOOM_KEYS[e.key];
    if (step === undefined) return;
    e.preventDefault();
    changeZoom(step === 0 ? 1 : zoom + step * ZOOM_STEP);
  });

  syncControls();

  return {
    open,
    close: reset,
    get url() {
      return url;
    },
  };
}
