#!/usr/bin/env bash
# Build the image used by the `run_python` tool.
# Run from anywhere; the script resolves the repository root itself.
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
image="${PYTHON_SANDBOX_IMAGE:-aicalls-sandbox:latest}"

echo "Building ${image} from ${repo_root}/AiCalls ..."
docker build -f "${repo_root}/AiCalls/Dockerfile.sandbox" -t "${image}" "${repo_root}/AiCalls"
echo "Built ${image}"
