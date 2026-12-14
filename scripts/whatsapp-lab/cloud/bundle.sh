#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
cat ../../api/websites-cozw-render.js > "$tmp/renderer.mjs"
echo 'export {getTemplate,buildTemplateExtras,renderEngine,wrapWithShell}' >>"$tmp/renderer.mjs"
cat ../../api/websites-cozw-ai.js >"$tmp/ai.mjs"
echo 'export {TEMPLATE_CATALOGUE,PREMIUM_CATALOGUE,recommendFromDescription,buildSystemPrompt,buildUserPrompt,validateAndAssemble}' >>"$tmp/ai.mjs"
sed -n '/^export function requireThat/,/^export async function copyFor/{ /^export async function copyFor/!p; }' model.mjs >"$tmp/policy.mjs"
cp cloud/preview.mjs "$tmp/"
node -e 'const fs=require("node:fs");console.log(JSON.stringify(Object.fromEntries(fs.readdirSync("cloud/photos").filter(f=>f.endsWith(".webp")).map(f=>[f.slice(0,-5),"data:image/webp;base64,"+fs.readFileSync("cloud/photos/"+f).toString("base64")]))))' >"$tmp/stock.json"
node cloud/build.mjs >"$tmp/main.mjs"
npm_config_cache=/tmp/npm-cache npx --yes esbuild@0.28.2 "$tmp/main.mjs" --bundle --minify --format=esm --outfile="$tmp/bundle.mjs"
cat "$tmp/bundle.mjs"
