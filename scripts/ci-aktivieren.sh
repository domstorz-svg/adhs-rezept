#!/usr/bin/env bash
# Verschiebt die CI-Definition an den Ort, den GitHub Actions ausführt.
# Voraussetzung: Token mit "workflow"-Berechtigung:  gh auth refresh -h github.com -s workflow
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .github/workflows
git mv ci/github-actions-ci.yml .github/workflows/ci.yml
git commit -m "CI aktivieren: Workflow nach .github/workflows verschieben"
git push
