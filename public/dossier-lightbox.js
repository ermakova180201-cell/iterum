/* Centered dossier document viewer. PDF pages are rendered into images,
   not displayed using the browser's built-in PDF interface. */
(() => {
  "use strict";

  let viewer = null;
  let activeDocument = null;
  let pageNumber = 1;
  let requestToken = 0;
  let renderingToken = 0;
  let previousFocus = null;
  let previousOverflow = "";
  let pdfLibraryPromise = null;

  function create(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function loadPdfLibrary() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (!pdfLibraryPromise) {
      pdfLibraryPromise = new Promise((resolve, reject) => {
        const script = create("script");
        const version = "3.11.174";
        script.src = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/" + version + "/pdf.min.js";
        script.crossOrigin = "anonymous";
        script.onload = () => {
          if (!window.pdfjsLib) {
            reject(new Error("Библиотека просмотра документов недоступна."));
            return;
          }
          window.pdfjsLib.GlobalWorkerOptions.workerSrc =
            "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/" + version + "/pdf.worker.min.js";
          resolve(window.pdfjsLib);
        };
        script.onerror = () => reject(new Error("Не удалось загрузить просмотр изображений страниц."));
        document.head.append(script);
      }).catch(error => {
        pdfLibraryPromise = null;
        throw error;
      });
    }
    return pdfLibraryPromise;
  }

  function makeViewer() {
    if (viewer) return viewer;

    const dialog = create("dialog", "iterum-dossier-lightbox");
    dialog.setAttribute("aria-label", "Просмотр документа из досье");
    const top = create("div", "iterum-dossier-lightbox-bar");
    const heading = create("div", "iterum-dossier-lightbox-heading");
    const title = create("strong", "iterum-dossier-lightbox-title");
    const description = create("small", "iterum-dossier-lightbox-subtitle", "МАТЕРИАЛЫ ДОСЬЕ");
    heading.append(title, description);
    const tools = create("div", "iterum-dossier-lightbox-tools");
    const zoom = create("button", "iterum-dossier-lightbox-tool", "Увеличить");
    zoom.type = "button";
    zoom.title = "Увеличить или уменьшить изображение";
    zoom.setAttribute("aria-pressed", "false");
    const close = create("button", "iterum-dossier-lightbox-close", "×");
    close.type = "button";
    close.setAttribute("aria-label", "Закрыть документ");
    tools.append(zoom, close);
    top.append(heading, tools);

    const stage = create("div", "iterum-dossier-lightbox-stage");
    stage.setAttribute("aria-live", "polite");
    const navigation = create("div", "iterum-dossier-lightbox-navigation");
    const prev = create("button", "iterum-dossier-lightbox-nav", "← Предыдущая");
    const next = create("button", "iterum-dossier-lightbox-nav", "Следующая →");
    prev.type = next.type = "button";
    const count = create("span", "iterum-dossier-lightbox-count", "");
    navigation.append(prev, count, next);
    dialog.append(top, stage, navigation);
    document.body.append(dialog);

    const dismiss = () => { if (dialog.open) dialog.close(); };
    close.addEventListener("click", dismiss);
    dialog.addEventListener("click", event => {
      // Clicks on the native dialog's backdrop land on the dialog element.
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right ||
          event.clientY < rect.top || event.clientY > rect.bottom) dismiss();
    });
    dialog.addEventListener("close", () => {
      requestToken++;
      renderingToken++;
      activeDocument?.destroy?.().catch?.(() => {});
      activeDocument = null;
      dialog.classList.remove("is-zoomed");
      document.body.style.overflow = previousOverflow;
      if (previousFocus?.isConnected) previousFocus.focus();
    });
    dialog.addEventListener("keydown", event => {
      if (event.target instanceof HTMLInputElement ||
          event.target instanceof HTMLTextAreaElement) return;
      if (event.key === "ArrowLeft" && !prev.disabled) {
        event.preventDefault();
        pageNumber--;
        renderPage();
      } else if (event.key === "ArrowRight" && !next.disabled) {
        event.preventDefault();
        pageNumber++;
        renderPage();
      }
    });
    zoom.addEventListener("click", () => {
      const enlarged = dialog.classList.toggle("is-zoomed");
      zoom.textContent = enlarged ? "Уместить" : "Увеличить";
      zoom.setAttribute("aria-pressed", enlarged ? "true" : "false");
      stage.scrollTop = 0;
      stage.scrollLeft = 0;
    });
    prev.addEventListener("click", () => { if (!prev.disabled) { pageNumber--; renderPage(); } });
    next.addEventListener("click", () => { if (!next.disabled) { pageNumber++; renderPage(); } });

    viewer = { dialog, title, stage, navigation, prev, next, count, zoom };
    return viewer;
  }

  function setNavigation(total) {
    const ui = makeViewer();
    ui.navigation.hidden = total <= 1;
    ui.prev.disabled = pageNumber <= 1;
    ui.next.disabled = pageNumber >= total;
    ui.count.textContent = "Страница " + pageNumber + " из " + total;
  }

  function showMessage(message, isError, source) {
    const ui = makeViewer();
    const text = create("p", isError ? "iterum-dossier-lightbox-error" : "iterum-dossier-lightbox-loading", message);
    ui.stage.replaceChildren(text);
    // Предпросмотр остаётся внутри сайта даже при ошибке загрузки; новую вкладку не открываем.
  }

  async function renderPage() {
    const doc = activeDocument;
    if (!doc) return;
    const token = ++renderingToken;
    const ui = makeViewer();
    setNavigation(doc.numPages);
    showMessage("Подготавливаем изображение страницы…", false);
    try {
      const page = await doc.getPage(pageNumber);
      if (token !== renderingToken || !ui.dialog.open) return;
      // Render at print-like resolution; the viewer scales pixels down to fit.
      const fit = page.getViewport({ scale: 1 });
      const scale = Math.min(2.5, 2100 / fit.width, 2900 / fit.height);
      const viewport = page.getViewport({ scale });
      const canvas = create("canvas", "iterum-dossier-lightbox-page");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      canvas.setAttribute("aria-label", "Страница " + pageNumber + " документа");
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) throw Error("Браузер не поддерживает отображение изображения страницы.");
      await page.render({ canvasContext: context, viewport }).promise;
      if (token !== renderingToken || !ui.dialog.open) return;
      ui.stage.replaceChildren(canvas);
      ui.stage.scrollTop = 0;
      ui.stage.scrollLeft = 0;
      // The player has actually viewed this page; only now index its text.
      // Unopened PDF pages are never read for the helper.
      try {
        const data = await page.getTextContent();
        if (token === renderingToken && ui.dialog.open && activeDocument === doc) {
          document.dispatchEvent(new CustomEvent("iterum:assistant-evidence-opened", {
            detail: {
              caseId: typeof window.iterumSelectedCaseId === "function" ? window.iterumSelectedCaseId() : null,
              kind: "attachment",
              id: doc.assistantFileId || "pdf",
              title: ui.title.textContent || "Вложение",
              date: "",
              page: pageNumber,
              text: (data.items || []).map(item => item.str || "").join(" ").slice(0,12000)
            }
          }));
        }
      } catch (error) {
        // Image display must continue even if a PDF has no selectable text.
      }
    } catch (error) {
      if (token !== renderingToken || !ui.dialog.open) return;
      showMessage("Не удалось показать страницу. " + (error?.message || ""), true, doc.sourceUrl);
    }
  }

  window.iterumOpenDossierDocument = async ({ file, url, title }) => {
    if (!file || !url) return;
    const ui = makeViewer();
    if (ui.dialog.open) ui.dialog.close();
    previousFocus = document.activeElement;
    previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    ui.dialog.classList.remove("is-zoomed");
    ui.zoom.textContent = "Увеличить";
    ui.zoom.setAttribute("aria-pressed", "false");
    ui.title.textContent = title || file.file_name || "Документ";
    ui.navigation.hidden = true;
    ui.zoom.hidden = true;
    showMessage("Открываем документ…", false);
    ui.dialog.showModal();
    ui.dialog.querySelector(".iterum-dossier-lightbox-close").focus();
    const token = ++requestToken;
    pageNumber = 1;

    if (file.content_type?.startsWith("image/")) {
      const img = create("img", "iterum-dossier-lightbox-page");
      img.alt = file.file_name || "Документ";
      img.onload = () => {
        if (token !== requestToken || !ui.dialog.open) return;
        ui.zoom.hidden = false;
        ui.stage.replaceChildren(img);
        // Image contents are not inferred without OCR; only its title is known.
        document.dispatchEvent(new CustomEvent("iterum:assistant-evidence-opened", {
          detail: {
            caseId: typeof window.iterumSelectedCaseId === "function" ? window.iterumSelectedCaseId() : null,
            kind: "attachment", id: file.id,
            title: ui.title.textContent || file.file_name || "Изображение"
          }
        }));
      };
      img.onerror = () => {
        if (token !== requestToken || !ui.dialog.open) return;
        showMessage("Не удалось загрузить изображение.", true, url);
      };
      img.src = url;
      return;
    }

    if (file.content_type !== "application/pdf") {
      showMessage("Для этого формата предпросмотр не предусмотрен.", true, url);
      return;
    }

    try {
      const library = await loadPdfLibrary();
      const response = await fetch(url, { credentials: "same-origin" });
      if (!response.ok) throw new Error("Сервер не отдал документ (" + response.status + ").");
      const pdf = await library.getDocument({ data: new Uint8Array(await response.arrayBuffer()) }).promise;
      if (token !== requestToken || !ui.dialog.open) {
        await pdf.destroy();
        return;
      }
      activeDocument = pdf;
      activeDocument.sourceUrl = url;
      activeDocument.assistantFileId = file.id;
      ui.zoom.hidden = false;
      await renderPage();
    } catch (error) {
      if (token !== requestToken || !ui.dialog.open) return;
      showMessage("Не удалось открыть документ как изображение. " + (error?.message || ""), true, url);
    }
  };
})();