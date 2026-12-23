import { openGraph } from "./session.js";

(async () => {
  const FALLBACK_MODELS = [
    { id: "moonshotai/kimi-k3", label: "Kimi K3", efforts: ["low", "high", "max"] },
    { id: "openai/gpt-4o-mini", label: "GPT-4o mini", efforts: [] },
    { id: "google/gemini-2.5-flash", label: "Gemini 2.5 Flash", efforts: ["none", "low", "medium", "high"] },
    { id: "google/gemini-2.5-flash-lite", label: "Gemini 2.5 Flash Lite", efforts: ["none", "low", "medium", "high"] },
    { id: "anthropic/claude-sonnet-5", label: "Claude Sonnet 5", efforts: ["none", "low", "medium", "high", "xhigh", "max"] },
    { id: "deepseek/deepseek-v4.1-flash", label: "DeepSeek V4.1 Flash", efforts: ["none", "low", "high", "max"] },
    { id: "deepseek/deepseek-v4.1-flash-1214", label: "DeepSeek V4.1 Flash 1214", efforts: ["none", "low", "high", "max"] },
    { id: "deepseek/deepseek-v4.1-flash-1017", label: "DeepSeek V4.1 Flash 1017", efforts: ["none", "low", "high", "max"] },
    { id: "moonshotai/kimi-k3.1-pro", label: "Kimi K3.1 Pro", efforts: ["low", "high", "max"] },
    { id: "amazon/ergo-1.0", label: "Ergo 1.0", efforts: ["low", "medium", "high", "xhigh", "max"] },
  ];

  const MIN_HISTORY_WIDTH = 140;
  const DEFAULT_HISTORY_WIDTH = 256;
  const MIN_TOOLS_WIDTH = 180;
  const DEFAULT_TOOLS_WIDTH = 232;
  const MIN_CENTER_BUDGET = 280;

  const centerEl = document.querySelector(".center");
  const homeEl = document.getElementById("home");
  const pageEl = document.getElementById("page");
  const pageBody = document.getElementById("page-body");
  const pageStatus = document.getElementById("page-status");
  const searchForm = document.getElementById("search-form");
  const searchInput = document.getElementById("search-input");
  const contextInput = document.getElementById("context-input");
  const homeSearch = document.getElementById("home-search");
  const homeSearchInput = document.getElementById("home-search-input");
  const treeEl = document.getElementById("tree");
  const statusNote = document.getElementById("status-note");
  const chip = document.getElementById("selection-chip");
  const chipOpen = document.getElementById("selection-open");
  const modelSelect = document.getElementById("model-select");
  const effortSelect = document.getElementById("effort-select");
  const regenBtn = document.getElementById("regen-btn");
  const debugBtn = document.getElementById("debug-btn");
  const sessionBtn = document.getElementById("session-id");
  const newSessionBtn = document.getElementById("new-session");
  const helpOverlay = document.getElementById("help-overlay");
  const drawerBackdrop = document.getElementById("drawer-backdrop");
  const openHistoryBtn = document.getElementById("open-history");
  const openToolsBtn = document.getElementById("open-tools");
  const lengthButtons = [...document.querySelectorAll("[data-length]")];

  const desktopQuery = window.matchMedia("(min-width: 861px)");
  const narrowQuery = window.matchMedia("(max-width: 860px)");

  const nodes = [];
  let columnOrder = [];
  const inFlight = new Map();
  const sessionId = readSessionId();
  const viewKey = `kb-view:${sessionId}`;
  let navigation = 0;
  history.scrollRestoration = "manual";
  let models = FALLBACK_MODELS;
  let currentId = null;
  let saveTimer = 0;
  let graphFrame = 0;
  let currentEdges = [];
  let selectedTerm = "";
  let syncingControls = false;
  let requestSeq = 0;
  let debugEnabled = sessionStorage.getItem("kb-debug") === "1";

  let savedHistoryWidth = readStoredPixels("kb-history-width");
  let savedToolsWidth = readStoredPixels("kb-tools-width");

  const settings = loadSettings();
  if (contextInput) contextInput.value = settings.context;
  contextInput?.addEventListener("input", () => {
    settings.context = contextInput.value.slice(0, 2000);
    saveSettings();
  });
  fillModelSelect(true);
  syncControls();

  document.body.inert = true;
  const graph = await openGraph(sessionId);
  graph.subscribe(id => syncGraph(id).catch(storageError));
  await restoreSession();
  document.body.inert = false;
  fillModelSelect(true);
  writeHistory("replace");
  if (sessionBtn) {
    sessionBtn.textContent = sessionId;
    sessionBtn.addEventListener("click", copySessionLink);
  }
  applyPaneWidths();
  bindHistoryResize();
  bindToolsResize();
  bindMobileDrawers();

  newSessionBtn.addEventListener("click", () => {
    // Keep the current node in browser history and leave its graph intact.
    location.assign(`${location.pathname}?s=${newSessionId()}`);
  });

  function resetView() {
    navigation++;
    abortAllRequests();
    nodes.length = 0;
    columnOrder = [];
    currentId = null;
    hideChip();
    saveView();
    writeHistory("replace");
    render();
    setPageScroll(0);
  }

  window.addEventListener("pagehide", () => {
    snapshotScroll();
    saveView();
  });
  window.addEventListener("pageshow", event => {
    if (event.persisted) syncGraph(null).catch(storageError);
  });

  searchForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const query = searchInput.value.trim();
    if (!query) return;
    setDrawer(null);
    openPage(query, [], null);
    focusArticlePane();
  });

  homeSearch?.addEventListener("submit", (event) => {
    event.preventDefault();
    const query = homeSearchInput.value.trim();
    if (!query) return;
    searchInput.value = query;
    openPage(query, [], null);
    focusArticlePane();
  });

  window.addEventListener("popstate", (event) => {
    if (!event.state || event.state.sessionId !== sessionId) return;
    const target = nodeById(event.state.currentId);
    const variantId = new URL(location.href).searchParams.get("v");
    const key = target && Object.keys(target.variants).find(key => target.variants[key].variantId === variantId);
    showNode(target?.id || null, key || target?.initialKey);
    writeHistory("replace");
    focusArticlePane();
  });

  helpOverlay?.addEventListener("click", (event) => {
    if (event.target === helpOverlay) {
      helpOverlay.close();
      focusArticlePane();
    }
  });

  function setLength(length) {
    if (!length || length === settings.length) return;
    settings.length = length;
    saveSettings();
    syncControls();
    applySettingsToCurrent(false);
  }

  function focusArticlePane() {
    if (!desktopQuery.matches || !centerEl || !currentPage()) return;
    centerEl.focus({ preventScroll: true });
  }

  function focusSearch() {
    const input = homeEl.hidden ? searchInput : homeSearchInput;
    if (!input) return;
    if (input === searchInput && narrowQuery.matches) {
      setDrawer("tools");
    }
    input.focus();
    input.select();
  }

  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      if (helpOverlay?.open) {
        event.preventDefault();
        event.stopImmediatePropagation();
        helpOverlay.close();
        focusArticlePane();
        return;
      }
      const field = document.activeElement;
      const tag = field?.tagName;
      const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || field?.isContentEditable;
      const drawerOpen = document.body.classList.contains("show-history") || document.body.classList.contains("show-tools");
      if (typing || drawerOpen) {
        event.preventDefault();
        if (typing && typeof field.blur === "function") field.blur();
        if (drawerOpen) setDrawer(null);
        focusArticlePane();
      }
      return;
    }

    if (event.metaKey || event.ctrlKey || event.altKey) return;

    if (event.key === "?" && helpOverlay?.open) {
      event.preventDefault();
      helpOverlay.close();
      focusArticlePane();
      return;
    }

    const field = document.activeElement;
    const tag = field?.tagName;
    const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || field?.isContentEditable;
    if (typing || helpOverlay?.open) return;

    if (event.key === "?") {
      event.preventDefault();
      helpOverlay?.showModal();
      return;
    }
    if (event.key === "/") {
      event.preventDefault();
      focusSearch();
      return;
    }
    if (event.key === "1" || event.key === "2" || event.key === "3") {
      event.preventDefault();
      setLength(["short", "medium", "long"][Number(event.key) - 1]);
      focusArticlePane();
      return;
    }
    if ("hjkl".includes(event.key)) {
      const next = graphNeighbor(event.key);
      if (!next) return;
      event.preventDefault();
      moveTo(next, "push");
      focusArticlePane();
      return;
    }
    if (
      document.activeElement === document.body &&
      ["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End", " "].includes(event.key)
    ) {
      focusArticlePane();
    }
  });

  lengthButtons.forEach((button) => {
    button.addEventListener("click", () => {
      setLength(button.dataset.length);
      focusArticlePane();
    });
  });

  modelSelect.addEventListener("change", () => {
    if (syncingControls) return;
    settings.model = modelSelect.value;
    const model = currentModel();
    if (!model.efforts.includes(settings.effort)) {
      settings.effort = preferredEffort(model);
    }
    saveSettings();
    syncControls();
    applySettingsToCurrent(false);
  });

  effortSelect.addEventListener("change", () => {
    if (syncingControls) return;
    settings.effort = effortSelect.value;
    saveSettings();
    applySettingsToCurrent(false);
  });

  regenBtn.addEventListener("click", () => {
    applySettingsToCurrent(true);
    focusArticlePane();
  });

  debugBtn?.addEventListener("click", () => {
    debugEnabled = !debugEnabled;
    try {
      sessionStorage.setItem("kb-debug", debugEnabled ? "1" : "0");
    } catch {
      // Storage unavailable.
    }
    syncDebug();
    render();
    focusArticlePane();
  });
  syncDebug();

  function plainClick(event) {
    return event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
  }

  pageBody.addEventListener("click", (event) => {
    const link = event.target.closest("a.wiki-link");
    if (!link || !plainClick(event)) return;
    event.preventDefault();
    const term = (link.getAttribute("data-term") || link.textContent || "").trim();
    if (!term) return;
    openFromCurrent(term);
    focusArticlePane();
  });

  const onPageScroll = () => {
    snapshotScroll();
    hideChip();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveView, 250);
  };

  document.addEventListener("selectionchange", queueSelectionChip);
  document.addEventListener("mouseup", queueSelectionChip);
  document.addEventListener("keyup", queueSelectionChip);
  document.addEventListener("touchend", () => setTimeout(queueSelectionChip, 0));
  window.addEventListener("scroll", onPageScroll, { passive: true });
  centerEl?.addEventListener("scroll", onPageScroll, { passive: true });
  window.addEventListener("resize", () => {
    hideChip();
    applyPaneWidths();
    scheduleGraphLines(false);
  });

  if (typeof ResizeObserver === "function" && treeEl) {
    new ResizeObserver(() => scheduleGraphLines(false)).observe(treeEl);
  }
  document.fonts?.ready?.then(() => scheduleGraphLines(false));

  chipOpen.addEventListener("click", () => {
    const term = selectedTerm;
    hideChip();
    window.getSelection()?.removeAllRanges();
    if (term) {
      openFromCurrent(term);
      focusArticlePane();
    }
  });

  loadStatus();
  render();
  restoreScroll(activeVariant());
  document.body.dataset.ready = "true";
  if (document.activeElement === document.body) focusArticlePane();

  function loadSettings() {
    const stored = readStored();
    const modelId = typeof stored.model === "string" && stored.model.trim()
      ? stored.model.trim()
      : FALLBACK_MODELS[0].id;
    const known = FALLBACK_MODELS.find((item) => item.id === modelId);
    let effort = typeof stored.effort === "string" ? stored.effort : "";
    if (known && !known.efforts.includes(effort)) {
      effort = preferredEffort(known);
    }
    return {
      length: ["short", "medium", "long"].includes(stored.length) ? stored.length : "medium",
      model: modelId,
      effort,
      context: typeof stored.context === "string" ? stored.context.slice(0, 2000) : "",
    };
  }

  function readStored() {
    try {
      return JSON.parse(sessionStorage.getItem("kb-settings") || "{}");
    } catch {
      return {};
    }
  }

  function saveSettings() {
    try {
      sessionStorage.setItem("kb-settings", JSON.stringify(settings));
    } catch {
      // Storage unavailable.
    }
  }

  function currentModel() {
    return (
      models.find((item) => item.id === settings.model) ||
      FALLBACK_MODELS.find((item) => item.id === settings.model) ||
      models[0] ||
      FALLBACK_MODELS[0]
    );
  }

  function preferredEffort(model) {
    if (!model?.efforts?.length) return "";
    if (model.efforts.includes("low")) return "low";
    if (model.efforts.includes("medium")) return "medium";
    return model.efforts[0];
  }

  function fillModelSelect(allowCustom = false) {
    const selected = settings.model;
    modelSelect.replaceChildren();
    models.forEach((model) => {
      const option = document.createElement("option");
      option.value = model.id;
      option.textContent = model.label;
      modelSelect.append(option);
    });
    if (!models.some((item) => item.id === selected)) {
      if (allowCustom && selected) {
        const custom = document.createElement("option");
        custom.value = selected;
        custom.textContent = selected;
        modelSelect.append(custom);
      } else if (models.length) {
        settings.model = models[0].id;
      }
    }
    syncControls();
  }

  function syncControls() {
    syncingControls = true;
    lengthButtons.forEach((button) => {
      button.setAttribute("aria-pressed", button.dataset.length === settings.length ? "true" : "false");
    });
    modelSelect.value = settings.model;
    const model = currentModel();
    effortSelect.replaceChildren();
    if (!model.efforts.length) {
      const option = document.createElement("option");
      option.value = "";
      option.textContent = "None";
      effortSelect.append(option);
      effortSelect.disabled = true;
      settings.effort = "";
    } else {
      model.efforts.forEach((effort) => {
        const option = document.createElement("option");
        option.value = effort;
        option.textContent = effort;
        effortSelect.append(option);
      });
      if (!model.efforts.includes(settings.effort)) settings.effort = preferredEffort(model);
      effortSelect.value = settings.effort;
      effortSelect.disabled = false;
    }
    syncingControls = false;
  }

  function nodeById(id) {
    return nodes.find((node) => node.id === id) || null;
  }

  function currentPage() {
    return nodeById(currentId);
  }

  function nodeTitle(node) {
    const variant = node?.variants?.[node.activeKey];
    return variant?.title || node?.query || "Untitled";
  }

  function storedContext(variant, key) {
    if (typeof variant.context === "string") return variant.context;
    // Older sessions stored the reader context only in the variant key.
    try {
      const context = JSON.parse(key)?.[3];
      if (typeof context === "string") return context;
    } catch {
      // Legacy keys may not be JSON.
    }
    return "";
  }

  function variantKey(spec = settings) {
    return JSON.stringify([spec.length, spec.model, spec.effort || "", (spec.context || "").trim()]);
  }

  function activeVariant(page = currentPage()) {
    if (!page) return null;
    return page.variants[page.activeKey] || null;
  }

  function pageScroller() {
    return desktopQuery.matches ? centerEl : document.scrollingElement;
  }

  function pageScrollY() {
    const scroller = pageScroller();
    return scroller === document.scrollingElement ? window.scrollY : scroller?.scrollTop || 0;
  }

  function setPageScroll(y) {
    const scroller = pageScroller();
    if (!scroller || scroller === document.scrollingElement) {
      window.scrollTo(0, y);
      document.documentElement.scrollTop = y;
      return;
    }
    scroller.scrollTop = y;
  }

  function snapshotScroll() {
    const page = currentPage();
    const variant = activeVariant(page);
    if (variant && variant.status === "ready") variant.scrollY = pageScrollY();
  }

  function flightKey(page, key) {
    return `${page.id}:${key}`;
  }

  function abortVariant(page, key, removeUnfinished = false) {
    const id = flightKey(page, key);
    const controller = inFlight.get(id);
    if (controller) {
      inFlight.delete(id);
      controller.abort();
    }
    if (removeUnfinished) {
      const existing = page.variants[key];
      if (existing && (existing.status === "loading" || existing.status === "streaming")) {
        delete page.variants[key];
      }
    }
  }

  function abortPage(page) {
    if (!page) return;
    for (const [key, variant] of Object.entries(page.variants)) {
      if (variant && (variant.status === "loading" || variant.status === "streaming")) {
        abortVariant(page, key, false);
        page.variants[key] = {
          status: "pending",
          variantId: variant.variantId,
          title: page.query,
          markdown: "",
          html: "",
          error: "",
          scrollY: 0,
          length: variant.length || page.length || "medium",
          model: variant.model || settings.model,
          effort: variant.effort || "",
          context: variant.context || "",
        };
      }
    }
  }

  function abortAllRequests() {
    for (const controller of inFlight.values()) {
      controller.abort();
    }
    inFlight.clear();
  }

  function openFromCurrent(term) {
    const page = currentPage();
    const variant = activeVariant(page);
    const title = variant?.title || page?.query;
    const trail = page ? page.trail.concat(title) : [];
    openPage(term, trail, page);
  }

  async function openPage(query, trail, parent, mode = "push") {
    const ticket = ++navigation;
    snapshotScroll();
    hideChip();
    const spec = { ...settings };
    try {
      const id = await graph.open({
        id: crypto.randomUUID(), parentId: parent?.id || null, query, trail, activeKey: variantKey(spec),
      }, spec);
      if (!id) return;
      const snapshot = await graph.read(id);
      if (ticket !== navigation) return;
      mergeGraph(snapshot);
      const page = nodeById(id);
      if (!page) return;
      // Explicit searches use the reader's current context; history restores the old one.
      if ((activeVariant(page)?.context || "").trim() !== spec.context.trim()) {
        abortVariant(page, page.activeKey, true);
        ensureVariant(page, spec, false);
      }
      moveTo(id, mode);
      focusArticlePane();
    } catch (error) {
      storageError(error);
    }
  }

  function applySettingsToCurrent(force) {
    const page = currentPage();
    if (!page) return;
    snapshotScroll();
    hideChip();
    const spec = { ...settings };
    const nextKey = variantKey(spec);
    if (force) {
      abortVariant(page, nextKey, true);
    } else if (page.activeKey && page.activeKey !== nextKey) {
      abortVariant(page, page.activeKey, true);
    }
    ensureVariant(page, spec, force);
    render();
    if (!force) restoreScroll(activeVariant(page));
    else setPageScroll(0);
    writeHistory("replace");
    saveView();
  }

  function ensureVariant(page, spec, force) {
    const key = variantKey(spec);
    page.activeKey = key;
    page.length = spec.length || page.length || "medium";
    const existing = page.variants[key];
    if (!force && ["ready", "loading", "streaming"].includes(existing?.status)) return;
    if (force) abortVariant(page, key, true);

    const requestId = ++requestSeq;
    const controller = new AbortController();
    inFlight.set(flightKey(page, key), controller);
    page.variants[key] = {
      status: "loading",
      variantId: existing?.variantId || crypto.randomUUID(),
      requestId,
      title: page.query,
      markdown: "",
      html: "",
      error: "",
      scrollY: 0,
      length: spec.length,
      model: spec.model,
      effort: spec.effort || "",
      context: spec.context || "",
    };
    const id = flightKey(page, key);
    graph.generate(page.id, key, controller.signal, async saved => {
      const loading = page.variants[key];
      if (saved) loading.variantId = saved.variantId;
      // Another tab may have completed this variant while we waited for the lock.
      if (!force && (saved?.status === "ready" || (saved?.status === "error" && existing?.status !== "error"))) {
        page.variants[key] = restoreVariant(saved, existing?.scrollY);
        return;
      }
      if (!saved || saved.status !== "pending") await graph.put(page.id, key, loading);
      if (controller.signal.aborted) return;
      await loadVariant(page, spec, key, requestId, controller);
      if (!controller.signal.aborted) await graph.put(page.id, key, page.variants[key]);
    }).catch(error => {
      if (controller.signal.aborted) return;
      if (page.variants[key]?.status === "loading") {
        Object.assign(page.variants[key], { status: "error", error: "Could not access the shared session." });
      }
      storageError(error);
    }).finally(() => {
      if (inFlight.get(id) !== controller) return;
      inFlight.delete(id);
      saveView();
      if (currentPage() === page && page.activeKey === key) {
        writeHistory("replace");
        render();
        restoreScroll(activeVariant());
      }
    });
  }

  async function loadVariant(page, spec, key, requestId, controller) {
    let paintQueued = false;
    const stillCurrent = () => !controller.signal.aborted && page.variants[key]?.requestId === requestId;
    const paint = () => {
      if (!stillCurrent() || currentPage() !== page || page.activeKey !== key) return;
      const variant = page.variants[key];
      // A queued frame can run after the stream has already completed or failed.
      if (variant.status !== "loading" && variant.status !== "streaming") return;
      pageStatus.hidden = false;
      pageStatus.className = "page-status";
      pageStatus.textContent = loadingLabel(variant);
      if (variant.html || debugEnabled) {
        pageBody.innerHTML = pageMarkup(page, variant, variant.html || "");
        linkArticle();
      }
      document.title = `${variant.title || page.query} · Knowledge Browser`;
    };
    try {
      const response = await fetch("/api/page", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
        body: JSON.stringify({
          query: page.query,
          trail: page.trail,
          length: spec.length,
          model: spec.model,
          effort: spec.effort,
          context: spec.context || "",
        }),
        signal: controller.signal,
      });
      if (!response.ok || !response.body) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "This page could not be generated.");
      }
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      let markdown = "";
      let doneEvent = null;

      const handleChunk = (chunk) => {
        const dataLines = chunk
          .split(/\r?\n/)
          .filter((item) => item.startsWith("data:"))
          .map((item) => item.slice(5).trim());
        if (!dataLines.length) return;
        let event;
        try {
          event = JSON.parse(dataLines.join("\n"));
        } catch {
          throw new Error("The page stream was unreadable. Try regenerating.");
        }
        if (!stillCurrent()) return;
        if (event.type === "prompt" && typeof event.prompt === "string") {
          page.variants[key].prompt = event.prompt;
          if (!paintQueued) {
            paintQueued = true;
            requestAnimationFrame(() => {
              paintQueued = false;
              paint();
            });
          }
        }
        if (event.type === "error") throw new Error(event.error || "This page could not be generated.");
        if (event.type === "delta") {
          markdown += event.text || "";
          const variant = page.variants[key];
          variant.status = "streaming";
          variant.markdown = markdown;
          variant.html = KnowledgeMarkdown.renderMarkdown(markdown);
          if (!paintQueued) {
            paintQueued = true;
            requestAnimationFrame(() => {
              paintQueued = false;
              paint();
            });
          }
        }
        if (event.type === "done") doneEvent = event;
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += value;
        const chunks = buffer.split(/\r?\n\r?\n/);
        buffer = chunks.pop() || "";
        for (const chunk of chunks) {
          handleChunk(chunk);
          if (!stillCurrent()) return;
        }
      }
      if (buffer.trim()) {
        handleChunk(buffer);
      }

      if (!stillCurrent()) return;
      if (!doneEvent) throw new Error("The stream ended before the page was complete. Try regenerating.");
      const data = doneEvent;
      const finalMarkdown = KnowledgeMarkdown.stripOuterFence(data.markdown || markdown).trim();
      if (!finalMarkdown) {
        throw new Error("This page could not be generated.");
      }
      const content = {
        status: "ready",
        title: data.title || extractStreamTitle(finalMarkdown) || page.query,
        markdown: finalMarkdown,
        html: KnowledgeMarkdown.renderMarkdown(finalMarkdown),
        error: "",
        scrollY: currentPage() === page && page.activeKey === key ? pageScrollY() : page.variants[key].scrollY || 0,
        length: data.length || spec.length,
        model: data.model || spec.model,
        effort: data.effort || spec.effort || "",
        context: spec.context || "",
        prompt: data.prompt || page.variants[key]?.prompt || "",
      };
      page.variants[key] = { ...content, requestId, variantId: page.variants[key].variantId };
    } catch (err) {
      if (!stillCurrent()) return;
      page.variants[key] = {
        ...page.variants[key],
        status: "error",
        error: err instanceof Error ? err.message : "This page could not be generated.",
      };
    }
  }

  function extractStreamTitle(markdown) {
    const match = String(markdown || "").match(/^#\s+(.+)$/m);
    return match
      ? match[1]
          .replace(/\s+#+\s*$/, "")
          .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, term, display) => display || term)
          .trim()
      : "";
  }

  function showNode(nextId, key) {
    navigation++;
    snapshotScroll();
    hideChip();
    if (currentId !== nextId || (key && key !== currentPage()?.activeKey)) abortPage(currentPage());
    currentId = nextId;
    const page = currentPage();
    if (page) {
      if (key && page.variants[key]) page.activeKey = key;
      const variant = activeVariant(page);
      if (variant) {
        settings.length = variant.length || page.length || settings.length;
        settings.model = variant.model || settings.model;
        settings.effort = variant.effort || "";
        settings.context = variant.context || "";
        if (contextInput) contextInput.value = settings.context;
        saveSettings();
        syncControls();
      }
      if (!variant || variant.status === "pending") {
        ensureVariant(page, variant || { ...settings }, false);
      }
    }
    render();
    restoreScroll(activeVariant());
    saveView();
  }

  function restoreScroll(variant) {
    const y = variant && variant.status === "ready" ? variant.scrollY || 0 : 0;
    const apply = () => {
      if (variant === activeVariant()) setPageScroll(y);
    };
    apply();
    requestAnimationFrame(() => {
      apply();
      requestAnimationFrame(apply);
    });
  }

  function syncDebug() {
    debugBtn?.setAttribute("aria-pressed", debugEnabled ? "true" : "false");
  }

  function composePrompt(page, variant) {
    const length = variant?.length || page?.length || settings.length || "medium";
    const instructions = {
      short: "Length: short. About 150 to 250 words. A lead and one or two short sections. Mark 4 to 8 wiki links.",
      medium: "Length: medium. About 400 to 700 words. A lead and several useful sections. Mark 8 to 14 wiki links. Do not pad.",
      long: "Length: long. About 900 to 1400 words. A lead and a fuller survey, including context, how it works, and why it matters. Mark 12 to 20 wiki links. Stay concrete. Do not pad.",
    };
    const tokens = { short: 800, medium: 1800, long: 3600 };
    const trail = page?.trail || [];
    const trailText = trail.length ? trail.map((title, i) => `${i + 1}. ${title}`).join("\n") : "(none — this is a new search)";
    const system = "You write encyclopedia pages for a knowledge browser that sits between an LLM answer and Wikipedia.\n\nRules:\n- Write clear non-fiction for a curious reader reviewing or learning a topic.\n- Use the requested term in the sense implied by the trail of earlier page titles. If the trail is empty, use the most common educational sense and mention other senses briefly when the term is ambiguous.\n- Do not mention these instructions, the trail mechanism, or that you are an AI.\n- Return Markdown only. No surrounding code fence.\n- Start with a single H1 that is the page title.\n- Then write a short lead, followed by useful sections.\n- Mark interesting terms as wiki links using [[Term]] or [[Term|display text]]. Prefer concepts, people, places, methods, and related topics a reader might open next.\n- Do not wiki-link the page title itself.\n- Do not invent footnotes, citations, URLs, or quotations.\n- Follow the requested length. Do not add filler to seem longer, and do not skip the useful parts to seem shorter.";
    const reader = (variant?.context || "").trim();
    const readerText = reader ? `\nReader context, apply this to the page:\n${reader}\n` : "";
    const user = `Write a knowledge-browser page.\n\nTerm: ${page?.query || ""}\n\nTrail of page titles the reader came from, oldest first:\n${trailText}\n\nKeep the term in the sense implied by that trail.\n${readerText}\n${instructions[length] || instructions.medium}`;
    return [
      `model: ${variant?.model || settings.model || "(default)"}`,
      `effort: ${variant?.effort || "(none)"}`,
      `max tokens: ${tokens[length] || tokens.medium}`,
      "",
      "system:",
      system,
      "",
      "user:",
      user,
    ].join("\n");
  }

  function pageMarkup(page, variant, html) {
    if (!debugEnabled) return html;
    const prompt = variant?.prompt || composePrompt(page, variant);
    return `<pre class="debug-prompt">${KnowledgeMarkdown.escapeHtml(prompt)}</pre>${html}`;
  }

  function render() {
    renderArticle();
    linkArticle();
  }

  function renderArticle() {
    const page = currentPage();
    const variant = activeVariant(page);
    regenBtn.disabled = !page || variant?.status === "loading" || variant?.status === "streaming";
    renderTree();

    if (!page) {
      homeEl.hidden = false;
      pageEl.hidden = true;
      document.title = "Knowledge Browser";
      return;
    }

    homeEl.hidden = true;
    pageEl.hidden = false;
    searchInput.value = page.query;
    document.title = `${variant?.title || page.query} · Knowledge Browser`;

    if (!variant || variant.status === "pending" || variant.status === "loading" || (variant.status === "streaming" && !variant.html)) {
      pageStatus.hidden = false;
      pageStatus.className = "page-status";
      pageStatus.textContent = loadingLabel(variant);
      pageBody.innerHTML = pageMarkup(page, variant, `
        <h1>${KnowledgeMarkdown.escapeHtml(page.query)}</h1>
        <div class="loading-line"></div>
        <div class="loading-line"></div>
        <div class="loading-line short"></div>
      `);
      return;
    }

    if (variant.status === "streaming") {
      pageStatus.hidden = false;
      pageStatus.className = "page-status";
      pageStatus.textContent = loadingLabel(variant);
      pageBody.innerHTML = pageMarkup(page, variant, variant.html || "");
      return;
    }

    if (variant.status === "error") {
      pageStatus.hidden = false;
      pageStatus.className = "page-status error";
      pageStatus.textContent = variant.html ? `Incomplete page. ${variant.error}` : variant.error;
      pageBody.innerHTML = pageMarkup(page, variant, variant.html || `<h1>${KnowledgeMarkdown.escapeHtml(page.query)}</h1><p>The page was not generated. You can go back, change the settings, or try again.</p>`);
      return;
    }

    pageStatus.hidden = true;
    pageBody.innerHTML = pageMarkup(page, variant, variant.html);
  }

  function loadingLabel(variant) {
    const spec = variant || settings;
    const model = models.find((item) => item.id === spec.model);
    const effort = spec.effort ? ` · ${spec.effort}` : "";
    return `Writing a ${spec.length || settings.length} page with ${model?.label || spec.model}${effort}…`;
  }

  function placeRoot(node) {
    node.columnId = node.id;
    node.row = 1;
    if (!columnOrder.includes(node.columnId)) columnOrder.push(node.columnId);
  }

  function placeChild(node, parent) {
    const olderSiblings = parent.children.filter((id) => id !== node.id);
    if (!olderSiblings.length) {
      node.columnId = parent.columnId;
      node.row = parent.row + 1;
    } else {
      node.columnId = node.id;
      node.row = parent.row + 1;
      if (!columnOrder.includes(node.columnId)) columnOrder.push(node.columnId);
    }
    columnOrder = columnOrder.filter((id) => id !== node.columnId);
    columnOrder.push(node.columnId);
  }

  function renderTree() {
    treeEl.replaceChildren();
    const roots = nodes.filter((node) => !node.parentId);
    if (!roots.length) {
      currentEdges = [];
      treeEl.classList.remove("is-single");
      return;
    }
    const path = pathTo(currentId);
    const laneOf = new Map(columnOrder.map((id, index) => [id, index + 1]));
    let maxLane = 1;
    let maxRow = 1;
    const placed = [];
    const edges = [];
    nodes.forEach((node) => {
      const lane = laneOf.get(node.columnId) || 1;
      const row = node.row || 1;
      placed.push({ id: node.id, lane, row });
      maxLane = Math.max(maxLane, lane);
      maxRow = Math.max(maxRow, row);
      const parent = nodeById(node.parentId);
      if (parent) {
        edges.push({
          from: parent.id,
          to: node.id,
          fromLane: laneOf.get(parent.columnId) || 1,
          toLane: lane,
        });
      }
    });
    currentEdges = edges;
    treeEl.classList.toggle("is-single", maxLane === 1);
    treeEl.style.gridTemplateColumns = `repeat(${maxLane}, max-content)`;
    treeEl.style.gridTemplateRows = `repeat(${maxRow}, 2.1rem)`;
    placed.forEach((item) => {
      const link = document.createElement("a");
      const node = nodeById(item.id);
      link.href = sessionUrl(node);
      link.className = "graph-node";
      link.dataset.id = item.id;
      if (item.id === currentId) {
        link.classList.add("is-current");
        link.setAttribute("aria-current", "page");
      } else if (!path.has(item.id)) link.classList.add("is-side");
      link.style.gridColumn = String(item.lane);
      link.style.gridRow = String(item.row);
      link.textContent = nodeTitle(node);
      link.addEventListener("click", event => {
        if (!plainClick(event)) return;
        event.preventDefault();
        moveTo(item.id, "push");
        focusArticlePane();
      });
      treeEl.append(link);
    });
    scheduleGraphLines(true);
  }

  function graphNeighbor(key) {
    const spots = [...treeEl.querySelectorAll(".graph-node")].map((el) => ({
      id: el.dataset.id,
      row: Number(el.style.gridRow),
      lane: Number(el.style.gridColumn),
    }));
    if (!spots.length) return null;
    const here = spots.find((spot) => spot.id === currentId);
    if (!here) {
      if (key === "k" || key === "h") return null;
      return spots.slice().sort((a, b) => a.row - b.row || a.lane - b.lane)[0].id;
    }
    const toward = key === "j" || key === "l" ? 1 : -1;
    const axis = key === "j" || key === "k" ? "row" : "lane";
    const options = spots.filter((spot) => spot.id !== here.id && (axis === "row" ? spot.row - here.row : spot.lane - here.lane) * toward > 0);
    options.sort((a, b) => {
      const primary = Math.abs((axis === "row" ? a.row : a.lane) - (axis === "row" ? here.row : here.lane))
        - Math.abs((axis === "row" ? b.row : b.lane) - (axis === "row" ? here.row : here.lane));
      if (primary) return primary;
      return Math.abs((axis === "row" ? a.lane : a.row) - (axis === "row" ? here.lane : here.row))
        - Math.abs((axis === "row" ? b.lane : b.row) - (axis === "row" ? here.lane : here.row));
    });
    return options[0]?.id || null;
  }

  function nodeDepth(node) {
    let depth = 0;
    let walk = node;
    const seen = new Set();
    while (walk?.parentId && !seen.has(walk.id)) {
      seen.add(walk.id);
      walk = nodeById(walk.parentId);
      if (walk) depth += 1;
    }
    return depth;
  }

  function collapseSizeNodes() {
    const extras = nodes
      .filter((node) => {
        const parent = nodeById(node.parentId);
        return parent && parent.query.toLowerCase() === node.query.toLowerCase();
      })
      .sort((a, b) => nodeDepth(b) - nodeDepth(a));
    if (!extras.length) return;
    for (const extra of extras) {
      const parent = nodeById(extra.parentId);
      if (!parent) continue;
      parent.variants = { ...extra.variants, ...parent.variants };
      if (currentId === extra.id) {
        currentId = parent.id;
        if (extra.activeKey && extra.variants[extra.activeKey]) {
          parent.variants[extra.activeKey] = extra.variants[extra.activeKey];
          parent.activeKey = extra.activeKey;
        }
      }
      for (const childId of extra.children) {
        const child = nodeById(childId);
        if (!child) continue;
        child.parentId = parent.id;
        if (!parent.children.includes(childId)) parent.children.push(childId);
      }
      parent.children = parent.children.filter((id) => id !== extra.id && nodeById(id));
      if (parent.activeChildId === extra.id) parent.activeChildId = parent.children[0] || null;
      const index = nodes.indexOf(extra);
      if (index >= 0) nodes.splice(index, 1);
    }

    const fixRows = (node, row, seen) => {
      if (!node || seen.has(node.id)) return;
      seen.add(node.id);
      if (node.row) node.row = row;
      node.children.forEach((id) => fixRows(nodeById(id), row + 1, seen));
    };
    const seen = new Set();
    nodes.filter((node) => !node.parentId).forEach((root) => fixRows(root, 1, seen));

    const used = new Set(nodes.map((node) => node.columnId).filter(Boolean));
    columnOrder = columnOrder.filter((id) => used.has(id));
  }

  function pathTo(id) {
    const path = new Set();
    let walk = nodeById(id);
    const seen = new Set();
    while (walk && !seen.has(walk.id)) {
      seen.add(walk.id);
      path.add(walk.id);
      walk = nodeById(walk.parentId);
    }
    return path;
  }

  function keepNodeVisible(node, scroller) {
    const box = scroller.getBoundingClientRect();
    const rect = node.getBoundingClientRect();
    if (!box.width && !box.height) return;
    if (rect.left < box.left) scroller.scrollLeft -= box.left - rect.left + 16;
    else if (rect.right > box.right) scroller.scrollLeft += rect.right - box.right + 16;
    if (rect.top < box.top) scroller.scrollTop -= box.top - rect.top + 12;
    else if (rect.bottom > box.bottom) scroller.scrollTop += rect.bottom - box.bottom + 12;
  }

  function scheduleGraphLines(keepVisible = false) {
    cancelAnimationFrame(graphFrame);
    graphFrame = requestAnimationFrame(() => {
      paintGraphLines(currentEdges, keepVisible);
    });
  }

  function paintGraphLines(edges, keepVisible) {
    const scroller = document.getElementById("graph-scroll");
    const current = treeEl.querySelector(".is-current");
    if (keepVisible && current && scroller) keepNodeVisible(current, scroller);
    treeEl.querySelector(".graph-lines")?.remove();
    if (!edges.length) return;
    const bounds = treeEl.getBoundingClientRect();
    if (!bounds.width && !bounds.height) return;
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "graph-lines");
    edges.forEach((edge) => {
      const from = treeEl.querySelector(`[data-id="${CSS.escape(edge.from)}"]`);
      const to = treeEl.querySelector(`[data-id="${CSS.escape(edge.to)}"]`);
      if (!from || !to) return;
      const a = from.getBoundingClientRect();
      const b = to.getBoundingClientRect();
      const x1 = a.left + a.width / 2 - bounds.left;
      const y1 = a.bottom - bounds.top;
      const x2 = b.left + b.width / 2 - bounds.left;
      const y2 = b.top - bounds.top;
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      const mid = y1 + Math.max(6, (y2 - y1) / 2);
      path.setAttribute("d", edge.fromLane === edge.toLane
        ? `M ${x1} ${y1} V ${y2}`
        : `M ${x1} ${y1} V ${mid} H ${x2} V ${y2}`);
      svg.append(path);
    });
    treeEl.prepend(svg);
  }

  function queueSelectionChip() {
    requestAnimationFrame(updateSelectionChip);
  }

  function updateSelectionChip() {
    const variant = activeVariant();
    if (!variant || variant.status !== "ready") {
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

  function setDrawer(name) {
    const showHistory = name === "history";
    const showTools = name === "tools";
    document.body.classList.toggle("show-history", showHistory);
    document.body.classList.toggle("show-tools", showTools);
    openHistoryBtn?.setAttribute("aria-expanded", showHistory ? "true" : "false");
    openToolsBtn?.setAttribute("aria-expanded", showTools ? "true" : "false");
    if (drawerBackdrop) drawerBackdrop.hidden = !showHistory && !showTools;
    if (showHistory) scheduleGraphLines(true);
  }

  function bindMobileDrawers() {
    openHistoryBtn?.addEventListener("click", () => {
      setDrawer(document.body.classList.contains("show-history") ? null : "history");
    });
    openToolsBtn?.addEventListener("click", () => {
      setDrawer(document.body.classList.contains("show-tools") ? null : "tools");
    });
    drawerBackdrop?.addEventListener("click", () => setDrawer(null));
    document.querySelectorAll(".drawer-close").forEach((button) => {
      button.addEventListener("click", () => setDrawer(null));
    });
    treeEl.addEventListener("click", (event) => {
      if (plainClick(event) && event.target.closest(".graph-node")) setDrawer(null);
    });

    let lastY = window.scrollY;
    const showMobileBar = () => document.body.classList.remove("hide-mobile-bar");
    window.addEventListener("scroll", () => {
      if (!narrowQuery.matches || document.body.classList.contains("show-history") || document.body.classList.contains("show-tools")) {
        showMobileBar();
        lastY = window.scrollY;
        return;
      }
      const y = window.scrollY;
      const delta = y - lastY;
      const scrollable = document.documentElement.scrollHeight - window.innerHeight > 80;
      if (!scrollable || y < 48 || delta < -8) showMobileBar();
      else if (delta > 12) document.body.classList.add("hide-mobile-bar");
      lastY = y;
    }, { passive: true });
    window.addEventListener("touchstart", (event) => {
      if (!narrowQuery.matches) return;
      if ((event.touches[0]?.clientY || 0) < 32) showMobileBar();
    }, { passive: true });
  }

  function readStoredPixels(key) {
    try {
      const raw = localStorage.getItem(key) || "";
      const match = raw.trim().match(/^(\d+(?:\.\d+)?)px$/);
      return match ? Math.round(Number(match[1])) : null;
    } catch {
      return null;
    }
  }

  function writeStoredPixels(key, px) {
    try {
      localStorage.setItem(key, `${Math.round(px)}px`);
    } catch {
      // Storage unavailable.
    }
  }

  function applyPaneWidths() {
    if (!desktopQuery.matches || !window.innerWidth) return;
    const vw = window.innerWidth;
    const maxH = Math.max(MIN_HISTORY_WIDTH, Math.round(vw * 0.55));
    const maxT = Math.max(MIN_TOOLS_WIDTH, Math.round(vw * 0.45));
    let h = savedHistoryWidth != null
      ? Math.min(Math.max(savedHistoryWidth, MIN_HISTORY_WIDTH), maxH)
      : DEFAULT_HISTORY_WIDTH;
    let t = savedToolsWidth != null
      ? Math.min(Math.max(savedToolsWidth, MIN_TOOLS_WIDTH), maxT)
      : DEFAULT_TOOLS_WIDTH;
    const budget = Math.max(MIN_HISTORY_WIDTH + MIN_TOOLS_WIDTH, vw - MIN_CENTER_BUDGET);

    if (h + t > budget) {
      if (savedHistoryWidth != null && savedToolsWidth == null && MIN_HISTORY_WIDTH + t <= budget) {
        h = Math.max(MIN_HISTORY_WIDTH, budget - t);
      } else if (savedToolsWidth != null && savedHistoryWidth == null && h + MIN_TOOLS_WIDTH <= budget) {
        t = Math.max(MIN_TOOLS_WIDTH, budget - h);
      } else {
        const slackH = h - MIN_HISTORY_WIDTH;
        const slackT = t - MIN_TOOLS_WIDTH;
        const totalSlack = slackH + slackT;
        const allowedSlack = Math.max(0, budget - MIN_HISTORY_WIDTH - MIN_TOOLS_WIDTH);
        if (totalSlack > 0) {
          const ratio = allowedSlack / totalSlack;
          h = Math.round(MIN_HISTORY_WIDTH + slackH * ratio);
          t = Math.max(MIN_TOOLS_WIDTH, budget - h);
        } else {
          h = MIN_HISTORY_WIDTH;
          t = MIN_TOOLS_WIDTH;
        }
      }
    }

    if (savedHistoryWidth != null || h !== DEFAULT_HISTORY_WIDTH) {
      document.documentElement.style.setProperty("--history-width", `${h}px`);
    } else {
      document.documentElement.style.removeProperty?.("--history-width");
    }
    if (savedToolsWidth != null || t !== DEFAULT_TOOLS_WIDTH) {
      document.documentElement.style.setProperty("--tools-width", `${t}px`);
    } else {
      document.documentElement.style.removeProperty?.("--tools-width");
    }
  }

  function bindPaneResize(handleId, onMove, onSave) {
    const handle = document.getElementById(handleId);
    if (!handle) return;
    let dragging = false;
    handle.addEventListener("pointerdown", (event) => {
      dragging = true;
      handle.setPointerCapture(event.pointerId);
      handle.classList.add("is-active");
      document.body.classList.add("is-resizing");
    });
    handle.addEventListener("pointermove", (event) => {
      if (!dragging) return;
      onMove(event);
    });
    const stop = () => {
      if (!dragging) return;
      dragging = false;
      handle.classList.remove("is-active");
      document.body.classList.remove("is-resizing");
      onSave();
    };
    handle.addEventListener("pointerup", stop);
    handle.addEventListener("pointercancel", stop);
  }

  function bindHistoryResize() {
    bindPaneResize(
      "history-resize",
      (event) => {
        const tools = document.getElementById("tools-panel")?.getBoundingClientRect().width || DEFAULT_TOOLS_WIDTH;
        const max = Math.max(
          MIN_HISTORY_WIDTH,
          Math.min(Math.round(window.innerWidth * 0.55), Math.floor(window.innerWidth - tools - MIN_CENTER_BUDGET)),
        );
        const width = Math.min(Math.max(Math.round(event.clientX), MIN_HISTORY_WIDTH), max);
        savedHistoryWidth = width;
        document.documentElement.style.setProperty("--history-width", `${width}px`);
        scheduleGraphLines(false);
      },
      () => {
        if (savedHistoryWidth != null) writeStoredPixels("kb-history-width", savedHistoryWidth);
        scheduleGraphLines(false);
      },
    );
  }

  function bindToolsResize() {
    bindPaneResize(
      "tools-resize",
      (event) => {
        const history = document.getElementById("history-panel")?.getBoundingClientRect().width || DEFAULT_HISTORY_WIDTH;
        const max = Math.max(
          MIN_TOOLS_WIDTH,
          Math.min(Math.round(window.innerWidth * 0.45), Math.floor(window.innerWidth - history - MIN_CENTER_BUDGET)),
        );
        const width = Math.min(Math.max(Math.round(window.innerWidth - event.clientX), MIN_TOOLS_WIDTH), max);
        savedToolsWidth = width;
        document.documentElement.style.setProperty("--tools-width", `${width}px`);
      },
      () => {
        if (savedToolsWidth != null) writeStoredPixels("kb-tools-width", savedToolsWidth);
      },
    );
  }

  function readSessionId() {
    const fromUrl = new URL(location.href).searchParams.get("s");
    return fromUrl && /^[a-zA-Z0-9_-]{8,64}$/.test(fromUrl) ? fromUrl : newSessionId();
  }

  function newSessionId() {
    return crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  }

  function sessionUrl(page = currentPage()) {
    const params = new URLSearchParams({ s: sessionId });
    if (page) {
      params.set("n", page.id);
      const variant = activeVariant(page);
      if (page.activeKey !== page.initialKey && variant?.variantId) params.set("v", variant.variantId);
    }
    return `${location.pathname}?${params}`;
  }

  function linkArticle() {
    const page = currentPage();
    if (!page) return;
    const children = new Map(page.children.map(nodeById).filter(Boolean).map(node => [node.query.toLowerCase(), node]));
    for (const link of pageBody.querySelectorAll("a.wiki-link")) {
      const term = link.dataset.term;
      const child = children.get(term.toLowerCase());
      // Fragments stay local. Only a tab actually following this link creates a node.
      link.href = child ? sessionUrl(child) : `${sessionUrl(page)}#open=${encodeURIComponent(term)}`;
    }
  }

  function writeHistory(mode) {
    const state = { kb: true, sessionId, currentId };
    if (mode === "push") history.pushState(state, "", sessionUrl());
    else history.replaceState(state, "", sessionUrl());
  }

  function moveTo(nextId, mode) {
    showNode(nextId);
    writeHistory(mode);
  }

  function chainFromPages(saved) {
    if (!saved || !Array.isArray(saved.pages)) return [];
    let parentId = null;
    return saved.pages.map((page, i) => {
      const id = typeof page.id === "string" ? page.id : `legacy-${i}`;
      const node = { ...page, id, parentId, children: [], activeChildId: null };
      parentId = id;
      return node;
    }).map((node, i, all) => {
      const child = all[i + 1];
      if (child && child.parentId === node.id) {
        node.children = [child.id];
        node.activeChildId = child.id;
      }
      return node;
    });
  }

  async function migrateLegacySession() {
    let saved = null;
    try {
      saved = JSON.parse(localStorage.getItem(`kb-session:${sessionId}`) || "null");
    } catch {
      saved = null;
    }
    if (!saved) return;
    const rawNodes = Array.isArray(saved.nodes) ? saved.nodes : chainFromPages(saved);
    if (!rawNodes.length) return;
    for (const raw of rawNodes) {
      if (!raw || typeof raw.query !== "string") continue;
      const trail = Array.isArray(raw.trail) ? raw.trail.filter((item) => typeof item === "string") : [];
      const variants = {};
      for (const [key, variant] of Object.entries(raw.variants || {})) {
        if (!variant || typeof variant !== "object") continue;
        const spec = {
          length: variant.length || "medium",
          model: variant.model || settings.model,
          effort: variant.effort || "",
          context: storedContext(variant, key),
        };
        const ready = variant.status === "ready" && typeof variant.markdown === "string";
        variants[key] = {
          ...spec,
          status: ready ? "ready" : variant.status === "error" ? "error" : "pending",
          title: variant.title || raw.query,
          markdown: typeof variant.markdown === "string" ? variant.markdown : "",
          prompt: typeof variant.prompt === "string" ? variant.prompt : "",
          error: variant.error || "",
          scrollY: ready ? Number(variant.scrollY) || 0 : 0,
        };
      }
      nodes.push({
        id: typeof raw.id === "string" ? raw.id : crypto.randomUUID(),
        parentId: raw.parentId || null,
        children: Array.isArray(raw.children) ? raw.children.filter((id) => typeof id === "string") : [],
        activeChildId: raw.activeChildId || null,
        columnId: raw.columnId || null,
        row: Number(raw.row) || 0,
        length: raw.length || "",
        query: raw.query,
        trail,
        variants,
        activeKey: variants[raw.activeKey] ? raw.activeKey : Object.keys(variants)[0] || "",
      });
    }
    const legacyId = !Array.isArray(saved.nodes) && Number.isInteger(saved.index) && saved.index >= 0
      ? (saved.pages?.[saved.index]?.id || `legacy-${saved.index}`)
      : null;
    if (Array.isArray(saved.columnOrder)) columnOrder = saved.columnOrder.filter((id) => typeof id === "string");
    currentId = nodeById(saved.currentId) ? saved.currentId : nodeById(legacyId) ? legacyId : null;
    collapseSizeNodes();
    for (const page of nodes) {
      const selected = activeVariant(page);
      page.variants = Object.fromEntries(Object.values(page.variants).map(variant => [variantKey(variant), variant]));
      page.activeKey = selected ? variantKey(selected) : "";
    }
    await graph.migrate(nodes);
    localStorage.removeItem(`kb-session:${sessionId}`);
  }

  function restoreVariant(saved, scrollY = 0) {
    return { ...saved, scrollY, html: KnowledgeMarkdown.renderMarkdown(saved.markdown || "") };
  }

  function mergeGraph({ pages, content }) {
    let layoutChanged = false;
    for (const record of pages) {
      const page = nodeById(record.id);
      if (!page) {
        nodes.push({ ...record, activeKey: record.initialKey, variants: {}, children: [] });
        layoutChanged = true;
      } else if (!page.order) {
        Object.assign(page, record);
        layoutChanged = true;
      }
    }
    for (const saved of content) {
      const page = nodeById(saved.nodeId);
      if (!page || inFlight.has(flightKey(page, saved.key))) continue;
      const previous = page.variants[saved.key];
      if (previous?.status === "ready" && saved.status === "pending") continue;
      if (previous?.variantId === saved.variantId && previous.status === saved.status && previous.markdown === saved.markdown) continue;
      page.variants[saved.key] = restoreVariant(saved, previous?.scrollY);
    }
    if (!layoutChanged) return;
    // IndexedDB insertion order is shared even if notifications arrive out of order.
    nodes.sort((a, b) => a.order - b.order);
    columnOrder = [];
    for (const page of nodes) page.children = [];
    for (const page of nodes) {
      const parent = nodeById(page.parentId);
      if (parent) {
        parent.children.push(page.id);
        placeChild(page, parent);
      } else placeRoot(page);
    }
  }

  async function syncGraph(id) {
    const snapshot = await graph.read(id);
    if (!id && nodes.some(page => !snapshot.pages.some(record => record.id === page.id))) resetView();
    const before = activeVariant();
    mergeGraph(snapshot);
    if (before !== activeVariant()) {
      render();
      restoreScroll(activeVariant());
    } else {
      renderTree();
      linkArticle();
    }
  }

  function saveView() {
    const selected = {};
    const scroll = {};
    for (const page of nodes) {
      selected[page.id] = activeVariant(page)?.variantId;
      for (const variant of Object.values(page.variants)) {
        if (variant.scrollY) scroll[variant.variantId] = variant.scrollY;
      }
    }
    try {
      sessionStorage.setItem(viewKey, JSON.stringify({ currentId, selected, scroll }));
    } catch {
      // Page content is already safe in IndexedDB.
    }
  }

  async function restoreSession() {
    await migrateLegacySession();
    mergeGraph(await graph.read());
    const url = new URL(location.href);
    const target = url.searchParams.get("n");
    const term = new URLSearchParams(url.hash.slice(1)).get("open");
    let view = {};
    try { view = JSON.parse(sessionStorage.getItem(viewKey) || "{}"); } catch { /* New tab. */ }
    const fallback = history.state?.sessionId === sessionId ? history.state.currentId
      : view.currentId !== undefined ? view.currentId : currentId || nodes.at(-1)?.id;
    currentId = nodeById(target || fallback)?.id || null;
    for (const page of nodes) {
      const selected = page.id === target ? url.searchParams.get("v") : view.selected?.[page.id];
      for (const [key, variant] of Object.entries(page.variants)) {
        if (variant.variantId === selected) page.activeKey = key;
        variant.scrollY = view.scroll?.[variant.variantId] || variant.scrollY || 0;
      }
    }
    const page = currentPage();
    const variant = activeVariant(page);
    if (variant) {
      settings.length = variant.length;
      settings.model = variant.model;
      settings.effort = variant.effort || "";
      if (term || typeof readStored().context !== "string") settings.context = variant.context || "";
      if (contextInput) contextInput.value = settings.context;
    }
    if (page && term && target && term.length <= 400) {
      await openPage(term, page.trail.concat(nodeTitle(page)), page, "replace");
    } else if (page && (!variant || variant.status === "pending")) {
      ensureVariant(page, variant || { ...settings }, false);
    }
    saveView();
  }

  async function copySessionLink() {
    const link = new URL(sessionUrl(), location.origin).href;
    try {
      await navigator.clipboard.writeText(link);
      if (sessionBtn) sessionBtn.textContent = "copied";
    } catch {
      if (sessionBtn) sessionBtn.textContent = sessionId;
      return;
    }
    setTimeout(() => {
      if (sessionBtn) sessionBtn.textContent = sessionId;
    }, 1200);
  }

  async function loadStatus() {
    try {
      const response = await fetch("/api/status");
      const data = await response.json();
      if (Array.isArray(data.models) && data.models.length) {
        models = data.models;
        if (!models.some((item) => item.id === settings.model)) {
          settings.model = data.defaultModel || models[0].id;
        }
        fillModelSelect(false);
        saveSettings();
      }
      if (!data.ready) {
        statusNote.hidden = false;
        statusNote.textContent = data.message || "The model is not available on this deployment yet.";
      } else {
        statusNote.hidden = true;
      }
    } catch {
      statusNote.hidden = false;
      statusNote.textContent = "The server did not answer.";
    }
  }
})().catch(error => {
  document.body.inert = false;
  storageError(error);
});

function storageError(error) {
  console.error("Shared session unavailable", error);
  const note = document.getElementById("storage-error");
  note.hidden = false;
  note.textContent = "Could not access the session. Check browser storage and reload.";
}
