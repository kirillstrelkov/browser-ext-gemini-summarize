const {
  DEFAULT_SETTINGS,
  cleanModelHtml,
  validateSettings,
  buildGeminiRequest,
  extractCandidateText,
  extractGeminiError,
  parseSseChunk,
} = globalThis.SummarizeUtils;

const { sanitizeHtmlToFragment } = globalThis.SummarizeSanitize;

const SUMMARY_REQ_PREFIX = "summary_req_";
const SVG_NS = "http://www.w3.org/2000/svg";

const SVG_SHAPES = {
  copy: [
    ["rect", { x: "9", y: "9", width: "13", height: "13", rx: "2" }],
    ["path", { d: "M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" }],
  ],
  check: [["path", { d: "M20 6 9 17l-5-5" }]],
  eye: [
    ["path", { d: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" }],
    ["circle", { cx: "12", cy: "12", r: "3" }],
  ],
  eyeOff: [
    ["path", { d: "M9.88 9.88a3 3 0 1 0 4.24 4.24" }],
    [
      "path",
      {
        d: "M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68",
      },
    ],
    [
      "path",
      {
        d: "M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61",
      },
    ],
    ["line", { x1: "2", y1: "2", x2: "22", y2: "22" }],
  ],
};

function createSvgIcon(name) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "icon");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  replaceSvgShapes(svg, name);
  return svg;
}

function replaceSvgShapes(svgEl, name) {
  if (!svgEl) return;
  while (svgEl.firstChild) svgEl.removeChild(svgEl.firstChild);
  const shapes = SVG_SHAPES[name] || [];
  for (const [tag, attrs] of shapes) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, v);
    }
    svgEl.appendChild(node);
  }
}

let initialPayload = null;
let history = [];
let activeSettings = null;
let activeAbortController = null;
let isLoading = false;
let pendingInitialSummarize = false;
let lastTurnFailed = false;

function getSessionStorage() {
  return chrome.storage.session || chrome.storage.local;
}

document.addEventListener("DOMContentLoaded", function () {
  bindUiEvents();
  initFromRequest();
});

function bindUiEvents() {
  document
    .getElementById("save-settings")
    ?.addEventListener("click", (e) => saveSettings(e, false));

  document
    .getElementById("update-settings")
    ?.addEventListener("click", (e) => saveSettings(e, true));

  document
    .getElementById("reset-settings")
    ?.addEventListener("click", resetSettingsForm);

  document
    .getElementById("toggle-api-key-visibility")
    ?.addEventListener("click", toggleApiKeyVisibility);

  document.getElementById("send-button")?.addEventListener("click", handleSend);

  document
    .getElementById("cancel-button")
    ?.addEventListener("click", abortCurrentRequest);

  document.getElementById("toggle-settings")?.addEventListener("click", () => {
    const panel = document.getElementById("settings-panel");
    const willShow = panel.classList.contains("is-hidden");
    setSettingsPanelOpen(willShow);
    if (willShow && !activeSettings) {
      loadSettings((s) => {
        activeSettings = s;
        populateSettingsForm(s);
      });
    }
  });

  const userInput = document.getElementById("user-input");
  if (userInput) {
    userInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        handleSend();
      }
    });
    userInput.addEventListener("input", function () {
      this.style.height = "auto";
      this.style.height = Math.min(this.scrollHeight, 120) + "px";
    });
  }
}

function initFromRequest() {
  const params = new URLSearchParams(window.location.search);
  const requestId = params.get("id");

  if (!requestId) {
    loadSettings((s) => {
      activeSettings = s;
      populateSettingsForm(s);
      const errors = validateSettings(s);
      if (errors.length > 0) {
        openSettingsWithError(errors[0], !s.API_KEY?.trim());
      } else {
        appendInfoCard(
          "Right-click selected text or a page, click the extension icon, or press Alt+Shift+S to summarize.",
        );
      }
    });
    return;
  }

  const key = `${SUMMARY_REQ_PREFIX}${requestId}`;
  const store = getSessionStorage();
  const expectedArea = chrome.storage.session ? "session" : "local";

  let handled = false;
  const handleState = (state) => {
    if (handled || !state) return;

    if (state.status === "pending") {
      showStatusBar(state.stage || "Extracting content…", false);
      return;
    }

    handled = true;
    hideStatusBar();
    store.remove(key, () => {
      void chrome.runtime.lastError;
    });

    if (
      state.status === "ready" &&
      ((state.payload?.kind === "text" && state.payload.text) ||
        (state.payload?.kind === "youtube_url" && state.payload.url))
    ) {
      initialPayload = state.payload;
      summarize(initialPayload);
    } else {
      showEmptyState(state.reason);
    }
  };

  const onStorageChanged = (changes, areaName) => {
    if (areaName !== expectedArea || !changes[key]?.newValue) return;
    const nextState = changes[key].newValue;
    if (nextState.status !== "pending") {
      chrome.storage.onChanged.removeListener(onStorageChanged);
    }
    handleState(nextState);
  };

  chrome.storage.onChanged.addListener(onStorageChanged);

  store.get([key], (data) => {
    if (chrome.runtime.lastError || !data?.[key]) {
      chrome.storage.onChanged.removeListener(onStorageChanged);
      showEmptyState("no-content");
      return;
    }
    const state = data[key];
    if (state.status !== "pending") {
      chrome.storage.onChanged.removeListener(onStorageChanged);
    }
    handleState(state);
  });
}

