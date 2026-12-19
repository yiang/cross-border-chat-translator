# 跨境聊天翻译助手 (Cross-Border Chat Translator)

> **一款专为跨境电商、外贸业务员与海外私域运营打造的开源桌面端多开翻译工具（v0.8.9）。**  
> 集 **WhatsApp 原生级双向实时翻译 + 多平台多账号隔离（WhatsApp / TikTok / Facebook）+ 本地加密客户 CRM + 多模型测速对比** 于一体——告别高昂月费，自带 API Key 直连模型，所有客户资料与聊天译文 100% 本机加密，绝不上传云端。

---

## 目录

- [一、为什么做这个项目？（直击核心痛点）](#一为什么做这个项目直击核心痛点)
- [二、界面演示与核心功能图解](#二界面演示与核心功能图解)
- [三、手把手部署与上手教程（三种部署方式）](#三手把手部署与上手教程三种部署方式)
- [四、功能特性全览（v0.8.9）](#四功能特性全览v089)
- [五、使用规则、隐私安全与合规规范](#五使用规则隐私安全与合规规范)
- [六、目录结构说明](#六目录结构说明)
- [七、常见问题排查（FAQ）](#七常见问题排查faq)
- [八、交流群、版本记录与开源协议](#八交流群版本记录与开源协议)

---

## 一、为什么做这个项目？（直击核心痛点）

如果你每天在电脑上对接海外客户（东南亚印尼 / 马来 / 越南 / 泰国，或欧美、中东、拉美市场），大概率被以下问题折磨过：

| 常见痛点 | 传统做法的尴尬 | 本项目的解决方案 |
| :--- | :--- | :--- |
| **商业翻译软件太贵** | 按账号数收月费 + 字符包层层加价，个人和小团队成本高 | **完全开源免费 + 自带模型 Key 直连（BYOK）**，支持 OpenAI / DeepSeek / 兼容中转 / 本地模型，按实际 API 消耗付费，零中间商差价 |
| **切屏复制粘贴慢、容易发错中文** | 切去网页翻译再贴回来，忙起来手抖把中文直接发给海外客户 | **原生“所打即所译”**：中文打完按回车自动译成外语发出，**粘贴图片“添加配文”也自动翻译**，支持**防误发中文保护**与**发送前预览确认** |
| **熟客/同事混在一起难管理** | 开全局翻译后，跟中国老板或华人代理聊天也瞎翻译 | **单联系人独立规则**：支持给单个联系人单独设语言，或一键「仅此联系人收发原文」，互不干扰 |
| **多平台多号切来切去容易漏消息** | 开一堆浏览器窗口，既容易串号、又分不清哪个号来消息 | **单窗口最多托管 30 个独立账号**（WhatsApp / TikTok / Facebook），独立缓存分区、关闭留登录态、分平台提示音 |
| **客户一多记不清聊了几天、答应过什么** | 商业 CRM 贵且复杂，还担心把客户资料传到别人云服务器 | **轻量本地加密 CRM**：头像旁直接显示**绿色「已聊第 N 天」+ 客户称呼**，支持客户标签/备注，聊天消息一键**加入带时间线备忘录** |
| **翻译变慢分不清是网络还是模型问题** | 体感卡顿只能盲猜，反复翻历史消息还重复烧 API 费 | **全链路耗时拆解 + 双模型盲测速度对比**；**历史译文全量本机加密缓存，重启零重复扣费** |

---

## 二、界面演示与核心功能图解

> 以下演示图均使用虚拟跨境业务数据生成，100% 还原真实软件界面与交互细节。

### 1. 主界面全景（多账号顶栏 + 原生双语气泡 + 绿色聊天天数）

![主界面全景演示](docs/images/01-main-overview.png)

- **顶部多账号标签栏**：一个窗口同时挂多个 WhatsApp / TikTok / Facebook 账号，一键切换互不串号。
- **头像旁绿色天数与称呼**：自动显示「已聊 N 天」与自定义备注称呼，随时掌握客户跟进进度。
- **双语对照与自动翻译输入框**：上方保留平台原文、下方呈现中文对照；输入框为空时提示当前发送语种，打中文按回车自动译成目标语言发出。

---

### 2. 精细化翻译控制（单联系人独立规则 vs 账号默认规则）

| 当前联系人独立规则 | 账号默认全局规则 |
| :---: | :---: |
| <img src="docs/images/02-contact-settings.png" alt="当前联系人独立翻译设置" width="380" /> | <img src="docs/images/03-account-default.png" alt="账号默认全局翻译设置" width="380" /> |
| 可为特定联系人单独指定语种、线路或提示词，支持一键「仅此联系人收发原文」 | 首次配置切至「账号默认」开启收发翻译，账号下所有普通客户自动生效 |

---

### 3. 模型连接诊断与双模型盲测对比 & 本地加密客户档案

| 模型诊断与双模型测速对比 | 本地加密客户备注与聊天日期 |
| :---: | :---: |
| <img src="docs/images/04-model-compare.png" alt="模型连接与测速对比" width="380" /> | <img src="docs/images/06-customer-notes.png" alt="本地加密客户备注面板" width="380" /> |
| 查看发送全链路耗时、本机缓存命中数，并一键盲测对比两条线路的响应速度与译文质量 | 记录客户称呼、采购偏好、标签与建档/首聊日期，支持消息一键加入时间线备忘录 |

---

### 4. 多平台多账号管理弹窗

<p align="center">
  <img src="docs/images/05-account-manager.png" alt="多平台账号管理弹窗" width="560" />
</p>

- 支持 **WhatsApp、TikTok、Facebook** 最多 **30 个**独立账号入口；关闭标签页后保留完整登录资料，再次点「打开」秒恢复，误移除亦可一键找回。

---

## 三、手把手部署与上手教程（三种部署方式）

### 路线 A：纯新手「免安装直接用」（推荐，3 分钟跑通）

> 无需安装 Node.js 或任何编程环境，适合所有跨境电商 / 外贸从业者。

1. **下载便携版**：打开本仓库右侧的 **[Releases](https://github.com/hongsheng319/cross-border-chat-translator/releases)** 页面，下载最新的 `CrossBorderTranslator-Windows-x64-v0.8.9.zip`。
2. **解压并运行**：解压到一个固定目录（如 `D:\Tools\CrossBorderTranslator`），双击 **`跨境聊天翻译.exe`** 启动软件（可右键发送到桌面创建快捷方式）。
3. **第 1 步 — 配置翻译模型（只需配一次）**：
   - 点击右侧工具栏 **「◇ 模型连接」**；
   - 填写你的模型 **API 地址**（例如 DeepSeek 填 `https://api.deepseek.com/v1`，OpenAI 填 `https://api.openai.com/v1`，也支持任意 OpenAI 兼容中转或本机 Ollama）、**模型名称**（如 `deepseek-chat` / `gpt-4o-mini`）和 **API Key**；
   - 点 **「保存连接」** → 点 **「测试连接」**，看到成功提示即表示线路已打通。
4. **第 2 步 — 登录聊天账号**：
   - 在主窗口扫码登录 WhatsApp（如需添加多个 WhatsApp、TikTok 或 Facebook 账号，点击顶部 **`＋`** 号即可）。
5. **第 3 步 — 开启双向自动翻译**：
   - 点击右侧 **「译 翻译设置」** → 切到 **「账号默认」**；
   - 打开 **「接收翻译」**（如：自动检测 → 简体中文）和 **「发送翻译」**（如：自动检测 → 印度尼西亚语 / 英语）；
   - 建议展开「更多翻译设置」，勾选 **「发送外语时防止误发中文」**，然后点击 **「保存其他设置」**，立刻开始丝滑双语聊天！

---

### 路线 B：开发者「从源码本地启动」（适合学习与二次开发）

> 环境要求：Windows 10 / 11 + Node.js 20+

```bash
# 1. 克隆本仓库
git clone https://github.com/hongsheng319/cross-border-chat-translator.git
cd cross-border-chat-translator

# 2. 安装 Electron 桌面运行时依赖
npm install

# 3. 启动桌面应用
npm start
```

> 📘 更详尽的按钮说明、图片配文翻译操作、客户备忘录用法与排错步骤，请阅读：[详细操作手册与使用规范 (docs/USAGE_AND_RULES.md)](docs/USAGE_AND_RULES.md)

---

### 路线 C：Docker 部署（浏览器访问 8081 端口）

> 环境要求：Docker Engine 24+ / Docker Desktop（含 Docker Compose v2）。容器内通过 Xvfb + noVNC 运行原 Electron 界面，**8081 是远程桌面网页入口**，不是普通 REST 接口。

**1. 使用 Docker Compose 启动（推荐）**

```bash
# 建议先设置远程桌面密码再启动
VNC_PASSWORD='change88' docker compose up -d --build
```

启动完成后，在浏览器打开：

```text
http://localhost:8081/vnc.html?autoconnect=true&resize=scale&reconnect=true
```

首次启动需在远程桌面中扫码登录 WhatsApp。登录资料、账号列表、模型配置和聊天缓存保存在命名卷 `translator_data`（容器内 `/data`）中，重建容器不会丢失。

常用命令：

```bash
docker compose logs -f       # 查看日志
docker compose restart       # 重启
docker compose down          # 停止并移除容器（保留数据卷）
docker compose up -d --build # 更新代码后重新构建
```

**2. 不使用 Compose 直接运行**

```bash
docker build -t cross-border-chat-translator:latest .

docker run -d \
  --name cross-border-chat-translator \
  --restart unless-stopped \
  -p 8081:8081 \
  -e VNC_PASSWORD='change88' \
  -v translator_data:/data \
  --shm-size=1g \
  --add-host=host.docker.internal:host-gateway \
  cross-border-chat-translator:latest
```

**3. 可选配置**

| 变量 / 构建参数 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `VNC_PASSWORD` | 空 | noVNC 远程桌面密码；不设置时无密码，仅建议本机使用。传统 VNC 认证通常只使用前 8 个字符，公网访问请另加反向代理认证 |
| `SCREEN_WIDTH` / `SCREEN_HEIGHT` | `1600` / `1000` | 容器内虚拟桌面分辨率 |
| `PROXY_SERVER` | 空 | 让 WhatsApp / TikTok / Facebook 的 Chromium 流量走代理，如 `http://host.docker.internal:7890` 或 `socks5://host.docker.internal:1080` |
| `PROXY_BYPASS_LIST` | 空 | 代理绕过列表，如 `localhost,127.0.0.1` |
| `ELECTRON_MIRROR` | GitHub 官方地址 | Docker 构建参数；国内网络可指定 `https://npmmirror.com/mirrors/electron/` |

国内网络使用镜像源构建示例：

```bash
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ docker compose build
```

**4. GitHub Actions 自动构建并推送 GHCR 与腾讯云 TCR**

推送到 `main`、提交 Pull Request 或手动运行 `Docker Build and Push` 工作流时，GitHub Actions 会自动构建镜像；非 Pull Request 构建会推送到 GitHub Container Registry（GHCR），并同步一份到腾讯云容器镜像服务（TCR）：

```text
ghcr.io/yiang/cross-border-chat-translator:latest
ghcr.io/yiang/cross-border-chat-translator:sha-<commit>
<TCR_REGISTRY>/<TCR_NAMESPACE>/cross-border-chat-translator:latest
<TCR_REGISTRY>/<TCR_NAMESPACE>/cross-border-chat-translator:sha-<commit>
```

腾讯云 TCR 推送依赖以下 GitHub Actions Secrets（Settings → Secrets and variables → Actions）：

| Secret | 说明 |
| --- | --- |
| `TCR_REGISTRY` | TCR 访问域名，个人版为 `ccr.ccs.tencentyun.com`，企业版为 `<实例名>.tencentcloudcr.com` |
| `TCR_NAMESPACE` | TCR 命名空间 |
| `TCR_USERNAME` | TCR 登录用户名 |
| `TCR_PASSWORD` | TCR 登录密码（个人版为仓库访问凭证） |

同步到 TCR 的镜像为单平台（`linux/amd64`）Docker Schema 2 镜像，不含 OCI attestation，兼容 TCR 个人版仓库。

推送链路：GitHub Actions 先在 runner 上从 GHCR 拉取刚构建的 `linux/amd64` 镜像，压缩后分块通过 SSH 并行传到腾讯云服务器（`docker save | gzip` → 分块 `ssh cat` → `docker load`），再由服务器上的 Docker 登录 TCR 并推送 `sha-<commit>`、`main`、`latest` 三个标签。这样可以避免 GitHub runner 直连 TCR 过慢、以及国内服务器直连 `ghcr.io` 不稳定的问题。

中转服务器还需要以下 Secrets：

| Secret | 说明 |
| --- | --- |
| `SERVER_IP` | 腾讯云服务器公网 IP |
| `SERVER_USER` | SSH 登录用户名，需要能执行 `docker`（腾讯云 Lighthouse 通常为 `root`） |
| `SSH_PRIVATE_KEY` | 与服务器 `~/.ssh/authorized_keys` 配对的 SSH 私钥（OpenSSH/PEM 格式） |

> 如果 TCR 步骤报 `Permission denied (publickey)`，说明 `SERVER_USER` / `SSH_PRIVATE_KEY` 与服务器不匹配；报 `docker: command not found` 或权限不足，说明该 SSH 用户无法操作 Docker。

服务器可直接拉取：

```bash
docker pull ghcr.io/yiang/cross-border-chat-translator:latest
docker pull <TCR_REGISTRY>/<TCR_NAMESPACE>/cross-border-chat-translator:latest
```

> 如果希望公开匿名拉取，请在 GitHub 仓库的 Packages 页面将对应 GHCR 镜像改为 Public；腾讯云 TCR 请在控制台将命名空间/仓库设为公开或配置访问凭证。

> **代理说明**：容器里的 `127.0.0.1` 指容器自身，代理若运行在宿主机请使用 `host.docker.internal`（Compose 已配置）或宿主机局域网 IP；宿主机代理需允许容器访问（例如开启 Allow LAN、监听 `0.0.0.0` 并放行防火墙）。`PROXY_SERVER` 只作用于 Chromium 社交页面；模型 API 请求由 Node `fetch` 发出，不会自动跟随该参数。
>
> **安全说明**：8081 端口等同于远程桌面入口，请勿在无密码、无防火墙或无 HTTPS 鉴权的情况下直接暴露到公网。容器没有桌面钥匙串，Electron 会使用 `basic_text` 后端保存本地数据；请妥善保护 `/data` 数据卷和宿主机，并建议将 noVNC 放在带 HTTPS 与登录认证的反向代理之后。

---

## 四、功能特性全览（v0.8.9）

- **20 种跨境常用语言互译**：简/繁体中文、英语、印尼语、马来语、越南语、泰语、西语、葡语、法语、德语、意语、俄语、阿语、日语、韩语、印地语、土耳其语、荷兰语、波兰语。
- **WhatsApp 深度适配（兼容 2026 新版 Web DOM）**：
  - 文本双向实时对照翻译；
  - **单图 / 多图粘贴「添加配文」自动翻译**（原生 Lexical 编辑器写入、空配文零调用直通、防重复提交）；
  - 兼容左侧无编号虚拟滚动列表重排，不清空已译气泡、不中断在途发送。
- **本机加密历史译文缓存**：已翻译消息持久化保存在本机加密存档中；重启或向上翻历史记录秒出译文，相同目标语种下切换模型亦可继续复用，**大幅节省 API 费用**。
- **轻量化本地 CRM & 快捷话术**：客户称呼同步顶部、绿色聊天天数徽章、客户标签/电话/生日/备注、单条聊天消息一键加入时间线备忘录、常用中文快捷话术一键填入输入框。
- **多模型线路与诊断中心**：最多保存 12 条额外模型线路、单次发送三段耗时监控、缓存命中率诊断、双模型中/外文同题速度盲测对比。
- **多账号会话保护与分平台提醒**：独立 `persist:` 会话分区、多账号错峰启动、定时及退出前快速刷盘保护、WhatsApp / TikTok / Facebook 独立提示音试听与音量调节。

---

## 五、使用规则、隐私安全与合规规范

请每位新手在使用与二次开发前务必了解以下规范（详见 [docs/USAGE_AND_RULES.md](docs/USAGE_AND_RULES.md)）：

1. **100% 本地加密存储，绝不上云**：
   - API Key、模型线路、历史译文缓存、客户档案与备忘录均通过 Electron `safeStorage`（Windows DPAPI）加密存储在你本机的应用数据目录（`%APPDATA%`）中，**软件作者及任何第三方均无法访问**。
   - **安全红线**：切勿将包含真实 API Key 或客户信息的截图、配置文件、本地用户数据目录分享或上传到公开网络。
2. **模型费用透明可控**：
   - 软件完全免费开源，翻译请求直接从你电脑发往你自己配置的模型服务商（支持 HTTPS 远程接口或 `localhost` 本地模型），不经过任何中转服务器。
3. **合规使用边界**：
   - 本项目定位为**个人桌面端跨语言沟通与效率辅助工具**，不包含任何自动群发、批量加人、营销外挂或绕过平台风控的代码。
   - 使用者须严格遵守 WhatsApp、TikTok、Facebook 及所选 AI 模型服务商的服务条款与当地法律法规，因违规使用造成的账号风险或法律责任由使用者自行承担。
4. **提示词安全防注入**：
   - 内置翻译系统提示词已做防 Prompt Injection 隔离设计，明确约束模型仅翻译原文内容，不编造价格、承诺或额外说明，保留商品名、SKU 编号、金额、货币符号与链接。

---

## 六、目录结构说明

```text
cross-border-chat-translator/
├── desktop/
│   ├── multi-main.cjs             # Electron 主进程：多账号窗口管理、错峰启动、IPC 路由、退出刷盘
│   ├── shell.html / shell.css / shell.js  # 桌面端外壳 UI（顶栏、右侧工具栏、全功能抽屉与弹窗）
│   ├── chat-preload.cjs           # 注入 WhatsApp Web 的预加载脚本（整合 DOM / 翻译 UI / 编辑器桥接）
│   ├── whatsapp-dom.cjs           # WhatsApp Web 2026 DOM 适配、会话锚点与冲突防线
│   ├── translation-ui.js          # 气泡双语渲染、输入框语言提示、图片配文提示与上下文自愈
│   ├── editor-bridge.cjs          # Lexical 编辑器原生文本/图片配文写入与防重提控制
│   ├── chat-store.cjs             # 本地加密历史译文缓存、客户档案、备忘录与联系人独立规则存储
│   ├── model-client.cjs / model-routes.cjs  # 多模型线路加密管理、直连请求与双模型测速对比
│   ├── accounts.cjs / session-keeper.cjs    # 多平台账号分区管理与定时/退出会话保护
│   ├── customer-dates.cjs         # 北京时间自然日聊天天数计算
│   ├── notification-manager.cjs / message-sounds.js / message-watch*.js  # 分平台新消息监听与提示音
│   └── social-preload.cjs / shell-preload.cjs  # 社交平台与外壳安全预加载桥接
├── shared/
│   └── core.js                    # 20 种语种定义、HTTPS 端点校验与防注入翻译系统提示词
├── docs/
│   ├── USAGE_AND_RULES.md         # 详细新手操作指南、使用规则与二次开发规范
│   └── images/                    # 脱敏高清界面演示截图（01 ~ 06）
├── Dockerfile                     # Docker 镜像构建文件（Xvfb + noVNC + Electron）
├── docker-compose.yml             # 8081 端口与 /data 持久化卷编排
├── docker/
│   └── entrypoint.sh              # 容器启动脚本：虚拟桌面、VNC、noVNC 与 Electron
├── CHANGELOG.md                   # 脱敏版核心版本迭代记录（v0.2 → v0.8.9）
├── package.json                   # Electron 项目清单
├── .github/
│   └── workflows/docker.yml       # GitHub Actions：自动构建并推送 GHCR 与腾讯云 TCR
├── .dockerignore                  # Docker 构建上下文排除清单
├── .gitignore                     # Git 忽略规则
└── LICENSE                        # MIT 开源许可证
```

---

## 七、常见问题排查（FAQ）

<details>
<summary><b>1. 首次打开 WhatsApp 停在“端到端加密”加载界面很久怎么办？</b></summary>

- 首次无缓存冷加载 WhatsApp Web 官方前端资源包（体积较大），根据网络代理环境通常需要 **30～50 秒**，属于正常现象，请耐心等待不要反复强关软件。
- 首次加载完成后本地会保留磁盘缓存与 Service Worker，二次打开通常 **5～15 秒**即可进入界面。若超过 60 秒无变化，可检查代理网络后点击右侧 **「↻ 刷新页面」**（带缓存刷新，不丢登录数据）。

</details>

<details>
<summary><b>2. 换了一个更快的 AI 模型，以前的聊天译文会重新扣费吗？</b></summary>

- **不会！** 只要阅读目标语言（如简体中文）不变，历史消息会直接从本机加密存档秒读回显，零重复 API 请求。可在「模型连接 → 翻译诊断」中实时查看「本机命中」次数。

</details>

<details>
<summary><b>3. 为什么发送中文时，偶尔会提示“请先确认联系人”或保留草稿？</b></summary>

- 这是软件的**防发错语种安全护栏**：当检测到会话身份存在冲突或刚刚切窗上下文尚未同步时，软件宁可保留草稿也不会盲目发错语言；按提示确认一次后即可顺畅发送并长期记住关联。

</details>

<details>
<summary><b>4. 关掉软件或关闭某个账号标签后，需要重新扫码吗？</b></summary>

- **不需要。** 每个账号拥有独立持久化目录，内置「会话保护」会在定时和退出软件前自动刷盘保存登录状态（除非平台官方风控主动要求重新验证）。

</details>

---

## 八、交流群、版本记录与开源协议

- **💬 官方交流群（linseng海外资讯交流群）**：👉 [https://t.me/PeiqiShopChat](https://t.me/PeiqiShopChat)  
  主题涵盖 AI 资讯、Web3 加密货币、VPS、海外手机号、海外银行账户与工具实操交流，部署或使用遇到问题欢迎进群讨论！
- **完整版本演进亮点**：[CHANGELOG.md](CHANGELOG.md)
- **开源协议**：本项目基于 [MIT License](LICENSE) 开源，欢迎学习、自用与提交 PR。如果帮你省下了昂贵的商业翻译软件月费，欢迎点个 **Star ⭐** 支持！
