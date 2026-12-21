#!/usr/bin/env bash
set -euo pipefail

test "${RUNNER_ENVIRONMENT:-}" = github-hosted
test "${GITHUB_EVENT_NAME:-}" = workflow_dispatch
test "$(uname -s -m)" = 'Darwin arm64'
test -n "${RUNNER_TEMP:-}"

scratch="$(mktemp -d "$RUNNER_TEMP/tavern-born-signed-macos.XXXXXX")"
mounted=
cleanup() {
  if [[ -n "$mounted" ]]; then
    hdiutil detach "$mounted" >/dev/null || true
  fi
  rm -f -- "$scratch/update.key"
}
trap cleanup EXIT

unset TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PATH TAURI_SIGNING_PRIVATE_KEY_PASSWORD
tauri=(node node_modules/@tauri-apps/cli/tauri.js)
"${tauri[@]}" signer generate --ci --write-keys "$scratch/update.key" >/dev/null
export TAVERN_BORN_UPDATER_PUBLIC_KEY
TAVERN_BORN_UPDATER_PUBLIC_KEY="$(cat "$scratch/update.key.pub")"
base64 -D -i "$scratch/update.key.pub" -o "$scratch/minisign.pub"

current="$(node -p 'require("./package.json").version')"
next="$(node --input-type=module -e '
  const [major, minor, patch] = process.argv[1].split(".");
  console.log(`${major}.${minor}.${BigInt(patch) + 1n}`);
' "$current")"

shopt -s nullglob
for version in "$current" "$next"; do
  npm run package:candidate -- --macos-update-rehearsal "$version"
  # Cargo runs the native test from the crate directory.
  images=("$PWD"/.tmp/macos-update-rehearsal-*/"Tavern-Born_${version}_aarch64.dmg")
  test "${#images[@]}" -eq 1
  image="${images[0]}"
  archive="$(dirname "$image")/Tavern-Born-${version}-mac-arm64.app.tar.gz"

  mount="$scratch/mount-$version"
  extracted="$scratch/archive-$version"
  mkdir "$mount" "$extracted"
  hdiutil attach "$image" -mountpoint "$mount" -readonly -nobrowse -quiet
  mounted="$mount"
  tar -xzf "$archive" -C "$extracted"
  for source in "$mount" "$extracted"; do
    app="$source/Tavern-Born.app"
    codesign --verify --deep --strict "$app"
    test "$(lipo -archs "$app/Contents/MacOS/Tavern-Born")" = arm64
    test "$(plutil -extract CFBundleShortVersionString raw -o - "$app/Contents/Info.plist")" = "$version"
    codesign -d --verbose=4 "$app" 2>&1 | sed -n 's/^CDHash=//p' > "$source.hash"
    test -s "$source.hash"
  done
  cmp "$mount.hash" "$extracted.hash"
  cmp "$mount/Tavern-Born.app/Contents/MacOS/Tavern-Born" \
    "$extracted/Tavern-Born.app/Contents/MacOS/Tavern-Born"
  if [[ "$version" = "$current" ]]; then
    mkdir "$scratch/installed"
    ditto "$mount/Tavern-Born.app" "$scratch/installed/Tavern-Born.app"
  fi
  hdiutil detach "$mount" -quiet
  mounted=

  if [[ "$version" = "$next" ]]; then
    TAURI_SIGNING_PRIVATE_KEY_PATH="$scratch/update.key" TAURI_SIGNING_PRIVATE_KEY_PASSWORD='' \
      "${tauri[@]}" signer sign --app-version "$version" "$archive" >/dev/null
    base64 -D -i "$archive.sig" -o "$scratch/archive.minisig"
    minisign -Vm "$archive" -p "$scratch/minisign.pub" -x "$scratch/archive.minisig"
    IFS=$'\t' read -r timestamp signed_file signed_version < <(sed -n '3p' "$scratch/archive.minisig")
    [[ "$timestamp" =~ ^trusted\ comment:\ timestamp:[0-9]+$ ]]
    test "$signed_file" = "file:$(basename "$archive")"
    test "$signed_version" = "version:$version"
  fi
  shasum -a 256 "$image" "$archive"
done

mkdir "$scratch/modified"
tampered="$scratch/modified/$(basename "$archive")"
cp "$archive" "$tampered"
printf '\001' >> "$tampered"
if minisign -Vm "$tampered" -p "$scratch/minisign.pub" -x "$scratch/archive.minisig" >/dev/null 2>&1; then
  echo 'The signature accepted a modified updater archive.' >&2
  exit 1
fi
echo 'Both DMGs matched their updater archives. The successor signature rejected changed bytes.'

rm -- "$scratch/update.key"
TAVERN_BORN_MACOS_REHEARSAL_DIR="$scratch" \
  TAVERN_BORN_MACOS_REHEARSAL_ARCHIVE="$archive" \
  TAVERN_BORN_MACOS_REHEARSAL_CURRENT="$current" \
  TAVERN_BORN_MACOS_REHEARSAL_NEXT="$next" \
  cargo test --locked --manifest-path src-tauri/Cargo.toml --target aarch64-apple-darwin \
    app_updates::tests::rehearse_macos_bundle_replacement -- --ignored --exact

installed="$scratch/installed/Tavern-Born.app"
codesign --verify --deep --strict "$installed"
codesign -d --verbose=4 "$installed" 2>&1 | sed -n 's/^CDHash=//p' > "$scratch/installed.hash"
cmp "$scratch/archive-$next.hash" "$scratch/installed.hash"
test "$(plutil -extract CFBundleShortVersionString raw -o - "$installed/Contents/Info.plist")" = "$next"
cmp "$scratch/archive-$next/Tavern-Born.app/Contents/MacOS/Tavern-Born" \
  "$installed/Contents/MacOS/Tavern-Born"
echo 'The pinned Tauri updater replaced the disposable app with the verified successor.'
