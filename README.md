# Browser Extension: Summarize with AI

A lightweight, zero-dependency browser extension that uses the Gemini API to summarize selected text, web pages, and YouTube videos in a streaming chat-style popup.

## Features

- Summarize selected text, main page content, or YouTube videos (via subtitles or video URL fallback) from the right-click context menu, toolbar icon, or `Alt+Shift+S` keyboard shortcut.
- Streaming responses via Gemini SSE (`streamGenerateContent?alt=sse`) with live Stop/Cancel and Retry controls.
- Chat interface — ask follow-up questions about the summarized content and copy model responses with one click.
- Safe HTML rendering — model responses are strictly sanitized via a tag/attribute allowlist before rendering into the DOM, backed by a strict Content Security Policy (`font-src 'none'; img-src 'self'`).
- API key passed via the `x-goog-api-key` header (not the URL query string) with a masked password input in settings.
- Custom minimal CSS with automatic Light/Dark mode (`prefers-color-scheme`), system UI font stack, and inline SVG icons — zero third-party UI libraries, zero bundled fonts, and ~50 KB total package size.
- Customizable expert settings: API URL, API Key, System Instruction, Prompt Template, YouTube subtitle toggle, Save vs. Save & Re-summarize, and Reset defaults.

## Technology Stack

- **Vanilla JavaScript / HTML / CSS**: Zero runtime dependencies, no build transpilation or bundling, system UI typography, and inline SVG icons.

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

## Publishing to Firefox Add-ons (AMO)

### One-time setup

1. Install [`just`](https://github.com/casey/just).
2. Generate API credentials (`JWT issuer` and `JWT secret`) at [AMO Manage API Keys](https://addons.mozilla.org/developers/addon/api/key/).
3. Create a `.env` file in the repository root (gitignored):

   ```env
   AMO_JWT_ISSUER=user:12345678:901
   AMO_JWT_SECRET=your-secret-here
   ```

4. Ensure `browser_specific_settings.gecko.id` in `manifest_ff.json` matches your AMO add-on UUID (wrapped in `{...}`).

### Releasing a new version

1. Bump the version (AMO rejects duplicate version numbers) and sync manifests:

   ```bash
   npm version patch --no-git-tag-version   # or minor / major
   npm run sync:manifests
   ```

2. Validate and submit to AMO:

   ```bash
   just deploy-ff            # submits a listed update to AMO
   just deploy-ff unlisted   # signs for self-distribution only
   ```

   `just deploy-ff` runs `npm run lint`, `npm test`, `web-ext lint`, and `web-ext sign` (passing `amo-metadata.json` automatically). Signed `.xpi` artifacts are written to `dist/ff-signed/`.

3. If the icon changed and a custom listing image was previously uploaded on AMO, update it under **Developer Hub → Edit Product Page → Images** using `icons/icon-128.png`.

## License

MIT
