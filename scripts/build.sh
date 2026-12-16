#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")/.."

pnpm exec nest build
mkdir -p dist
cp -r prisma dist/

echo "Build completed successfully!"
