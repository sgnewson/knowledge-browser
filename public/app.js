(() => {
  const homeEl = document.getElementById("home");
  const pageEl = document.getElementById("page");
  const pageBody = document.getElementById("page-body");
  const pageStatus = document.getElementById("page-status");
  const searchForm = document.getElementById("search-form");
  const searchInput = document.getElementById("search-input");
  const backBtn = document.getElementById("back-btn");
  const forwardBtn = document.getElementById("forward-btn");
  const trailEl = document.getElementById("trail");
  const statusNote = document.getElementById("status-note");
  const chip = document.getElementById("selection-chip");
  const chipOpen = document.getElementById("selection-open");

  const pages = [];
  const cache = new Map();
  let index = -1;
  let selectedTerm = "";
  let restoring = false;

  history.replaceState({ kb: true, index: -1 }, "", location.href);

  searchForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const query = searchInput.value.trim();
    if (!query) return;
    openPage(query, []);
  });

  backBtn.addEventListener("click", () => {
    if (index >= 0) history.back();
  });

  forwardBtn.addEventListener("click", () => {
    history.forward();
  });

  window.addEventListener("popstate", (event) => {
    const next = event.state && typeof event.state.index === "number" ? event.state.index : -1;
    showIndex(next);
  });

  pageBody.addEventListener("click", (event) => {
    const link = event.target.closest("a.wiki-link");
    if (!link) return;
    event.preventDefault();
    const term = (link.getAttribute("data-term") || link.textContent || "").trim();
    if (!term) return;
    openFromCurrent(term);
  });

  document.addEventListener("selectionchange", queueSelectionChip);
  document.addEventListener("mouseup", queueSelectionChip);
  document.addEventListener("keyup", queueSelectionChip);
  document.addEventListener("touchend", () => setTimeout(queueSelectionChip, 0));
  window.addEventListener("scroll", hideChip, { passive: true });

  chipOpen.addEventListener("click", () => {
    const term = selectedTerm;
    hideChip();
    window.getSelection()?.removeAllRanges();
    if (term) openFromCurrent(term);
  });

  loadStatus();
  render();

  function currentPage() {
    return index >= 0 ? pages[index] : null;
  }

  function cacheKey(query, trail) {
    return JSON.stringify([query.trim().toLowerCase(), trail.map((title) => title.trim().toLowerCase())]);
  }

  function snapshotScroll() {
    const page = currentPage();
    if (page) page.scrollY = window.scrollY;
  }

  function openFromCurrent(term) {
    const page = currentPage();
    const trail = page ? page.trail.concat(page.title || page.query) : [];
    openPage(term, trail);
  }

  function openPage(query, trail) {
    snapshotScroll();
    hideChip();

    if (index < pages.length - 1) pages.splice(index + 1);

    const page = {
      id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      query,
      trail: trail.slice(),
      title: query,
      markdown: "",
      html: "",
      scrollY: 0,
      status: "loading",
      error: "",
    };
    pages.push(page);
    index = pages.length - 1;
    history.pushState({ kb: true, index }, "", location.href);
    render();
    window.scrollTo(0, 0);
    loadPage(page);
  }

  async function loadPage(page) {
    const key = cacheKey(page.query, page.trail);
    const cached = cache.get(key);
    if (cached) {
      applyContent(page, cached);
      if (currentPage() === page) render();
      return;
    }

    try {
      const response = await fetch("/api/page", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: page.query, trail: page.trail }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || "This page could not be generated.");
      }
      const content = {
        title: data.title || page.query,
        markdown: data.markdown || "",
        html: KnowledgeMarkdown.renderMarkdown(data.markdown || ""),
      };
      cache.set(key, content);
      applyContent(page, content);
    } catch (err) {
      page.status = "error";
      page.error = err instanceof Error ? err.message : "This page could not be generated.";
    }

    if (currentPage() === page) {
      render();
      restoreScroll(page);
    }
  }

  function applyContent(page, content) {
    page.title = content.title;
    page.markdown = content.markdown;
    page.html = content.html;
    page.status = "ready";
    page.error = "";
  }

  function showIndex(next) {
    snapshotScroll();
    hideChip();
    index = next;
    restoring = true;
    render();
    const page = currentPage();
    restoreScroll(page);
    restoring = false;
  }

  function restoreScroll(page) {
    const y = page ? page.scrollY || 0 : 0;
    const apply = () => {
      window.scrollTo(0, y);
      document.documentElement.scrollTop = y;
    };
    apply();
    requestAnimationFrame(() => {
      apply();
      requestAnimationFrame(apply);
    });
  }

  function render() {
    const page = currentPage();
    backBtn.disabled = index < 0;
    forwardBtn.disabled = index >= pages.length - 1;

    if (!page) {
      homeEl.hidden = false;
      pageEl.hidden = true;
      trailEl.hidden = true;
      trailEl.replaceChildren();
      document.title = "Knowledge Browser";
      if (!restoring) searchInput.value = searchInput.value;
      return;
    }

    homeEl.hidden = true;
    pageEl.hidden = false;
    searchInput.value = page.query;
    document.title = `${page.title || page.query} · Knowledge Browser`;
    renderTrail(page);

    if (page.status === "loading") {
      pageStatus.hidden = false;
      pageStatus.className = "page-status";
      pageStatus.textContent = `Writing a page for “${page.query}”…`;
      pageBody.innerHTML = `
        <h1>${KnowledgeMarkdown.escapeHtml(page.query)}</h1>
        <div class="loading-line"></div>
        <div class="loading-line"></div>
        <div class="loading-line short"></div>
      `;
      return;
    }

    if (page.status === "error") {
      pageStatus.hidden = false;
      pageStatus.className = "page-status error";
      pageStatus.textContent = page.error;
      pageBody.innerHTML = `<h1>${KnowledgeMarkdown.escapeHtml(page.query)}</h1><p>The page was not generated. You can go back, or search again after a model key is available on the server.</p>`;
      return;
    }

    pageStatus.hidden = true;
    pageBody.innerHTML = page.html;
  }

  function renderTrail(page) {
    const titles = page.trail.concat(page.title || page.query);
    if (!titles.length) {
      trailEl.hidden = true;
      trailEl.replaceChildren();
      return;
    }
    trailEl.hidden = false;
    trailEl.replaceChildren();
    titles.forEach((title, i) => {
      if (i) {
        const sep = document.createElement("span");
        sep.setAttribute("aria-hidden", "true");
        sep.textContent = "›";
        trailEl.append(sep);
      }
      const item = document.createElement("span");
      item.textContent = title;
      trailEl.append(item);
    });
  }

  function queueSelectionChip() {
    requestAnimationFrame(updateSelectionChip);
  }

  function updateSelectionChip() {
    const page = currentPage();
    if (!page || page.status !== "ready") {
      hideChip();
      return;
    }
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed) {
      hideChip();
      return;
    }
    const text = selection.toString().replace(/\s+/g, " ").trim();
    if (text.length < 2 || text.length > 180) {
      hideChip();
      return;
    }
    const range = selection.rangeCount ? selection.getRangeAt(0) : null;
    if (!range || !pageBody.contains(range.commonAncestorContainer)) {
      hideChip();
      return;
    }
    const rect = range.getBoundingClientRect();
    if (!rect.width && !rect.height) {
      hideChip();
      return;
    }
    selectedTerm = text;
    chip.hidden = false;
    const left = Math.min(window.innerWidth - 80, Math.max(80, rect.left + rect.width / 2));
    const top = Math.max(56, rect.top);
    chip.style.left = `${left}px`;
    chip.style.top = `${top}px`;
  }

  function hideChip() {
    chip.hidden = true;
    selectedTerm = "";
  }

  async function loadStatus() {
    try {
      const response = await fetch("/api/status");
      const data = await response.json();
      if (!data.ready) {
        statusNote.hidden = false;
        statusNote.textContent = `No model key is set on this machine. Export ${data.missingEnv || "OPENAI_API_KEY"} and restart the server to generate pages.`;
      }
    } catch {
      statusNote.hidden = false;
      statusNote.textContent = "The local server did not answer. Start it with node server.js.";
    }
  }
})();
