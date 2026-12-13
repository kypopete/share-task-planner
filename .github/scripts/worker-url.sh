#!/usr/bin/env bash
# Prints the app's Cloudflare Worker address, or nothing if Cloudflare isn't set up yet (reasons go
# to stderr). Needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID. Creates the account's free
# workers.dev subdomain if it doesn't have one yet.
if [ -z "$CLOUDFLARE_API_TOKEN" ] || [ -z "$CLOUDFLARE_ACCOUNT_ID" ]; then
  echo "worker-url: CLOUDFLARE_API_TOKEN or CLOUDFLARE_ACCOUNT_ID secret is missing" >&2; exit 0
fi
api="https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/workers/subdomain"
auth="Authorization: Bearer $CLOUDFLARE_API_TOKEN"
res=$(curl -sS -H "$auth" "$api")
sub=$(echo "$res" | jq -r '.result.subdomain // empty' 2>/dev/null)
if [ -z "$sub" ]; then
  echo "worker-url: no workers.dev subdomain yet ($(echo "$res" | jq -c '.errors' 2>/dev/null)); creating one" >&2
  res=$(curl -sS -X PUT -H "$auth" -H 'Content-Type: application/json' --data '{"subdomain":"kypopete-planner"}' "$api")
  sub=$(echo "$res" | jq -r '.result.subdomain // empty' 2>/dev/null)
  [ -n "$sub" ] || { echo "worker-url: couldn't create it: $(echo "$res" | jq -c '.errors' 2>/dev/null)" >&2; exit 0; }
fi
echo "https://planner-nudge.$sub.workers.dev"
