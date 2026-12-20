(() => {
  const FALLBACK_MODELS = [
    { id: "openai/gpt-4o-mini", label: "GPT-4o mini", efforts: [] },
    { id: "google/gemini-2.5-flash", label: "Gemini 2.5 Flash", efforts: ["none", "low", "medium", "high"] },
    { id: "google/gemini-2.5-flash-lite", label: "Gemini 2.5 Flash Lite", efforts: ["none", "low", "medium", "high"] },
    { id: "anthropic/claude-sonnet-5", label: "Claude Sonnet 5", efforts: ["none", "low", "medium", "high", "xhigh", "max"] },
    { id: "spacexai/grok-4.5", label: "Grok 4.5", efforts: ["low", "medium", "high"] },
    { id: "deepseek/deepseek-v4.1-flash", label: "DeepSeek V4.1 Flash", efforts: ["none", "low", "high", "max"] },
    { id: "deepseek/deepseek-v4.1-flash-1214", label: "DeepSeek V4.1 Flash 1214", efforts: ["none", "low", "high", "max"] },
    { id: "deepseek/deepseek-v4.1-flash-1017", label: "DeepSeek V4.1 Flash 1017", efforts: ["none", "low", "high", "max"] },
    { id: "moonshotai/kimi-k3", label: "Kimi K3", efforts: ["low", "high", "max"] },
    { id: "moonshotai/kimi-k3.1-pro", label: "Kimi K3.1 Pro", efforts: ["low", "high", "max"] },
    { id: "amazon/ergo-1.0", label: "Ergo 1.0", efforts: ["low", "medium", "high", "xhigh", "max"] },
  ];

  const homeEl = document.getElementById("home");
  const pageEl = document.getElementById("page");
  const pageBody = document.getElementById("page-body");
  const pageStatus = document.getElementById("page-status");
  const searchForm = document.getElementById("search-form");
  const searchInput = document.getElementById("search-input");
  const treeEl = document.getElementById("tree");
  const statusNote = document.getElementById("status-note");
  const chip = document.getElementById("selection-chip");
  const chipOpen = document.getElementById("selection-open");
  const modelSelect = document.getElementById("model-select");
  const effortSelect = document.getElementById("effort-select");
  const regenBtn = document.getElementById("regen-btn");
  const sessionBtn = document.getElementById("session-id");
  const newSessionBtn = document.getElementById("new-session");
  const lengthButtons = [...document.querySelectorAll("[data-length]")];

  const nodes = [];
  let columnOrder = [];
  const cache = new Map();
  const sessionId = readSessionId();
  let models = FALLBACK_MODELS;
  let currentId = null;
  let homeReturnId = null;
  let saveTimer = 0;
  let selectedTerm = "";
  let restoring = false;
  let syncingControls = false;
  let requestSeq = 0;

  const settings = loadSettings();
  fillModelSelect();
  syncControls();

  restoreSession();
  fillModelSelect();
  writeHistory("replace");
  sessionBtn.textContent = sessionId;
  sessionBtn.addEventListener("click", copySessionLink);
  bindHistoryResize();
  bindMobileDrawers();
  newSessionBtn.addEventListener("click", () => {
    const next = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
    const url = new URL(location.href);
    url.searchParams.set("s", next);
    location.assign(`${url.pathname}${url.search}`);
  });

  searchForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const query = searchInput.value.trim();
    if (!query) return;
    openPage(query, [], null);
  });

  const homeSearch = document.getElementById("home-search");
  const homeSearchInput = document.getElementById("home-search-input");
  homeSearch?.addEventListener("submit", (event) => {
    event.preventDefault();
    const query = homeSearchInput.value.trim();
    if (!query) return;
    searchInput.value = query;
    openPage(query, [], null);
  });

  window.addEventListener("popstate", (event) => {
    if (!event.state || event.state.sessionId !== sessionId) return;
    showNode(event.state.currentId || null);
    saveSession();
  });

  const helpOverlay = document.getElementById("help-overlay");
  helpOverlay?.addEventListener("click", (event) => {
    if (event.target === helpOverlay) helpOverlay.close();
  });

  function setLength(length) {
    if (!length || length === settings.length) return;
    settings.length = length;
    saveSettings();
    syncControls();
    applySettingsToCurrent(false);
  }

  function focusSearch() {
    const input = homeEl.hidden ? searchInput : homeSearchInput;
    if (!input) return;
    if (input === searchInput && window.matchMedia("(max-width: 860px)").matches) {
      document.body.classList.add("show-tools");
      document.body.classList.remove("show-history");
      document.getElementById("open-tools")?.setAttribute("aria-expanded", "true");
      document.getElementById("open-history")?.setAttribute("aria-expanded", "false");
    }
    input.focus();
    input.select();
  }

  window.addEventListener("keydown", (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const field = document.activeElement;
    const tag = field?.tagName;
    const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || field?.isContentEditable;
    if (event.key === "Escape" && helpOverlay?.open) {
      helpOverlay.close();
      return;
    }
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
      return;
    }
    if (!"hjkl".includes(event.key)) return;
    const next = graphNeighbor(event.key);
    if (!next) return;
    event.preventDefault();
    moveTo(next, "push");
  });

  lengthButtons.forEach((button) => {
    button.addEventListener("click", () => setLength(button.dataset.length));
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
  window.addEventListener("scroll", () => {
    snapshotScroll();
    hideChip();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveSession, 250);
  }, { passive: true });

  chipOpen.addEventListener("click", () => {
    const term = selectedTerm;
    hideChip();
    window.getSelection()?.removeAllRanges();
    if (term) openFromCurrent(term);
  });

  loadStatus();
  render();

  function loadSettings() {
    const stored = readStored();
    const model = FALLBACK_MODELS.find((item) => item.id === stored.model) || FALLBACK_MODELS[0];
    return {
      length: ["short", "medium", "long"].includes(stored.length) ? stored.length : "medium",
      model: model.id,
      effort: model.efforts.includes(stored.effort) ? stored.effort : preferredEffort(model),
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
    sessionStorage.setItem("kb-settings", JSON.stringify(settings));
  }

  function currentModel() {
    return models.find((item) => item.id === settings.model) || models[0];
  }

  function preferredEffort(model) {
    if (!model.efforts.length) return "";
    if (model.efforts.includes("low")) return "low";
    if (model.efforts.includes("medium")) return "medium";
    return model.efforts[0];
  }

  function fillModelSelect() {
    const selected = settings.model;
    modelSelect.replaceChildren();
    models.forEach((model) => {
      const option = document.createElement("option");
      option.value = model.id;
      option.textContent = model.label;
      modelSelect.append(option);
    });
    if (!models.some((item) => item.id === selected)) settings.model = models[0].id;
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

  function forwardTarget() {
    const page = currentPage();
    if (!page) return homeReturnId && nodeById(homeReturnId) ? homeReturnId : null;
    return page.activeChildId && nodeById(page.activeChildId) ? page.activeChildId : null;
  }

  function variantKey(spec = settings) {
    return JSON.stringify([spec.length, spec.model, spec.effort || ""]);
  }

  function cacheKey(query, trail, spec) {
    return JSON.stringify([
      query.trim().toLowerCase(),
      trail.map((title) => title.trim().toLowerCase()),
      spec.length,
      spec.model,
      spec.effort || "",
    ]);
  }

  function activeVariant(page = currentPage()) {
    if (!page) return null;
    return page.variants[page.activeKey] || null;
  }

  function pageScroller() {
    return window.matchMedia("(min-width: 861px)").matches ? document.querySelector(".center") : document.scrollingElement;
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

  function openFromCurrent(term) {
    const page = currentPage();
    const variant = activeVariant(page);
    const title = variant?.title || page?.query;
    const trail = page ? page.trail.concat(title) : [];
    openPage(term, trail, page);
  }

  function openPage(query, trail, parent, requestedLength) {
    snapshotScroll();
    hideChip();
    const siblings = parent
      ? parent.children.map(nodeById)
      : nodes.filter((node) => !node.parentId);
    const length = requestedLength || settings.length || "medium";
    const existing = siblings.find((node) => node && node.query.toLowerCase() === query.toLowerCase());
    if (existing) {
      if (parent) parent.activeChildId = existing.id;
      moveTo(existing.id, "push");
      return;
    }
    const page = {
      id: crypto.randomUUID(),
      parentId: parent ? parent.id : null,
      children: [],
      activeChildId: null,
      query,
      length,
      trail: trail.slice(),
      variants: {},
      activeKey: variantKey(),
    };
    nodes.push(page);
    if (parent) {
      parent.children.push(page.id);
      parent.activeChildId = page.id;
      placeChild(page, parent);
    } else {
      placeRoot(page);
    }
    scrollGraphTo = page.id;
    currentId = page.id;
    homeReturnId = page.id;
    writeHistory("push");
    ensureVariant(page, settings, false);
    saveSession();
    render();
    setPageScroll(0);
  }

  function applySettingsToCurrent(force) {
    const page = currentPage();
    if (!page) return;
    snapshotScroll();
    hideChip();
    ensureVariant(page, { ...settings }, force);
    render();
    if (!force) restoreScroll(activeVariant(page));
    else setPageScroll(0);
    saveSession();
  }

  function ensureVariant(page, spec, force) {
    const key = variantKey(spec);
    page.activeKey = key;
    const storedKey = cacheKey(page.query, page.trail, spec);
    if (!force) {
      const cached = cache.get(storedKey);
      if (cached) {
        page.variants[key] = { ...cached, scrollY: page.variants[key]?.scrollY || 0 };
        return;
      }
      const existing = page.variants[key];
      if (existing && (existing.status === "ready" || existing.status === "loading" || existing.status === "streaming")) return;
    } else {
      cache.delete(storedKey);
    }

    const requestId = ++requestSeq;
    page.variants[key] = {
      status: "loading",
      requestId,
      title: page.query,
      markdown: "",
      html: "",
      error: "",
      scrollY: 0,
      length: spec.length,
      model: spec.model,
      effort: spec.effort || "",
    };
    loadVariant(page, spec, key, requestId);
  }

  async function loadVariant(page, spec, key, requestId) {
    let paintQueued = false;
    const stillCurrent = () => page.variants[key]?.requestId === requestId;
    const paint = () => {
      if (!stillCurrent() || currentPage() !== page || page.activeKey !== key) return;
      const variant = page.variants[key];
      pageStatus.hidden = false;
      pageStatus.className = "page-status";
      pageStatus.textContent = loadingLabel(page, variant);
      if (variant.html) pageBody.innerHTML = variant.html;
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
        }),
      });
      if (!response.ok || !response.body) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "This page could not be generated.");
      }
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      let markdown = "";
      let doneEvent = null;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += value;
        const chunks = buffer.split("\n\n");
        buffer = chunks.pop() || "";
        for (const chunk of chunks) {
          const line = chunk.split("\n").find((item) => item.startsWith("data:"));
          if (!line) continue;
          let event;
          try {
            event = JSON.parse(line.slice(5).trim());
          } catch {
            continue;
          }
          if (!stillCurrent()) return;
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
        }
      }
      if (!stillCurrent()) return;
      const data = doneEvent || {};
      const finalMarkdown = data.markdown || markdown;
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
      };
      cache.set(cacheKey(page.query, page.trail, spec), content);
      page.variants[key] = { ...content, requestId };
    } catch (err) {
      if (!stillCurrent()) return;
      page.variants[key] = {
        ...page.variants[key],
        status: "error",
        error: err instanceof Error ? err.message : "This page could not be generated.",
      };
    }

    saveSession();
    if (currentPage() === page && page.activeKey === key) {
      render();
      restoreScroll(page.variants[key]);
    }
  }

  function extractStreamTitle(markdown) {
    const match = String(markdown || "").match(/^#\s+(.+)$/m);
    return match ? match[1].replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, term, display) => display || term).trim() : "";
  }

  function showNode(nextId) {
    snapshotScroll();
    hideChip();
    currentId = nextId || null;
    if (currentId) {
      homeReturnId = currentId;
      let walk = nodeById(currentId);
      while (walk?.parentId) {
        const parent = nodeById(walk.parentId);
        if (!parent) break;
        parent.activeChildId = walk.id;
        walk = parent;
      }
    }
    restoring = true;
    const page = currentPage();
    if (page) {
      const variant = activeVariant(page);
      if (variant) {
        settings.length = variant.length || page.length || settings.length;
        settings.model = variant.model || settings.model;
        settings.effort = variant.effort || "";
        saveSettings();
        syncControls();
      }
    }
    render();
    restoreScroll(activeVariant());
    restoring = false;
    saveSession();
  }

  function restoreScroll(variant) {
    const y = variant && variant.status === "ready" ? variant.scrollY || 0 : 0;
    const apply = () => setPageScroll(y);
    apply();
    requestAnimationFrame(() => {
      apply();
      requestAnimationFrame(apply);
    });
  }

  function render() {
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

    if (!variant || variant.status === "loading" || (variant.status === "streaming" && !variant.html)) {
      pageStatus.hidden = false;
      pageStatus.className = "page-status";
      pageStatus.textContent = loadingLabel(page, variant);
      pageBody.innerHTML = `
        <h1>${KnowledgeMarkdown.escapeHtml(page.query)}</h1>
        <div class="loading-line"></div>
        <div class="loading-line"></div>
        <div class="loading-line short"></div>
      `;
      return;
    }

    if (variant.status === "streaming") {
      pageStatus.hidden = false;
      pageStatus.className = "page-status";
      pageStatus.textContent = loadingLabel(page, variant);
      pageBody.innerHTML = variant.html;
      return;
    }

    if (variant.status === "error") {
      pageStatus.hidden = false;
      pageStatus.className = "page-status error";
      pageStatus.textContent = variant.error;
      pageBody.innerHTML = `<h1>${KnowledgeMarkdown.escapeHtml(page.query)}</h1><p>The page was not generated. You can go back, change the settings, or try again.</p>`;
      return;
    }

    pageStatus.hidden = true;
    pageBody.innerHTML = variant.html;
  }

  function loadingLabel(page, variant) {
    const spec = variant || settings;
    const model = models.find((item) => item.id === spec.model);
    const effort = spec.effort ? ` · ${spec.effort}` : "";
    return `Writing a ${spec.length || settings.length} page with ${model?.label || spec.model}${effort}…`;
  }

  let scrollGraphTo = null;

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

  function backfillLayout() {
    function visit(node, parent) {
      if (!node.columnId || !node.row) {
        if (!parent) placeRoot(node);
        else {
          const index = parent.children.indexOf(node.id);
          if (index <= 0) {
            node.columnId = parent.columnId;
            node.row = parent.row + 1;
          } else {
            node.columnId = node.id;
            node.row = parent.row + 1;
          }
          if (!columnOrder.includes(node.columnId)) columnOrder.push(node.columnId);
        }
      } else if (!columnOrder.includes(node.columnId)) {
        columnOrder.push(node.columnId);
      }
      node.children.forEach((id) => {
        const child = nodeById(id);
        if (child) visit(child, node);
      });
    }
    nodes.filter((node) => !node.parentId).forEach((root) => visit(root, null));
  }

  function renderTree() {
    treeEl.replaceChildren();
    backfillLayout();
    const roots = nodes.filter((node) => !node.parentId);
    if (!roots.length) {
      const empty = document.createElement("p");
      empty.className = "tree-empty";
      empty.textContent = "A new search starts a history.";
      treeEl.append(empty);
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
    treeEl.style.gridTemplateColumns = `repeat(${maxLane}, max-content)`;
    treeEl.style.gridTemplateRows = `repeat(${maxRow}, 2.1rem)`;
    placed.forEach((item) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "graph-node";
      button.dataset.id = item.id;
      if (item.id === currentId) button.classList.add("is-current");
      else if (!path.has(item.id)) button.classList.add("is-side");
      button.style.gridColumn = String(item.lane);
      button.style.gridRow = String(item.row);
      button.textContent = nodeTitle(nodeById(item.id));
      button.addEventListener("click", () => moveTo(item.id, "push"));
      treeEl.append(button);
    });
    drawGraphLines(edges);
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

  function collapseSizeNodes() {
    const extras = nodes.filter((node) => {
      const parent = nodeById(node.parentId);
      return parent && parent.query.toLowerCase() === node.query.toLowerCase();
    }).sort((a, b) => (b.row || 0) - (a.row || 0));
    if (!extras.length) return;
    for (const extra of extras) {
      const parent = nodeById(extra.parentId);
      if (!parent) continue;
      parent.variants = { ...extra.variants, ...parent.variants };
      if (currentId === extra.id) {
        currentId = parent.id;
        parent.activeKey = extra.activeKey || parent.activeKey;
      }
      for (const childId of extra.children) {
        const child = nodeById(childId);
        if (!child || child.query.toLowerCase() === extra.query.toLowerCase()) continue;
        child.parentId = parent.id;
        if (!parent.children.includes(childId)) parent.children.push(childId);
      }
      parent.children = parent.children.filter((id) => id !== extra.id && nodeById(id));
      if (parent.activeChildId === extra.id) parent.activeChildId = parent.children[0] || null;
      const index = nodes.indexOf(extra);
      if (index >= 0) nodes.splice(index, 1);
    }
    const used = new Set(nodes.map((node) => node.columnId));
    columnOrder = columnOrder.filter((id) => used.has(id));
    saveSession();
  }

  function pathTo(id) {
    const path = new Set();
    let walk = nodeById(id);
    while (walk) {
      path.add(walk.id);
      walk = nodeById(walk.parentId);
    }
    return path;
  }

  function rootOf(id) {
    let walk = nodeById(id);
    while (walk?.parentId) walk = nodeById(walk.parentId);
    return walk;
  }

  function layoutHistory(root, path) {
    const spine = new Set();
    let walk = root;
    const guard = new Set();
    while (walk && !guard.has(walk.id)) {
      guard.add(walk.id);
      spine.add(walk.id);
      const kids = walk.children.map(nodeById).filter(Boolean);
      if (!kids.length) break;
      walk = kids.find((child) => path.has(child.id)) || nodeById(walk.activeChildId) || kids[0];
    }
    const nodesOut = [];
    const edges = [];
    let maxCol = 1;
    let nextLane = 1;
    function walkNode(node, lane, col) {
      nodesOut.push({ id: node.id, lane, col });
      maxCol = Math.max(maxCol, col);
      const kids = node.children.map(nodeById).filter(Boolean);
      if (!kids.length) return;
      const straight = kids.find((child) => spine.has(child.id)) || kids[0];
      kids.forEach((child) => {
        const childLane = child.id === straight.id ? lane : ++nextLane;
        edges.push({ from: node.id, to: child.id, fromCol: col, toCol: col + 1, fromLane: lane, toLane: childLane });
        walkNode(child, childLane, col + 1);
      });
    }
    walkNode(root, 1, 1);
    return { nodes: nodesOut, edges, maxCol };
  }

  function keepNodeVisible(node, scroller) {
    const box = scroller.getBoundingClientRect();
    const rect = node.getBoundingClientRect();
    if (rect.left < box.left) scroller.scrollLeft -= box.left - rect.left + 16;
    else if (rect.right > box.right) scroller.scrollLeft += rect.right - box.right + 16;
    if (rect.top < box.top) scroller.scrollTop -= box.top - rect.top + 12;
    else if (rect.bottom > box.bottom) scroller.scrollTop += rect.bottom - box.bottom + 12;
  }

  function drawGraphLines(edges) {
    requestAnimationFrame(() => {
      const scroller = document.getElementById("graph-scroll");
      const current = treeEl.querySelector(".is-current");
      scrollGraphTo = null;
      if (current && scroller) keepNodeVisible(current, scroller);
      treeEl.querySelector(".graph-lines")?.remove();
      if (!edges.length) return;
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("class", "graph-lines");
      const bounds = treeEl.getBoundingClientRect();
      edges.forEach((edge) => {
        const from = treeEl.querySelector(`[data-id="${edge.from}"]`);
        const to = treeEl.querySelector(`[data-id="${edge.to}"]`);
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
    });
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

  function bindMobileDrawers() {
    const backdrop = document.getElementById("drawer-backdrop");
    const historyBtn = document.getElementById("open-history");
    const toolsBtn = document.getElementById("open-tools");
    const setDrawer = (name) => {
      document.body.classList.toggle("show-history", name === "history");
      document.body.classList.toggle("show-tools", name === "tools");
      historyBtn?.setAttribute("aria-expanded", name === "history" ? "true" : "false");
      toolsBtn?.setAttribute("aria-expanded", name === "tools" ? "true" : "false");
    };
    historyBtn?.addEventListener("click", () => {
      setDrawer(document.body.classList.contains("show-history") ? null : "history");
    });
    toolsBtn?.addEventListener("click", () => {
      setDrawer(document.body.classList.contains("show-tools") ? null : "tools");
    });
    backdrop?.addEventListener("click", () => setDrawer(null));
    document.querySelectorAll(".drawer-close").forEach((button) => {
      button.addEventListener("click", () => setDrawer(null));
    });
    window.addEventListener("keydown", (event) => {
      if (event.key === "Escape") setDrawer(null);
    });
    treeEl.addEventListener("click", (event) => {
      if (event.target.closest(".graph-node")) setDrawer(null);
    });
    searchForm.addEventListener("submit", () => setDrawer(null));

    const narrow = window.matchMedia("(max-width: 860px)");
    let lastY = window.scrollY;
    window.addEventListener("scroll", () => {
      if (!narrow.matches || document.body.classList.contains("show-history") || document.body.classList.contains("show-tools")) {
        document.body.classList.remove("hide-mobile-bar");
        lastY = window.scrollY;
        return;
      }
      const y = window.scrollY;
      const delta = y - lastY;
      if (y < 24 || delta < -8) document.body.classList.remove("hide-mobile-bar");
      else if (delta > 8) document.body.classList.add("hide-mobile-bar");
      lastY = y;
    }, { passive: true });
  }

  function bindHistoryResize() {
    const handle = document.getElementById("history-resize");
    const stored = localStorage.getItem("kb-history-width");
    if (stored) document.documentElement.style.setProperty("--history-width", stored);
    if (!handle) return;
    let dragging = false;
    handle.addEventListener("pointerdown", (event) => {
      dragging = true;
      handle.setPointerCapture(event.pointerId);
      document.body.classList.add("is-resizing");
    });
    handle.addEventListener("pointermove", (event) => {
      if (!dragging) return;
      const width = Math.min(Math.max(event.clientX, 140), Math.round(window.innerWidth * 0.55));
      document.documentElement.style.setProperty("--history-width", `${width}px`);
    });
    const stop = () => {
      if (!dragging) return;
      dragging = false;
      document.body.classList.remove("is-resizing");
      const width = getComputedStyle(document.documentElement).getPropertyValue("--history-width").trim();
      if (width) localStorage.setItem("kb-history-width", width);
    };
    handle.addEventListener("pointerup", stop);
    handle.addEventListener("pointercancel", stop);
  }

  function readSessionId() {
    const fromUrl = new URL(location.href).searchParams.get("s");
    if (fromUrl && /^[a-zA-Z0-9_-]{8,64}$/.test(fromUrl)) return fromUrl;
    return crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  }

  function sessionUrl() {
    const url = new URL(location.href);
    url.searchParams.set("s", sessionId);
    return `${url.pathname}${url.search}`;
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

  function restoreSession() {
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
        };
        if (variant.status === "ready" && typeof variant.markdown === "string") {
          const ready = {
            status: "ready",
            title: variant.title || raw.query,
            markdown: variant.markdown,
            html: KnowledgeMarkdown.renderMarkdown(variant.markdown),
            error: "",
            scrollY: Number(variant.scrollY) || 0,
            ...spec,
          };
          variants[key] = ready;
          cache.set(cacheKey(raw.query, trail, spec), ready);
        } else if (variant.status === "loading" || variant.status === "pending") {
          variants[key] = {
            status: "pending",
            title: raw.query,
            markdown: "",
            html: "",
            error: "",
            scrollY: 0,
            ...spec,
          };
        }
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
    homeReturnId = currentId;
    collapseSizeNodes();
    const page = currentPage();
    const variant = activeVariant(page);
    if (page || variant) {
      settings.length = variant?.length || page?.length || settings.length;
      settings.model = variant?.model || settings.model;
      settings.effort = variant?.effort || "";
    }
    if (page && (!variant || variant.status === "pending")) {
      ensureVariant(page, variant || { ...settings }, false);
    }
  }

  function saveSession() {
    const payload = {
      id: sessionId,
      currentId,
      columnOrder,
      nodes: nodes.map((page) => ({
        id: page.id,
        parentId: page.parentId,
        children: page.children,
        activeChildId: page.activeChildId,
        columnId: page.columnId,
        row: page.row,
        length: page.length || "",
        query: page.query,
        trail: page.trail,
        activeKey: page.activeKey,
        variants: Object.fromEntries(Object.entries(page.variants).map(([key, variant]) => [key, {
          status: variant.status === "loading" ? "pending" : variant.status,
          title: variant.title,
          markdown: variant.markdown,
          error: variant.error,
          scrollY: variant.scrollY || 0,
          length: variant.length,
          model: variant.model,
          effort: variant.effort || "",
        }])),
      })),
    };
    try {
      localStorage.setItem(`kb-session:${sessionId}`, JSON.stringify(payload));
    } catch {
      // A full browser store should not interrupt reading.
    }
  }

  async function copySessionLink() {
    const link = new URL(sessionUrl(), location.origin).href;
    try {
      await navigator.clipboard.writeText(link);
      sessionBtn.textContent = "copied";
    } catch {
      sessionBtn.textContent = sessionId;
      return;
    }
    setTimeout(() => {
      sessionBtn.textContent = sessionId;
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
        fillModelSelect();
        saveSettings();
      }
      if (!data.ready) {
        statusNote.hidden = false;
        statusNote.textContent = data.message || "The model is not available on this deployment yet.";
      }
    } catch {
      statusNote.hidden = false;
      statusNote.textContent = "The server did not answer.";
    }
  }
})();
