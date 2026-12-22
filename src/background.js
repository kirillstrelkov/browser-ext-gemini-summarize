if (typeof importScripts === "function" && !globalThis.SummarizeUtils) {
  importScripts("shared/utils.js");
}

const { isYouTubeVideoUrl, getCanonicalYouTubeUrl } = globalThis.SummarizeUtils;

const SUMMARY_REQ_PREFIX = "summary_req_";
const REQUEST_TTL_MS = 10 * 60 * 1000;

function getSessionStorage() {
  return chrome.storage.session || chrome.storage.local;
}

function createRequestId() {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function storageGet(store, keys) {
  return new Promise((resolve) => {
    store.get(keys, (data) => {
      if (chrome.runtime.lastError) {
        resolve({});
        return;
      }
      resolve(data || {});
    });
  });
}

function storageSet(store, items) {
  return new Promise((resolve) => {
    store.set(items, () => {
      void chrome.runtime.lastError;
      resolve();
    });
  });
}

function storageRemove(store, keys) {
  return new Promise((resolve) => {
    store.remove(keys, () => {
      void chrome.runtime.lastError;
      resolve();
    });
  });
}

async function cleanupStaleRequests() {
  const store = getSessionStorage();
  const all = await storageGet(store, null);
  const now = Date.now();
  const staleKeys = [];
  for (const [key, value] of Object.entries(all)) {
    if (!key.startsWith(SUMMARY_REQ_PREFIX)) continue;
    const updatedAt = value?.updatedAt || 0;
    if (now - updatedAt > REQUEST_TTL_MS) {
      staleKeys.push(key);
    }
  }
  if (staleKeys.length > 0) {
    await storageRemove(store, staleKeys);
  }
}

async function writeRequestState(requestId, state) {
  const store = getSessionStorage();
  await storageSet(store, {
    [`${SUMMARY_REQ_PREFIX}${requestId}`]: {
      ...state,
      updatedAt: Date.now(),
    },
  });
}

function executeScriptSafe(details) {
  return new Promise((resolve) => {
    try {
      chrome.scripting.executeScript(details, (results) => {
        if (chrome.runtime.lastError) {
          resolve({ error: chrome.runtime.lastError.message, results: null });
          return;
        }
        resolve({ error: null, results: results || [] });
      });
    } catch (err) {
      resolve({
        error: err?.message || "Script injection failed",
        results: null,
      });
    }
  });
}

function registerContextMenu() {
  if (!chrome.contextMenus?.removeAll || !chrome.contextMenus?.create) return;
  chrome.contextMenus.removeAll(() => {
    void chrome.runtime.lastError;
    chrome.contextMenus.create(
      {
        id: "rcm-summarize",
        title: "Summarize with AI",
        contexts: ["selection", "page", "editable"],
      },
      () => {
        void chrome.runtime.lastError;
      },
    );
  });
}

chrome.runtime.onInstalled.addListener(() => {
  registerContextMenu();
});

if (chrome.runtime.onStartup) {
  chrome.runtime.onStartup.addListener(() => {
    registerContextMenu();
  });
}

function getSelectedPageText() {
  const sel = window.getSelection ? window.getSelection().toString() : "";
  return sel && sel.trim() ? sel.trim() : null;
}

function findPageContent() {
  const isVisible = (el) => {
    if (!el) return false;
    const style = window.getComputedStyle(el);
    return (
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      el.offsetHeight > 0
    );
  };

  const semanticSelectors = [
    "main",
    "article",
    '[role="main"]',
    "#main",
    "#content",
  ];

  let bestText = null;
  let bestLen = 0;

  for (const selector of semanticSelectors) {
    const elements = document.querySelectorAll(selector);
    for (const el of elements) {
      if (!isVisible(el)) continue;
      const text = (el.innerText || "").trim();
      if (text.length > 100 && text.length > bestLen) {
        bestText = text;
        bestLen = text.length;
      }
    }
    if (bestText) return bestText;
  }

  if (document.body && isVisible(document.body)) {
    const bodyText = (document.body.innerText || "").trim();
    if (bodyText.length > 40) {
      return bodyText;
    }
  }

  return null;
}

async function extractYouTubeSubtitles() {
  function getVideoId() {
    const url = new URL(window.location.href);
    const v = url.searchParams.get("v");
    if (v && v.trim()) return v.trim();
    const match = url.pathname.match(/^\/(shorts|live|embed)\/([^/?#]+)/);
    return match && match[2].trim() ? match[2].trim() : null;
  }

  function decodeEntities(str) {
    const map = {
      "&amp;": "&",
      "&lt;": "<",
      "&gt;": ">",
      "&quot;": '"',
      "&apos;": "'",
      "&#39;": "'",
      "&nbsp;": " ",
      "&mdash;": "—",
      "&ndash;": "–",
      "&hellip;": "…",
      "&lsquo;": "‘",
      "&rsquo;": "’",
      "&ldquo;": "“",
      "&rdquo;": "”",
    };
    const decodeOnce = (s) =>
      s
        .replace(
          /&(?:amp|lt|gt|quot|apos|#39|nbsp|mdash|ndash|hellip|lsquo|rsquo|ldquo|rdquo);/g,
          (m) => map[m],
        )
        .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
          try {
            return String.fromCodePoint(parseInt(hex, 16));
          } catch {
            return "";
          }
        })
        .replace(/&#(\d+);/g, (_, dec) => {
          try {
            return String.fromCodePoint(parseInt(dec, 10));
          } catch {
            return "";
          }
        });
    return decodeOnce(decodeOnce(str));
  }

  function cleanText(raw) {
    return raw
      .replace(/\u200b/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function parseCaptionBody(body) {
    if (!body || !body.trim()) return null;
    const trimmed = body.trim();

    if (trimmed.startsWith("{")) {
      try {
        const json = JSON.parse(trimmed);
        if (Array.isArray(json.events)) {
          const parts = [];
          for (const ev of json.events) {
            if (!Array.isArray(ev.segs)) continue;
            const line = ev.segs.map((s) => s.utf8 || "").join("");
            const cleaned = cleanText(line);
            if (cleaned) parts.push(cleaned);
          }
          const result = parts.join(" ").replace(/\s+/g, " ").trim();
          if (result) return result;
        }
      } catch {
        // Fall through to XML/VTT parsing
      }
    }

    if (trimmed.startsWith("<")) {
      const parts = [];
      const tagRegex = /<(?:p|text)\b[^>]*>([\s\S]*?)<\/(?:p|text)>/gi;
      let match;
      while ((match = tagRegex.exec(trimmed)) !== null) {
        const withoutInnerTags = match[1].replace(/<[^>]+>/g, "");
        const text = cleanText(decodeEntities(withoutInnerTags));
        if (text) parts.push(text);
      }
      const result = parts.join(" ").replace(/\s+/g, " ").trim();
      if (result) return result;
    }

    if (trimmed.startsWith("WEBVTT")) {
      const lines = trimmed.split(/\r?\n/);
      const parts = [];
      let prev = "";
      for (const line of lines) {
        const l = line.trim();
        if (
          !l ||
          l === "WEBVTT" ||
          l.startsWith("Kind:") ||
          l.startsWith("Language:") ||
          l.startsWith("NOTE") ||
          l.includes("-->") ||
          /^\d+$/.test(l)
        ) {
          continue;
        }
        const stripped = cleanText(decodeEntities(l.replace(/<[^>]+>/g, "")));
        if (stripped && stripped !== prev) {
          parts.push(stripped);
          prev = stripped;
        }
      }
      const result = parts.join(" ").replace(/\s+/g, " ").trim();
      if (result) return result;
    }

    return null;
  }

  async function fetchAndParse(url) {
    try {
      const res = await fetch(url, { credentials: "include" });
      if (!res.ok) return null;
      const body = await res.text();
      return parseCaptionBody(body);
    } catch {
      return null;
    }
  }

  function findActivePlayer(videoId) {
    const seen = new Set();
    const candidates = [
      document.getElementById("movie_player"),
      document.getElementById("shorts-player"),
      ...document.querySelectorAll(".html5-video-player"),
    ].filter((el) => {
      if (!el || seen.has(el)) return false;
      seen.add(el);
      return true;
    });

    let unknownPlayer = null;
    for (const player of candidates) {
      try {
        const pr = player.getPlayerResponse?.();
        const playerVid = pr?.videoDetails?.videoId;
        if (playerVid === videoId) {
          return { player, playerResponse: pr };
        }
        if (!playerVid && !unknownPlayer) {
          unknownPlayer = player;
        }
      } catch {
        if (!unknownPlayer) unknownPlayer = player;
      }
    }
    return {
      player: candidates.length === 1 ? unknownPlayer : null,
      playerResponse: null,
    };
  }

  async function fetchPlayerResponse(videoId) {
    try {
      const ytcfg = window.ytcfg;
      const apiKey = ytcfg?.get?.("INNERTUBE_API_KEY");
      const context = ytcfg?.get?.("INNERTUBE_CONTEXT");
      if (!apiKey || !context) return null;
      const res = await fetch(
        `/youtubei/v1/player?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ context, videoId }),
        },
      );
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  function selectBestTrack(captionTracks, player) {
    if (!Array.isArray(captionTracks) || captionTracks.length === 0) {
      return null;
    }

    try {
      const active = player?.getOption?.("captions", "track");
      if (active?.vssId) {
        const exact = captionTracks.find((t) => t.vssId === active.vssId);
        if (exact) return exact;
      }
      if (active?.languageCode) {
        const byLang = captionTracks.find(
          (t) => t.languageCode === active.languageCode,
        );
        if (byLang) return byLang;
      }
    } catch {
      // ignore
    }

    const navLang = (navigator.language || "en").toLowerCase();
    const navBase = navLang.split("-")[0];
    const isManual = (t) => t.kind !== "asr";
    const matchesLang = (t, lang, base) => {
      const code = (t.languageCode || "").toLowerCase();
      return code === lang || code.split("-")[0] === base;
    };

    return (
      captionTracks.find(
        (t) => isManual(t) && matchesLang(t, navLang, navBase),
      ) ||
      captionTracks.find((t) => isManual(t) && matchesLang(t, "en", "en")) ||
      captionTracks.find((t) => isManual(t)) ||
      captionTracks.find((t) => matchesLang(t, navLang, navBase)) ||
      captionTracks.find((t) => matchesLang(t, "en", "en")) ||
      captionTracks[0]
    );
  }

  function findTimedtextResourceUrls(videoId) {
    return performance
      .getEntriesByType("resource")
      .map((e) => e.name)
      .filter((name) => {
        if (!name.includes("/api/timedtext")) return false;
        try {
          return new URL(name).searchParams.get("v") === videoId;
        } catch {
          return false;
        }
      });
  }

  async function triggerPlayerTimedtext(videoId, player, track) {
    if (!player) return null;

    let originalTrack = null;
    try {
      originalTrack = player.getOption?.("captions", "track") || null;
    } catch {
      // ignore
    }
    const hadCaptions = Boolean(originalTrack?.languageCode);
    const existing = new Set(findTimedtextResourceUrls(videoId));

    const waitForNewTimedtext = new Promise((resolve) => {
      let done = false;
      let observer = null;
      let pollId = null;
      let timeoutId = null;

      const finish = (url) => {
        if (done) return;
        done = true;
        if (observer) observer.disconnect();
        if (pollId) clearInterval(pollId);
        if (timeoutId) clearTimeout(timeoutId);
        resolve(url);
      };

      const check = () => {
        const urls = findTimedtextResourceUrls(videoId);
        for (let i = urls.length - 1; i >= 0; i--) {
          if (!existing.has(urls[i])) {
            finish(urls[i]);
            return true;
          }
        }
        return false;
      };

      if (typeof PerformanceObserver !== "undefined") {
        try {
          observer = new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              if (!entry.name.includes("/api/timedtext")) continue;
              try {
                const u = new URL(entry.name);
                if (
                  u.searchParams.get("v") === videoId &&
                  !existing.has(entry.name)
                ) {
                  finish(entry.name);
                  return;
                }
              } catch {
                // ignore
              }
            }
          });
          observer.observe({ type: "resource", buffered: false });
        } catch {
          // fallback to interval polling
        }
      }

      pollId = setInterval(check, 100);
      timeoutId = setTimeout(() => finish(null), 2500);
    });

    const ccButton = player.querySelector?.(".ytp-subtitles-button");
    const ccWasPressed = ccButton?.getAttribute("aria-pressed") === "true";

    try {
      player.loadModule?.("captions");
      if (track) {
        player.setOption?.("captions", "track", {
          languageCode: track.languageCode,
          vssId: track.vssId,
        });
      }
      if (
        !hadCaptions &&
        ccButton &&
        ccButton.getAttribute("aria-pressed") !== "true"
      ) {
        ccButton.click();
      }

      const signedUrl = await waitForNewTimedtext;
      if (!signedUrl) return null;
      return await fetchAndParse(signedUrl);
    } catch {
      return null;
    } finally {
      try {
        if (hadCaptions && originalTrack) {
          player.setOption?.("captions", "track", {
            languageCode: originalTrack.languageCode,
            vssId: originalTrack.vssId,
          });
        } else if (!hadCaptions) {
          player.setOption?.("captions", "track", {});
          if (
            ccButton &&
            !ccWasPressed &&
            ccButton.getAttribute("aria-pressed") === "true"
          ) {
            ccButton.click();
          }
        }
      } catch {
        // ignore
      }
    }
  }

  function findTranscriptParams(root) {
    const seen = new WeakSet();
    function walk(obj) {
      if (!obj || typeof obj !== "object" || seen.has(obj)) return null;
      seen.add(obj);
      if (obj.getTranscriptEndpoint?.params) {
        return obj.getTranscriptEndpoint.params;
      }
      if (Array.isArray(obj)) {
        for (const item of obj) {
          const found = walk(item);
          if (found) return found;
        }
      } else {
        for (const key of Object.keys(obj)) {
          const found = walk(obj[key]);
          if (found) return found;
        }
      }
      return null;
    }
    return walk(root);
  }

  function extractTextFromTranscriptResponse(data) {
    const parts = [];
    const seen = new WeakSet();
    function walk(node) {
      if (!node || typeof node !== "object" || seen.has(node)) return;
      seen.add(node);
      if (node.transcriptSegmentRenderer?.snippet?.runs) {
        const line = node.transcriptSegmentRenderer.snippet.runs
          .map((r) => r.text || "")
          .join("");
        const cleaned = cleanText(line);
        if (cleaned) parts.push(cleaned);
        return;
      }
      if (node.transcriptSegmentViewModel?.snippet?.content) {
        const cleaned = cleanText(
          node.transcriptSegmentViewModel.snippet.content,
        );
        if (cleaned) parts.push(cleaned);
        return;
      }
      if (Array.isArray(node)) {
        for (const item of node) walk(item);
      } else {
        for (const key of Object.keys(node)) walk(node[key]);
      }
    }
    walk(data);
    return parts.length ? parts.join(" ").replace(/\s+/g, " ").trim() : null;
  }

  async function fetchInnerTubeTranscript(videoId) {
    try {
      const ytcfg = window.ytcfg;
      const apiKey = ytcfg?.get?.("INNERTUBE_API_KEY");
      const context = ytcfg?.get?.("INNERTUBE_CONTEXT");
      if (!apiKey || !context) return null;

      let params = null;
      const appData = document.querySelector("ytd-app")?.data?.response;
      if (appData?.currentVideoEndpoint?.watchEndpoint?.videoId === videoId) {
        params = findTranscriptParams(appData.engagementPanels);
      }
      if (
        !params &&
        window.ytInitialData?.currentVideoEndpoint?.watchEndpoint?.videoId ===
          videoId
      ) {
        params = findTranscriptParams(window.ytInitialData.engagementPanels);
      }
      if (!params) {
        const nextRes = await fetch(
          `/youtubei/v1/next?key=${encodeURIComponent(apiKey)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            body: JSON.stringify({ context, videoId }),
          },
        );
        if (nextRes.ok) {
          const nextData = await nextRes.json();
          params = findTranscriptParams(nextData.engagementPanels);
        }
      }
      if (!params) return null;

      const res = await fetch(
        `/youtubei/v1/get_transcript?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ context, params }),
        },
      );
      if (!res.ok) return null;
      const data = await res.json();
      return extractTextFromTranscriptResponse(data);
    } catch {
      return null;
    }
  }

  function readDomTranscript() {
    const newSegments = document.querySelectorAll(
      'transcript-segment-view-model span[role="text"]',
    );
    if (newSegments.length > 0) {
      const text = Array.from(newSegments)
        .map((el) => cleanText(el.textContent || ""))
        .filter(Boolean)
        .join(" ");
      if (text) return text;
    }

    const oldSegments = document.querySelectorAll(
      "ytd-transcript-segment-renderer .segment-text",
    );
    if (oldSegments.length > 0) {
      const text = Array.from(oldSegments)
        .map((el) => cleanText(el.textContent || ""))
        .filter(Boolean)
        .join(" ");
      if (text) return text;
    }

    return null;
  }

  const videoId = getVideoId();
  if (!videoId) return null;

  let { player, playerResponse } = findActivePlayer(videoId);
  if (
    !playerResponse &&
    window.ytInitialPlayerResponse?.videoDetails?.videoId === videoId
  ) {
    playerResponse = window.ytInitialPlayerResponse;
  }
  if (!playerResponse) {
    playerResponse = await fetchPlayerResponse(videoId);
  }

  const title =
    playerResponse?.videoDetails?.title ||
    document.title.replace(/\s*-\s*YouTube$/, "").trim();

  const formatOutput = (transcript) => {
    if (!transcript) return null;
    return title ? `Title: ${title}\n\n${transcript}` : transcript;
  };

  // Strategy 1: Reuse an already-fetched timedtext URL from this video (includes pot token)
  const cachedUrls = findTimedtextResourceUrls(videoId).reverse();
  const prioritizedUrls = [
    ...cachedUrls.filter((u) => u.includes("pot=")),
    ...cachedUrls.filter((u) => !u.includes("pot=")),
  ];
  for (const url of prioritizedUrls) {
    const text = await fetchAndParse(url);
    if (text) return formatOutput(text);
  }

  const captionTracks =
    playerResponse?.captions?.playerCaptionsTracklistRenderer?.captionTracks ||
    [];
  const bestTrack = selectBestTrack(captionTracks, player);

  // Strategy 2: Fetch selected caption track directly
  if (bestTrack?.baseUrl) {
    try {
      const json3Url = new URL(bestTrack.baseUrl);
      json3Url.searchParams.set("fmt", "json3");
      const text = await fetchAndParse(json3Url.toString());
      if (text) return formatOutput(text);
    } catch {
      // ignore
    }
    const rawText = await fetchAndParse(bestTrack.baseUrl);
    if (rawText) return formatOutput(rawText);
  }

  // Strategy 3: Let the YouTube player load captions briefly to obtain a valid pot-signed URL
  if (bestTrack && player) {
    const text = await triggerPlayerTimedtext(videoId, player, bestTrack);
    if (text) return formatOutput(text);
  }

  // Strategy 4: Fallback to YouTube InnerTube get_transcript endpoint
  const innerTubeText = await fetchInnerTubeTranscript(videoId);
  if (innerTubeText) return formatOutput(innerTubeText);

  // Strategy 5: Fallback to already-open DOM transcript panel
  const domText = readDomTranscript();
  if (domText) return formatOutput(domText);

  return null;
}

function openPopupWindow(requestId) {
  const fullUrl = chrome.runtime.getURL(
    `src/popup/popup.html?id=${encodeURIComponent(requestId)}`,
  );
  if (chrome.windows?.create) {
    chrome.windows.create(
      {
        url: fullUrl,
        type: "popup",
        width: 800,
        height: 600,
      },
      () => {
        if (chrome.runtime.lastError && chrome.tabs?.create) {
          chrome.tabs.create({ url: fullUrl });
        }
      },
    );
    return;
  }
  if (chrome.tabs?.create) {
    chrome.tabs.create({ url: fullUrl });
  }
}

async function extractFromTab(tab, { frameId, checkSelection }) {
  if (!tab?.id) {
    return { status: "empty", reason: "no-content" };
  }

  if (checkSelection) {
    const selRes = await executeScriptSafe({
      target: { tabId: tab.id },
      func: getSelectedPageText,
    });
    const selected = selRes.results
      ?.map((frame) => frame.result)
      .find((result) => typeof result === "string" && result.trim());
    if (selected) {
      return {
        status: "ready",
        payload: { kind: "text", text: selected },
      };
    }
  }

  const pageUrl = tab.url;
  const stored = await storageGet(chrome.storage.local, ["settings"]);
  const summarizeYouTubeSubtitles =
    stored.settings?.YOUTUBE_SUBTITLES !== false;

  if (summarizeYouTubeSubtitles && isYouTubeVideoUrl(pageUrl)) {
    const ytRes = await executeScriptSafe({
      target: { tabId: tab.id },
      world: "MAIN",
      func: extractYouTubeSubtitles,
    });
    const foundSubtitles = ytRes.results
      ?.map((frame) => frame.result)
      .find((result) => typeof result === "string" && result.trim());

    if (foundSubtitles) {
      return {
        status: "ready",
        payload: { kind: "text", text: foundSubtitles },
      };
    }

    const canonicalUrl = getCanonicalYouTubeUrl(pageUrl);
    const title = (tab.title || "").replace(/\s*-\s*YouTube$/, "").trim();
    return {
      status: "ready",
      payload: {
        kind: "youtube_url",
        url: canonicalUrl,
        title,
      },
    };
  }

  if (typeof frameId === "number" && frameId > 0) {
    const frameRes = await executeScriptSafe({
      target: { tabId: tab.id, frameIds: [frameId] },
      func: findPageContent,
    });
    const frameText = frameRes.results
      ?.map((frame) => frame.result)
      .find((result) => typeof result === "string" && result.trim());
    if (frameText) {
      return {
        status: "ready",
        payload: { kind: "text", text: frameText },
      };
    }
  }

  const pageRes = await executeScriptSafe({
    target: { tabId: tab.id },
    func: findPageContent,
  });
  const foundText = pageRes.results
    ?.map((frame) => frame.result)
    .find((result) => typeof result === "string" && result.trim());

  if (foundText) {
    return {
      status: "ready",
      payload: { kind: "text", text: foundText },
    };
  }

  return { status: "empty", reason: "no-content" };
}

async function triggerSummarize({
  selectionText = null,
  tab = null,
  pageUrl = null,
  frameId = null,
  checkSelection = false,
}) {
  void cleanupStaleRequests();

  const requestId = createRequestId();
  const trimmedSelection =
    typeof selectionText === "string" ? selectionText.trim() : "";

  if (trimmedSelection) {
    await writeRequestState(requestId, {
      status: "ready",
      payload: { kind: "text", text: trimmedSelection },
    });
    openPopupWindow(requestId);
    return;
  }

  const effectiveTab = tab ? { ...tab, url: pageUrl || tab.url } : null;
  const isYt = isYouTubeVideoUrl(effectiveTab?.url);
  const stage = isYt
    ? "Extracting YouTube subtitles…"
    : "Extracting page content…";

  await writeRequestState(requestId, {
    status: "pending",
    stage,
  });
  openPopupWindow(requestId);

  const result = await extractFromTab(effectiveTab, {
    frameId,
    checkSelection,
  });
  await writeRequestState(requestId, result);
}

if (chrome.contextMenus?.onClicked) {
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId !== "rcm-summarize") return;
    void triggerSummarize({
      selectionText: info.selectionText,
      tab,
      pageUrl: info.pageUrl || tab?.url,
      frameId: info.frameId,
      checkSelection: false,
    });
  });
}

const actionApi = chrome.action || chrome.browserAction;
if (actionApi?.onClicked) {
  actionApi.onClicked.addListener((tab) => {
    void triggerSummarize({
      tab,
      pageUrl: tab?.url,
      checkSelection: true,
    });
  });
}

if (chrome.commands?.onCommand) {
  chrome.commands.onCommand.addListener((command) => {
    if (command !== "summarize-page") return;
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (chrome.runtime.lastError || !tabs?.[0]) return;
      void triggerSummarize({
        tab: tabs[0],
        pageUrl: tabs[0].url,
        checkSelection: true,
      });
    });
  });
}
