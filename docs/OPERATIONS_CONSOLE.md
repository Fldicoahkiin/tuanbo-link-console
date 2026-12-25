# 团播联动台运营管理后台

2026-10-13。管理服务和静态页面已部署到现有腾讯云上海服务器，**公网 DNS、HTTPS 和访问边界检查通过，首个负责人已完成开通并成功登录**。管理地址为 `https://admin.tuanbo-link.jinhefilm.com`，DNS 指向腾讯云且关闭代理。本次没有真实收款、退款、发码，也没有 commit/push。最新部署证据见文末。

## 已实现范围

React 管理页面：工作台、订单、授权及绑定设备、交付异常、售后、问题反馈、财务记录、操作日志、人员管理、安全设置。电脑表格和手机卡片使用同一套经 Zod 校验的 DTO。权限由服务器检查，按钮显隐仅改善使用体验。

2026-10-21 起界面把「负责人」改称「管理员」，数据库角色值仍为 `owner`，未做数据迁移；下文带日期的历史记录保留原称呼。权限按用户批准的方案调整：

| 操作 | 管理员 | 运营 | 财务 | 只读 |
|---|---|---|---|---|
| 查看订单、授权、工单、交付异常 | 是 | 是 | 是 | 是 |
| 工作台金额（净收款、收款、退款、收款趋势）、财务记录、导出 | 是 | 否 | 是 | 否 |
| 创建线下订单 | 是 | 是 | 否 | 否 |
| 生成付款链接、关闭未付订单 | 是 | 是 | 是 | 否 |
| 主动查单 | 是 | 是 | 是 | 否 |
| 补交付、发／撤销领取凭据 | 是 | 是 | 否 | 否 |
| 查看完整激活码、撤销授权、换机 | 是 | 是 | 否 | 否 |
| 处理渠道退款（决定授权去留） | 是 | 是 | 否 | 否 |
| 确认线下收款（核款交付） | 是 | 否 | 是 | 否 |
| 支付宝原路退款、登记退款、开票 | 是 | 否 | 是 | 否 |
| 售后工单 | 是 | 是 | 是 | 否 |
| 问题反馈：查看（含联系方式）、下载诊断包、处理和结案 | 是 | 是 | 否 | 否 |
| 调整到期、签发特殊授权、人员管理、全局日志 | 是 | 否 | 否 | 否 |

「创建线下订单」与「确认线下收款」不落在同一个非管理员角色上，避免一人凭空给自己发码。问题反馈带客户联系方式和诊断包，只给管理员和运营，服务端同样按角色拒绝；下载诊断包记入操作日志（2026-10-25，见[问题反馈接口安装说明](SERVER_INSTALL_FEEDBACK_20261025.md)）。工作台金额由服务端按角色省略，运营和只读只收到订单状态类数字。

### 2026-10-23 操作逻辑改造

**2026-12-23 去掉验证码（用户原话“感觉后续没必要用这个验证码这个，太过于繁琐了”，范围选“全部去掉”）**：登录只要用户名和密码；查看完整激活码、签发、撤销、换机、退款、发布更新等操作不再验证身份，只看角色权限。验证器、恢复码、`/verify` 接口和 `sensitiveActions` 清单都已删除。代价是密码成了唯一一道关：拿到密码的人能直接登录并操作，所以密码要用够长、别处没用过的。已登录的浏览器被别人用到、或登录 Cookie 被拿走时，对方在会话失效前（空闲 7 天、最长 30 天）能做这个角色的全部操作，包括新增管理员、退款和发布更新；发现异常时由另一名管理员停用或重置该账号，会话立即失效。登录次数按来源限制，没有跨来源的账号总次数限制，换很多地址慢慢猜密码只靠密码强度挡住。不变的：密码至少 12 位、登录次数限制、角色权限、幂等和审计。数据库结构没有改：`console_users` 的 `totp`、`last_step`、`recovery` 和 `console_sessions` 的 `verified` 四列留着不读，原有账号的密码照旧可用；要退回需要验证码的旧版本时，原来绑过验证器的账号仍能登录，去掉之后新开通或重置过的账号要重新开通。

