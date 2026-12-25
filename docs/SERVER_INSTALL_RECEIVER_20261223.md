# 服务器安装：部署接收器（2026-12-25 已安装）

只换一个文件：`/usr/local/libexec/tblink-receive-release.py`。装好以后，官网发布失败不会再让运营后台停用；服务更新失败并退回旧版本时，后台也会自己恢复。什么情况下后台仍会保持停用，见[自动部署说明第 7 步](AUTOMATED_DEPLOYMENT.md)。

| | SHA-256 |
| --- | --- |
| 安装前服务器上的 | `ee809753da945d596be70bf62be81e521a0f1a64aa6f958e8d524c6003740759` |
| 要装的 | `64b1303abc91caa474c727a00f6a61b3c4532d509e3cdda2e614a39dd241645d` |

## 影响

- 安装本身不重启任何服务，不改 Nginx、数据库、订单、授权和账号。
- 接收器按摘要核对部署工具：装好以后要马上推 master。这中间如果有别的提交触发部署，会在上传前被拒绝，不改动线上。
- 推送后 CI 照常部署一次，官网和授权接口有十几秒维护页，后台同时停用到服务和页面都换好。

## 步骤

1. 本机导出原始字节并核对摘要等于上表“要装的”：`git show <提交>:apps/licensing-server/deploy/receive-release.py`。
2. 服务器上只读检查：当前文件摘要等于上表“安装前服务器上的”，属主 root、权限 0644；`/srv/tblink-console-maintenance` 不存在；没有 `tblink-deploy-*` 任务在运行；`tblink-licensing` 和 `nginx` 正常。有一项不符就停下。再把新文件当模块只读加载，不落盘：`console_state()` 的每个摘要应等于 `/var/lib/tblink-deploy/last-success.json` 里 `files` 的同名项，`service_healthy()` 应为 `True`。
3. 备份：在部署锁 `/var/lib/tblink-deploy/deployment.lock` 下，把当前文件复制到新建的 `/var/backups/tblink/receiver-<时间>/`（root 所有、0700），再核对副本摘要。
4. 安装：把新文件写到同目录的临时名，设为 root:root 0644，核对摘要，`python3 -I` 编译检查通过后原子改名。
5. 推 master，等 Verify Licensing Server 通过。

## 验证

- 装好后文件摘要等于上表“要装的”。
- 部署后 `/var/lib/tblink-deploy/last-success.json` 是新提交，维护标记不存在，`tblink-console-health.timer` 在运行。
- 未登录访问 `/console-api/session` 返回 401，后台首页、官网首页和下载页返回 200。

## 回退

在部署锁下把备份的文件按同样方式装回，并在 master 上撤销对应提交；只退服务器上的文件会让之后的部署因摘要不一致被拒绝。

## 安装结果

2026-12-25 安装，用户在对话里回复「安装并推送」。

- 安装的字节来自提交 `70e40b51`，摘要等于上表“要装的”，root:root 0644。
- 旧文件备份在 `/var/backups/tblink/receiver-20261225T082422Z/`，副本摘要等于上表“安装前服务器上的”。
- 安装前的只读检查全部符合：`console_state()` 5 项与 `last-success.json` 一致，`service_healthy()` 为 `True`。
- 推送 `450d31ee` 后，Verify Licensing Server（run 51754830958）通过并完成部署；`last-success.json` 是这个提交，维护标记不存在，`tblink-licensing`、`nginx` 和 `tblink-console-health.timer` 都在运行。
- 后台首页、官网首页、下载页和授权服务 `/health` 返回 200，未登录访问 `/console-api/session` 返回 401；线上 `console.js` 与同一提交的本地构建摘要一致。
- 官网发布失败、服务更新失败这两种情况只有自动化测试覆盖，没有在线上演练。
