# SheetMind 官网与账号服务

## 当前部署

官网使用现有公开仓库 `wyf-cloud/sheetmind-site`，发布地址为 `https://wyf-cloud.github.io/sheetmind-site/`。

账号服务使用独立 Supabase 项目 `tyxjzwncrsutledqsygb`，区域为新加坡 `ap-southeast-1`，项目地址为 `https://tyxjzwncrsutledqsygb.supabase.co`。所属组织的方案已通过管理 API 核对为 `free`。

### 使用权限

普通用户注册和验证邮箱后默认待管理员授权。管理员在账号管理中选择未来的截止时间并保存后，用户才可使用插件。未保存的输入不生效，恢复账号也不会创建使用期限。撤销授权会清除期限，到期或暂停后停止使用。管理员账号保留管理权限，无需为自己设置普通用户期限。

已有明确截止时间的账号保留原期限，普通用户原来的无期限授权不再有效。旧客户端已缓存的凭据在下次联网校验时更新，离线宽限仍为最多 72 小时且不超过原截止时间。新版插件也会拒绝普通用户旧的无期限缓存。

### 找回密码与管理员重置

- 登录 → 忘记密码 → 填写注册邮箱 → 输入六位验证码 → 两次输入新密码 → 返回登录。验证邮件 60 秒后可重发。重发后请使用最新的邮件；验证码与邮件链接任选其一。注册和找回分别使用 `signup`、`recovery`。找回会话只留在当前页面的内存中，退出流程后清除，不复用普通登录会话。
- 管理员设置 → 搜索邮箱 → 重置密码。仅限已完成注册、已验证邮箱的普通账号。后端校验管理员身份、目标 ID 与当前邮箱，禁止操作自己或其他管理员；只向 Auth 更新密码，不修改账号状态和使用期限。`account_audit` 记录操作者、目标、时间及 requested/completed/failed 状态，不保存密码。`requested` 表示结果尚未确认。离线插件凭据仍受原有效期限制。
- 新密码至少 8 个字符，最多 72 个 UTF-8 字节，不接受纯空白。密码、验证码及邮件链接均不得写入日志或提交到仓库。

### 邮件交付配置

线上使用自定义 SMTP，发件凭据只在 Supabase Auth 配置。将 `supabase/templates/recovery.html` 用作 Reset password 模板，主题见 `supabase/config.toml`。部署时核对正文同时保留 `{{ .Token }}` 和 `{{ .ConfirmationURL }}`；仅推送 GitHub Pages 不会更新线上模板或函数。项目使用六位验证码，过期时间由 Auth 设置。注册模板单独配置。

部署 `admin-users` 前应先应用 `202612190002_verified_account_visibility.sql`。使用测试项目验证改密及权限，实际邮件投递请使用指定的测试邮箱验收，不要对真实用户执行回归测试。

## 官网开发与验证

```powershell
Set-Location web
npm ci
npm test
npm run build
npm run dev
```

`npm test` 包括 PGlite PostgreSQL 隔离数据库权限测试和 Edge Functions 请求测试。它们使用固定测试用户、模拟 HTTP 依赖及临时密钥。

浏览器回归脚本位于 `web/tests/test_site_auth.py` 与 `web/tests/test_site_layout.py`。先使用以下模拟配置构建官网，再启动本地预览，然后在仓库根目录运行脚本。

```powershell
$env:VITE_SUPABASE_URL='https://fixture.supabase.test'
$env:VITE_SUPABASE_ANON_KEY='test-publishable-anon-key'
npm run build -- --outDir ../artifacts/verification/site-auth-dist
Remove-Item Env:VITE_SUPABASE_URL,Env:VITE_SUPABASE_ANON_KEY
node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 4174 --outDir ../artifacts/verification/site-auth-dist
# 在仓库根目录的另一终端运行
python web/tests/test_site_auth.py
python web/tests/test_site_layout.py
```

本地生产公开配置保存在被 Git 忽略的 `web/.env.local`。构建脚本会把公开项目地址与 anon key 放入浏览器产物。