**2026-11-12 放宽（用户原话“每次登录的时间和写原因这些，可以不用太严格”）**：会话空闲 7 天失效（原 30 分钟），最长 30 天（原 8 小时），登录 Cookie 的 `Max-Age` 跟着会话最长时限为 2592000 秒（原 28800）；「原因」全部选填（原 14 种操作必填）。这几个时限只在 `console-contract.ts` 的 `consolePolicy` 定，服务端判断、Cookie 和页面提示都读它。不变的：角色权限不变；工单和问题反馈关闭时的处理结论仍必填；创建工单的「问题描述」仍必填；幂等（operationId）和审计照旧。没写原因时，服务层、更新发布器和支付宝收到固定说法（见 `console-service.ts` 的 `defaultReasons`），后台审计照实记空。

- **授权生命周期**：状态只在服务端一处计算（`console-service.ts` 的 `licenseRows`），互斥优先级为已撤销 > 已过期 > 即将到期（7 天内，不论是否绑定）> 生效中（已绑定）> 未激活。授权页顶部页签带各状态数量，默认打开「生效中」；新签发未绑定的授权在「未激活」。详情页的生命周期时间线以业务审计为事件来源，操作人从后台审计按同一对象、前后 5 秒匹配，无历史权限的角色看不到操作人；「已过期」节点按到期时间合成。
- **网址**：页面、详情、筛选和页码写在地址 `#/licenses?state=unbound` 中，刷新或分享后还原同一视图；切换页面和详情进入浏览器历史，筛选只替换当前地址。
- **操作原因**：所有写操作的原因都选填（2026-11-12 起，见上）。原因和付款方式是一个输入框，下面一排常用项，点一下就填上，也可以直接写别的（2026-11-12 界面重做前是下拉加「其他」）。原因为空时，向服务层、更新发布器和支付宝传固定说法，因为它们仍要求非空原因。
- **人员**：可用管理员少于 2 名时，人员页提示并提供「开通第二名管理员」，预选角色和原因。
- **签发与付款链接**：签发特殊授权或确认线下收款只签出一份时，结果直接显示激活码（60 秒后隐藏），关闭后打开这张授权的详情；签出多份的特殊授权打开订单。付款链接弹窗打开期间每 5 秒读一次本地订单状态（不调支付宝），到账后显示「已付款，已发码」。
- **时间与时间线**：「还有 N 天」按服务器时间计算，与状态色块同一个时钟；时间线里「已过期」节点标明按到期时间推算；无法解析的审计记录只在该节点标「记录无法解析」。

### 授权与财务规则

