---
name: deploy-vizzles
description: Deploy the Bonza Vizzles word search tool to S3/CloudFront (prototyping). Use when asked to deploy, publish or do a dry-run deploy of this tool.
---

# Deploy the word search tool

Publish `dist/` to the prototyping location on S3/CloudFront by running, from the repo root:

```
bash deploy/deploy.sh
```

Rules:

- Before every deploy, bump `VERSION` in `dist/js/version.js` (shown in the tool's header as "vX.Y.Z"): the third number for a fix or minor tweak, the second for a feature (resetting the third to 0); the first stays 0 until the tool is essentially finished. Commit the bump before uploading, so the deployed number is in git. Skip the bump only for a dry run.
- A bare "deploy" means the full run: checks, upload, invalidate. Do not pass `--skip-checks` unless the user explicitly asks.
- If the user asks for a dry run, pass `--dry-run`. Nothing on S3 or CloudFront changes.
- Only the prototyping target exists. If asked to deploy anywhere else, say the script only covers prototyping.
- Run it with the Bash tool and report the outcome, including the live URL the script prints on success. If the checks fail, report the failure and stop; do not upload.

Arguments: $ARGUMENTS