function showEmptyState(reason) {
  document.getElementById("input-row")?.classList.add("is-hidden");
  const message =
    reason === "no-subtitles"
      ? "Could not find subtitles for this YouTube video. Select text manually or turn off YouTube subtitle summarization in settings."
      : 'Could not find any text to summarize on this page. Try selecting text manually and right-clicking "Summarize with AI".';

  const container = document.getElementById("chat-messages");
  container.textContent = "";

  const card = document.createElement("article");
  card.className = "message-card card-info";

  const header = document.createElement("div");
  header.className = "card-header";
  const role = document.createElement("h2");
  role.className = "card-role";
  role.textContent = "Nothing to summarize";
  header.appendChild(role);
  card.appendChild(header);

  const p = document.createElement("p");
  p.className = "error-message";
  p.textContent = message;
  card.appendChild(p);

  const actions = document.createElement("div");
  actions.className = "error-actions";
  const settingsBtn = document.createElement("button");
  settingsBtn.type = "button";
  settingsBtn.className = "btn btn-outline";
  settingsBtn.textContent = "Open settings";
  settingsBtn.addEventListener("click", () => {
    setSettingsPanelOpen(true);
    if (!activeSettings) {
      loadSettings((s) => {
        activeSettings = s;
        populateSettingsForm(s);
      });
    }
  });
  actions.appendChild(settingsBtn);
  card.appendChild(actions);

  container.appendChild(card);
}

function appendInfoCard(message) {
  document.getElementById("input-row")?.classList.add("is-hidden");
  const container = document.getElementById("chat-messages");
  const card = document.createElement("article");
  card.className = "message-card card-info";
  const p = document.createElement("p");
  p.className = "error-message";
  p.textContent = message;
  card.appendChild(p);
  container.appendChild(card);
}

function summarize(payload) {
  abortCurrentRequest();
  history = [];
  lastTurnFailed = false;
  document.getElementById("chat-messages").textContent = "";
  pendingInitialSummarize = false;

  loadSettings((s) => {
    activeSettings = s;
    populateSettingsForm(s);

    const errors = validateSettings(s);
    if (errors.length > 0) {
      pendingInitialSummarize = true;
      document.getElementById("input-row")?.classList.add("is-hidden");
      openSettingsWithError(errors[0], !s.API_KEY?.trim());
      return;
    }

    document.getElementById("input-row")?.classList.remove("is-hidden");

    let userDisplayText = "";
    if (payload.kind === "youtube_url") {
      const videoRef = payload.title
        ? `The attached YouTube video "${payload.title}" (${payload.url}).`
        : `The attached YouTube video (${payload.url}).`;
      const prompt = s.PROMPT_TEMPLATE.replace("$TEXT", () => videoRef);
      history.push({
        role: "user",
        parts: [
          {
            file_data: {
              mime_type: "video/*",
              file_uri: payload.url,
            },
          },
          { text: prompt },
        ],
      });
      userDisplayText = payload.title
        ? `YouTube video (no subtitles found — summarizing via URL): ${payload.title}\n${payload.url}`
        : `YouTube video (no subtitles found — summarizing via URL): ${payload.url}`;
    } else {
      const prompt = s.PROMPT_TEMPLATE.replace("$TEXT", () => payload.text);
      history.push({ role: "user", parts: [{ text: prompt }] });
      userDisplayText = payload.text;
    }

    const userCard = appendMessageCard();
    fillUserCard(userCard, userDisplayText, true);

    void runModelTurn({ isYouTubeUrl: payload.kind === "youtube_url" });
  });
}

