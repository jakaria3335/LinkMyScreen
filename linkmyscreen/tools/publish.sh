#!/bin/sh
# SPDX-FileCopyrightText: 2026 Jakaria
# SPDX-License-Identifier: AGPL-3.0-only
# Puts the prepared release on the public download page. Every installed app then offers it within an hour.
# Usage: sh tools/publish.sh [folder made by make-update.mjs]
set -e
cd "$(dirname "$0")/.."
dir="${1:-release/publish}"; repo=jakaria3335/LinkMyScreen-Download
version="$(node -p "JSON.parse(JSON.parse(require('fs').readFileSync('$dir/latest.json','utf8')).body).version")"
(cd "$dir" && shasum -a 256 -c SHA256SUMS.txt)
# A draft first, so nobody sees a release with files missing.
gh release create "v$version" -R "$repo" --draft --title "LinkMyScreen $version" --notes-file "$dir/notes.md" "$dir/SHA256SUMS.txt" "$dir/latest.json"
gh release upload "v$version" -R "$repo" "$dir/LinkMyScreen-Windows.exe" "$dir/LinkMyScreen-Mac.dmg"
gh release edit "v$version" -R "$repo" --draft=false --latest
echo "Published $version"
