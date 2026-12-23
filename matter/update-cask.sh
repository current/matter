#!/usr/bin/env bash
# Points the Homebrew cask at a published Matter release (stable or nightly):
# writes its version and the arm64 zip's SHA-256.
# usage: matter/update-cask.sh VERSION TAP_CHECKOUT
set -euo pipefail
version="${1:?usage: matter/update-cask.sh VERSION TAP_CHECKOUT}"
cask="${2:?usage: matter/update-cask.sh VERSION TAP_CHECKOUT}/Casks/matter.rb"
repo="${GH_REPO:-current/matter}"
[[ -f "$cask" ]] || { echo "no $cask" >&2; exit 1; }
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]] || {
  echo "invalid version \"$version\" (expected X.Y.Z or X.Y.Z-nightly.YYYYMMDD.N without leading v)" >&2
  exit 1
}

if [[ -n "${MATTER_CASK_SHA256:-}" ]]; then
  sha="$MATTER_CASK_SHA256"
else
  sha=$(gh release view "v$version" -R "$repo" --json assets \
    --jq ".assets[] | select(.name == \"Matter-$version-arm64.zip\") | .digest | ltrimstr(\"sha256:\")")
fi
[[ "$sha" =~ ^[0-9a-f]{64}$ ]] || { echo "no SHA-256 for v$version's zip" >&2; exit 1; }

# BSD and GNU sed disagree on -i, so write through a copy.
updated=$(sed -E -e "s/^  version \".*\"/  version \"$version\"/" -e "s/^  sha256 \".*\"/  sha256 \"$sha\"/" "$cask")
printf '%s\n' "$updated" > "$cask"
grep -qF "version \"$version\"" "$cask" && grep -qF "sha256 \"$sha\"" "$cask"
