# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
# Install dependencies
npm install

# Format code
npm run fmt

# Lint code
npm run lint

# Prepare manifests for local development
npm run make:ff   # Firefox
npm run make:gc   # Chrome

# Build release zips for both browsers
npm run release
# Output: dist/ff-ext-gemini-summarize.zip and dist/gc-ext-gemini-summarize.zip

# Full clean build via Makefile
make
```

There are no automated tests. Validation is done via `npm run lint` (ESLint) and `npm run fmt` (Prettier).

## Architecture

This is a browser extension that adds a context menu item ("Summarize with AI") to send selected text or page content to the Google Gemini API and display the Markdown-rendered summary in a popup.

**No build transpilation or bundling** — source files are shipped directly.

### Data flow

1. User right-clicks → context menu triggers `src/background.js`
2. `background.js` extracts selected text (or main page content) and opens an 800×600 popup window
3. `popup.js` receives the text via `chrome.runtime.sendMessage` / `onMessage`
4. `popup.js` reads settings from `chrome.storage.local` (API key, URL, prompt template)
5. `popup.js` POSTs to the Gemini API and renders the Markdown response using Showdown.js
6. If no text can be extracted, `not_found.html` is shown instead

### Key source files

- [src/background.js](src/background.js) — context menu registration, text extraction, popup launcher
- [src/popup/popup.js](src/popup/popup.js) — API calls, settings persistence, Markdown rendering
- [src/popup/popup.html](src/popup/popup.html) — UI with collapsible "Advanced options" / "Expert settings" sections
- [src/popup/showdown.min.js](src/popup/showdown.min.js) — bundled Markdown→HTML library (do not lint/edit)
- Beer CSS is loaded from `cdn.jsdelivr.net` (version pinned in both HTML files and CSP in manifests)

### Dual-manifest browser support

| File                                 | Browser | Manifest version         |
| ------------------------------------ | ------- | ------------------------ |
| [manifest_gc.json](manifest_gc.json) | Chrome  | MV3 (service worker)     |
| [manifest_ff.json](manifest_ff.json) | Firefox | MV2 (background scripts) |

`npm run make:ff` / `npm run make:gc` copies the appropriate file to `manifest.json` for local development. The release scripts copy them into `dist/` before zipping.

### Settings stored in `chrome.storage.local`

- `apiKey` — Gemini API key
- `apiUrl` — Gemini API endpoint
- `promptTemplate` — prompt sent to Gemini (must contain `{text}` placeholder)

These are validated in `popup.js` before each API call and can be edited in the "Expert settings" panel in the popup UI.
