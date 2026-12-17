#!/usr/bin/env bash
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
mkdir "$stage/assets"
git archive HEAD:public avatar examples favicon fonts icon image locales | tar -x -C "$stage/assets"
if find "$stage/assets" ! -type d \( ! -type f -o ! -regex '.*\.\(svg\|png\|jpg\|ico\|webp\|ttf\|json\)' \) -print | grep .; then
  echo "Unexpected asset type" >&2
  exit 1
fi
cp infra/static/{index.mjs,wrangler.json} "$stage/"
cp infra/static/_headers "$stage/assets/"
find "$stage/assets" -type f ! -name _headers | wc -l
case "${1:-check}" in
  check) node --check "$stage/index.mjs" ;;
  deploy) (cd "$stage" && wrangler deploy) ;;
  *) exit 2 ;;
esac