function handleSend() {
  if (isLoading) return;
  const input = document.getElementById("user-input");
  const text = input?.value.trim() || "";
  if (!text || !activeSettings) return;

  const errors = validateSettings(activeSettings);
  if (errors.length > 0) {
    openSettingsWithError(errors[0], !activeSettings.API_KEY?.trim());
    return;
  }

  removeErrorCards();
  if (lastTurnFailed && history[history.length - 1]?.role === "user") {
    history.pop();
    lastTurnFailed = false;
  }

  history.push({ role: "user", parts: [{ text }] });
  const userCard = appendMessageCard();
  fillUserCard(userCard, text, false);

  input.value = "";
  input.style.height = "";
  scrollToBottom(true);

  void runModelTurn({ isYouTubeUrl: false });
}

function removeErrorCards() {
  document.querySelectorAll(".card-error").forEach((el) => el.remove());
}

async function runModelTurn({ isYouTubeUrl = false } = {}) {
  if (isLoading || !activeSettings) return;

  removeErrorCards();
  isLoading = true;
  setSendDisabled(true);

  const controller = new AbortController();
  activeAbortController = controller;

  showStatusBar("Thinking…", true);

  let modelCard = null;
  let modelContent = null;
  let rawAccumulated = "";

  const ensureModelCard = () => {
    if (!modelCard) {
      modelCard = appendMessageCard();
      const parts = createModelCard(modelCard);
      modelContent = parts.content;
    }
  };

  try {
    const { url, headers, streaming } = buildGeminiRequest(activeSettings, {
      preferStream: true,
    });

    const body = { contents: history };
    if (activeSettings.SYSTEM_INSTRUCTION?.trim()) {
      body.system_instruction = {
        parts: [{ text: activeSettings.SYSTEM_INSTRUCTION.trim() }],
      };
    }

    const response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!response.ok) {
      let errData = null;
      const errBody = await response.text().catch(() => "");
      try {
        errData = errBody ? JSON.parse(errBody) : null;
      } catch {
        errData = null;
      }
      throw new Error(
        extractGeminiError(errData, response.status, response.statusText),
      );
    }

    const contentType = response.headers.get("content-type") || "";
    const isSse =
      streaming &&
      contentType.toLowerCase().includes("text/event-stream") &&
      response.body;

    let lastData = null;

    if (isSse) {
      showStatusBar("Streaming response…", true);
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        sseBuffer += decoder.decode(value, { stream: true });
        const { events, remainder } = parseSseChunk(sseBuffer);
        sseBuffer = remainder;

        for (const eventData of events) {
          if (!eventData || eventData === "[DONE]") continue;
          let parsed;
          try {
            parsed = JSON.parse(eventData);
          } catch {
            continue;
          }
          lastData = parsed;
          if (parsed?.error) {
            throw new Error(extractGeminiError(parsed));
          }
          const delta = extractCandidateText(parsed);
          if (delta) {
            rawAccumulated += delta;
            ensureModelCard();
            const shouldStick = isNearBottom();
            renderSanitizedHtml(
              modelContent,
              cleanModelHtml(rawAccumulated, true),
            );
            if (shouldStick) scrollToBottom(true);
          }
        }
      }

      sseBuffer += decoder.decode();
      if (sseBuffer.trim()) {
        const { events } = parseSseChunk(sseBuffer + "\n\n");
        for (const eventData of events) {
          if (!eventData || eventData === "[DONE]") continue;
          try {
            const parsed = JSON.parse(eventData);
            lastData = parsed;
            const delta = extractCandidateText(parsed);
            if (delta) rawAccumulated += delta;
          } catch {
            // ignore trailing fragment
          }
        }
      }
    } else {
      const textBody = await response.text();
      let data = null;
      try {
        data = textBody ? JSON.parse(textBody) : null;
      } catch {
        throw new Error("Received non-JSON response from API.");
      }
      lastData = data;
      rawAccumulated = extractCandidateText(data);
    }

    const finalHtml = cleanModelHtml(rawAccumulated, false);
    if (!finalHtml) {
      throw new Error(extractGeminiError(lastData));
    }

    ensureModelCard();
    const shouldStick = isNearBottom();
    renderSanitizedHtml(modelContent, finalHtml);
    attachCopyButton(modelCard, modelContent);
    history.push({ role: "model", parts: [{ text: finalHtml }] });
    lastTurnFailed = false;
    if (shouldStick) scrollToBottom(true);
  } catch (err) {
    if (err?.name === "AbortError") {
      const partialHtml = cleanModelHtml(rawAccumulated, true);
      if (partialHtml && modelCard && modelContent) {
        renderSanitizedHtml(modelContent, partialHtml);
        attachCopyButton(modelCard, modelContent);
        const note = document.createElement("p");
        note.className = "stopped-note";
        note.textContent = "(Generation stopped)";
        modelCard.appendChild(note);
        history.push({ role: "model", parts: [{ text: partialHtml }] });
        lastTurnFailed = false;
      } else {
        if (modelCard) modelCard.remove();
        lastTurnFailed = true;
        appendErrorCard("Generation cancelled.", { isYouTubeUrl });
      }
    } else {
      if (modelCard) modelCard.remove();
      lastTurnFailed = true;
      const baseMsg = err?.message || "Unknown error";
      const hint = isYouTubeUrl
        ? " Note: Private, unlisted, members-only, or age-restricted videos cannot be fetched via URL."
        : "";
      appendErrorCard(baseMsg + hint, { isYouTubeUrl });
    }
  } finally {
    if (activeAbortController === controller) {
      activeAbortController = null;
    }
    isLoading = false;
    setSendDisabled(false);
    hideStatusBar();
  }
}

