#!/usr/bin/env bash
set -euo pipefail

BASE_URL="https://cdn.jsdelivr.net/npm/beercss@4.0.21/dist/cdn"
LIB_DIR="src/lib"

echo "→ Creating $LIB_DIR..."
mkdir -p "$LIB_DIR"

echo "→ Downloading BeerCSS..."
curl -sL -o "$LIB_DIR/beer.min.css" "$BASE_URL/beer.min.css"
curl -sL -o "$LIB_DIR/beer.min.js"  "$BASE_URL/beer.min.js"

echo "→ Downloading fonts..."
for FONT in material-symbols-outlined material-symbols-rounded material-symbols-sharp material-symbols-subset; do
  curl -sL -o "$LIB_DIR/$FONT.woff2" "$BASE_URL/$FONT.woff2"
  echo "   ✓ $FONT.woff2"
done

echo "→ Patching CDN URLs in beer.min.css..."
for FONT in material-symbols-outlined material-symbols-rounded material-symbols-sharp material-symbols-subset; do
  sed -i "s|$BASE_URL/$FONT.woff2|./$FONT.woff2|g" "$LIB_DIR/beer.min.css"
done

echo "→ Creating material-symbols.css..."
cat > "$LIB_DIR/material-symbols.css" << 'EOF'
@font-face {
  font-family: 'Material Symbols Outlined';
  font-style: normal;
  font-weight: 100 700;
  src: url('./material-symbols-outlined.woff2') format('woff2');
}

.material-symbols-outlined {
  font-family: 'Material Symbols Outlined';
  font-weight: normal;
  font-style: normal;
  font-size: 24px;
  line-height: 1;
  letter-spacing: normal;
  text-transform: none;
  display: inline-block;
  white-space: nowrap;
  word-wrap: normal;
  direction: ltr;
  -webkit-font-smoothing: antialiased;
}
EOF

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
