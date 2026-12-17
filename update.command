#!/usr/bin/env bash
set -euo pipefail

TARGET_DIR="$(cd "$(dirname "$0")" && pwd)"
ZIP_URL="https://github.com/Asiyaka/jira-bug-extension/archive/refs/heads/main.zip"

get_manifest_version() {
  local manifest="$1/manifest.json"
  if [ -f "$manifest" ]; then
    sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$manifest" | head -n 1
  else
    echo "unknown"
  fi
}

OLD_VER="$(get_manifest_version "$TARGET_DIR")"

echo "============================================"
echo "  Jira Bug Helper - One-Click Updater"
echo "============================================"
echo "Target folder : $TARGET_DIR"
echo "Current ver   : v${OLD_VER}"
echo ""

EXIT_CODE=0

run_update() {
  if [ -d "$TARGET_DIR/.git" ] && command -v git >/dev/null 2>&1; then
    echo "[Mode] Git detected -> running git pull --ff-only origin main ..."
    (cd "$TARGET_DIR" && git pull --ff-only origin main)
  else
    echo "[Mode] ZIP mode (no Git needed) -> downloading latest main.zip ..."
    local tmp_dir
    tmp_dir="$(mktemp -d "${TMPDIR:-/tmp}/jira-bug-ext-upd.XXXXXX")"
    trap 'rm -rf "$tmp_dir"' RETURN

    curl -fsSL "$ZIP_URL" -o "$tmp_dir/main.zip"
    echo "Extracting archive ..."
    unzip -q "$tmp_dir/main.zip" -d "$tmp_dir/extracted"

    local src_root=""
    for d in "$tmp_dir"/extracted/*; do
      if [ -d "$d" ] && [ -f "$d/manifest.json" ]; then
        src_root="$d"
        break
      fi
    done

    if [ -z "$src_root" ]; then
      echo "Invalid archive structure: manifest.json not found." >&2
      return 1
    fi

    echo "Updating local extension files ..."
    cp -R "$src_root/." "$TARGET_DIR/"
  fi
}

if run_update; then
  NEW_VER="$(get_manifest_version "$TARGET_DIR")"
  echo ""
  if [ "$OLD_VER" = "$NEW_VER" ]; then
    echo "[OK] Update complete! Version: v${NEW_VER} (already latest)"
  else
    echo "[OK] Update complete! Version: v${OLD_VER} -> v${NEW_VER}"
  fi
  echo "Next step: Go back to Chrome side panel and click [Reload] (or refresh in chrome://extensions)."
else
  EXIT_CODE=1
  echo ""
  echo "[ERROR] Update failed. Check your network access to github.com or local git status."
fi

echo ""
read -n 1 -s -r -p "Press any key to close..." || true
echo ""
exit "$EXIT_CODE"
