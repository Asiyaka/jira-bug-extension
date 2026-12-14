# Jira Bug 快捷提单助手（Chrome / Edge 侧边栏插件）

免构建 Manifest V3 浏览器插件。点击浏览器工具栏图标即可打开侧边栏并直接进入 **提 Bug** 模块，支持自动抓取当前页面的控制台日志、失败接口请求、环境信息与页面截图，一键创建 Jira Bug 单并关联对应需求 Jira。

## 核心功能

- **自动进入提 Bug 模块**：点击扩展图标直接打开右侧边栏（Side Panel），切换页面或排查问题时不会关闭，表单内容自动暂存防丢失。
- **双环境与多认证兼容**：
  - 兼容 **自建 Jira Server / Data Center**（REST API v2 + Jira Wiki 格式描述）和 **Jira Cloud**（REST API v3 + ADF 富文本描述）。
  - 支持 **复用浏览器登录态（Cookie / 内网 SSO）**、**Personal Access Token（PAT）** 和 **Email + API Token / 账号密码（Basic）**。
- **自动抓取页面诊断信息**：
  - **控制台日志**：自动捕获 `console.error / warn / log / info / debug`、未捕获 JS 异常（`window.onerror`）、资源加载失败与未处理的 `Promise` 拒绝（`unhandledrejection`），支持按级别筛选、单条勾选以及一键用首条报错填充标题。
  - **失败接口请求**：自动拦截 `fetch` 与 `XMLHttpRequest` 中的 `4xx / 5xx` 及网络异常/超时请求，记录 Method、URL、状态码、耗时及请求/响应摘要。
  - **一键截图与红框标注**：支持一键截取当前可视页面、直接 `Ctrl+V` 粘贴剪贴板截图、上传本地文件，并内置轻量 **红框/画笔标注工具**，提交时自动作为附件上传到 Jira。
  - **页面与环境信息**：自动收集当前页标题、URL、User-Agent、视口与屏幕分辨率、抓取时间。
- **关联对应需求 Jira**：
  - 输入需求单号（如 `PROJ-101`）或关键词实时联想搜索 Jira 需求，也支持直接输入单号添加。
  - 自动记住最近关联的需求单，支持多选关联并自由选择 Jira 关联关系类型（如 `Relates`、`Blocks` 等）。

## 安装方法（免构建，直接加载）

1. 打开 Chrome 访问 `chrome://extensions/`（或 Edge 访问 `edge://extensions/`）。
2. 打开右上角的 **开发者模式（Developer mode）**。
3. 点击 **加载已解压的扩展程序（Load unpacked）**。
4. 选择目录：`C:\Users\30638\MyData\codeWorkspace\jira-bug-extension`。
5. 建议点击地址栏右侧的“拼图”图标，将 **Jira Bug 快捷提单助手** 固定（Pin）到工具栏。

## 首次使用配置

1. 点击工具栏的插件图标打开侧边栏，切换到 **Jira 设置** 标签页。
2. 填写 **Jira 站点地址**（例如 `https://jira.yourcompany.com` 或 `https://yourteam.atlassian.net`）。
3. 选择适合你环境的认证方式：
   - **复用浏览器登录态 (Cookie)**：推荐公司内网 / SSO Jira 使用，只需确保当前浏览器已登录 Jira。
   - **Personal Access Token (PAT)**：推荐 Jira Server / Data Center 8.14+，在 Jira 个人资料页生成令牌填入。
   - **Email + API Token / 账号密码**：推荐 Jira Cloud 使用（填写 Atlassian 邮箱和 API Token）。
4. 点击 **测试连接并加载项目**，验证通过后选择默认项目并点击 **保存设置** 即可开始提 Bug。

## 项目结构

```text
jira-bug-extension/
├── manifest.json                 # Manifest V3 配置
├── icons/                        # 16/32/48/128 PNG 图标
├── content/
│   ├── page-hook.js              # MAIN world 注入：拦截 Console / Error / Fetch / XHR
│   └── bridge.js                 # ISOLATED world 桥接：与侧边栏通信并采集环境信息
├── lib/
│   └── jira-api.js               # Jira Cloud & Server/DC REST API 客户端
├── background/
│   └── service-worker.js         # 后台服务：侧边栏行为、动态注入、截图与 Jira 请求调度
└── sidepanel/
    ├── sidepanel.html            # 侧边栏界面（提 Bug / 提交记录 / Jira 设置 / 标注弹窗）
    ├── sidepanel.css             # 界面样式
    └── sidepanel.js              # 表单交互、需求搜索、附件与红框标注逻辑
```
