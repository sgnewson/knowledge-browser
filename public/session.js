// IndexedDB is authoritative. Notifications only tell other tabs what to reread.
function result(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function openGraph(session) {
  const request = indexedDB.open("knowledge-browser", 1);
  request.onupgradeneeded = () => {
    const db = request.result;
    const nodes = db.createObjectStore("nodes", { keyPath: "order", autoIncrement: true });
    nodes.createIndex("session", "session");
    nodes.createIndex("id", ["session", "id"], { unique: true });
    nodes.createIndex("child", ["session", "parent", "term"]);
    const variants = db.createObjectStore("variants", { keyPath: ["session", "nodeId", "key"] });
    variants.createIndex("session", "session");
    variants.createIndex("node", ["session", "nodeId"]);
  };
  const db = await result(request);
  db.onversionchange = () => db.close();
  const channel = new BroadcastChannel(`kb:${session}`);

  async function transaction(mode, action) {
    const tx = db.transaction(["nodes", "variants"], mode);
    const done = new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error || new Error("Graph transaction aborted"));
    });
    try {
      const value = await action(tx.objectStore("nodes"), tx.objectStore("variants"));
      await done;
      return value;
    } catch (error) {
      try { tx.abort(); } catch { /* Already finished. */ }
      await done.catch(() => {});
      throw error;
    }
  }

  function nodeRecord({ id, parentId, query, trail, activeKey }) {
    return { session, id, parentId, query, trail, initialKey: activeKey, parent: parentId || "", term: query.toLowerCase() };
  }

  function variantRecord(nodeId, key, variant) {
    const { status, title, length, model, effort, context, markdown, prompt, error } = variant;
    return {
      session, nodeId, key, variantId: variant.variantId || crypto.randomUUID(),
      status: status === "ready" || status === "error" ? status : "pending",
      title, length, model, effort, context, markdown, prompt, error,
    };
  }

  return {
    subscribe(callback) {
      channel.onmessage = event => callback(event.data);
    },

    async migrate(pages) {
      // Two tabs may try to import the same pre-IndexedDB session.
      await transaction("readwrite", async (nodes, variants) => {
        if (await result(nodes.index("session").count(session))) return;
        for (const page of pages) {
          nodes.add(nodeRecord(page));
          for (const [key, variant] of Object.entries(page.variants)) {
            variants.add(variantRecord(page.id, key, variant));
          }
        }
      });
    },

    read(nodeId) {
      return transaction("readonly", async (nodes, variants) => {
        const [pages, content] = await Promise.all(nodeId ? [
          result(nodes.index("id").get([session, nodeId])).then(node => node ? [node] : []),
          result(variants.index("node").getAll([session, nodeId])),
        ] : [
          result(nodes.index("session").getAll(session)),
          result(variants.index("session").getAll(session)),
        ]);
        return { pages, content };
      });
    },

    async open(page, spec) {
      // Checking and inserting in one transaction makes simultaneous clicks converge.
      const record = nodeRecord(page);
      const id = await transaction("readwrite", async (nodes, variants) => {
        const existing = await result(nodes.index("child").get([session, record.parent, record.term]));
        if (existing) return existing.id;
        if (page.parentId && !await result(nodes.index("id").count([session, page.parentId]))) return null;
        nodes.add(record);
        variants.add(variantRecord(page.id, page.activeKey, spec));
        return page.id;
      });
      if (id === page.id) channel.postMessage(id);
      return id;
    },

    async put(nodeId, key, variant) {
      const saved = await transaction("readwrite", async (nodes, variants) => {
        // A late completion must not resurrect a cleared session.
        if (!await result(nodes.index("id").count([session, nodeId]))) return false;
        variants.put(variantRecord(nodeId, key, variant));
        return true;
      });
      if (saved) channel.postMessage(nodeId);
    },

    // The browser releases the lock if the generating tab closes. A waiting tab
    // then uses the finished result, or takes over an interrupted request.
    generate(nodeId, key, signal, run) {
      return navigator.locks.request(`kb:${session}:${nodeId}:${key}`, { signal }, async () => {
        const existing = await transaction("readonly", (_, variants) => result(variants.get([session, nodeId, key])));
        if (!signal.aborted) await run(existing);
      });
    },

    async clear() {
      await transaction("readwrite", async (nodes, variants) => {
        await Promise.all([nodes, variants].map(async store => {
          for (const key of await result(store.index("session").getAllKeys(session))) store.delete(key);
        }));
      });
      channel.postMessage(null);
    },
  };
}
