(function (global) {
  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function stripOuterFence(text) {
    const raw = String(text || "").replace(/\r\n/g, "\n");
    if (/^\s*```(?:markdown|md)?\s*$/i.test(raw)) return "";
    let out = raw;
    if (/^\s*```(?:markdown|md)\s*\n/i.test(out)) {
      out = out.replace(/^\s*```(?:markdown|md)\s*\n/i, "").replace(/\n```\s*$/, "");
    } else if (/^\s*```\s*\n(?=#\s)/.test(out)) {
      out = out.replace(/^\s*```\s*\n/, "").replace(/\n```\s*$/, "");
    }
    return out;
  }

  function formatEmphasis(escaped) {
    return escaped
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\*([^*]+)\*/g, "<em>$1</em>");
  }

  function renderInline(input) {
    const clean = String(input || "").replace(/\0/g, "");
    const htmlTokens = [];
    const rawTokens = [];

    function stash(html, rawText) {
      const id = htmlTokens.length;
      htmlTokens.push(html);
      rawTokens.push(rawText);
      return `\0T${id}\0`;
    }

    function restoreRaw(str) {
      return str.replace(/\0T(\d+)\0/g, (_, idx) => rawTokens[Number(idx)] ?? "");
    }

    function restoreHtml(str) {
      let current = str;
      for (let pass = 0; pass < 2; pass++) {
        if (!current.includes("\0T")) break;
        current = current.replace(/\0T(\d+)\0/g, (_, idx) => htmlTokens[Number(idx)] ?? "");
      }
      return current;
    }

    let text = clean.replace(/`([^`]+)`/g, (_, code) => {
      return stash(`<code>${escapeHtml(code)}</code>`, code);
    });

    text = text.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (full, term, display) => {
      const query = restoreRaw(term).trim();
      const labelSource = (display != null ? display : term).trim();
      if (!query) return escapeHtml(restoreRaw(full));
      const labelHtml = formatEmphasis(escapeHtml(labelSource));
      return stash(
        `<a href="#" class="wiki-link" data-term="${escapeHtml(query)}">${labelHtml}</a>`,
        restoreRaw(labelSource),
      );
    });

    text = text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (full, label) => {
      const query = restoreRaw(label).trim();
      if (!query) return escapeHtml(restoreRaw(full));
      const labelHtml = formatEmphasis(escapeHtml(label.trim()));
      return stash(
        `<a href="#" class="wiki-link" data-term="${escapeHtml(query)}">${labelHtml}</a>`,
        query,
      );
    });

    const escaped = formatEmphasis(escapeHtml(text));
    return restoreHtml(escaped);
  }

  function isTableDelimiter(line) {
    return /^\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?$/.test(line);
  }

  function splitTableRow(line) {
    const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
    const cells = [];
    let current = "";
    let wikiDepth = 0;
    let inCode = false;
    for (let i = 0; i < trimmed.length; i++) {
      const ch = trimmed[i];
      if (ch === "\\" && trimmed[i + 1] === "|" && !inCode) {
        current += "|";
        i += 1;
        continue;
      }
      if (ch === "`") {
        inCode = !inCode;
        current += ch;
        continue;
      }
      if (!inCode) {
        if (ch === "[" && trimmed[i + 1] === "[") {
          wikiDepth += 1;
          current += "[[";
          i += 1;
          continue;
        }
        if (ch === "]" && trimmed[i + 1] === "]" && wikiDepth > 0) {
          wikiDepth -= 1;
          current += "]]";
          i += 1;
          continue;
        }
        if (ch === "|" && wikiDepth === 0) {
          cells.push(current.trim());
          current = "";
          continue;
        }
      }
      current += ch;
    }
    cells.push(current.trim());
    return cells;
  }

  function renderMarkdown(markdown) {
    const lines = stripOuterFence(markdown).split("\n");
    const out = [];
    let listType = null;
    let paragraph = [];
    let quoteLines = [];
    let codeLines = null;

    function flushParagraph() {
      if (!paragraph.length) return;
      out.push(`<p>${renderInline(paragraph.join(" "))}</p>`);
      paragraph = [];
    }

    function flushList() {
      if (!listType) return;
      out.push(listType === "ol" ? "</ol>" : "</ul>");
      listType = null;
    }

    function flushQuote() {
      if (!quoteLines.length) return;
      out.push(`<blockquote><p>${renderInline(quoteLines.join(" "))}</p></blockquote>`);
      quoteLines = [];
    }

    function flushAll() {
      flushParagraph();
      flushList();
      flushQuote();
    }

    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i].trimEnd();
      const trimmed = raw.trim();

      if (codeLines !== null) {
        if (/^```\s*$/.test(trimmed)) {
          out.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
          codeLines = null;
        } else {
          codeLines.push(raw);
        }
        continue;
      }

      if (/^```[\w+-]*\s*$/.test(trimmed)) {
        flushAll();
        codeLines = [];
        continue;
      }

      if (!trimmed) {
        flushAll();
        continue;
      }

      const heading = trimmed.match(/^(#{1,6})\s+(.+?)(?:\s+#+\s*)?$/);
      if (heading) {
        flushAll();
        const level = heading[1].length;
        out.push(`<h${level}>${renderInline(heading[2])}</h${level}>`);
        continue;
      }

      if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
        flushAll();
        out.push("<hr />");
        continue;
      }

      if (trimmed.includes("|") && i + 1 < lines.length && isTableDelimiter(lines[i + 1].trim())) {
        flushAll();
        const headers = splitTableRow(trimmed);
        i += 1;
        const rows = [];
        while (i + 1 < lines.length) {
          const next = lines[i + 1].trim();
          if (!next || !next.includes("|")) break;
          rows.push(splitTableRow(next));
          i += 1;
        }
        const headHtml = `<thead><tr>${headers.map((h) => `<th>${renderInline(h)}</th>`).join("")}</tr></thead>`;
        const bodyHtml = rows.length
          ? `<tbody>${rows.map((r) => `<tr>${headers.map((_, c) => `<td>${renderInline(r[c] || "")}</td>`).join("")}</tr>`).join("")}</tbody>`
          : "";
        out.push(`<table>${headHtml}${bodyHtml}</table>`);
        continue;
      }

      const ul = trimmed.match(/^[-*+]\s+(.+)$/);
      if (ul) {
        flushParagraph();
        flushQuote();
        if (listType !== "ul") {
          flushList();
          out.push("<ul>");
          listType = "ul";
        }
        out.push(`<li>${renderInline(ul[1])}</li>`);
        continue;
      }

      const ol = trimmed.match(/^\d+\.\s+(.+)$/);
      if (ol) {
        flushParagraph();
        flushQuote();
        if (listType !== "ol") {
          flushList();
          out.push("<ol>");
          listType = "ol";
        }
        out.push(`<li>${renderInline(ol[1])}</li>`);
        continue;
      }

      const quote = trimmed.match(/^>\s?(.*)$/);
      if (quote) {
        flushParagraph();
        flushList();
        if (quote[1]) {
          quoteLines.push(quote[1]);
        } else {
          flushQuote();
        }
        continue;
      }

      flushList();
      flushQuote();
      paragraph.push(trimmed);
    }

    if (codeLines !== null) {
      out.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
    }
    flushAll();
    return out.join("\n");
  }

  global.KnowledgeMarkdown = { renderMarkdown, escapeHtml, stripOuterFence };
})(typeof globalThis !== "undefined" ? globalThis : window);
