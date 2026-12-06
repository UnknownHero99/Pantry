#!/usr/bin/env bash
# Build the wall scanner's firmware for installing from the Pantry app.
# Run where secrets.yaml is (it holds the Wi-Fi password, the device token and the API
# key, so this never runs on GitHub). Then upload the file it prints in the app:
# More › Wall scanner › Firmware › Upload, and tap "Install on the scanner".
#
#   esphome/tools/build-firmware.sh            # pantry-scanner.yaml
#   esphome/tools/build-firmware.sh other.yaml
set -euo pipefail
cd "$(dirname "$0")/.."
config="${1:-pantry-scanner.yaml}"
name="$(basename "$config" .yaml)"

docker run --rm -v "$PWD":/config esphome/esphome:stable compile "$config"

out="firmware/$name-$(date +%Y-%m-%d-%H%M).ota.bin"
mkdir -p firmware
cp ".esphome/build/$name/build/firmware.ota.bin" "$out"
echo
echo "Upload this in the app (More › Wall scanner › Firmware):"
echo "  $PWD/$out"
