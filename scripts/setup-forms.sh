#!/usr/bin/env bash
# One-time form setup for Open Kauaʻi.
#
#   1. Stops if Wrangler or Vercel is not logged in, or this folder is not linked.
#   2. Deploys the Sanity `listingSubmission` and `businessUpdate` schemas.
#   3. Creates a Cloudflare Turnstile widget, or reuses one that already allows openkauai.org.
#   4. Stores the widget keys in Vercel Production (and Preview). The secret is piped, never printed.
#   5. Checks that the Sanity write token can save a submission, then exercises the API routes.
#
# Usage:
#   scripts/setup-forms.sh
#   scripts/setup-forms.sh --check          connections and existing widget only
#   scripts/setup-forms.sh --test-only      only the HTTP checks
#   scripts/setup-forms.sh --test-url URL   where to POST (default: local, then the live site)
set -euo pipefail

cd "$(dirname "$0")/.."

CHECK_ONLY=0
TEST_ONLY=0
TEST_URL=""

while [ $# -gt 0 ]; do
  case "$1" in
    --check) CHECK_ONLY=1 ;;
    --test-only) TEST_ONLY=1 ;;
    --test-url)
      shift
      TEST_URL="${1:-}"
      [ -n "$TEST_URL" ] || { echo "Missing URL after --test-url" >&2; exit 1; }
      ;;
    -h | --help)
      sed -n '2,15p' "$0"
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
  shift
done

fail() {
  echo "Error: $*" >&2
  exit 1
}

for tool in jq npx curl node; do
  command -v "$tool" >/dev/null || fail "Missing tool: $tool"
done

