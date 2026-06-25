# 言葉拾い · 多人版

面向 iPhone 的免费 PWA 日语学习应用。所有学习者共用一套公共词库，每个人拥有独立的优先级、掌握状态和复习进度。

## 当前能力

- iPhone Safari 添加到主屏幕，全屏运行
- 管理员维护公共词库
- 普通学习者只能修改自己的优先级和掌握状态
- 邮箱免密码登录
- Supabase 免费云同步
- 未配置云端时自动使用游客本机模式
- 学习伙伴页面只显示昵称及已掌握数量
- 拍照/相册 OCR 批量提取日语与中文
- 拍照后可裁剪无关内容、左右旋转、调整亮度和对比度、切换黑白模式
- 使用日语形态分析词典自动建议平假名读法，并保留人工校对
- 日语朗读、搜索、筛选、复习卡片
- JSON 个人备份导入与导出
- 自动迁移旧版浏览器数据

## 本地运行

```powershell
cd "C:\AI-Workspace\17_KotobaLens_日本語学习"
python -m http.server 4173
```

访问 `http://localhost:4173`。

## 开启多人云同步

1. 免费注册 [Supabase](https://supabase.com/) 并创建项目。
2. 打开 SQL Editor，执行 [supabase-schema.sql](./supabase-schema.sql)。
3. 在 SQL 中把 `YOUR_ADMIN_EMAIL@example.com` 替换为管理员邮箱。
4. 在 Supabase 的 Authentication 设置中启用 Email 登录。
5. 把最终网站地址加入 Authentication 的 Redirect URLs。
6. 在 Project Settings > API 获取 Project URL 和 anon public key。
7. 修改 `config.js`：

```js
window.KOTOBA_CONFIG = {
  supabaseUrl: "https://你的项目.supabase.co",
  supabaseAnonKey: "你的 anon public key",
  adminEmails: ["你的管理员邮箱"]
};
```

`anon public key` 是供网页公开使用的客户端密钥。数据库安全由 SQL 中的 Row Level Security 策略控制，不要把 `service_role` 密钥写进网页。

## 免费发布到 iPhone

把目录发布到 GitHub Pages、Cloudflare Pages 或 Netlify。必须使用 HTTPS，iPhone 的相机、Service Worker 和主屏幕 Web App 才能稳定运行。

项目已包含 `.github/workflows/deploy-pages.yml`。把这个目录作为独立 GitHub 仓库上传，并在仓库的 Settings > Pages 中选择 GitHub Actions，之后推送到 `main` 分支会自动发布。

iPhone 安装步骤：

1. 使用 Safari 打开网站。
2. 点击分享。
3. 选择“添加到主屏幕”。
4. 开启“作为网页 App 打开”并添加。

## 权限模型

- 未登录：可学习，数据保存在当前手机。
- 已登录普通用户：读取公共词库，只能修改自己的进度。
- 管理员：可以拍照、添加、编辑和删除公共单词。
- 任何用户都不能读取其他人的详细学习记录或邮箱。
