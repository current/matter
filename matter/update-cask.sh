#!/usr/bin/env bash
# Points the Homebrew cask at a published release: writes its version, the zip's SHA-256 and
# the home page.
# usage: matter/update-cask.sh VERSION TAP_CHECKOUT
set -euo pipefail
version="${1:?usage: matter/update-cask.sh VERSION TAP_CHECKOUT}"
cask="${2:?usage: matter/update-cask.sh VERSION TAP_CHECKOUT}/Casks/matter.rb"
[[ -f "$cask" ]] || { echo "no $cask" >&2; exit 1; }

sha=$(gh release view "v$version" -R current/matter --json assets \
  --jq ".assets[] | select(.name == \"Matter-$version-arm64.zip\") | .digest | ltrimstr(\"sha256:\")")
[[ "$sha" =~ ^[0-9a-f]{64}$ ]] || { echo "no SHA-256 for v$version's zip" >&2; exit 1; }

# BSD and GNU sed disagree on -i, so write through a copy.
updated=$(sed -E -e 's|^  homepage ".*"|  homepage "https://matter.pm"|' \
  -e "s/^  version \".*\"/  version \"$version\"/" -e "s/^  sha256 \".*\"/  sha256 \"$sha\"/" "$cask")
printf '%s\n' "$updated" > "$cask"
grep -qF "version \"$version\"" "$cask" && grep -qF "sha256 \"$sha\"" "$cask"
