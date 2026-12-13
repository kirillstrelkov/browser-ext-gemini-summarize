let pendingSummaryPayload = null;

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: "rcm-summarize",
      title: "Summarize with AI",
      contexts: ["selection", "page", "editable"],
    });
  });
});

function findPageContent() {
  const selectors = ["main", "article", "#main", "[class*=main]", "body"];
  for (const selector of selectors) {
    const element = document.querySelector(selector);
    if (element) {
      const style = window.getComputedStyle(element);
      const isVisible =
        style.display !== "none" &&
        style.visibility !== "hidden" &&
        element.offsetHeight > 0;
      if (
        isVisible &&
        element.innerText &&
        element.innerText.trim().length > 100
      ) {
        return element.innerText;
      }
    }
  }
  return null;
}

function getYouTubeVideoId(rawUrl) {
  if (!rawUrl) return null;
  try {
    const url = new URL(rawUrl);
    const host = url.hostname.toLowerCase();
    const isYouTubeHost =
      host === "youtube.com" ||
      host.endsWith(".youtube.com") ||
      host === "youtube-nocookie.com" ||
      host.endsWith(".youtube-nocookie.com");
    if (!isYouTubeHost) return null;
    if (url.pathname === "/watch") {
      const v = url.searchParams.get("v");
      return v && v.trim() ? v.trim() : null;
    }
    const match = url.pathname.match(/^\/(shorts|live|embed)\/([^/?#]+)/);
    return match ? match[2] : null;
  } catch {
    return null;
  }
}

function isYouTubeVideoUrl(rawUrl) {
  return Boolean(getYouTubeVideoId(rawUrl));
}

function getCanonicalYouTubeUrl(rawUrl) {
  const videoId = getYouTubeVideoId(rawUrl);
  if (!videoId) return null;
  return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
}

async function extractYouTubeSubtitles() {
  function getVideoId() {
    const url = new URL(window.location.href);
    const v = url.searchParams.get("v");
    if (v) return v;
    const match = url.pathname.match(/^\/(shorts|live|embed)\/([^/?#]+)/);
    return match ? match[2] : null;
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
    };
    const decodeOnce = (s) =>
      s
        .replace(/&(?:amp|lt|gt|quot|apos|#39|nbsp);/g, (m) => map[m])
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
    const candidates = [
      document.getElementById("movie_player"),
      document.getElementById("shorts-player"),
      ...document.querySelectorAll(".html5-video-player"),
    ].filter(Boolean);

    for (const player of candidates) {
      try {
        const pr = player.getPlayerResponse?.();
        if (pr?.videoDetails?.videoId === videoId) {
          return { player, playerResponse: pr };
        }
      } catch {
        // ignore
      }
    }
    return { player: candidates[0] || null, playerResponse: null };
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

      const finish = (url) => {
        if (done) return;
        done = true;
        if (observer) observer.disconnect();
        if (pollId) clearInterval(pollId);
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
      setTimeout(() => finish(null), 2500);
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
        if (!hadCaptions) {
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

function openSummarizePopup(payloadOrText, notFoundReason) {
  var url = "src/popup/not_found.html";

  if (typeof payloadOrText === "string" && payloadOrText.trim()) {
    url = "src/popup/popup.html";
    pendingSummaryPayload = { kind: "text", text: payloadOrText };
  } else if (
    payloadOrText &&
    typeof payloadOrText === "object" &&
    payloadOrText.kind === "youtube_url" &&
    payloadOrText.url
  ) {
    url = "src/popup/popup.html";
    pendingSummaryPayload = payloadOrText;
  } else if (notFoundReason) {
    url = `src/popup/not_found.html?reason=${encodeURIComponent(notFoundReason)}`;
  }

  chrome.windows.create({
    url: chrome.runtime.getURL(url),
    type: "popup",
    width: 800,
    height: 600,
  });
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === "rcm-summarize") {
    if (info.selectionText) {
      openSummarizePopup(info.selectionText);
      return;
    }

    if (!tab?.id) {
      openSummarizePopup(null);
      return;
    }

    const pageUrl = info.pageUrl || tab.url;
    chrome.storage.local.get(["settings"], (data) => {
      const summarizeYouTubeSubtitles =
        data.settings?.YOUTUBE_SUBTITLES !== false;

      if (summarizeYouTubeSubtitles && isYouTubeVideoUrl(pageUrl)) {
        const openYouTubeUrlFallback = () => {
          const canonicalUrl = getCanonicalYouTubeUrl(pageUrl);
          if (canonicalUrl) {
            const title = (tab.title || "")
              .replace(/\s*-\s*YouTube$/, "")
              .trim();
            openSummarizePopup({
              kind: "youtube_url",
              url: canonicalUrl,
              title,
            });
          } else {
            openSummarizePopup(null, "no-subtitles");
          }
        };

        try {
          chrome.scripting.executeScript(
            {
              target: { tabId: tab.id },
              world: "MAIN",
              func: extractYouTubeSubtitles,
            },
            (injectionResults) => {
              if (chrome.runtime.lastError) {
                openYouTubeUrlFallback();
                return;
              }
              const foundText = injectionResults
                ?.map((frame) => frame.result)
                .find((result) => result);
              if (foundText && foundText.trim()) {
                openSummarizePopup(foundText);
              } else {
                openYouTubeUrlFallback();
              }
            },
          );
        } catch {
          openYouTubeUrlFallback();
        }
        return;
      }

      chrome.scripting.executeScript(
        {
          target: { tabId: tab.id },
          func: findPageContent,
        },
        (injectionResults) => {
          if (chrome.runtime.lastError) {
            openSummarizePopup(null);
            return;
          }
          const foundText = injectionResults
            ?.map((frame) => frame.result)
            .find((result) => result);
          openSummarizePopup(foundText);
        },
      );
    });
  }
});

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.type === "GET_TEXT_TO_SUMMARIZE") {
    sendResponse({
      selectedText:
        pendingSummaryPayload?.kind === "text"
          ? pendingSummaryPayload.text
          : "",
      payload: pendingSummaryPayload,
    });
  }
});
