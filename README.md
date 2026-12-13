# Browser Extension: Summarize with AI

A browser extension that uses the Gemini API to summarize selected text, web pages, and YouTube videos in a streaming chat-style popup.

## Features

- Summarize selected text, main page content, or YouTube videos (via subtitles or video URL fallback) from the right-click context menu, toolbar icon, or `Alt+S` keyboard shortcut.
- Streaming responses via Gemini SSE (`streamGenerateContent?alt=sse`) with live Stop/Cancel and Retry controls.
- Chat interface — ask follow-up questions about the summarized content and copy model responses with one click.
- Safe HTML rendering — model responses are strictly sanitized via a tag/attribute allowlist before rendering into the DOM, backed by a strict Content Security Policy.
- API key passed via the `x-goog-api-key` header (not the URL query string) with a masked password input in settings.
- Styled with [Beer CSS](https://www.beercss.com) (Material Design 3, bundled locally — no external CDN/asset requests at runtime).
- Customizable expert settings: API URL, API Key, System Instruction, Prompt Template, YouTube subtitle toggle, Save vs. Save & Re-summarize, and Reset defaults.

## Technology Stack

- **JavaScript / HTML / CSS**: Core extension UI and logic (no build transpilation or bundling).
- **[Beer CSS](https://www.beercss.com)**: Material Design 3 framework bundled in `src/lib/`.

### Development Tools

- **ESLint**: Code quality (`npm run lint`).
- **Prettier**: Code formatting (`npm run fmt`).
- **Node Test Runner**: Unit tests (`npm test`).
- **Make / npm scripts**: Build automation and manifest version sync.
- **Zip**: Packages the extension into `.zip` files for distribution.

## Project Structure

```text
browser-ext-gemini-summarize/
├── icons/
├── scripts/
│   └── sync-manifests.mjs     # Syncs package.json version into manifests
├── src/
│   ├── background.js          # Context menu, toolbar/shortcut triggers, extraction
│   ├── lib/                   # Bundled third-party assets (Beer CSS, Material Symbols Outlined)
│   ├── shared/
│   │   ├── utils.js           # URL/caption/SSE/settings helpers
│   │   └── sanitize.js        # Strict DOM HTML allowlist sanitizer
│   └── popup/
│       ├── popup.html
│       ├── popup.js
│       └── popup.css
├── test/
│   ├── utils.test.mjs
│   └── sanitize.test.mjs
├── fix_styles.sh              # Script to download/patch src/lib assets
├── manifest_gc.json           # Chrome (MV3)
├── manifest_ff.json           # Firefox (MV2, Gecko >= 128)
└── package.json
```

## Installation

### Firefox

1. Go to `about:debugging` → "This Firefox" → "Load Temporary Add-on".
2. Select `manifest.json` from the project directory.

### Chrome

1. Go to `chrome://extensions` and enable "Developer mode".
2. Click "Load unpacked" and select the project directory.

## Development

```bash
git clone <repository-url>
cd browser-ext-gemini-summarize
npm install

# Prepare manifest for your browser
npm run make:gc   # Chrome
npm run make:ff   # Firefox
```

Then load the extension as described above.

### Scripts

| Command             | Description                                              |
| ------------------- | -------------------------------------------------------- |
| `npm run lint`      | ESLint check                                             |
| `npm test`          | Run unit tests (`node --test`)                           |
| `npm run fmt`       | Prettier format                                          |
| `npm run release`   | Sync manifest versions and build `.zip` files in `dist/` |
| `npm run clean`     | Remove `dist/` and `manifest.json`                       |
| `npm run clean:all` | Remove `dist/`, `manifest.json`, and `node_modules/`     |

## License

MIT
