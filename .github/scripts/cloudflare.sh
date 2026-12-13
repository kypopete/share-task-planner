#!/usr/bin/env bash
# Works out the Cloudflare account and the app's worker address, and writes them as step outputs
# (account=…, url=…). Empty url = Cloudflare isn't usable yet; the reason goes to the log.
# Needs CLOUDFLARE_API_TOKEN (+ CLOUDFLARE_ACCOUNT_ID, which it double-checks).
out=${GITHUB_OUTPUT:-/dev/stdout}
[ -n "$CLOUDFLARE_API_TOKEN" ] || { echo "cloudflare: CLOUDFLARE_API_TOKEN secret is missing" >&2; exit 0; }
auth="Authorization: Bearer $(printf %s "$CLOUDFLARE_API_TOKEN" | tr -d '[:space:]')"
cf() { curl -sS -H "$auth" -H 'Content-Type: application/json' "$@"; }
base=https://api.cloudflare.com/client/v4

acct=$(printf %s "$CLOUDFLARE_ACCOUNT_ID" | tr -d '[:space:]')
if [ -z "$acct" ] || [ "$(cf "$base/accounts/$acct" | jq -r .success)" != true ]; then
  # wrong or missing account ID: use the account the token belongs to
  list=$(cf "$base/accounts")
  found=$(echo "$list" | jq -r '.result[0].id // empty')
  if [ -z "$found" ]; then echo "cloudflare: the token can't see any account: $(echo "$list" | jq -c .errors)" >&2; exit 0; fi
  echo "::warning::The CLOUDFLARE_ACCOUNT_ID secret doesn't match an account this token can use, so CI is using the token's own account instead. Fix the secret when convenient (it's the 32-character Account ID on the Workers & Pages page)."
  acct=$found
fi
echo "account=$acct" >> "$out"

sub=$(cf "$base/accounts/$acct/workers/subdomain" | jq -r '.result.subdomain // empty')
if [ -z "$sub" ]; then
  res=$(cf -X PUT --data '{"subdomain":"kypopete-planner"}' "$base/accounts/$acct/workers/subdomain")
  sub=$(echo "$res" | jq -r '.result.subdomain // empty')
  [ -n "$sub" ] || { echo "cloudflare: no workers.dev subdomain and couldn't create one: $(echo "$res" | jq -c .errors)" >&2; exit 0; }
  echo "cloudflare: created workers.dev subdomain $sub" >&2
fi
echo "url=https://planner-nudge.$sub.workers.dev" >> "$out"
