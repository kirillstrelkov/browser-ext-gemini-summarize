document.addEventListener("DOMContentLoaded", function () {
  document.getElementById("settings-panel").style.display = "none";
  document.getElementById("input-row").style.display = "none";

  chrome.runtime.sendMessage({ type: "GET_TEXT_TO_SUMMARIZE" }, (response) => {
    if (response?.selectedText) {
      initialText = response.selectedText;
      summarize(initialText);
    } else {
      showErrorDialog("Could not retrieve text to summarize.");
    }
  });

  document
    .getElementById("update-settings")
    ?.addEventListener("click", updateSettingsAndReload);

  document.getElementById("send-button")?.addEventListener("click", handleSend);

  document.getElementById("toggle-settings")?.addEventListener("click", () => {
    const panel = document.getElementById("settings-panel");
    panel.style.display = panel.style.display === "none" ? "block" : "none";
  });

  document.getElementById("toggle-input")?.addEventListener("click", () => {
    document.getElementById("input-row").style.display = "flex";
    document.getElementById("toggle-input-nav").style.display = "none";
    document.getElementById("user-input")?.focus();
  });

  document.getElementById("error-close")?.addEventListener("click", () => {
    document.getElementById("error-dialog").hidePopover();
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
});

let initialText = "";
let history = [];
let activeSettings = null;

function summarize(text) {
  history = [];
  document.getElementById("chat-messages").innerHTML = "";

  loadSettings((s) => {
    if (!checkSettings(s)) return;
    activeSettings = s;
    populateSettingsForm(s);

    const prompt = s.PROMPT_TEMPLATE.replace("$TEXT", text);
    history.push({ role: "user", parts: [{ text: prompt }] });

    const userCard = appendMessageCard();
    fillMessageCard(userCard, "User", text, false, true);

    callApi(
      s,
      (responseText) => {
        const modelCard = appendMessageCard();
        fillMessageCard(modelCard, "Model", responseText, true, false);
        history.push({ role: "model", parts: [{ text: responseText }] });
        scrollToBottom();
      },
      (errMsg) => {
        showErrorDialog(errMsg);
      },
    );
  });
}

function handleSend() {
  const input = document.getElementById("user-input");
  const text = input.value.trim();
  if (!text || !activeSettings) return;

  history.push({ role: "user", parts: [{ text }] });

  callApi(
    activeSettings,
    (responseText) => {
      const userCard = appendMessageCard();
      fillMessageCard(userCard, "User", text, false, false);

      const modelCard = appendMessageCard();
      fillMessageCard(modelCard, "Model", responseText, true, false);

      history.push({ role: "model", parts: [{ text: responseText }] });

      input.value = "";
      input.style.height = "";

      scrollToBottom();
    },
    (errMsg) => {
      history.pop();
      showErrorDialog(errMsg);
    },
  );
}

function callApi(cfg, onSuccess, onError) {
  showLoadingDialog();
  const url = cfg.API_URL.replace("$GEMINI_API_KEY", cfg.API_KEY);

  fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ contents: history }),
  })
    .then((r) => r.json())
    .then((data) => {
      hideLoadingDialog();
      if (data.candidates) {
        onSuccess(data.candidates[0].content.parts[0].text);
      } else {
        onError(data?.error?.message ?? "Unknown error");
      }
    })
    .catch((e) => {
      hideLoadingDialog();
      onError(e.message);
    });
}

function appendMessageCard() {
  const card = document.createElement("article");
  card.className = "s12";
  document.getElementById("chat-messages").appendChild(card);
  scrollToBottom();
  return card;
}