## GitHub Pages 自动发布

`.github/workflows/pages.yml` 在 `main` 或 `master` 分支的官网改动后执行锁定依赖安装、数据库与函数测试、Vite 构建及 Pages 发布。Pull Request 执行测试与构建。现有 Actions 变量 `VITE_SUPABASE_URL`、`VITE_SUPABASE_ANON_KEY` 提供公开客户端配置，也兼容同名 Actions Secrets。

服务角色密钥和签名私钥保持在服务端。公开仓库仅同步官网、迁移、函数和测试源码。`web/.env.local`、`web/supabase/secrets/`、`node_modules/` 和本地验证产物均由 Git 忽略。

## 数据库与函数部署

迁移以 `web/supabase/migrations/` 中的 SQL 文件维护。已经部署的迁移保持原样，后续结构调整通过新迁移发布。

以下命令适用于当前使用的 Supabase CLI，远端数据库操作显式带 `--remote`。

```powershell
Set-Location web
npx supabase link --project-ref tyxjzwncrsutledqsygb
npx supabase db push --remote
npx supabase functions deploy account-status admin-users --use-api --remote=tyxjzwncrsutledqsygb
```

`ENTITLEMENT_PRIVATE_KEY` 已配置到该项目的 Supabase Secrets。Edge Functions 内部调用 Supabase Auth `getUser()` 校验用户令牌，同时校验邮箱确认状态。`verify_jwt=false` 用于让函数自行完成令牌验证，并兼容不同项目签名方式。请求缺少 Bearer 令牌或身份校验失败时直接拒绝访问。

`account-status` 只查询当前用户，并返回 RS256 签名凭据。`admin-users` 在服务端查询管理员权限，分页读取账号，并通过受限数据库函数执行变更。普通用户的资料读取受 RLS 限制，暂停、期限及管理员字段均禁止由普通用户直接写入。数据库唯一索引保证至多一个管理员。

## 首位管理员

先使用实际管理员邮箱完成注册与邮箱验证，然后由项目管理者在 Supabase SQL Editor 执行以下 SQL。将 `ADMIN_EMAIL` 替换为实际邮箱。网站和插件均没有自助提权入口。

```sql
update public.account_profiles p
set is_admin=true,updated_at=now()
from auth.users u
where p.user_id=u.id
  and lower(u.email)=lower('ADMIN_EMAIL')
  and u.email_confirmed_at is not null;
```

管理员可搜索邮箱、暂停、恢复、设置未来期限、撤销授权及删除账号。列表只显示完成邮箱验证和密码设置的账号，因此只输入邮箱后离开验证流程的记录不会出现。删除会移除 Auth 用户及其账号资料，管理员账号和当前登录账号受保护。撤销授权会清除截止时间，使账号回到待管理员授权状态。恢复账号不会创建期限。服务端阻止管理员暂停自身或修改自身期限，管理变更写入审计记录。

## 插件构建

公开 Supabase 配置由构建参数注入 Core 程序集元数据，无需修改 C# 源码。

```powershell
.\build\Build-Preview.ps1 `
 -CertificateThumbprint CERTIFICATE_THUMBPRINT `
 -PackageVersion 0.1.25 `
 -SupabaseUrl https://tyxjzwncrsutledqsygb.supabase.co `
 -SupabaseAnonKey PUBLIC_ANON_KEY