function abortCurrentRequest() {
  if (activeAbortController) {
    activeAbortController.abort();
    activeAbortController = null;
  }
}

function setSendDisabled(disabled) {
  const btn = document.getElementById("send-button");
  if (btn) btn.disabled = disabled;
}

function appendMessageCard() {
  const card = document.createElement("article");
  card.className = "message-card";
  document.getElementById("chat-messages").appendChild(card);
  return card;
}

function fillUserCard(card, text, useExpansion) {
  card.className = "message-card card-user";
  card.textContent = "";

  const header = document.createElement("div");
  header.className = "card-header";
  const role = document.createElement("h2");
  role.textContent = "User";
  role.className = "card-role";
  header.appendChild(role);
  card.appendChild(header);

  if (useExpansion) {
    const preview = text.length > 160 ? text.slice(0, 160) + "…" : text;
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = preview;
    details.appendChild(summary);
    const content = document.createElement("div");
    content.className = "user-content";
    content.textContent = text;
    details.appendChild(content);
    card.appendChild(details);
  } else {
    const content = document.createElement("div");
    content.className = "user-content";
    content.textContent = text;
    card.appendChild(content);
  }
}

function createModelCard(card) {
  card.className = "message-card card-model";
  card.textContent = "";

  const header = document.createElement("div");
  header.className = "card-header";

  const role = document.createElement("h2");
  role.textContent = "Model";
  role.className = "card-role";
  header.appendChild(role);

  const actions = document.createElement("div");
  actions.className = "card-actions";
  header.appendChild(actions);

  card.appendChild(header);

  const content = document.createElement("div");
  content.className = "model-content";
  card.appendChild(content);

  return { header, actions, content };
}

function renderSanitizedHtml(container, html) {
  const fragment = sanitizeHtmlToFragment(html, document);
  container.textContent = "";
  container.appendChild(fragment);
}

function attachCopyButton(card, contentEl) {
  const actions = card.querySelector(".card-actions");
  if (!actions || actions.querySelector(".copy-btn")) return;

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "btn btn-ghost copy-btn";
  btn.title = "Copy response";
  btn.setAttribute("aria-label", "Copy response");

  const icon = createSvgIcon("copy");
  const label = document.createElement("span");
  label.textContent = "Copy";

  btn.appendChild(icon);
  btn.appendChild(label);

  btn.addEventListener("click", async () => {
    const plainText = (
      contentEl.innerText ||
      contentEl.textContent ||
      ""
    ).trim();
    if (!plainText) return;
    try {
      await navigator.clipboard.writeText(plainText);
      replaceSvgShapes(icon, "check");
      label.textContent = "Copied";
      setTimeout(() => {
        replaceSvgShapes(icon, "copy");
        label.textContent = "Copy";
      }, 1500);
    } catch {
      label.textContent = "Failed";
    }
  });

  actions.appendChild(btn);
}

function appendErrorCard(message, { isYouTubeUrl = false } = {}) {
  removeErrorCards();
  const container = document.getElementById("chat-messages");
  const card = document.createElement("article");
  card.className = "message-card card-error";

  const header = document.createElement("div");
  header.className = "card-header";
  const role = document.createElement("h2");
  role.className = "card-role";
  role.textContent = "Error";
  header.appendChild(role);
  card.appendChild(header);

  const p = document.createElement("p");
  p.className = "error-message";
  p.textContent = message;
  card.appendChild(p);

  const actions = document.createElement("div");
  actions.className = "error-actions";

  if (history.length > 0) {
    const retryBtn = document.createElement("button");
    retryBtn.type = "button";
    retryBtn.className = "btn btn-primary";
    retryBtn.textContent = "Retry";
    retryBtn.addEventListener("click", () => {
      void runModelTurn({ isYouTubeUrl });
    });
    actions.appendChild(retryBtn);
  }

  const settingsBtn = document.createElement("button");
  settingsBtn.type = "button";
  settingsBtn.className = "btn btn-outline";
  settingsBtn.textContent = "Open settings";
  settingsBtn.addEventListener("click", () => {
    setSettingsPanelOpen(true);
  });
  actions.appendChild(settingsBtn);

  card.appendChild(actions);
  container.appendChild(card);
  scrollToBottom(true);
}

