# SheetMind 官网与账号服务

## 官网部署到 GitHub Pages

1. 在 Supabase 创建项目并记下 Project URL 与 anon/publishable key。
2. GitHub 仓库启用 Pages，Build and deployment 选择 GitHub Actions。
3. 在仓库 Settings → Secrets and variables → Actions 添加 `VITE_SUPABASE_URL` 与 `VITE_SUPABASE_ANON_KEY`。
4. 推送 `main` 或 `master` 分支的 `web/` 改动，Actions 会构建并发布 `web/dist`。也可在 Actions 页面选择 Deploy SheetMind website 手动运行。Pull Request 仅构建验证，合并到上述分支后发布。
5. `.github/workflows/pages.yml` 读取前端公开配置。Supabase anon key 会随浏览器代码公开，这是预期设计，权限由 RLS 和函数鉴权控制。切勿添加 service role key 或签名私钥。

本阶段可以先发布产品介绍页。两个 Supabase 配置项缺失时，工作流会输出警告并继续构建，官网账号入口提示尚未配置。完成 Supabase 配置后重新运行工作流，公开配置值将在构建时写入静态文件。

Pages 发布源需要先在仓库 Settings → Pages 设置为 GitHub Actions。工作流使用 GitHub 自动签发的 `GITHUB_TOKEN` 和 OIDC，无需手动配置部署令牌。构建任务仅读取代码，Pages 写入与 OIDC 权限仅授予发布任务。官方 Actions 固定到经过核对的提交 SHA，单个任务最长运行 10 分钟。

如使用独立官网仓库，请保留 `.github/workflows/pages.yml` 和 `web/` 目录层级。上传范围为官网前端和发布配置，Excel/WPS 插件源码、Supabase 签名私钥及本地环境文件保留在本机。

本地预览可复制 `.env.example` 为 `.env.local`，填入两个公开配置项，再执行 `npm install` 与 `npm run dev`。未配置 Supabase 时官网仍可浏览，账号入口会提示尚未配置。

## Supabase 部署

安装 Supabase CLI 并在仓库根目录执行 `supabase login`，再进入 `web/` 运行 `supabase link --project-ref YOUR_PROJECT_REF`。运行 `supabase db push` 应用 `supabase/migrations/`，执行 `supabase secrets set ENTITLEMENT_PRIVATE_KEY="$(cat supabase/secrets/entitlement-private.pem)"`，随后运行 `supabase functions deploy account-status` 与 `supabase functions deploy admin-users`。Supabase 平台提供 `SUPABASE_URL`、`SUPABASE_ANON_KEY` 与 `SUPABASE_SERVICE_ROLE_KEY`。后两者仅函数运行时使用，service role key 不得放进网页或插件。

注册验证码需在 Supabase Auth → Email Templates → Confirm signup 配置邮件内容包含 `{{ .Token }}`。关闭 Confirm email 时用户可在没有邮箱验证的情况下登录。另需设置站点 URL 与允许重定向 URL。免费邮件额度和送达能力上线前需要实测。

首次管理员流程：先正常注册并完成邮箱验证，在 Supabase SQL Editor 读取该账号的 `auth.users.id`，再执行迁移文件末尾注释中的单用户提升 SQL。之后在官网账号页使用管理入口。管理员权限只由数据库 `is_admin` 字段控制，网页没有管理员提权入口。为避免唯一管理员误操作锁定管理入口，服务端也阻止管理员暂停自身或修改自身期限。

## 插件端配置

`src/SheetMind.Core/AccountService.cs` 中的 `SupabaseUrl` 与 `SupabaseAnonKey` 在配置好项目后替换为项目 URL 和公开 anon key，然后构建 Excel/WPS 插件。该 key 是公开客户端密钥。插件公钥 `EntitlementPublicKey.pem` 必须与函数签名私钥匹配。私钥位于 `web/supabase/secrets/` 并被 Git 忽略，实际部署时将 PEM 内容作为 Supabase Secret 设置，不要提交到版本库。轮换密钥时应同步更新插件内公钥。

账号离线宽限最长 72 小时。缓存用当前 Windows 用户的 DPAPI 加密并仅限同一用户解密。客户端授权用于正常产品流程，不是防止桌面端深度篡改的绝对机制。

## 维护说明

- 账号资料、启用状态、截止时间保存在 `account_profiles`，管理操作写入 `account_audit`。
- 默认所有注册用户启用且永久有效。管理员可暂停、恢复、设置截止日期，清空日期表示长期有效。
- Supabase 免费套餐可能因闲置暂停，需监测项目状态并定期验证邮箱投递。
- 公开注册前需完成桌面/移动布局验收、Auth 邮件验证码、管理员保护、期限到期、断网 72 小时、签名公钥及插件构建测试。
