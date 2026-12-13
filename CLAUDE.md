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

# Run unit tests
npm test

# Prepare manifests for local development (syncs version from package.json)
npm run make:ff   # Firefox
npm run make:gc   # Chrome

# Build release zips for both browsers
npm run release
# Output: dist/ff-ext-gemini-summarize.zip and dist/gc-ext-gemini-summarize.zip

# Full clean build via Makefile
make
```

Validation is done via `npm run lint` (ESLint), `npm test` (Node built-in test runner), and `npm run fmt` (Prettier).

## Architecture

This is a browser extension that summarizes selected text, page content, or YouTube videos via the Google Gemini API and displays sanitized, streamed HTML responses in a chat-style popup.

**No build transpilation or bundling** — source files are shipped directly. Shared modules in `src/shared/` use a UMD-style wrapper so they work in Chrome MV3 service workers (`importScripts`), Firefox MV2 background scripts, popup `<script>` tags, and Node.js tests.

### Data flow

1. User triggers via context menu ("Summarize with AI"), toolbar icon click, or `Alt+S` shortcut → handled in `src/background.js`
2. `background.js` creates a unique request ID, writes `{ status: "pending" }` (or `"ready"` for instant selections) into `chrome.storage.session` (falling back to `chrome.storage.local` in Firefox MV2), and opens `src/popup/popup.html?id=<uuid>` immediately
3. `background.js` extracts selected text, YouTube subtitles (or canonical video URL fallback), or main page content and updates the session storage entry to `{ status: "ready", payload }` or `{ status: "empty", reason }`
4. `popup.js` reads/watches the session entry via `storage.get` / `storage.onChanged`, deletes it once consumed, and loads settings from `chrome.storage.local`
5. `popup.js` POSTs to the Gemini API (authenticating via `x-goog-api-key` header and streaming via `:streamGenerateContent?alt=sse` when supported), sanitizes the HTML output with `src/shared/sanitize.js`, and renders it incrementally into the chat UI

### Key source files

- [src/background.js](src/background.js) — context menu/action/command registration, content & YouTube subtitle extraction, session-backed popup launcher
- [src/shared/utils.js](src/shared/utils.js) — default settings, YouTube URL & caption parsers, Gemini request/SSE/error helpers
- [src/shared/sanitize.js](src/shared/sanitize.js) — strict DOM allowlist HTML sanitizer
- [src/popup/popup.js](src/popup/popup.js) — streaming API calls, abort/retry/copy controls, settings persistence, sanitized rendering
- [src/popup/popup.html](src/popup/popup.html) — chat UI with toggleable "Expert settings" panel and non-blocking status bar
- [src/popup/popup.css](src/popup/popup.css) — full-height flex layout, scrollable chat container, model HTML typography/overflow rules
- [src/lib/](src/lib/) — bundled third-party assets (Beer CSS, Material Symbols Outlined); do not lint/edit
- [scripts/sync-manifests.mjs](scripts/sync-manifests.mjs) — syncs `package.json` version into both manifests
- [fix_styles.sh](fix_styles.sh) — downloads and patches CDN assets into `src/lib/`

### Dual-manifest browser support

| File                                 | Browser | Manifest version                     |
| ------------------------------------ | ------- | ------------------------------------ |
| [manifest_gc.json](manifest_gc.json) | Chrome  | MV3 (service worker)                 |
| [manifest_ff.json](manifest_ff.json) | Firefox | MV2 (background scripts, Gecko 128+) |

`npm run make:ff` / `npm run make:gc` syncs versions and copies the appropriate file to `manifest.json` for local development. The release scripts copy them into `dist/` before zipping.

### Settings stored in `chrome.storage.local`

- `API_KEY` — Gemini API key (sent via `x-goog-api-key` header by default)
- `API_URL` — Gemini API endpoint (defaults to `:generateContent`; automatically upgraded to `:streamGenerateContent?alt=sse` for streaming)
- `SYSTEM_INSTRUCTION` — persistent Gemini `system_instruction` controlling HTML-only output, language matching, and transcript handling
- `PROMPT_TEMPLATE` — prompt sent to Gemini (must contain `$TEXT` placeholder)
- `YOUTUBE_SUBTITLES` — boolean toggle (default `true`) enabling YouTube subtitle/URL summarization

These are validated inline in `popup.js` and can be saved, reset to defaults, or saved & re-summarized in the "Expert settings" panel.
