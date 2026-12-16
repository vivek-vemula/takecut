#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"

fail() { echo "$*" >&2; exit 1; }
case "${1:-}" in
  --package) package=true ;;
  "") package=false ;;
  *) fail "Usage: ./install.sh [--package]" ;;
esac

id=local.vivek.takecut
destination="$HOME/Library/Application Support/Adobe/CEP/extensions/$id"
if ! "$package"; then
  [[ "$(uname -s)" == Darwin && "$(uname -m)" == arm64 ]] ||
    fail "TakeCut requires an Apple silicon Mac running a native terminal."
  [[ ! -e "$destination" && ! -L "$destination" ]] ||
    fail "Already installed. Quit Premiere and move the existing folder outside CEP/extensions before updating: $destination"
  [[ -x /opt/homebrew/bin/ffmpeg && -x /opt/homebrew/bin/ffprobe ]] ||
    fail "Install FFmpeg with Homebrew first: brew install ffmpeg"
fi

model=speech/ggml-small-q5_1.bin
expected=ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb
echo "$expected  $model" | shasum -a 256 -c - ||
  fail "Missing or invalid Whisper model. Run git lfs pull in a Git clone and retry."
for template in assets/TakeCutCaption.mogrt assets/TakeCutKinetic.mogrt; do
  unzip -tq "$template" || fail "Missing or corrupt template: $template"
done

stage=$(mktemp -d)
trap 'rm -r "$stage"' EXIT
bundle="$stage/$id"
mkdir -p "$bundle"/{assets,lib,fonts,speech}
cp -R CSXS index.html panel.js panel.css "$bundle/"
cp assets/{TakeCutCaption,TakeCutKinetic}.mogrt "$bundle/assets/"
cp lib/*.js lib/styles.json lib/silero.bin "$bundle/lib/"
cp fonts/*.ttf fonts/*-LICENSE.txt "$bundle/fonts/"
cp "$model" speech/whisper-cli speech/*-LICENSE.txt "$bundle/speech/"
chmod +x "$bundle/speech/whisper-cli"

if "$package"; then
  mkdir -p dist
  cp install.sh README.md "$bundle/"
  (cd "$stage" && zip -qr TakeCut-macOS-arm64.zip "$id" -x '*/.DS_Store')
  mv "$stage/TakeCut-macOS-arm64.zip" dist/
  echo "Created dist/TakeCut-macOS-arm64.zip"
else
  mkdir -p "$(dirname "$destination")"
  mv "$bundle" "$destination"
  echo "Installed $destination"
  echo "Restart Premiere and open Window > Extensions > TakeCut."
fi
