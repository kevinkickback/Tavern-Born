#!/usr/bin/env bash
set -euo pipefail
shopt -s inherit_errexit
umask 077

test "${RUNNER_ENVIRONMENT:-}" = github-hosted
test "${GITHUB_EVENT_NAME:-}" = pull_request
test "$(uname -s -m)" = 'Linux x86_64'
test -n "${RUNNER_TEMP:-}"
if dpkg-query -W tavern-born >/dev/null 2>&1; then
  echo 'The disposable runner already has Tavern Born installed.' >&2
  exit 1
fi

scratch="$(mktemp -d "$RUNNER_TEMP/tavern-born-signed-deb.XXXXXX")"
bundle=src-tauri/target/x86_64-unknown-linux-gnu/release/bundle/deb
tauri=(node scripts/run-tauri.mjs)
current="$(node -p 'require("./package.json").version')"
next="$(node --input-type=module -e '
  const version = process.argv[1];
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("A stable package version is required.");
  const [major, minor, patch] = version.split(".");
  console.log(`${major}.${minor}.${BigInt(patch) + 1n}`);
' "$current")"

unset TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PATH TAURI_SIGNING_PRIVATE_KEY_PASSWORD
"${tauri[@]}" signer generate --ci --write-keys "$scratch/update.key" >/dev/null

build_deb() {
  local version="$1" name="tavern-born_${1}_amd64.deb"
  (
    umask 022
    TAVERN_BORN_UPDATER_PUBLIC_KEY="$(cat "$scratch/update.key.pub")" \
      node scripts/package-tauri-candidate.mjs --deb-only "$version"
  ) >&2
  install -m 600 "$bundle/$name" "$scratch/$name"
  dpkg-deb -x "$scratch/$name" "$scratch/extracted-$version"
  printf '%s\n' "$scratch/$name"
}

baseline="$(build_deb "$current")"
successor="$(build_deb "$next")"
TAURI_SIGNING_PRIVATE_KEY_PATH="$scratch/update.key" TAURI_SIGNING_PRIVATE_KEY_PASSWORD='' \
  "${tauri[@]}" signer sign --app-version "$next" "$successor" >/dev/null
rm -- "$scratch/update.key" "$scratch/update.key.pub"
node scripts/write-tauri-update-manifest.mjs --version "$next" \
  --output "$scratch/tauri-updates.json" --deb "$successor"

legacy="$scratch/released-electron.deb"
curl --proto '=https' --fail --location --retry 3 --max-time 120 \
  'https://github.com/kevinkickback/Tavern-Born/releases/download/v1.1.0/tavern-born_1.1.0_amd64.deb' \
  --output "$legacy"
printf '%s  %s\n' 16a145598f8abffe26a970bbe3a4adc2b183bf4f8a97e3cd6698e1597e1e8ee4 "$legacy" | sha256sum --check
sudo -n apt-get install -y openssl webkit2gtk-driver
# The hosted runner makes /opt writable for its tools. Use the normal protected Debian parent.
test "$(realpath /opt)" = /opt
sudo -n chown root:root /opt
sudo -n chmod 0755 /opt
sudo -n apt-get install -y "$legacy"
test -x "$(command -v WebKitWebDriver)"
xvfb-run -a dbus-run-session -- node scripts/ci/smoke-signed-tauri-deb.mjs \
  "$scratch" "$baseline" "$successor" "$scratch/tauri-updates.json"
