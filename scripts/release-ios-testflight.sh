#!/usr/bin/env bash
# One-command local macOS script to build and upload trine iOS to TestFlight.
# Reads APPLE_TEAM_ID / ASC_APP_ID / ASC_KEY_ID / ASC_ISSUER_ID / ASC_KEY_PATH
# from environment variables or ~/.appstoreconnect/glasscode.env.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${GLASSCODE_ASC_ENV_FILE:-$HOME/.appstoreconnect/glasscode.env}"
if [[ -f "$ENV_FILE" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  set +a
fi

VERSION_OVERRIDE=""
BUILD_NUMBER_OVERRIDE=""
SKIP_PREBUILD="0"
KEEP_ARCHIVE="0"
UPLOAD="1"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --version)
      VERSION_OVERRIDE="$2"
      shift 2
      ;;
    --build-number)
      BUILD_NUMBER_OVERRIDE="$2"
      shift 2
      ;;
    --skip-prebuild)
      SKIP_PREBUILD="1"
      shift
      ;;
    --keep-archive)
      KEEP_ARCHIVE="1"
      shift
      ;;
    --no-upload)
      UPLOAD="0"
      shift
      ;;
    -h|--help)
      cat <<'USAGE'
Usage: ./scripts/release-ios-testflight.sh [options]

Options:
  --version <x.y.z>     Override marketing version (defaults to apps/mobile/app.config.ts)
  --build-number <n>    Override CFBundleVersion (defaults to ASC latest build + 1)
  --skip-prebuild       Reuse existing apps/mobile/ios workspace without expo prebuild
  --no-upload           Export IPA locally without uploading to App Store Connect
  --keep-archive        Keep temporary archive/export directory after completion
USAGE
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 2
      ;;
  esac
done

: "${APPLE_TEAM_ID:?Set APPLE_TEAM_ID (e.g. in ~/.appstoreconnect/glasscode.env)}"
: "${ASC_APP_ID:?Set ASC_APP_ID (e.g. in ~/.appstoreconnect/glasscode.env)}"
: "${ASC_KEY_ID:?Set ASC_KEY_ID (e.g. in ~/.appstoreconnect/glasscode.env)}"
: "${ASC_ISSUER_ID:?Set ASC_ISSUER_ID (e.g. in ~/.appstoreconnect/glasscode.env)}"
: "${ASC_KEY_PATH:=$HOME/.appstoreconnect/private_keys/AuthKey_${ASC_KEY_ID}.p8}"

if [[ ! -f "$ASC_KEY_PATH" ]]; then
  echo "App Store Connect API key not found at: $ASC_KEY_PATH" >&2
  exit 1
fi

export ASC_KEY_ID ASC_ISSUER_ID ASC_KEY_PATH ASC_APP_ID APPLE_TEAM_ID

cd "$REPO_ROOT"

if [[ -n "$VERSION_OVERRIDE" ]]; then
  VERSION="$VERSION_OVERRIDE"
else
  VERSION="$(node -e '
    const fs = require("fs");
    const src = fs.readFileSync("apps/mobile/app.config.ts", "utf8");
    const m = /version:\s*[^"]*?"([0-9]+\.[0-9]+\.[0-9]+)"/.exec(src);
    if (!m) process.exit(1);
    process.stdout.write(m[1]);
  ')"
fi

if [[ -n "$BUILD_NUMBER_OVERRIDE" ]]; then
  BUILD_NUMBER="$BUILD_NUMBER_OVERRIDE"
else
  BUILD_NUMBER="$(node scripts/lib/asc-ios-release.mjs next-build-number --app-id "$ASC_APP_ID")"
fi

echo "==> Building trine iOS v${VERSION} (${BUILD_NUMBER}) for TestFlight (Team ${APPLE_TEAM_ID})"

# Load public T3 Connect settings from .env.example if not already provided
if [[ -f "$REPO_ROOT/.env.example" ]]; then
  while IFS='=' read -r k v; do
    [[ -z "$k" || "$k" == \#* ]] && continue
    if [[ -z "${!k:-}" ]]; then
      export "$k=$v"
    fi
  done < "$REPO_ROOT/.env.example"
fi

node apps/mobile/scripts/generate-device-stream.mts

export APP_VARIANT="production"
export GLASSCODE_MOBILE_VERSION="$VERSION"
export GLASSCODE_IOS_BUILD_NUMBER="$BUILD_NUMBER"
export MOBILE_VERSION_POLICY="appVersion"
export EXPO_NO_TYPESCRIPT_SETUP="1"
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=6144}"

if [[ "$SKIP_PREBUILD" != "1" ]]; then
  (cd apps/mobile && pnpm exec expo prebuild --platform ios --clean --no-install && cd ios && pod install)
fi

WORK_DIR="$(mktemp -d /tmp/glasscode-ios-testflight.XXXXXX)"
cleanup() {
  if [[ "$KEEP_ARCHIVE" != "1" ]]; then
    rm -rf "$WORK_DIR"
  else
    echo "==> Kept build artifacts at: $WORK_DIR"
  fi
}
trap cleanup EXIT

IOS_PROJECT_DIR="$(ls -d apps/mobile/ios/*.xcodeproj | head -n 1)"
IOS_SCHEME="$(basename "$IOS_PROJECT_DIR" .xcodeproj)"

node scripts/lib/asc-ios-release.mjs patch-pbxproj \
  --pbxproj "${IOS_PROJECT_DIR}/project.pbxproj" \
  --entitlements "apps/mobile/ios/${IOS_SCHEME}/${IOS_SCHEME}.entitlements" \
  --team-id "$APPLE_TEAM_ID" \
  --version "$VERSION" \
  --build-number "$BUILD_NUMBER" \
  --signing-style automatic

DESTINATION="upload"
if [[ "$UPLOAD" != "1" ]]; then
  DESTINATION="export"
fi

node scripts/lib/asc-ios-release.mjs write-export-options \
  --out "$WORK_DIR/ExportOptions.plist" \
  --team-id "$APPLE_TEAM_ID" \
  --signing-style automatic \
  --destination "$DESTINATION"

echo "==> Archiving trine (${IOS_SCHEME})..."
xcodebuild archive \
  -workspace "apps/mobile/ios/${IOS_SCHEME}.xcworkspace" \
  -scheme "${IOS_SCHEME}" \
  -configuration Release \
  -destination 'generic/platform=iOS' \
  -archivePath "$WORK_DIR/${IOS_SCHEME}.xcarchive" \
  -allowProvisioningUpdates

echo "==> Exporting (${DESTINATION})..."
xcodebuild -exportArchive \
  -archivePath "$WORK_DIR/${IOS_SCHEME}.xcarchive" \
  -exportOptionsPlist "$WORK_DIR/ExportOptions.plist" \
  -exportPath "$WORK_DIR/export" \
  -allowProvisioningUpdates

echo "==> Done! trine v${VERSION} (${BUILD_NUMBER}) finished (${DESTINATION})."
