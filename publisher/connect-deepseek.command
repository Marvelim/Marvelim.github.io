#!/bin/bash
# Local setup for Notes. Wrangler reads a hidden value from the terminal.
set -euo pipefail
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
export WRANGLER_HIDE_BANNER=true
wrangler=(npx --yes wrangler@4.173.1)
if ! "${wrangler[@]}" whoami --json | node -e 'process.exit(JSON.parse(require("fs").readFileSync(0,"utf8")).loggedIn ? 0 : 1)'; then
  "${wrangler[@]}" login --scopes account:read user:read workers_scripts:write
fi
printf '%s\n' 'Notes · DeepSeek Flash' '在 Wrangler 提示 Enter a secret value 时粘贴 DeepSeek API Key，然后按回车。' '密钥将保存到 Cloudflare 的 marvelim-notes Worker。'
"${wrangler[@]}" secret put DEEPSEEK_API_KEY --name marvelim-notes
printf '%s\n' '配置完成。请在写作页选择 Bilingual → Live translation。'
