#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
extension="$(cd ../extension && pwd -P)"
# Chrome derives the unpacked extension ID from the absolute folder path.
id="$(printf %s "$extension" | /usr/bin/shasum -a 256 | cut -c1-32 | tr '0-9a-f' 'a-p')"
support="$HOME/Library/Application Support"
host="$support/Spellit"
manifests="$support/Google/Chrome/NativeMessagingHosts"
name=com.kushmaro.spellit

mkdir -p "$host" "$manifests"
build="$(mktemp -d)"
trap 'rm -rf "$build"' EXIT
/usr/bin/xcrun swiftc -parse-as-library -O Spellit.swift -o "$build/spellit-keychain"
/usr/bin/codesign --force --sign - --identifier "$name" "$build/spellit-keychain"
/usr/bin/install -m 700 "$build/spellit-keychain" "$host/spellit-keychain"

file="$build/$name.json"
/usr/bin/plutil -create xml1 "$file"
/usr/bin/plutil -insert name -string "$name" "$file"
/usr/bin/plutil -insert description -string "Spellit macOS Keychain" "$file"
/usr/bin/plutil -insert type -string stdio "$file"
/usr/bin/plutil -insert path -string "$host/spellit-keychain" "$file"
/usr/bin/plutil -insert allowed_origins -json "[\"chrome-extension://$id/\"]" "$file"
/usr/bin/plutil -convert json "$file"
/usr/bin/install -m 600 "$file" "$manifests/$name.json"
printf 'Installed Spellit Keychain helper for %s (%s). Reload Spellit in Chrome.\n' "$extension" "$id"
