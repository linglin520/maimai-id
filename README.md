# maimai ID 图鉴

这是舞萌 DX A000 1.60.00 的静态 ID 查询页。

- 入口文件是 `index.html`
- `CNAME` 记录目标域名为 `mai.55lar.com`
- `.github/workflows/deploy-cloudflare.yml` 负责部署到 Cloudflare Pages 项目 `maimai-id`

## GitHub Secrets

在仓库 Settings → Secrets and variables → Actions 中添加以下两个 Repository secret。

- `CLOUDFLARE_API_TOKEN`，需要 Cloudflare Pages 编辑权限
- `CLOUDFLARE_ACCOUNT_ID`

不要把 Token 写进工作流、文件、提交或聊天内容。Token 泄露后应立即撤销并重新生成。

## 绑定域名

首次部署成功后，在 Cloudflare Pages 项目 `maimai-id` 的 Custom domains 中添加 `mai.55lar.com`。域名已托管在同一个 Cloudflare 账户时，Pages 会自动创建并校验证书。也可以使用 Wrangler。

```bash
wrangler pages domain add mai.55lar.com --project-name=maimai-id
```

本仓库只包含静态图鉴，不包含游戏源素材 ZIP、账号数据或项目源码。
