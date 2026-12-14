#!/usr/bin/env bash
set -euo pipefail
shopt -s inherit_errexit
umask 077

test "${RUNNER_ENVIRONMENT:-}" = github-hosted
test "${GITHUB_EVENT_NAME:-}" = pull_request
test "$(uname -s -m)" = 'Linux x86_64'
test -n "${RUNNER_TEMP:-}"
test -x "$(command -v WebKitWebDriver)"

scratch="$(mktemp -d "$RUNNER_TEMP/tavern-born-signed-appimage.XXXXXX")"
target=x86_64-unknown-linux-gnu
bundle="src-tauri/target/$target/release/bundle/appimage"
tauri=(node scripts/run-tauri.mjs)
current="$(node -p 'require("./package.json").version')"
next="$(node --input-type=module -e '
  const version = process.argv[1];
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("A stable package version is required.");
  const [major, minor, patch] = version.split(".");
  console.log(`${major}.${minor}.${BigInt(patch) + 1n}`);
' "$current")"

# This key only exists on this runner. Only the earlier ordinary packages are retained.
unset TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PATH TAURI_SIGNING_PRIVATE_KEY_PASSWORD
"${tauri[@]}" signer generate --ci --write-keys "$scratch/update.key" >/dev/null

build_image() {
  local version="$1" output="$2" config
  config="$(node --input-type=module - "$version" "$scratch/update.key.pub" <<'NODE'
import { readFileSync } from 'node:fs'
import { updaterConfig } from './scripts/tauri-update-public-key.mjs'
const [version, key] = process.argv.slice(2)
console.log(JSON.stringify({ ...JSON.parse(updaterConfig(readFileSync(key, 'utf8'))), version }))
NODE
)"
  APPIMAGE_EXTRACT_AND_RUN=1 "${tauri[@]}" build --target "$target" \
    --config src-tauri/tauri.linux-candidate.conf.json --config "$config" -- --locked >&2
  local matches=("$bundle/Tavern-Born_${version}_"*.AppImage)
  test "${#matches[@]}" -eq 1
  test -x "${matches[0]}"
  install -m 700 "${matches[0]}" "$output/$(basename "${matches[0]}")"
  printf '%s\n' "$output/$(basename "${matches[0]}")"
}

mkdir "$scratch/baseline" "$scratch/successor"
baseline="$(build_image "$current" "$scratch/baseline")"
successor="$(build_image "$next" "$scratch/successor")"
TAURI_SIGNING_PRIVATE_KEY_PATH="$scratch/update.key" TAURI_SIGNING_PRIVATE_KEY_PASSWORD='' \
  "${tauri[@]}" signer sign --app-version "$next" "$successor" >/dev/null
node scripts/write-tauri-update-manifest.mjs --version "$next" \
  --output "$scratch/tauri-updates.json" --appimage "$successor"

APPIMAGE_EXTRACT_AND_RUN=1 npm run package:electron-appimage-upgrade -- "$baseline" \
  | tee "$scratch/bridge.log"
bridge="$(sed -n 's/^One-time AppImage upgrade package: //p' "$scratch/bridge.log")"
upgrade=("$bridge"/Tavern-Born-Electron-Upgrade-*.AppImage)
test "${#upgrade[@]}" -eq 1
test -x "${upgrade[0]}"

legacy="$(mktemp -d "$scratch/electron.XXXXXX")"
old_image="$legacy/Tavern-Born-1.1.0.AppImage"
curl --proto '=https' --fail --location --retry 3 --max-time 120 \
  'https://github.com/kevinkickback/Tavern-Born/releases/download/v1.1.0/Tavern-Born-1.1.0.AppImage' \
  --output "$old_image"
printf '%s  %s\n' c19dfa3fd0150a6e8131ca1680763ff239adc1b2306e3d75db6f9c75b4c263f2 "$old_image" | sha256sum --check
chmod 700 "$old_image"
(cd "$legacy" && "$old_image" --appimage-extract >/dev/null)
xvfb-run -a dbus-run-session -- node scripts/ci/smoke-appimage-upgrade.mjs \
  "$old_image" "$legacy/squashfs-root/AppRun" "${upgrade[0]}" "$baseline" \
  "$successor" "$scratch/tauri-updates.json"
