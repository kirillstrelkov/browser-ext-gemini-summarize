(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.SummarizeSanitize = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const DROP_SUBTREE_TAGS = new Set([
    "script",
    "style",
    "iframe",
    "frame",
    "frameset",
    "object",
    "embed",
    "applet",
    "svg",
    "math",
    "form",
    "input",
    "button",
    "textarea",
    "select",
    "option",
    "optgroup",
    "fieldset",
    "label",
    "meta",
    "link",
    "base",
    "title",
    "head",
    "noscript",
    "template",
    "img",
    "picture",
    "source",
    "video",
    "audio",
    "track",
    "canvas",
    "map",
    "area",
    "portal",
    "dialog",
  ]);

  const TAG_REMAP = Object.freeze({
    h1: "h3",
    h2: "h3",
    b: "strong",
    i: "em",
  });

  const ALLOWED_TAGS = new Set([
    "p",
    "br",
    "hr",
    "h3",
    "h4",
    "h5",
    "h6",
    "ul",
    "ol",
    "li",
    "dl",
    "dt",
    "dd",
    "strong",
    "em",
    "mark",
    "small",
    "s",
    "u",
    "blockquote",
    "q",
    "cite",
    "code",
    "pre",
    "kbd",
    "samp",
    "table",
    "thead",
    "tbody",
    "tfoot",
    "tr",
    "th",
    "td",
    "caption",
    "abbr",
    "time",
    "del",
    "ins",
    "sup",
    "sub",
    "a",
  ]);

  const ALLOWED_SCOPE = new Set(["row", "col", "rowgroup", "colgroup"]);

  function sanitizeHttpUrl(raw) {
    if (!raw || typeof raw !== "string") return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        return parsed.href;
      }
    } catch {
      return null;
    }
    return null;
  }

  function sanitizePositiveInt(raw, max) {
    const num = Number.parseInt(String(raw || "").trim(), 10);
    if (!Number.isFinite(num) || num < 1 || num > max) return null;
    return String(num);
  }

  function copySafeAttributes(tag, sourceAttrs, setAttr) {
    if (!sourceAttrs) return;

    const getAttr = (name) => {
      if (typeof sourceAttrs.get === "function") {
        return sourceAttrs.get(name);
      }
      if (
        Array.isArray(sourceAttrs) ||
        typeof sourceAttrs.length === "number"
      ) {
        for (let idx = 0; idx < sourceAttrs.length; idx++) {
          const item = sourceAttrs[idx];
          if (item && item.name.toLowerCase() === name) return item.value;
        }
        return null;
      }
      return sourceAttrs[name] ?? null;
    };

    if (tag === "a") {
      const safeHref = sanitizeHttpUrl(getAttr("href"));
      if (safeHref) {
        setAttr("href", safeHref);
        setAttr("target", "_blank");
        setAttr("rel", "noopener noreferrer");
      }
      return;
    }

    if (tag === "abbr") {
      const title = getAttr("title");
      if (typeof title === "string" && title.trim()) {
        setAttr("title", title.trim().slice(0, 200));
      }
      return;
    }

    if (tag === "time") {
      const dt = getAttr("datetime");
      if (typeof dt === "string" && dt.trim()) {
        setAttr("datetime", dt.trim().slice(0, 64));
      }
      return;
    }

    if (tag === "td" || tag === "th") {
      const colspan = sanitizePositiveInt(getAttr("colspan"), 20);
      if (colspan) setAttr("colspan", colspan);
      const rowspan = sanitizePositiveInt(getAttr("rowspan"), 50);
      if (rowspan) setAttr("rowspan", rowspan);
      if (tag === "th") {
        const scope = String(getAttr("scope") || "")
          .trim()
          .toLowerCase();
        if (ALLOWED_SCOPE.has(scope)) setAttr("scope", scope);
      }
      return;
    }

    if (tag === "ol") {
      const start = sanitizePositiveInt(getAttr("start"), 10000);
      if (start) setAttr("start", start);
      const reversed = getAttr("reversed");
      if (reversed !== null && reversed !== undefined) {
        setAttr("reversed", "");
      }
      return;
    }

    if (tag === "blockquote" || tag === "q") {
      const safeCite = sanitizeHttpUrl(getAttr("cite"));
      if (safeCite) setAttr("cite", safeCite);
    }
  }

  function sanitizeNodeChildren(sourceParent, targetParent, doc) {
    const children = sourceParent?.childNodes || [];
    for (let idx = 0; idx < children.length; idx++) {
      const node = children[idx];
      if (!node) continue;

      if (node.nodeType === 3) {
        targetParent.appendChild(doc.createTextNode(node.nodeValue || ""));
        continue;
      }

      if (node.nodeType !== 1) {
        continue;
      }

      const rawTag = String(node.tagName || "").toLowerCase();
      if (DROP_SUBTREE_TAGS.has(rawTag)) {
        continue;
      }

      const tag = TAG_REMAP[rawTag] || rawTag;
      if (!ALLOWED_TAGS.has(tag)) {
        sanitizeNodeChildren(node, targetParent, doc);
        continue;
      }

      if (tag === "a") {
        let safeHref = null;
        copySafeAttributes("a", node.attributes, (k, v) => {
          if (k === "href") safeHref = v;
        });
        if (!safeHref) {
          sanitizeNodeChildren(node, targetParent, doc);
          continue;
        }
      }

      const el = doc.createElement(tag);
      copySafeAttributes(tag, node.attributes, (name, value) => {
        el.setAttribute(name, value);
      });
      sanitizeNodeChildren(node, el, doc);
      targetParent.appendChild(el);
    }
  }

  function sanitizeHtmlToFragment(rawHtml, targetDoc) {
    const doc = targetDoc || document;
    const fragment = doc.createDocumentFragment();
    if (!rawHtml || typeof rawHtml !== "string") {
      return fragment;
    }

    const parser = new DOMParser();
    const parsed = parser.parseFromString(rawHtml, "text/html");
    sanitizeNodeChildren(parsed.body, fragment, doc);
    return fragment;
  }

  return {
    DROP_SUBTREE_TAGS,
    ALLOWED_TAGS,
    TAG_REMAP,
    sanitizeHttpUrl,
    copySafeAttributes,
    sanitizeNodeChildren,
    sanitizeHtmlToFragment,
  };
});
