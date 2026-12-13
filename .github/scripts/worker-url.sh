#!/usr/bin/env bash
# Prints the app's Cloudflare Worker address, or nothing if Cloudflare isn't set up yet.
# Needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID.
[ -n "$CLOUDFLARE_API_TOKEN" ] && [ -n "$CLOUDFLARE_ACCOUNT_ID" ] || exit 0
sub=$(curl -fsS -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
  "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/workers/subdomain" | jq -r '.result.subdomain // empty') || exit 0
[ -n "$sub" ] && echo "https://planner-nudge.$sub.workers.dev"
exit 0
