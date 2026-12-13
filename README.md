# Browser Extension: Summarize with AI

A browser extension that uses the Gemini API to summarize selected text from web pages, displayed in a chat-style popup.

## Features

- Summarize any selected text, page content, or YouTube videos (via subtitles or video URL fallback) via a right-click context menu.
- Chat interface — ask follow-up questions about the summarized content.
- Responses rendered as HTML directly from the model.
- Styled with [Beer CSS](https://www.beercss.com) (Material Design 3, bundled locally).
- Customizable expert settings: API URL, API Key, System Instruction, Prompt Template, and YouTube subtitle summarization toggle.
- All assets bundled locally — no external requests at runtime.

## Technology Stack

- **JavaScript / HTML / CSS**: Core extension UI and logic.
- **[Beer CSS](https://www.beercss.com)**: Material Design 3 framework bundled in `src/lib/`.

### Development Tools

- **ESLint**: Code quality (`npm run lint`).
- **Prettier**: Code formatting (`npm run fmt`).
- **Make / npm scripts**: Build automation.
- **Zip**: Packages the extension into `.zip` files for distribution.

## Project Structure

```text
browser-ext-gemini-summarize/
├── icons/
├── src/
│   ├── background.js          # Context menu, text extraction, popup launcher
│   ├── lib/                   # Bundled third-party assets (Beer CSS, Material Symbols)
│   └── popup/
│       ├── popup.html
│       ├── popup.js
│       ├── popup.css
│       ├── not_found.html
│       └── not_found.js
├── fix_styles.sh              # Script to download/patch src/lib assets
├── manifest_gc.json           # Chrome (MV3)
├── manifest_ff.json           # Firefox (MV2)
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

| Command           | Description                                      |
| ----------------- | ------------------------------------------------ |
| `npm run lint`    | ESLint check                                     |
| `npm run fmt`     | Prettier format                                  |
| `npm run release` | Build `.zip` files in `dist/`                    |
| `npm run clean`   | Remove `dist/`, `node_modules/`, `manifest.json` |

## License

MIT
