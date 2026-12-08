#!/usr/bin/env bash
# Adds the 32-bit ARM Linux packages (built outside tauri-action) to a release's updater
# file latest.json, so BloodFlow on armv7 Linux updates inside the app.
# Usage: scripts/updater-armv7.sh <release id>   (needs GH_TOKEN and GITHUB_REPOSITORY)
set -euo pipefail
id="$1"
repo="${GITHUB_REPOSITORY:?}"
rel=$(gh api "repos/$repo/releases/$id")
aid() { echo "$rel" | jq -r --arg re "$1" '[.assets[] | select(.name | test($re))][0].id // empty'; }
aurl() { echo "$rel" | jq -r --arg re "$1" '[.assets[] | select(.name | test($re))][0].browser_download_url // empty'; }
get() { gh api -H "Accept: application/octet-stream" "repos/$repo/releases/assets/$1"; }
json=$(aid '^latest\.json$')
deb=$(aurl '_armhf\.deb$'); debsig=$(aid '_armhf\.deb\.sig$')
rpm=$(aurl '\.armhfp\.rpm$'); rpmsig=$(aid '\.armhfp\.rpm\.sig$')
if [ -z "$json" ] || [ -z "$deb" ] || [ -z "$debsig" ] || [ -z "$rpm" ] || [ -z "$rpmsig" ]; then
  echo "::warning::32-bit ARM Linux packages, their signatures or latest.json are missing; updater file unchanged"
  exit 0
fi
get "$json" > latest.json
jq --arg du "$deb" --arg ds "$(get "$debsig")" --arg ru "$rpm" --arg rs "$(get "$rpmsig")" \
  '.platforms["linux-armv7"] = {url: $du, signature: $ds}
   | .platforms["linux-armv7-deb"] = {url: $du, signature: $ds}
   | .platforms["linux-armv7-rpm"] = {url: $ru, signature: $rs}' latest.json > latest.new.json
mv latest.new.json latest.json
tag=$(echo "$rel" | jq -r .tag_name)
# Swap so the release is never without an updater file.
gh api -X PATCH "repos/$repo/releases/assets/$json" -f name=latest.previous.json > /dev/null
gh release upload "$tag" latest.json
gh api -X DELETE "repos/$repo/releases/assets/$json"
echo "latest.json now lists: $(jq -r '.platforms | keys | join(" ")' latest.json)"