function fillMessageCard(card, title, text, renderAsHtml, useExpansion) {
  const isModel = title === "Model";

  card.className =
    "s12 " + (isModel ? "surface-container-lowest" : "primary-container");
  card.innerHTML = "";

  const h6 = document.createElement("h6");
  h6.textContent = title;
  h6.className = isModel ? "small right-align" : "small";
  card.appendChild(h6);

  if (useExpansion) {
    const preview = text.length > 160 ? text.slice(0, 160) + "…" : text;
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = preview;
    details.appendChild(summary);
    const content = document.createElement("div");
    content.className = "padding";
    content.textContent = text;
    details.appendChild(content);
    card.appendChild(details);
  } else {
    const content = document.createElement("div");
    content.className = "padding";
    if (renderAsHtml) {
      content.innerHTML = text;
    } else {
      content.textContent = text;
    }
    card.appendChild(content);
  }
}

function showLoadingDialog() {
  document.getElementById("loading-dialog").showPopover();
}

function hideLoadingDialog() {
  document.getElementById("loading-dialog").hidePopover();
}

function showErrorDialog(message) {
  document.getElementById("error-message").textContent = message;
  document.getElementById("error-dialog").showPopover();
}

function scrollToBottom() {
  const c = document.getElementById("chat-messages");
  c.scrollTop = c.scrollHeight;
}

function loadSettings(callback) {
  const defaults = {
    API_KEY: null,
    API_URL:
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=$GEMINI_API_KEY",
    PROMPT_TEMPLATE: `
Summarize the following text in as short and concise a manner as possible, retaining all key information.

<text>
$TEXT
</text>

All responses should be with pure HTML only — no markdown, no code fences, no preamble. Use only these tags where appropriate:

Text structure: <p>, <br>, <hr>
Headings: <h1>, <h2>, <h3>, <h4>, <h5>, <h6>
Lists: <ul>, <ol>, <li>, <dl>, <dt>, <dd>
Emphasis: <strong>, <em>, <mark>, <small>
Quotation: <blockquote>, <q>, <cite>
Code/Technical: <code>, <pre>, <kbd>, <samp>
Data/Tables: <table>, <thead>, <tbody>, <tr>, <th>, <td>, <caption>
Sectioning: <section>, <article>, <aside>, <header>, <footer>, <nav>, <main>
Inline semantic: <abbr>, <time>, <address>, <del>, <ins>, <sup>, <sub>

Only use tags that genuinely fit the content — do not force structure where plain <p> is sufficient.
      `,
  };

  chrome.storage.local.get(["settings"], (data) => {
    const s = data.settings ? { ...defaults, ...data.settings } : defaults;
    if (!data.settings) chrome.storage.local.set({ settings: s });
    callback(s);
  });
}

function populateSettingsForm(s) {
  setInputById("api-url", s.API_URL);
  setInputById("api-key", s.API_KEY);
  setInputById("prompt-template", s.PROMPT_TEMPLATE);
}

function setInputById(id, value) {
  const el = document.getElementById(id);
  if (el) el.value = value ?? "";
}

function checkSettings(s) {
  if (!s.API_KEY) {
    s.API_KEY = prompt("Please enter your API key:");
    if (s.API_KEY) {
      chrome.storage.local.set({ settings: s });
    } else {
      alert("API key is required to proceed.");
      return false;
    }
  }
  if (!s.API_URL.includes("$GEMINI_API_KEY")) {
    alert("API URL must contain $GEMINI_API_KEY placeholder.");
    return false;
  }
  if (!s.PROMPT_TEMPLATE.includes("$TEXT")) {
    alert("Prompt template must contain $TEXT placeholder.");
    return false;
  }
  return true;
}

function updateSettingsAndReload(e) {
  e.preventDefault();

  const newSettings = {
    API_URL: document.getElementById("api-url").value,
    API_KEY: document.getElementById("api-key").value,
    PROMPT_TEMPLATE: document.getElementById("prompt-template").value,
  };

  if (!checkSettings(newSettings)) return;

  chrome.storage.local.set({ settings: newSettings }, () => {
    activeSettings = newSettings;
    closeAdvancedOptions();
    if (initialText) summarize(initialText);
  });
}

function closeAdvancedOptions() {
  document.getElementById("settings-panel").style.display = "none";
}