```

也可设置进程环境变量 `SHEETMIND_SUPABASE_URL` 与 `SHEETMIND_SUPABASE_ANON_KEY`。只填写其中一项时构建会提示配置不完整。两项都缺失时保留未配置的开发预览模式。

公钥 `src/SheetMind.Core/EntitlementPublicKey.pem` 已内嵌到程序集，MSI 同时随 Excel/WPS 插件目录携带该公钥。私钥备份和数据库密码的当前 Windows 用户 DPAPI 密文位于被 Git 忽略的 `web/supabase/secrets/`。轮换签名密钥时需同步发布匹配公钥的插件。

会话通过当前 Windows 用户 DPAPI 加密，不保存密码。账号在启动时及使用期间每十秒联网复查，功能执行前检查签名凭据和账号截止时间。每次在线会话核验失败时立即停用账号功能，不使用本地离线授权继续运行。账号状态和令牌刷新请求最多等待五秒。访问令牌仍有效时直接核验会话，避免不必要的刷新请求。新设备登录后，旧实例在下一次在线核验时发现会话替换、停止助手请求并清除旧会话缓存。

离线凭据用于正常插件使用流程，桌面端深度篡改仍需结合其他产品措施评估。

## 线上集成验证

`web/tests/cloud-account.mjs` 使用显式环境变量连接测试项目，创建临时用户，验证 Auth 验证码、RLS、管理员变更、期限、账号删除、签名、密码恢复、令牌刷新，并清理临时用户与其审计数据。删除回归只对测试中创建的临时账号执行。测试会临时占用唯一管理员角色，因此已有真实管理员的项目应使用独立测试项目运行。

该测试通过 Auth 管理接口生成验证码和恢复令牌，全程不发送邮件。Windows 环境还会调用 `build/Test-CloudAccount.ps1`，通过 .NET Framework 4.8 使用独立 DPAPI 缓存验证真实云端登录、签名、刷新与退出。

验证结果保存在 `artifacts/verification/`。线上接口测试与实际邮件投递分别记录。

## 首页教程视频

首页产品短片下方按顺序展示四个教程，分别覆盖下载安装与账号注册登录、DeepSeek API 入门、DeepSeek 密钥配置和主要功能使用。教程复用产品短片的完整预加载门控，页面打开后开始下载，显示单独进度，完整下载并确认媒体就绪后才允许播放。每个视频支持原生声音、拖动、重播与全屏，下载完成后的 Blob 会写入独立的 Cache Storage 缓存，刷新页面时优先复用本地缓存。

- `public/media/tutorials/sheetmind-tutorial-01-install-login.mp4` 是第一集 4K 原片。
- `public/media/tutorials/sheetmind-tutorial-02-deepseek-api.mp4` 是第二集 1080p 原片。
- `public/media/tutorials/sheetmind-tutorial-03-deepseek-key.mp4` 是第三集 1440p 原片。
- `public/media/tutorials/sheetmind-tutorial-04-features.mp4` 是第四集 4K 原片。
- 同目录下的 JPG 文件是播放器封面，按教程编号对应。

## 首页产品视频

首页互动演示下方展示约 23 秒的 SheetMind 产品短片。页面初始化即通过 Fetch 完整下载 1080p 短片，显示下载进度。下载结束并确认媒体就绪后显示“播放短片”，点击后使用内存 Blob 播放，保留原生声音、进度拖动与全屏控制，手机端内联播放。下载期间禁止播放，无自动播放。45 秒没有收到数据时显示重试入口，持续有数据的慢速下载可以继续。缓存遵循服务器 HTTP 响应头，下载完成后的拖动和重播复用同一 Blob。未观看视频的访客也会产生约 7.35 MiB 的视频下载，4K 原片仍仅在单独点击后请求。离开页面时释放资源，通过浏览器后退缓存恢复的页面保留视频。禁用 JavaScript 时提供原视频链接。

- `public/media/sheetmind-1080p-60fps.mp4` 是 H.264 / AAC 的 1080p、60fps 网页播放版，约 7.3 MiB，已开启 MP4 faststart。
- `public/media/SheetMind-4K-60fps.mp4` 保留用户提供的 4K、60fps 原片，通过播放器下方入口打开。
- `public/media/sheetmind-film-poster.jpg` 是从原片截取的封面。

`npm test` 包含视频资源、完整预加载门控及下载器的回归。启动生产预览后，运行 `python web/tests/test_site_video.py`，验证五种屏幕宽度的布局、封面、自动预加载、播放、拖动、重播和原片分段请求，以及加载中禁止播放、离线重播、失败重试和未知文件大小等场景。通过环境变量 `SHEETMIND_VIDEO_TEST_URL` 可验证线上部署。
