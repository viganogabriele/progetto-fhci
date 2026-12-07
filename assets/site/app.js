/*
  Sito delle consegne brAInc: crea le card da window.CONSEGNE (assets/site/consegne.js),
  apre le presentazioni in un iframe e i PDF del repository nel visualizzatore PDF (assets/site/pdf-viewer.js).
  L'indirizzo segue quello che è aperto (index.html#C1, index.html#pdf/C4/documenti/scelte-di-design.pdf),
  così si può condividere un link diretto e il tasto Indietro chiude il visualizzatore.
*/
(() => {
  const consegne = window.CONSEGNE || [];
  const conDeck = consegne.filter((c) => c.presentazione);
  const $ = (id) => document.getElementById(id);
  const scriptUrl = document.currentScript.src;

  const icon = (name) => `<svg class="ico" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
  const linkAttrs = (href) => `href="${esc(href)}" target="_blank" rel="noopener"`;

  // ---------- PDF del repository ----------
  // solo percorsi relativi che finiscono in .pdf: niente indirizzi esterni nel visualizzatore
  const isLocalPdf = (href) => /\.pdf$/i.test(href) && !/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(href) && !href.includes("..");
  const pdfHash = (path) => "#pdf/" + path.split("/").map(encodeURIComponent).join("/");
  const pdfTitles = new Map();
  for (const c of consegne) {
    if (c.pdf) pdfTitles.set(c.pdf, `Consegna ${c.id} · Presentazione`);
    for (const m of c.materiali || []) if (isLocalPdf(m.href)) pdfTitles.set(m.href, `Consegna ${c.id} · ${m.etichetta}`);
  }
  const pdfTitle = (path) => pdfTitles.get(path) || path.split("/").pop();
  // un PDF si apre qui, gli altri file in una nuova scheda
  const docLink = (href, label, ico) =>
    isLocalPdf(href)
      ? `<a href="${esc(pdfHash(href))}" data-open>${icon(ico)}${esc(label)}</a>`
      : `<a ${linkAttrs(href)}>${icon(ico)}${esc(label)}</a>`;

  // ---------- card delle consegne ----------
  function card(c, i) {
    const links = [];
    if (c.pdf) links.push(`<li>${docLink(c.pdf, "PDF", "file")}</li>`);
    for (const m of c.materiali || []) {
      const ico = /\.[a-z0-9]+$/i.test(m.href) ? "file" : "folder"; // file o cartella
      links.push(`<li>${docLink(m.href, m.etichetta, ico)}</li>`);
    }
    return `
      <li class="${c.presentazione ? "has-deck" : ""}" style="--i:${i}">
        <div class="card-top">
          <span class="card-num" aria-hidden="true">${esc(c.id)}</span>
          <span class="pill ${c.presentazione ? "" : "plan"}">${c.presentazione ? icon("play") + "Presentazione" : "Documenti"}</span>
        </div>
        <h3>${esc(c.titolo)}</h3>
        ${c.periodo ? `<span class="label when">${esc(c.periodo)}</span>` : ""}
        <p class="desc">${esc(c.descrizione || "")}</p>
        ${
          c.presentazione
            ? `<a class="btn card-main" href="#${esc(c.id)}" data-open="${esc(c.id)}">Consegna ${esc(c.id)}${icon("arrow-right")}</a>`
            : ""
        }
        ${links.length ? `<ul class="links" aria-label="Materiali della consegna ${esc(c.id)}">${links.join("")}</ul>` : ""}
      </li>`;
  }

  function nextId() {
    const nums = consegne.map((c) => parseInt(String(c.id).replace(/\D/g, ""), 10)).filter((n) => !isNaN(n));
    return "C" + (nums.length ? Math.max(...nums) + 1 : 1);
  }

  $("cards").innerHTML = consegne.map(card).join("");
  if (window.MOSTRA_PROSSIMA) {
    // striscia tratteggiata sotto la griglia: non resta da sola su una riga mezza vuota
    $("next").innerHTML = `
      <span class="card-num" aria-hidden="true">${nextId()}</span>
      <p>La prossima consegna comparirà qui.</p>`;
    $("next").hidden = false;
  }

  $("hero-actions").innerHTML = `<a class="btn ghost" href="#consegne">Tutte le consegne${icon("arrow-right")}</a>`;

  // ---------- visualizzatore delle presentazioni ----------
  const BASE_TITLE = "brAInc · Cosa accettiamo davvero?";
  const viewer = $("viewer");
  const pdfRoot = $("pdfv");
  let frame = $("viewer-iframe");
  const loading = $("viewer-loading");
  const pdf = $("viewer-pdf");
  const newTab = $("viewer-new");
  let current = null;
  let returnFocus = null;

  $("viewer-tabs").innerHTML = conDeck
    .map((c) => `<a href="#${esc(c.id)}" data-id="${esc(c.id)}">Consegna ${esc(c.id)}</a>`)
    .join("");
  if (conDeck.length < 2) $("viewer-tabs").hidden = true;

  // la pagina sotto non scorre finché uno dei due visualizzatori è aperto
  function syncLock() {
    document.documentElement.classList.toggle("locked", !viewer.hidden || !pdfRoot.hidden);
  }

  function deckTitle(c) {
    return `Consegna ${c.id} · ${c.titolo} · brAInc`;
  }

  function show(c) {
    if (current !== c) {
      current = c;
      $("viewer-title").innerHTML = `Consegna ${esc(c.id)}<small>${esc(c.titolo)}</small>`;
      loading.classList.remove("done");
      loadFrame(c.presentazione);
      newTab.href = c.presentazione;
      pdf.hidden = !c.pdf;
      if (c.pdf) {
        // il PDF si apre nel visualizzatore PDF, sopra la presentazione
        const local = isLocalPdf(c.pdf);
        pdf.href = local ? pdfHash(c.pdf) : c.pdf;
        pdf.toggleAttribute("data-open", local);
        if (local) pdf.removeAttribute("target");
        else pdf.target = "_blank";
      }
      for (const a of $("viewer-tabs").children) {
        if (a.dataset.id === c.id) a.setAttribute("aria-current", "page");
        else a.removeAttribute("aria-current");
      }
    }
    document.title = deckTitle(c);
    if (viewer.hidden) {
      returnFocus = document.activeElement;
      viewer.hidden = false;
      syncLock();
      $("viewer-close").focus();
    }
  }

  function hide() {
    if (viewer.hidden) return;
    viewer.hidden = true;
    syncLock();
    // svuoto l'iframe: la presentazione pesa qualche MB e ha animazioni che girano
    loadFrame(null);
    current = null;
    if (returnFocus && document.contains(returnFocus)) returnFocus.focus({ preventScroll: true });
  }

  // ---------- visualizzatore PDF ----------
  // pdf.js pesa quasi 2 MB: il modulo si carica solo la prima volta che serve
  let pdfViewer = null;
  let currentPdf = null;
  let pdfReturnFocus = null;
  const loadPdfViewer = () =>
    (pdfViewer ||= import(new URL("pdf-viewer.js", scriptUrl).href).then((m) =>
      m.createPdfViewer(pdfRoot, { onClose: close })
    ));

  async function showPdf(path) {
    const title = pdfTitle(path);
    document.title = `${title} · brAInc`;
    if (pdfRoot.hidden) {
      pdfReturnFocus = document.activeElement;
      pdfRoot.hidden = false;
      syncLock();
      $("pdfv-close").focus();
    }
    if (currentPdf === path) return;
    currentPdf = path;
    try {
      const v = await loadPdfViewer();
      if (currentPdf === path) v.open(path, title);
    } catch (error) {
      // aperto da file://, o il browser non carica moduli: il PDF si apre comunque in una scheda
      console.error(error);
      if (currentPdf !== path) return;
      $("pdfv-title").textContent = title;
      const message = $("pdfv-message");
      message.hidden = false;
      message.querySelector("span").innerHTML =
        `Non riesco ad aprire il visualizzatore. <a ${linkAttrs(path)} style="color:var(--pn-blue);text-decoration:underline">Aprite il PDF in una nuova scheda</a>.`;
    }
  }

  function hidePdf() {
    if (pdfRoot.hidden) return;
    pdfRoot.hidden = true;
    currentPdf = null;
    pdfViewer?.then((v) => v.close()).catch(() => {});
    syncLock();
    if (pdfReturnFocus && document.contains(pdfReturnFocus)) pdfReturnFocus.focus({ preventScroll: true });
  }

  // ---------- indirizzo e cronologia ----------
  // Indietro chiude solo quello che è stato aperto da questa pagina; un link diretto chiude tornando alle card
  function close() {
    if (history.state?.fromHere) {
      history.back();
    } else {
      history.replaceState(null, "", location.pathname + location.search + "#consegne");
      route();
    }
  }

  function route() {
    const hash = decodeURIComponent(location.hash.slice(1));
    const pdfPath = /^pdf\//i.test(hash) ? hash.slice(4) : null;
    if (pdfPath && isLocalPdf(pdfPath)) {
      // sopra la presentazione, se è aperta: chiudendo il PDF si torna lì
      showPdf(pdfPath);
      return;
    }
    hidePdf();
    const id = hash.toUpperCase();
    const c = conDeck.find((x) => x.id.toUpperCase() === id);
    if (c) show(c);
    else {
      hide();
      document.title = BASE_TITLE;
    }
  }

  // i link che aprono un visualizzatore aggiungono una voce alla cronologia, segnata come aperta da qui
  document.addEventListener("click", (e) => {
    const a = e.target.closest("a[data-open]");
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    const href = a.getAttribute("href");
    if (href !== location.hash) history.pushState({ fromHere: true }, "", href);
    route();
  });
  // cambiare scheda nel visualizzatore non deve riempire la cronologia
  $("viewer-tabs").addEventListener("click", (e) => {
    const a = e.target.closest("a");
    if (!a) return;
    e.preventDefault();
    history.replaceState(history.state, "", a.getAttribute("href"));
    route();
  });

  addEventListener("popstate", route);
  addEventListener("hashchange", route);
  $("viewer-close").addEventListener("click", close);
  $("viewer-full").addEventListener("click", () => {
    (frame.requestFullscreen || frame.webkitRequestFullscreen)?.call(frame);
  });

  // con il PDF aperto sopra, Esc lo gestisce il visualizzatore PDF
  addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !viewer.hidden && pdfRoot.hidden && !document.fullscreenElement) close();
  });

  // ogni presentazione in un iframe nuovo: cambiare src a uno già caricato aggiungerebbe una voce
  // alla cronologia, e Indietro (o Esc) tornerebbe alla presentazione precedente invece di chiudere
  function loadFrame(url) {
    const f = frame.cloneNode(false);
    f.removeAttribute("src");
    if (url) {
      f.src = url;
      f.addEventListener("load", () => onFrameLoad(f));
    }
    frame.replaceWith(f);
    frame = f;
  }

  function onFrameLoad(f) {
    loading.classList.add("done");
    // stessa origine: do il focus alla presentazione, così le frecce funzionano subito,
    // ed Esc dentro le slide chiude il visualizzatore (se non è aperta la panoramica)
    try {
      const w = f.contentWindow;
      if (pdfRoot.hidden) w.focus();
      w.addEventListener("keydown", (e) => {
        if (e.key !== "Escape" || w.document.fullscreenElement) return;
        if (w.document.documentElement.classList.contains("overview")) return;
        close();
        focus();
      }, true); // in cattura: prima del gestore delle slide, che con Esc chiude la panoramica
    } catch {
      /* aperto da file://: il browser blocca l'accesso all'iframe, va bene lo stesso */
    }
  }

  route();
})();
