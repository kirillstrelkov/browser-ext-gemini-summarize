#!/usr/bin/env bash
set -euo pipefail

BASE_URL="https://cdn.jsdelivr.net/npm/beercss@4.0.21/dist/cdn"
LIB_DIR="src/lib"

echo "→ Creating $LIB_DIR..."
mkdir -p "$LIB_DIR"

echo "→ Downloading BeerCSS..."
curl -sL -o "$LIB_DIR/beer.min.css" "$BASE_URL/beer.min.css"
curl -sL -o "$LIB_DIR/beer.min.js"  "$BASE_URL/beer.min.js"

echo "→ Downloading required fonts (Outlined + Subset)..."
for FONT in material-symbols-outlined material-symbols-subset; do
  curl -sL -o "$LIB_DIR/$FONT.woff2" "$BASE_URL/$FONT.woff2"
  echo "   ✓ $FONT.woff2"
done

echo "→ Patching CDN URLs in beer.min.css..."
for FONT in material-symbols-outlined material-symbols-rounded material-symbols-sharp material-symbols-subset; do
  sed -i "s|$BASE_URL/$FONT.woff2|./$FONT.woff2|g" "$LIB_DIR/beer.min.css"
done

echo "→ Verifying no CDN URLs remain..."
if grep -q "jsdelivr" "$LIB_DIR/beer.min.css"; then
  echo "   ✗ WARNING: some jsdelivr URLs were not patched!"
  grep "jsdelivr" "$LIB_DIR/beer.min.css"
else
  echo "   ✓ Clean — no external URLs found"
fi

echo ""
echo "Done! $LIB_DIR contains:"
ls -lh "$LIB_DIR"
