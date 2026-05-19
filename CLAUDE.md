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

This is a browser extension that adds a context menu item ("Summarize with AI") to send selected text or page content to the Google Gemini API and display the HTML response in a chat-style popup.

**No build transpilation or bundling** — source files are shipped directly.

### Data flow

1. User right-clicks → context menu triggers `src/background.js`
2. `background.js` extracts selected text (or main page content) and opens an 800×600 popup window
3. `popup.js` receives the text via `chrome.runtime.sendMessage` / `onMessage`
4. `popup.js` reads settings from `chrome.storage.local` (API key, URL, prompt template)
5. `popup.js` POSTs to the Gemini API and renders the HTML response directly via `innerHTML`
6. If no text can be extracted, `not_found.html` is shown instead

### Key source files

- [src/background.js](src/background.js) — context menu registration, text extraction, popup launcher
- [src/popup/popup.js](src/popup/popup.js) — API calls, settings persistence, HTML rendering
- [src/popup/popup.html](src/popup/popup.html) — chat UI with toggleable "Expert settings" panel
- [src/popup/popup.css](src/popup/popup.css) — layout rules (body flex column, chat area flex growth)
- [src/lib/](src/lib/) — bundled third-party assets (Beer CSS, Material Symbols); do not lint/edit
- [fix_styles.sh](fix_styles.sh) — downloads and patches CDN assets into `src/lib/`

### Dual-manifest browser support

| File                                 | Browser | Manifest version         |
| ------------------------------------ | ------- | ------------------------ |
| [manifest_gc.json](manifest_gc.json) | Chrome  | MV3 (service worker)     |
| [manifest_ff.json](manifest_ff.json) | Firefox | MV2 (background scripts) |

`npm run make:ff` / `npm run make:gc` copies the appropriate file to `manifest.json` for local development. The release scripts copy them into `dist/` before zipping.

### Settings stored in `chrome.storage.local`

- `API_KEY` — Gemini API key
- `API_URL` — Gemini API endpoint (must contain `$GEMINI_API_KEY` placeholder)
- `PROMPT_TEMPLATE` — prompt sent to Gemini (must contain `$TEXT` placeholder)

These are validated in `popup.js` before each API call and can be edited in the "Expert settings" panel in the popup UI.
