#!/bin/bash
set -euo pipefail
umask 077

ROOT=$(git rev-parse --show-toplevel)
REVISION=7913bad2725b35b4c427425cce630102bc4bcb64
CHECKOUT="$ROOT/data/jumbo-login"
TOKENS="$ROOT/data/jumbo-local/tokens.json"
if ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 24 ? 0 : 1)'; then
  echo 'Gebruik eerst Node 24: nvm use 24' >&2
  exit 1
fi
mkdir -p "$ROOT/data/jumbo-local"
if [ ! -d "$CHECKOUT/.git" ]; then
  git clone --no-checkout https://github.com/Robert-SD/jumbo-mcp.git "$CHECKOUT"
fi
git -C "$CHECKOUT" fetch origin "$REVISION"
git -C "$CHECKOUT" checkout --detach "$REVISION"
PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm --prefix "$CHECKOUT" ci --ignore-scripts
npm --prefix "$CHECKOUT" run build
echo 'Log in via het browservenster. Start daarna geen lokale Jumbo MCP-server met deze sessie.'
JUMBO_TOKENS_FILE="$TOKENS" node "$CHECKOUT/dist/index.js" login --save
JUMBO_TOKENS_FILE="$TOKENS" node --input-type=module - <<'JS'
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const token = JSON.parse(readFileSync(process.env.JUMBO_TOKENS_FILE, 'utf8')).refresh_token;
if (!token) throw new Error('Geen refresh token ontvangen. De Jumbo-login is niet afgerond.');
if (process.platform === 'darwin') {
  execFileSync('pbcopy', { input: token });
  console.log('De sessiesleutel staat op je klembord. Plak hem alleen in de verborgen AWS Session Manager-invoer.');
} else {
  console.log('Gebruik de JUMBO_REFRESH_TOKEN-waarde uit de login in de verborgen AWS Session Manager-invoer.');
}
JS
