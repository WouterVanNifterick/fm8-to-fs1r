#!/usr/bin/env bash
# FM8 to FS1R, by Wouter van Nifterick
# Puts the counter (counter/) online at Cloudflare. Sign in first: npx wrangler@4 login
# The key to the numbers is made here, the first time, and kept in counter/.key, which git leaves out.
set -euo pipefail
cd "$(dirname "$0")/../counter"
export WRANGLER_SEND_METRICS=false WRANGLER_HIDE_BANNER=true
wrangler() { npx --yes wrangler@4.177.0 "$@"; }
if grep -q '"00000000-0000-0000-0000-000000000000"' wrangler.jsonc; then
  find() { wrangler d1 list --json | node -e 'let s="";process.stdin.on("data",(d)=>s+=d).on("end",()=>console.log(JSON.parse(s.slice(s.indexOf("["))).find((d)=>d.name==="fm8-to-fs1r")?.uuid??""))'; }
  id="$(find)"
  [ -n "$id" ] || { wrangler d1 create fm8-to-fs1r > /dev/null; id="$(find)"; }
  node -e 'const fs=require("fs"),f="wrangler.jsonc";fs.writeFileSync(f,fs.readFileSync(f,"utf8").replace("00000000-0000-0000-0000-000000000000",process.argv[1]))' "$id"
fi
wrangler d1 execute fm8-to-fs1r --remote --yes --file schema.sql > /dev/null
wrangler deploy
[ -f .key ] || node -e 'process.stdout.write(require("crypto").randomBytes(24).toString("base64url"))' > .key
wrangler secret put KEY < .key > /dev/null
echo "the key to the numbers is in counter/.key"
