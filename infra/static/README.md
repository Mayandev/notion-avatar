# Cloudflare 静态资源

生产 Worker 为 `notion-avatar-static`。在 Cloudflare 控制台独立维护七条路由，域名均为 notion-avatar.app，路径为 /avatar/*、/examples/*、/favicon/*、/fonts/*、/icon/*、/image/*、/locales/*。匹配的资源由 Workers Static Assets 直接提供，未匹配的请求回源 Vercel。保留 Vercel 上的 public 文件。

## 更新

当前没有自动同步。修改这些目录后，从已审核的生产提交运行 `bash infra/static/release.sh` 检查打包数量和脚本语法。脚本需要 Linux、Git、Node.js 和 GNU find。首次发布包含 499 个文件。使用已登录对应账户的 Wrangler 4 执行 `bash infra/static/release.sh deploy`。资源取自 HEAD，Worker 配置取自当前工作区。不要把密钥放入公开目录。

使用 `curl -I https://notion-avatar.app/avatar/part/accessories/accessories-0.svg` 验证 HTTP 200 和 X-Avatar-Origin 为 cloudflare-static。替换同名文件时浏览器可能继续使用旧版一天，立即更新请使用新文件名。

## 回退

在 Workers & Pages 中选择该 Worker，进入 Deployments 回退到上一个完整版本。若需完全切回 Vercel，在 Settings 的 Domains & Routes 中移除上述七条路由，保留 DNS 和代理。检查响应中不再出现 X-Avatar-Origin，并核对文件内容。初次单文件路由测试期间的版本未包含所有目录。
