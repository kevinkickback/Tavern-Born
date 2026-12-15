#!/usr/bin/env bash
set -euo pipefail
shopt -s inherit_errexit
umask 077

test "${RUNNER_ENVIRONMENT:-}" = github-hosted
test "${GITHUB_EVENT_NAME:-}" = pull_request
test "$(uname -s -m)" = 'Linux x86_64'
test -n "${RUNNER_TEMP:-}"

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

# The runner creates a disposable key only for the two local builds.
unset TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PATH TAURI_SIGNING_PRIVATE_KEY_PASSWORD
"${tauri[@]}" signer generate --ci --write-keys "$scratch/update.key" >/dev/null

build_image() {
  local version="$1" output="$2"
  (
    umask 022
    TAVERN_BORN_UPDATER_PUBLIC_KEY="$(cat "$scratch/update.key.pub")" \
      APPIMAGE_EXTRACT_AND_RUN=1 npm run package:tauri:candidate -- --appimage-only "$version"
  ) >&2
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
rm -- "$scratch/update.key" "$scratch/update.key.pub"
node scripts/write-tauri-update-manifest.mjs --version "$next" \
  --output "$scratch/tauri-updates.json" --appimage "$successor"

legacy="$(mktemp -d "$scratch/electron.XXXXXX")"
old_image="$legacy/Tavern-Born-1.1.0.AppImage"
curl --proto '=https' --fail --location --retry 3 --max-time 120 \
  'https://github.com/kevinkickback/Tavern-Born/releases/download/v1.1.0/Tavern-Born-1.1.0.AppImage' \
  --output "$old_image"
printf '%s  %s\n' c19dfa3fd0150a6e8131ca1680763ff239adc1b2306e3d75db6f9c75b4c263f2 "$old_image" | sha256sum --check
chmod 700 "$old_image"
(cd "$legacy" && "$old_image" --appimage-extract >/dev/null)
sudo apt-get install -y openssl webkit2gtk-driver
test -x "$(command -v WebKitWebDriver)"
xvfb-run -a dbus-run-session -- node scripts/ci/smoke-appimage-upgrade.mjs --standard \
  "$old_image" "$legacy/squashfs-root/AppRun" "$baseline" \
  "$successor" "$scratch/tauri-updates.json"