function showStatusBar(text, showCancel) {
  const bar = document.getElementById("status-bar");
  const label = document.getElementById("status-text");
  const cancelBtn = document.getElementById("cancel-button");
  if (label) label.textContent = text;
  if (cancelBtn) cancelBtn.classList.toggle("is-hidden", !showCancel);
  if (bar) bar.classList.remove("is-hidden");
}

function hideStatusBar() {
  const bar = document.getElementById("status-bar");
  if (bar) bar.classList.add("is-hidden");
}

function isNearBottom() {
  const c = document.getElementById("chat-messages");
  if (!c) return true;
  return c.scrollHeight - c.scrollTop - c.clientHeight < 64;
}

function scrollToBottom(force = false) {
  const c = document.getElementById("chat-messages");
  if (!c) return;
  if (force || isNearBottom()) {
    c.scrollTop = c.scrollHeight;
  }
}

function loadSettings(callback) {
  chrome.storage.local.get(["settings"], (data) => {
    const s = data.settings
      ? { ...DEFAULT_SETTINGS, ...data.settings }
      : { ...DEFAULT_SETTINGS };
    if (!data.settings) chrome.storage.local.set({ settings: s });
    callback(s);
  });
}

function populateSettingsForm(s) {
  setInputById("api-url", s.API_URL);
  setInputById("api-key", s.API_KEY);
  setInputById("system-instruction", s.SYSTEM_INSTRUCTION);
  setInputById("prompt-template", s.PROMPT_TEMPLATE);
  const ytToggle = document.getElementById("youtube-subtitles");
  if (ytToggle) ytToggle.checked = s.YOUTUBE_SUBTITLES !== false;
  clearSettingsError();
}

function setInputById(id, value) {
  const el = document.getElementById(id);
  if (el) el.value = value ?? "";
}

function setSettingsPanelOpen(open) {
  const panel = document.getElementById("settings-panel");
  if (panel) panel.classList.toggle("is-hidden", !open);
}

function showSettingsError(message) {
  const el = document.getElementById("settings-error");
  if (!el) return;
  el.textContent = message;
  el.classList.remove("is-hidden");
}

function clearSettingsError() {
  const el = document.getElementById("settings-error");
  if (!el) return;
  el.textContent = "";
  el.classList.add("is-hidden");
}

function openSettingsWithError(message, focusApiKey) {
  setSettingsPanelOpen(true);
  showSettingsError(message);
  if (focusApiKey) {
    document.getElementById("api-key")?.focus();
  }
}

function toggleApiKeyVisibility() {
  const input = document.getElementById("api-key");
  const icon = document.getElementById("api-key-eye-icon");
  if (!input) return;
  const showing = input.type === "text";
  input.type = showing ? "password" : "text";
  replaceSvgShapes(icon, showing ? "eye" : "eyeOff");
}

function resetSettingsForm() {
  const currentApiKey = document.getElementById("api-key")?.value || "";
  populateSettingsForm({
    ...DEFAULT_SETTINGS,
    API_KEY: currentApiKey,
  });
}

function saveSettings(e, shouldResummarize) {
  e.preventDefault();
  clearSettingsError();

  const newSettings = {
    API_URL: (document.getElementById("api-url")?.value || "").trim(),
    API_KEY: (document.getElementById("api-key")?.value || "").trim(),
    SYSTEM_INSTRUCTION:
      document.getElementById("system-instruction")?.value || "",
    PROMPT_TEMPLATE: document.getElementById("prompt-template")?.value || "",
    YOUTUBE_SUBTITLES:
      document.getElementById("youtube-subtitles")?.checked ?? true,
  };

  const errors = validateSettings(newSettings);
  if (errors.length > 0) {
    showSettingsError(errors[0]);
    if (!newSettings.API_KEY) {
      document.getElementById("api-key")?.focus();
    }
    return;
  }

  chrome.storage.local.set({ settings: newSettings }, () => {
    activeSettings = newSettings;
    setSettingsPanelOpen(false);
    if ((shouldResummarize || pendingInitialSummarize) && initialPayload) {
      summarize(initialPayload);
    }
  });
}