- 线上订单沿用原渠道验签和核款，不能改成人工付款；已收款但未交付列为异常，不要求客户重新购买。
- 线下订单填写实际金额和截止时间，由管理员或财务确认真实流水后发码。收款事实先保存；交付失败不会撤销已确认的收款记录。
- 内测、赠送仅管理员可发，数量 1–100，期限必填，一码一机。独立 `test/gift` 来源、订单金额零、没有付款流水或收款记录。许可证仍为兼容旧客户端的期限授权，不启用 `trial` 或客户端绕过开关。
- 续费列表展示原码和原订单延长的期限。没有直接改写付费期限、批量清除绑定或删除订单入口。
- 撤销阻止新的激活和启动验证，不会强停已经开始的演出。换机须先撤销并等待最后签发凭证到期及五分钟容差；新码生成后旧码永久失效，旧领取凭据撤销。
- “绑定”不是设备在线状态；没有在线心跳。历史没有记录的时间显示未采集。
- 开票为**人工记录**，不生成税务票据。2026-10-14 起支付宝订单可在订单详情“支付宝原路退款”，规则见 [商业接口：退款规则](COMMERCIAL_API.md#退款规则2026-10-14-确定)：全额原路退款自动撤销本订单授权，部分退款、续费订单退款及支付宝后台直接退款进入“交付异常”，由运营“处理渠道退款”撤销或保留授权。其他退款仍人工办理后登记，累计不能超过已确认收款；关闭工单必须填写授权处理结论。
- 发票进度采用追加处理记录；已开票必须有发票编号，不允许重复登记同一已开票编号。
- 财务 CSV 最多一万条，按筛选条件导出，不含客户名称、激活码和机器码；金额为整数分，有表格公式注入和长流水号保护。超过上限需缩小日期范围。

## 认证与接口

用户名和密码登录；密码至少 12 位，随机盐 scrypt。账号只能用管理员签发的一次性开通凭据设置密码，没有默认账号密码和公开注册。独立管理密钥（AES-256-GCM）用来加密保存操作结果。

Cookie 为 `__Host-tblink-console`，具有 `Secure/HttpOnly/SameSite=Strict/Path=/`；服务端会话空闲 7 天、最长 30 天失效（2026-11-12 起，Cookie `Max-Age=2592000`）。修改人员角色、禁用或重置认证会撤销该账号会话，最后一个已开通管理员不能被降级、禁用或在线重置。

每个操作由服务端按角色判断能不能做。登录和开通按来源限制尝试次数（15 分钟 30 次），同一来源对同一用户名 15 分钟最多 10 次；别人猜错不会锁住本人从其他地址登录。修改密码时猜当前密码，同一账号 15 分钟最多 10 次。写请求检查精确 Origin 和 CSRF，管理 API 还检查 Host。后台令牌不进入浏览器。

旧 `/admin/*` 仍仅供本机或运维隧道使用。管理域名仅公开以下 `/console-api/*`；购买站和原 API 站不代理它们。

| 方法 | 路径 | 用途 |
|---|---|---|
| POST | `/login`、`/enroll` | 登录、用一次性凭据设置密码 |
| GET | `/session` | 当前人员、角色、CSRF、服务器时间 |
| POST | `/logout` | 退出并撤销会话 |
| POST | `/password` | 用当前密码换新密码；这个账号在其他地方的登录全部失效，正在用的这次保留 |
| GET | `/overview` | 工作台与真实维护回执；缺回执明确显示未知 |
| GET | `/orders`、`/licenses`、`/exceptions`、`/tickets`、`/finance`、`/audit`、`/users` | 分页查询及角色限制 |
| GET | `/orders/:id`、`/licenses/:id`、`/tickets/:id` | 脱敏详情、关联记录；运营仅看自己成功处理对象的历史 |
| POST | `/commands` | `{operationId,input}`，input 为共享契约中的判别联合 |
| GET | `/operations/:id` | 当前人员查询自己原操作结果，不恢复敏感凭据 |
| GET | `/export` | 管理员／财务导出脱敏 CSV |

上述路径均以 `/console-api` 为前缀。共享契约位于 `apps/licensing-server/src/console-contract.ts`。列表最多每页 50 条；筛选参数 `q,state,channel,from,to,page`，订单日期按上海自然日包含起止日。

写操作以 UUID 作为幂等编号。同编号不同请求拒绝；重复提交不重新发码。同编号的完成结果恢复不会再次暴露完整凭据。浏览器遇到未知结果先查询原编号，不自动重试；因断电保留的 `pending` 操作需核对对象和审计，不能直接当作未执行。查单本身不扣款，已付款交付仍使用原服务的幂等规则。

操作日志包括人员、对象、原因、结果、请求编号。完整码默认不显示；受保护查看会审计。敏感结果只保存在加密幂等结果中，浏览器显示 60 秒后隐藏。日志不记录登录请求正文、密码、Cookie 或完整激活码。操作原因里的常见激活码、领取凭据和长十六进制秘密进行脱敏。

## 构建与隔离验收

在 Windows 原生 PowerShell 的仓库根目录运行：

```powershell
pnpm install --frozen-lockfile
pnpm --filter @tb/licensing-server typecheck
pnpm exec eslint apps/licensing-server scripts/verify-console.mjs
pnpm exec vitest run apps/licensing-server apps/desktop/src/main/link/license-service.test.ts apps/desktop/src/main/link/license-access.test.ts apps/desktop/src/main/link/purchase-service.test.ts
pnpm --filter @tb/licensing-server build
pnpm --filter @tb/licensing-server build:web
pnpm --filter @tb/licensing-server build:console
$env:TBLINK_TEST_BROWSER_CHANNEL = 'msedge'
node scripts/verify-console.mjs
python -m unittest discover -s apps/licensing-server/deploy -p test_console_deployment.py
```

CI 安装 Playwright Chromium 后运行同一个浏览器脚本，不设置浏览器渠道。脚本带着线上的 CSP 跑（见下一节）。脚本创建临时独立数据库、随机测试密钥，在浏览器测试上下文拦截管理站请求并转发本机服务；不连接生产管理站，不使用真实支付。截图输出到 `apps/licensing-server/dist/console-review/`，不进入版本控制。

产物：`dist/index.js`、`dist/console-bootstrap.js`、`dist/console/{index.html,console.js,console.css,manifest.json}`。源码测试夹具不作为生产入口。网站构建路径现使用 `fileURLToPath`，支持 Windows 中文目录。

## 界面和组件库（2026-11-12 重做）

用户 2026-11-12 要求（原话“组件库感觉也不是很好，你自己看着优化”“登录页面的好多页都可以优化一下”）。功能、接口、权限没变，变的是界面和代码的组织。自动化验证通过（下面的验收脚本和三种窗口大小的截图），**未在真实的 Windows 浏览器和手机上验证**。

**用什么**：React 19、Tailwind 4、[shadcn/ui](https://ui.shadcn.com) 的 Base UI 版（nova 风格，MIT）。只有浅色，一个强调色（蓝），和桌面端同一套“精修”规则（4px 网格、三级文字、不用渐变和光晕）。颜色、圆角、字体只在 `apps/licensing-server/console/styles.css` 定，页面里只用带语义的类（`bg-primary`、`text-muted-foreground`），不写死色值。

**线上不允许页面运行时插样式**（Nginx 的 CSP 是 `style-src 'self'`，见 `apps/licensing-server/deploy/console-site.conf`）。所以：

- Base UI 包在 `CSPProvider disableStyleElements` 里（`console/components/providers.tsx`），它要的两条滚动条规则写在 `styles.css`。
- 不引入会自己插 `<style>` 的库：sonner、input-otp、任何 CSS-in-JS、图表库。提示用 `console/components/toaster.tsx` 的 `notify`，收款趋势是手画的 SVG。
- `scripts/verify-console.mjs` 从 `console-site.conf` 读出这条 CSP，带着它跑；页面报一条 CSP 违规，验收就失败。
- 要放宽 CSP 就是改生产 Nginx，先按 AGENTS.md 第 8 节写安装说明、装到服务器，再推代码。

**代码在哪**（都在 `apps/licensing-server/console/` 下）：

| 文件 | 管什么 |
| --- | --- |
| `main.tsx` | 入口：查登录状态，显示登录页或后台 |
| `console-app.tsx` | 后台的状态和取数：当前视图、网址同步、读取、权限。页面组件只收属性，不自己取数 |
| `navigation.ts` | 导航、各列表的列和筛选、工作台待办这些配置 |
| `shell/` | 侧栏、顶栏、手机上的导航抽屉 |
| `pages/` | 工作台、列表、详情（`detail-actions.tsx` 定每个操作按钮什么时候出现、怎么分组）、软件更新、安全设置 |
| `forms.ts` | 26 种操作各自的表单字段，和表单用的纯函数（校验、北京时间换算、换算成要提交的对象），`forms.test.ts` 测 |
| `action-dialog.tsx`、`components/forms/` | 所有写操作共用的对话框：填表、提交、结果 |
| `auth-view.tsx`、`components/auth-parts.tsx` | 登录、用开通凭据设置密码 |
| `table.tsx` | 列表和详情的字段显示；窄屏（768px 以下）每条记录显示成一块 |
| `components/ui/` | shadcn/ui 的组件，生成的，不手改 |
| `components/` 其余 | 后台自己组合的共用件：提示、复制按钮、状态色块、卡片 |

**加一个组件**：仓库根目录运行 `node scripts/add-console-component.mjs <组件名>`（比如 `checkbox`）。它从 shadcn-ui/ui 仓库取 Base UI 版的源码，换成 nova 风格的类和 lucide 图标，写到 `components/ui/`。没有用 shadcn 自己的命令行，是因为它要 `@/` 别名和 `components.json`，而仓库的 lint 按根目录的 TypeScript 配置检查后台源码，别名解析不了；后台源码里 import 一律用相对路径。

**和网上常见的写法不一样的地方**（网上的例子多是 Radix 版）：

- 没有 `asChild`，用 `render`：`<DialogTrigger render={<Button variant="outline" />}>`。
- 链接做成按钮的样子：`<a className={cn(buttonVariants({ variant: 'outline' }), '别的类')}>`。要过一遍 `cn()`，否则边框出不来。
- 下拉要传 `items={[{ value, label }]}` 才显示文字而不是值；在对话框里给 `SelectContent` 加 `alignItemWithTrigger={false}`。
- 状态属性是 `data-open`、`data-checked` 这种。拿不准的 API 查 `apps/licensing-server/node_modules/@base-ui/react/docs/react/components/` 下的本地文档。
- 验收脚本里操作下拉要像人一样点开再点选项，不用 Playwright 的 `selectOption`（它测不出 2026-11-12 修的“选了又弹回”）。

**构建**：`build-console.mjs` 先用 esbuild 打 `console.js`，再用 Tailwind 把 `styles.css` 编成 `console.css`（Tailwind 只扫 `console/` 目录）。发布的仍是 `dist/console/` 下固定的四个文件。

**依赖**：`pnpm-workspace.yaml` 里有两条 override（`use-sync-external-store`、`jiti`）。它们让给后台加依赖时不顺带升级桌面端的间接依赖；以后动后台的依赖，看一眼 `pnpm-lock.yaml` 里桌面端有没有跟着变。

**这次改了的行为**：

- 提交按钮不再因为没填全而变灰：点了在缺的那一项下面写明缺什么。关闭工单、关闭反馈时的结论和已开票的发票编号，界面先提示，服务端照旧判断。
- 到期时间有「+7 天」「+30 天」「+1 年」，办理时间有「现在」。
- 详情页的操作按用途分组，仍然全部直接看得见；会让凭据失效或不可逆的是红色。
- 列表的状态、来源选了立刻生效；搜索和日期点「查询」。
- 读取时不再把页面往下顶：第一次读显示占位，重新读时内容变淡。
- 登录过期后任何请求都会回到登录页并说明原因。人员详情改完权限后显示的是新数据。
- 开通账号只要填开通凭据和新密码，完成后回到登录页，用户名已填好。

## 首次生产安装

以下为首次安装完整流程。2026-10-13 已完成服务、页面、公网入口及首个负责人开通；异地备份仍待完成，公网可访问不代表真实交易验收通过。

1. 通过已核实的 SSH 主机配置连接现有服务器，确认服务账号、当前版本、磁盘容量和备份。所有本机命令使用原生 Windows；服务器维护脚本在既有 Linux 服务主机运行，不使用 WSL 代替 Windows 验收。
2. 为管理域名配置正确的 DNS 和独立 TLS 证书。安装 `console-site.conf` 为 `/etc/nginx/sites-available/tblink-console.conf`，检查并启用。不要将 `/admin/*` 暴露到公网。保持官网/API/更新站配置独立。
3. 服务器内部生成独立 32 字节随机管理密钥，base64 保存至 `/etc/tblink-licensing/console-key.txt`，服务账号可读、权限 0600；不可复用后台 Bearer 令牌或下载密钥到本地。`service.env` 新增 `CONSOLE_ORIGIN=https://admin.tuanbo-link.jinhefilm.com` 与 `CONSOLE_KEY_FILE`。两个配置必须同时提供，否则管理功能保持关闭或配置错误时拒绝启动。
4. 完成 SQLite 一致性备份、既有密钥备份与隔离恢复核验，然后安装新服务。管理表采用版本化增量事务迁移，不改写旧订单、旧码、公钥和领取凭据。
5. 在服务器显式安装本次 `publish-console.py` 和更新后的 `receive-release.py`、`deploy-from-ci.py` 对应接收契约；更新受限部署政策中的 `nginxSha256` 和新增 `consoleNginxSha256`，两者分别绑定已核验的业务站和管理站配置。旧接收器会拒绝新增产物，不能直接以一次普通自动部署跳过此次运维升级。
6. CI 产物增加独立 `console/` 和引导程序。发布工具验证外层归档摘要与管理站内部文件清单，只切换 `/srv/tblink-console` 的受管版本符号链接，不覆盖购买站。安装引导程序到 `/opt/tblink-licensing/dist/console-bootstrap.js`。
7. 在服务器以服务账号运行引导程序，并提供环境变量 `LICENSE_DATABASE`、`CONSOLE_KEY_FILE`、`CONSOLE_BOOTSTRAP_USERNAME`、`CONSOLE_BOOTSTRAP_OUTPUT`。输出路径必须全新且位于受限目录；凭据不写 stdout、不作为命令行参数。首个管理员在网页“使用开通凭据设置账号”中设置密码。
8. 首个账号未完成开通且凭据过期时，可用同一个用户名和新的输出路径再次运行本地引导；旧邀请立即失效。已经开通的管理员不能通过该工具重置。建议立即开通第二名管理员，避免忘记密码后无法恢复。
9. 检查管理站 HTTPS、未认证 401、错误来源与 CSRF 403、旧 `/admin/*` 公网 404、四类角色权限、退出及会话撤销。再核对原官网目录、购买恢复、激活和更新源。

域名、身份、密钥、接收器政策、异地存储均属于实际部署输入，不能以示例值声称配置完成。

<a id="加密备份回滚与维护"></a>
## 加密备份、回滚与维护

新增 `backup-console.py` 使用 SQLite backup API 包含 WAL 中已提交内容；将数据库及服务密钥打包，用 **age 公钥加密** 后才写入持久备份和异地卷。解密私钥只保留在离线恢复端。生产主机需安装 age。

服务器 `/etc/tblink-backup/backup.json`（root 所有、0600，目录 `/etc/tblink-backup` root 0755）的配置格式。2026-10-23 起配置和本机加密副本（`/var/backups/tblink/console/`）都放在 root 所有的目录：服务账号拥有 `/etc/tblink-licensing` 和 `/var/lib/tblink-licensing`，放在那里就能换掉 age 收件人或把副本指向别处。脚本每次运行都核对这两条目录链，不符就拒绝。

```json
{
  "ageRecipient": "填入离线生成的真实 age 公钥",
  "offsiteMount": "/mnt/tblink-offsite",
  "offsiteDirectory": "/mnt/tblink-offsite/licensing"
}
```

异地卷必须已经显式挂载，且不是本地备份所在文件系统；应由运维确保该挂载实际位于异地，文件系统检查本身不能证明物理位置。本地与异地加密文件逐一校验摘要，成功后才按严格文件名规则清理超过 30 天的本项目备份。恢复任务状态数据库也随备份保存。任何加密、复制或校验失败均报错并记录失败状态，不自动重试、不谎报成功。

安装 backup service/timer 后先手动执行一次并核验，再启用每日北京时间 03:15 的定时任务。安装 health service/timer 后每五分钟采集既有交付恢复服务的实际运行结果。后台分别显示最近备份尝试、最近成功备份和恢复任务回执；尚未运行时显示未知。

离线恢复演练：在持有 age 解密身份的隔离主机运行 `verify-console-backup.py <加密归档> --identity <离线身份文件>`。脚本校验成员路径和摘要、SQLite 完整性及外键，输出对象计数；不会恢复覆盖生产。另须在隔离授权服务中验证旧码、续费和领取凭据，才能完成运维交接。

部署接收器在运行时升级前开启 `/srv/tblink-console-maintenance`，暂停已安装的后台备份／健康定时任务，并记录原先运行的 timer。全部产物核对成功后解除维护并恢复 timer；失败保留维护标记、日志和暂停清单，等待运维核实，不能自动恢复不一致的界面。

回滚按接收器留下的 runtime、website、console 回执恢复程序与静态版本，不覆盖数据库。首次发行后若已签发零金额特殊授权，不能回退到不认识特殊授权的旧服务；应使用支持此 schema 的版本或向前修复。禁止恢复旧数据库抹掉上线后的收款、发码和审计。

## 本次验收结果与待办

- 授权、支付、购买及客户端许可专项：147 项通过，包含管理服务和真实 HTTP 权限测试。
- 全仓 `pnpm typecheck`、授权服务及管理端定向 ESLint、服务／官网／管理端构建通过。
- 浏览器：隔离真实服务的开通／TOTP／登录、创建线下订单、核款发码、完整码查看、运营关闭工单、财务退款与开票登记、四类角色及 390px 手机无横向溢出通过；桌面和手机截图已人工检查。
- 新发布与备份工具：5 项测试通过，覆盖清单摘要、异常成员、SQLite WAL 备份恢复、保留策略及异地挂载检查。
- 台账导出套件在 Windows UTF-8 模式下存在 POSIX `0600` 权限断言失败；保留原断言，不改成 Windows 假通过。新增特殊授权不计历史收款缺口用例。依赖 `fcntl/systemd` 的 Linux 发布套件需在既有 Linux CI 执行。
- 原验收时尚未完成生产部署；2026-10-13 的实际部署和剩余事项以文末为准。age 加密归档的实际离线解密演练、真实异地备份、生产升级回退演练、真人付款→发码→Windows 激活→续费仍未完成。

自动开票、渠道与银行对账、微信生产开通、设备 TPM 证明、Windows 发行签名及多产品管理不在本期实现范围。

## 单码到期时间调整（2026-10-06）

管理员在「激活码与设备 → 查看详情 → 调整到期时间」中按北京时间设置单个码的截止时间，原因选填。支持延长和缩短；永久码设置日期后变为期限授权。已撤销的码不可修改，截止时间必须在未来；立即撤销请走撤销入口。

`set-expiry` 命令包含 `id`、`useUntil`（UTC ISO 日期）和 `reason`，沿用幂等操作编号。独立 `license_term_overrides` 表保存单码期限，不改原订单金额、更新权益及同订单其他码。后续付费续费从当前有效期限计算并更新单码期限。审计记录原期限、新期限和原因。

修改在后续服务端激活/验证时使用；不会使已签发的离线凭证立即失效，也不强制结束已运行会话。客户端运行期远程停用不在本次实现内。

验证：授权服务类型检查、17 项服务及管理操作测试、前端构建通过；浏览器已确认负责人详情页按钮和北京时间编辑表单。

## 2026-10-13 腾讯云生产部署

继续使用腾讯云上海 `123.206.229.200`，2 核 / 2GB。SSH 实测根分区余量约 35GB，登录时内存使用约 26%。授权 API 域名直接解析到该 IPv4，客户 HTTPS 请求由服务器 Nginx 接收；本次没有启用 Cloudflare HTTP 代理或迁移授权服务。

### 验证和安装结果

- Windows 本地授权服务类型检查、服务构建和管理端构建通过。授权、支付、机器码及桌面购买专项完整复跑 151 项通过；首次运行有一项续费拒绝测试收到连接异常，单文件及完整复跑均通过，尚未确认该偶发失败的根因。
- 隔离浏览器验收通过：账号开通、TOTP 登录、人工核款交付、受保护查看、售后、财务记录、四类角色与手机布局。使用测试数据库和密钥，没有生产交易。
- 部署包 `console-rollout-20261013.tar` SHA256：`aef0451499dd320ff55511d8ff5cce660ec3e2d9fe2acf57b4183724b7a5f407`。上传至服务器 `/home/ubuntu/tblink-console-rollout-20261013.tar` 并验证摘要，在同名目录解包。服务器隔离运行管理部署 5 项、运行时部署 17 项、受限接收器 8 项测试，全部通过。
- 授权 bundle 更新至源码 `fbf2c92f851db6239d6e037529248a5be0ac420a`，SHA256：`e9315732170b50927e71a5be5d17217f07041ceae3bbecbeddf5d577abbba6df`。服务和管理端输入无本轮源码修改；工作区其他桌面修改没有打入本次服务产物。
- 使用既有 `activate-release.py` 完成维护切换、SQLite 一致备份、独立副本恢复和旧表内容核对。回执确认既有数据与商品目录保留，原 Nginx 配置摘要保持不变。运行时备份：`/var/lib/tblink-licensing/backups/20261013T114206Z`；服务器受限配置备份：`/var/lib/tblink-licensing/backups/console-preflight-20261013T114205Z`。这些是同机备份，不代表异地灾备。
- 管理静态页面发布至 `/srv/tblink-console-releases/e860e0193c45449f97278c333a7c6096`，`/srv/tblink-console` 为受管符号链接；引导程序安装到 `/opt/tblink-licensing/dist/console-bootstrap.js`。管理发布归档 SHA256：`359c1ab61347f19215695b7e09e6f77f3fecc1a6739cb42868405a9536457837`。
- 服务器生成独立管理加密密钥，文件仅服务账号可读，未返回本机或日志。环境新增 `CONSOLE_ORIGIN` 和 `CONSOLE_KEY_FILE`，保留原支付、许可签名和数据密钥设置。管理启用备份与回执：`/var/lib/tblink-licensing/backups/console-enable-20261013T114504Z`。
- 回环访问 `/console-api/session` 并使用正确管理 Host，未登录返回 401。授权服务、Nginx、交付恢复 timer、金河分镜和无忧排班均为 active。
- 安装管理发布、备份、恢复核验和健康采集脚本。健康采集 service 手动执行成功，已启用每五分钟运行的 `tblink-console-health.timer`；备份 timer 尚未启用。
- Cloudflare 已保存 A 记录 `admin.tuanbo-link → 123.206.229.200`，仅 DNS、TTL 自动。管理请求直连腾讯云，不经 Cloudflare HTTP 代理；既有记录未修改。
- 管理域名独立证书签发成功，有效至 2027-01-11；`certbot renew --cert-name admin.tuanbo-link.jinhefilm.com --dry-run` 成功，`certbot.timer` active。已安装独立续期 Nginx 重载钩子并手动执行通过。
- 安装独立管理 Nginx 站点，SHA256 `3f7dab37c50f6b304532fc6ba5e1db2808c667f27e7067032906b97793088c38`。公网 HTML/JS/CSS 返回 200、未认证会话 401、错误 Origin POST 403；管理域名旧 `/admin/orders` 和静态清单 404，官网/API 域名的 `/console-api/session` 为 404。带真实登录会话的 CSRF 公网验收尚未执行。
- 发布工具与接收器已升级至本次部署源码，受限政策新增管理 Nginx 摘要且保留原业务站摘要。升级持有部署锁并备份旧工具及政策至 `/var/lib/tblink-licensing/backups/console-tools-20261013T121938Z`。补充官网发布和 CI 上传 11 项隔离测试通过，本轮服务器隔离部署测试合计 41 项；没有触发真实 CI 发布。
- 首个负责人 `flacier` 已由本人完成密码及验证器设置并成功登录。生产浏览器确认角色为负责人，既有未付款验证订单详情与激活码列表可正常加载，激活码列表为空。开通凭据不再用于用户名或日常登录；未在文档或日志记录 token、密码、验证器密钥或恢复码，恢复码由本人保管。
- 收尾公网核验：授权 `/health` 为 200，支付宝商品目录仍开放且保持月付 800 元、年付 8,000 元；Windows 更新清单仍为 0.4.29。授权服务、Nginx、健康采集及证书 timer 均 active。

### 仍需完成

1. 生产开通、登录和页面读取已验证；生产退出、会话撤销及带真实会话的 CSRF 拒绝尚未专项验收，相关流程的隔离测试已通过。
2. 接收器已更新，但尚未触发包含管理端的完整 CI 实际发布或生产回退演练。
3. age 已安装，临时数据真实加密恢复测试已通过（见文末）；仍没有已配置的异地挂载或离线恢复公钥，生产加密异地备份和实际恢复演练未完成。
4. 部署阶段未创建订单或授权；随后用户本人在后台创建了 10 枚一天期限的测试激活码，浏览器已确认列表出现。这只能证明手工测试发码可用，不能当成真实付款交付通过。真实付款、Windows 激活、跨机拒绝、续费、撤销及换机验收仍未完成。
5. 正式 Windows 下载仍为 0.4.29，本次仅部署授权服务和管理端文件，没有发布桌面安装包。

### 2026-10-13 恢复核验补充

离线核验工具已收紧跨平台归档路径检查，并对附带的恢复任务数据库执行 SQLite 完整性及外键检查。Windows 与生产服务器隔离测试各 4 项通过、1 项真实 age 用例跳过。核验工具更新于 `20261013T152641Z`，安装摘要为 `1abbfbe8d6b364cbc88c33394dfb22b459ca0a16fe67589be9fab0239e0fd4a4`；原工具备份于 `/var/lib/tblink-licensing/backups/restore-verifier-20261013T152641Z`，未改运行数据库或重启服务。

随后只读核对生产：订单 2、授权 10、支付回执 0、管理用户 1；age 未安装、备份配置不存在、备份 timer 未安装。此结果仍不能证明真实付款闭环或异地灾备完成。详细证据见 `artifacts/functional-acceptance-20261013`。

之后已从 Ubuntu 软件源安装 age 1.2.1-1build1，仅新增 age 包，未升级其他包或重启服务。Windows 官方 age 1.3.2 下载及摘要核验也已完成。两端恢复套件各 5 项全部通过，包括真实加密/解密、错误身份拒绝及损坏密文拒绝；服务器测试脚本与已安装核验工具摘要一致。测试仅涉及临时数据库及临时密钥，不是生产加密归档恢复。生产备份仍缺实际异地存储与离线恢复公钥；未配置备份任务、未生成生产恢复身份。证据为 `restore-age-windows.txt` 与 `restore-age-linux.txt`。