# .env.local wins over .env. Values are never printed.
env_value() {
  local key="$1" file line val
  for file in .env.local .env; do
    [ -f "$file" ] || continue
    line=$(grep -E "^${key}=" "$file" | tail -n 1 || true)
    [ -n "$line" ] || continue
    val="${line#*=}"
    val="${val%$'\r'}"
    if [[ "$val" == \"*\" && "$val" == *\" ]]; then val="${val:1:${#val}-2}"; fi
    if [[ "$val" == \'*\' && "$val" == *\' ]]; then val="${val:1:${#val}-2}"; fi
    printf '%s' "$val"
    return 0
  done
  return 1
}

SITE_URL=$(sed -n "s/^  url: '\\(https:\\/\\/[^']*\\)'.*/\\1/p" src/config/site.ts | head -n 1)
[ -n "$SITE_URL" ] || fail "Could not read site.url from src/config/site.ts"
SITE_HOST=${SITE_URL#https://}
SITE_HOST=${SITE_HOST%%/*}
APEX_HOST=${SITE_HOST#www.}
SITE_SLUG="open-kauai"

require_wrangler() {
  local out
  if ! out=$(npx --yes wrangler whoami 2>&1); then
    fail "Wrangler is not connected. Run: npx wrangler login"
  fi
  if grep -Eqi "not authenticated|must login|not logged in|You are not logged" <<<"$out"; then
    fail "Wrangler is not connected. Run: npx wrangler login"
  fi
}

require_vercel() {
  local out
  out=$(npx --yes vercel whoami 2>&1) || fail "Vercel is not connected. Run: npx vercel login"
  if grep -Eqi "logged out|not logged|error" <<<"$out"; then
    fail "Vercel is not connected. Run: npx vercel login"
  fi
  if [ ! -f .vercel/project.json ] && [ ! -f .vercel/repo.json ]; then
    fail "This folder is not linked to Vercel. Run: npx vercel link"
  fi
}

require_sanity_token() {
  SANITY_TOKEN=$(env_value SANITY_WRITE_TOKEN || env_value SANITY_API_TOKEN || true)
  if [ -z "${SANITY_TOKEN:-}" ]; then
    fail "Sanity is not connected for writes. Set SANITY_WRITE_TOKEN (an Editor token) in .env"
  fi
  SANITY_PROJECT=$(env_value SANITY_PROJECT_ID || true)
  SANITY_DATASET_NAME=$(env_value SANITY_DATASET || true)
  SANITY_PROJECT=${SANITY_PROJECT:-i1q8kcrm}
  SANITY_DATASET_NAME=${SANITY_DATASET_NAME:-production}
}

require_schemas() {
  [ -f studio/schemas/documents/listingSubmission.ts ] || fail "Missing studio/schemas/documents/listingSubmission.ts"
  [ -f studio/schemas/documents/businessUpdate.ts ] || fail "Missing studio/schemas/documents/businessUpdate.ts"
  grep -q "listingSubmission" studio/schemas/index.ts || fail "listingSubmission not registered in studio/schemas/index.ts"
  grep -q "businessUpdate" studio/schemas/index.ts || fail "businessUpdate not registered in studio/schemas/index.ts"
}

deploy_schemas() {
  echo "Deploying Sanity schemas ($SANITY_PROJECT / $SANITY_DATASET_NAME)"
  (
    cd studio
    CI=1 SANITY_AUTH_TOKEN="$SANITY_TOKEN" \
      SANITY_STUDIO_PROJECT_ID="$SANITY_PROJECT" \
      SANITY_STUDIO_DATASET="$SANITY_DATASET_NAME" \
      npx --yes sanity schema deploy
  ) || fail "Could not deploy Sanity schemas. Log in with: cd studio && npx sanity login"
}

# Prints the sitekey of a widget whose domains include this site, or nothing.
existing_sitekey() {
  local json
  json=$(npx --yes wrangler turnstile widget list --json) || fail "Could not list Turnstile widgets. Run: npx wrangler login"
  jq -r --arg host "$APEX_HOST" --arg www "www.$APEX_HOST" '
    [ .[] | select(any(.domains[]?; . == $host or . == $www or .domain? == $host or .domain? == $www)) ][0].sitekey // empty
  ' <<<"$json"
}

vercel_has() {
  npx --yes vercel env ls production 2>/dev/null | grep -q "^[[:space:]]*$1[[:space:]]"
}

store_keys() {
  local site_key="$1" secret="$2"
  for target in production preview; do
    printf '%s' "$secret" | npx --yes vercel env add TURNSTILE_SECRET_KEY "$target" --sensitive --force >/dev/null
    printf '%s' "$site_key" | npx --yes vercel env add PUBLIC_TURNSTILE_SITE_KEY "$target" --no-sensitive --force >/dev/null
  done
  unset secret
  echo "Stored in Vercel Production & Preview:"
  echo "  PUBLIC_TURNSTILE_SITE_KEY = $site_key"
  echo "  TURNSTILE_SECRET_KEY      = (secret, not shown)"
}

setup_widget() {
  local site_key secret json
  site_key=$(existing_sitekey)
  if [ -n "$site_key" ]; then
    echo "Turnstile widget already allows $APEX_HOST (site key $site_key). Not creating another."
    if ! vercel_has TURNSTILE_SECRET_KEY; then
      fail "That widget's secret is not in Vercel. Cloudflare shows a secret only when the widget is created. Delete the widget in the Cloudflare dashboard, then run this script again."
    fi
    echo "TURNSTILE_SECRET_KEY is already in Vercel. It is not shown again."
    for target in production preview; do
      printf '%s' "$site_key" | npx --yes vercel env add PUBLIC_TURNSTILE_SITE_KEY "$target" --no-sensitive --force >/dev/null
    done
    echo "PUBLIC_TURNSTILE_SITE_KEY = $site_key"
    return 0
  fi

  echo "Creating Turnstile widget ${SITE_SLUG}-forms for $APEX_HOST, www.$APEX_HOST, ${SITE_SLUG}.vercel.app, localhost"
  json=$(npx --yes wrangler turnstile widget create "${SITE_SLUG}-forms" --mode managed \
    --domain "$APEX_HOST" --domain "www.$APEX_HOST" --domain "${SITE_SLUG}.vercel.app" --domain localhost --json) \
    || fail "Widget creation failed. Check the error above."
  site_key=$(jq -r '.sitekey // .site_key // empty' <<<"$json")
  secret=$(jq -r '.secret // empty' <<<"$json")
  unset json
  if [ -z "$site_key" ] || [ -z "$secret" ]; then
    unset secret
    fail "Cloudflare did not return a site key and a secret. Nothing was stored in Vercel."
  fi
  store_keys "$site_key" "$secret"
  unset secret
}

probe_sanity_write() {
  echo "Checking the Sanity token can save a submission, then deleting that check."
  SANITY_PROJECT_ID="$SANITY_PROJECT" SANITY_DATASET="$SANITY_DATASET_NAME" SANITY_WRITE_TOKEN="$SANITY_TOKEN" \
    node --input-type=module <<'EOF'
import { createClient } from '@sanity/client';
const client = createClient({
  projectId: process.env.SANITY_PROJECT_ID,
  dataset: process.env.SANITY_DATASET,
  token: process.env.SANITY_WRITE_TOKEN,
  apiVersion: '2026-09-15',
  useCdn: false,
});
const doc = await client.create({
  _id: `listings.setup-check-${Date.now()}`,
  _type: 'listingSubmission',
  businessName: 'Setup check (delete me)',
  contactName: 'Setup Check',
  contactEmail: 'setup-check@example.com',
  submittedAt: new Date().toISOString(),
  status: 'new',
});
await client.delete(doc._id);
console.log('Sanity write ok. Check document removed.');
EOF
}

test_forms() {
  local base="$1" body code
  base=${base%/}
  echo "Testing $base/api/update-business/"
  code=$(curl -sS -m 25 -o /tmp/setup-forms-body.txt -w '%{http_code}' -X POST "$base/api/update-business/" \
    -F "changes=New hours" -F "businessName=Test" -F "contactName=Ana" -F "contactEmail=ana@example.com" || echo "000")
  body=$(cat /tmp/setup-forms-body.txt 2>/dev/null || true)
  rm -f /tmp/setup-forms-body.txt
  grep -q 'Spam check is required' <<<"$body" || fail "Expected 'Spam check is required' from /api/update-business/. Got ($code): ${body:0:180}"
  echo "Form routes ok: validation and Turnstile check behave."
  echo "A real submit needs a browser, because Turnstile issues the token there."
}

pick_test_url() {
  if [ -n "$TEST_URL" ]; then
    printf '%s' "$TEST_URL"
    return
  fi
  if curl -sS -m 3 -o /dev/null "http://localhost:4321/"; then
    printf '%s' "http://localhost:4321"
    return
  fi
  printf '%s' "$SITE_URL"
}

if [ "$TEST_ONLY" -eq 1 ]; then
  test_forms "$(pick_test_url)"
  exit 0
fi

require_wrangler
require_vercel
require_sanity_token
require_schemas
echo "Wrangler, Vercel, and the Sanity write token are connected."

if [ "$CHECK_ONLY" -eq 1 ]; then
  site_key=$(existing_sitekey)
  if [ -n "$site_key" ]; then
    echo "Existing widget site key: $site_key"
  else
    echo "No Turnstile widget for $APEX_HOST yet. A full run will create one."
  fi
  echo "Check only. No widget, schema, or Vercel changes were made."
  exit 0
fi

deploy_schemas
setup_widget
probe_sanity_write
test_forms "$(pick_test_url)"
echo "Done. Redeploy the site so PUBLIC_TURNSTILE_SITE_KEY is included in the build."
echo "Submissions show in the Studio after: cd studio && npx sanity deploy"
