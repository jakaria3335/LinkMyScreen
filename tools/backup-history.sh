#!/bin/sh
# SPDX-FileCopyrightText: 2026 Jakaria
# SPDX-License-Identifier: AGPL-3.0-only
# Saves the whole Git history into one file next to the project, and checks that it is complete.
set -e
cd "$(dirname "$0")/.."
new="$(mktemp -d)/history.bundle"
git bundle create --quiet "$new" --all
git bundle verify --quiet "$new"
cp "$new" LinkMyScreen-history.bundle
echo "Saved LinkMyScreen-history.bundle"
