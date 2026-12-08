#!/usr/bin/env bash
# Publish the word search tool (dist/) to the prototyping location on S3/CloudFront.
#
# There is no build step: dist/ is uploaded as it is, after the checks pass.
# Requires the AWS CLI. The bucket, CloudFront distribution and AWS profile come
# from deploy/deploy.env, which is not committed; copy deploy.env.example to make it.
#
# Usage: deploy/deploy.sh [--dry-run] [--skip-checks]
#   --dry-run      run the checks and show what would upload, but touch nothing on S3/CloudFront
#   --skip-checks  upload without running scripts/check.mjs
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIST="$ROOT/dist"

CONFIG="$ROOT/deploy/deploy.env"
if [ ! -f "$CONFIG" ]; then
	echo "Missing $CONFIG. Copy deploy/deploy.env.example to deploy/deploy.env and fill it in." >&2
	exit 1
fi
# shellcheck source=/dev/null
source "$CONFIG"
for name in BUCKET PREFIX DISTRIBUTION_ID PROFILE SITE; do
	if [ -z "${!name:-}" ]; then
		echo "$CONFIG does not set $name" >&2
		exit 1
	fi
done

DRY_RUN=0
SKIP_CHECKS=0
for arg in "$@"; do
	case "$arg" in
		--dry-run) DRY_RUN=1 ;;
		--skip-checks) SKIP_CHECKS=1 ;;
		*)
			echo "Unknown argument: $arg" >&2
			echo "Usage: $0 [--dry-run] [--skip-checks]" >&2
			exit 1
			;;
	esac
done

if [ ! -f "$DIST/index.html" ]; then
	echo "Nothing to deploy: $DIST/index.html is missing" >&2
	exit 1
fi

if [ "$SKIP_CHECKS" -eq 0 ]; then
	echo "==> Running checks"
	(cd "$ROOT" && node scripts/check.mjs)
fi

S3_ARGS=(--recursive --exclude ".DS_Store" --exclude "*/.DS_Store" --profile "$PROFILE")
if [ "$DRY_RUN" -eq 1 ]; then S3_ARGS+=(--dryrun); fi

echo "==> Uploading $DIST to s3://$BUCKET/$PREFIX"
aws s3 cp "$DIST" "s3://$BUCKET/$PREFIX" "${S3_ARGS[@]}"

if [ "$DRY_RUN" -eq 1 ]; then
	echo "==> Dry run: skipping CloudFront invalidation of /$PREFIX/*"
	exit 0
fi

echo "==> Invalidating CloudFront cache for /$PREFIX/*"
aws cloudfront create-invalidation \
	--distribution-id "$DISTRIBUTION_ID" \
	--paths "/$PREFIX/*" \
	--profile "$PROFILE" \
	--no-cli-pager

echo "==> Deployed:"
echo "    $SITE/$PREFIX/index.html"
