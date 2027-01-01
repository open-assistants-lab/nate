#!/bin/bash
# Proves the package, not the source: packs it, looks inside, installs it on a clean machine and builds an assistant there.
# Needs Docker and the npm registry. Made-up data and the mock model only. Leaves the package in $1 (default: a new temp folder).
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=${1:-$(mktemp -d)}; mkdir -p "$OUT"; OUT=$(cd "$OUT" && pwd)
npm run build >/dev/null
TGZ=$(npm pack --silent --pack-destination "$OUT"); echo "package  $TGZ"
echo "sha256   $(shasum -a 256 "$OUT/$TGZ" | cut -d' ' -f1)"
echo "source   $(git rev-parse HEAD)$(git diff --quiet HEAD || echo ' plus uncommitted changes')"

tar -tzf "$OUT/$TGZ" | sed 's#^package/##' | sort > "$OUT/contents.txt"
echo "files    $(wc -l < "$OUT/contents.txt" | tr -d ' ')"
if grep -vE '^(package\.json|README\.md|LICENSE|CHANGELOG\.md|dist/|skills/|docs/guides/|examples/)' "$OUT/contents.txt"; then echo "FAIL: unexpected files"; exit 1; fi
if grep -E '(^|/)(\.env|\.nate|node_modules)|\.(db|sqlite|jsonl|pem|key)$' "$OUT/contents.txt"; then echo "FAIL: local state"; exit 1; fi
for need in dist/cli/main.js dist/eve/app-lock.json dist/eve/app-support.js dist/runtime/index.js skills/nate/SKILL.md docs/guides/first-assistant.md docs/guides/website.md docs/guides/own-tools.md docs/guides/confirming-changes.md examples/harbour/server.mjs; do
  grep -qx "$need" "$OUT/contents.txt" || { echo "FAIL: $need is missing"; exit 1; }
done
# Everything compiled has a source file, so nothing was left behind in dist.
grep '^dist/' "$OUT/contents.txt" > "$OUT/dist.txt"; while read -r f; do s="src/${f#dist/}"; [ -f "$s" ] || [ -f "${s%.js}.ts" ] || { echo "FAIL: $f has no source"; exit 1; }; done < "$OUT/dist.txt"
# Unpacked first, and grep told apart from an error: a failing pipe must not read as "nothing found".
rm -rf "$OUT/unpacked"; mkdir "$OUT/unpacked"; tar -xzf "$OUT/$TGZ" -C "$OUT/unpacked"
found=0; grep -raE "(^|[^a-z-])sk-[A-Za-z0-9_-]{16}|gh[pousr]_[A-Za-z0-9]{20}|xox[bp]-|AKIA[A-Z0-9]{16}|BEGIN [A-Z ]*PRIVATE KEY|/Users/|/home/[a-z]|$HOME" "$OUT/unpacked" || found=$?
[ "$found" = 1 ] || { echo "FAIL: a secret or a local path"; exit 1; }
rm -rf "$OUT/unpacked"

docker run --rm -i --user node -v "$OUT/$TGZ:/nate.tgz:ro" node:24-slim bash -s <<'IN'
set -euo pipefail
export npm_config_prefix=$HOME/npm PATH=$HOME/npm/bin:$PATH EVE_TELEMETRY_DISABLED=1
cp /nate.tgz "$HOME/nate.tgz"; npm install -g --no-audit --no-fund "$HOME/nate.tgz" >/dev/null 2>&1
echo "node     $(node --version)"; echo "nate     $(nate --version)"
NATE_HOME=$(npm root -g)/@open-assistants-lab/nate
fail() { echo "FAIL: $1"; exit 1; }
nate --help | grep -q "nate <command>" || fail help
# Every file the skill points to is in the package.
for f in $(grep -oE 'docs/guides/[a-z-]+\.md' "$NATE_HOME/skills/nate/SKILL.md" | sort -u); do test -f "$NATE_HOME/$f" || fail "the skill names $f"; done
node "$NATE_HOME/examples/harbour/server.mjs" 4010 > "$HOME/shop.log" & sleep 1
cd "$HOME"
# The guide's own commands, as written: the block that follows "build the assistant". A wrong one fails here.
awk '/^In another, build the assistant/{f=1} f&&/^```$/{exit} f&&p{print} f&&/^```bash$/{p=1}' "$NATE_HOME/docs/guides/first-assistant.md" > guide.sh
[ "$(wc -l < guide.sh)" -ge 9 ] || fail "the guide's commands were not found"
bash -eu guide.sh > guide.log || fail "a command in the guide"; cd harbour
echo "NATE_WEB_SECRET=$(node -e 'console.log(require("crypto").randomBytes(32).toString("hex"))')" >> .env
nate check >/dev/null || fail check
ask() { nate ask stock_checker --as maria --json "$@"; }
ask 'call:shop_list_counts {"siteId":"north"}' > a.json; grep -q sourdough a.json || fail "north is not shown"; if grep -qE 'cost|3\.1|"total' a.json; then fail "a hidden field is shown"; fi
ask 'call:shop_list_counts {"siteId":"harbour"}' > b.json || true; grep -q '"denied":\[{' b.json || fail "harbour is not refused"; if grep -q "Harbour Quay" b.json; then fail "harbour is shown"; fi
ask 'call:shop_set_price {"siteId":"north","itemId":"sourdough","price":9}' >/dev/null || true; if grep -q "price changed" "$HOME/shop.log"; then fail "changed without confirmation"; fi
ask --confirm 'call:shop_set_price {"siteId":"north","itemId":"sourdough","price":9}' >/dev/null; [ "$(grep -c 'price changed' "$HOME/shop.log")" = 1 ] || fail "not changed exactly once"
echo "answers  shown, refused, held and confirmed as expected"
nate deploy >/dev/null; grep -q "\"nate\": \"$(nate --version)\"" .nate/deploy/build.json || fail build.json
if grep -rqF "$(grep NATE_WEB_SECRET .env | cut -d= -f2)" .nate/deploy; then fail "a secret is in the package"; fi
# The packaged app stands alone: away from the project and from Nate itself.
cp -r .nate/deploy/apps/stock_checker "$HOME/app"; cd "$HOME/app"; npm ci --no-audit --no-fund >/dev/null 2>&1 || fail "npm ci"
if grep -rlE "$HOME/(npm|harbour)" agent package.json; then fail "the app depends on this machine"; fi
./node_modules/.bin/eve build >/dev/null 2>&1 || fail "eve build"
echo "app      installs from its lock and builds on its own"
IN
echo "PASSED   $OUT/$TGZ"
