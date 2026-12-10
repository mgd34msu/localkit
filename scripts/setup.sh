#!/bin/sh
# One-command install: check Node, install dependencies, build the app.
# First run needs internet (npm registry + pinned BusyTeX archive).
# Afterwards LocalKit runs fully offline. Safe to re-run.
set -eu
cd "$(dirname "$0")/.."

command -v node >/dev/null 2>&1 || { echo "error: Node.js >= 22.13 is required (https://nodejs.org)" >&2; exit 1; }
command -v npm >/dev/null 2>&1 || { echo "error: npm is required (comes with Node.js)" >&2; exit 1; }
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit((a>22||(a===22&&b>=13))?0:1)" \
  || { echo "error: Node.js >= 22.13 required, found $(node --version)" >&2; exit 1; }

echo "==> Installing dependencies (npm ci)"
npm ci

echo "==> Building LocalKit (npm run build)"
npm run build

echo ""
echo "Done. Start the server with:"
echo "  npm start"
echo "Then open http://localhost:8318/ on this machine,"
echo "or http://<your-ip>:8318/ from another device on your network."
