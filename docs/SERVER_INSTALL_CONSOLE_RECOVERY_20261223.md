# 2026-12-23 官网部署中断后的运营后台恢复

本次仅处理提交 `14edd483` 对应的部署任务。官网构建清单多出 7 个 PNG 文件，生产发布器在本机复现了清单校验失败。线上失败阶段和实际服务版本仍须通过服务器回执确认。已调整构建产物，沿用现有 WebP 路径。无需更改部署工具、Nginx、商品目录、数据库或密钥。

## 只读核实

在已配置管理连接的机器上使用 `ssh -F ~/.config/tblink-remote/ssh_config tblink-server`。以已获授权的管理员身份检查本次失败任务。不要向聊天、仓库或公共日志复制凭据、客户资料或原始运维日志。

1. 从失败部署的 CI 日志取得 32 位任务编号。核对 `/var/lib/tblink-deploy/jobs/<任务编号>/request.json` 的完整提交号、运行编号和尝试次数。查看 `journalctl -u tblink-deploy-<任务编号>`、`failure.json`、`runtime-result.json`、`paused-console-timers.json`、`/var/lib/tblink-deploy/last-success.json`。若失败阶段与预期不同，停止并按实际原因处理。
2. 确认没有更新的部署在运行，维护文件 `/srv/tblink-console-maintenance` 的内容与任务提交完全相同。核对 `nginx -t`、`nginx` 和 `tblink-licensing` 运行状态、本机 8787 端口的 `/health`、`/v1/catalog` 和当前数据库健康回执。
3. 核对服务包摘要、`/opt/tblink-licensing/RELEASE` 和运行时回执。按上次成功的文件摘要核对官网和运营后台静态目录。确认运行时与仍在线的后台界面兼容，检查数据库迁移、销售目录和密钥保护校验结果。无法确认兼容时保持维护状态，先按运行时回执恢复兼容版本。

## 备份与操作

仅在用户确认且核实通过后操作。在部署锁 `/var/lib/tblink-deploy/deployment.lock` 下复核任务状态。将任务回执、原维护标记、当前版本、站点链接目标和定时器状态备份到服务器上权限 0700 的独立恢复目录，保持原有运行时备份。只恢复该任务记录为原先启用的 `tblink-console-backup.timer` 和 `tblink-console-health.timer`，确认状态正常。将匹配的维护标记移入备份，释放部署锁。不覆盖任何数据库，不改订单、授权或账号。

## 验证与回退

确认未登录的 `/console-api/session` 返回预期未登录响应而非 503，首页、下载页和商品目录正常，授权服务健康，原先启用的定时器均正常。若异常，在确认没有其他部署后恢复本次维护标记，将定时器还原为操作前状态，保留日志和备份。依据接收器和运行时回执核对程序与静态版本，不用旧数据库回滚。确认健康后再部署修正清单的版本并复核线上回执。

## 安装结果

2026-12-23 18:26（北京时间）由用户确认后完成。本机代理接管了 Tailscale 网段，`tblink-server` 连不上，改走 Hatoba 里保存的同一台服务器的公网地址，主机指纹与 `~/.config/tblink-remote/known_hosts` 一致。

- 失败任务 `a912f139d47844108ca89b3c21c6e7ac`（提交 `14edd483`）：服务程序已更新，`publish-website.py` 报 `Website manifest file list differs from allowlist` 后停止，维护标记没有撤掉。之后的 `cabeea0d` 和 `c2a7716f` 两次部署都因为 `Console maintenance is already active` 被拒绝，没有改动线上文件。
- 在部署锁内核对：服务程序、官网和后台的全部文件摘要与上次成功的 `6ad74e8e` 一致；Nginx 配置和 `service.env` 未变；回执里数据库备份恢复和旧表核对均通过；没有部署在运行。
- 备份在 `/var/backups/tblink/console-recovery-20261223T102614Z`（0700），含任务回执、维护标记、当前版本、站点链接目标和定时器状态。
- 启动了任务记录里原先启用的 `tblink-console-health.timer`（`tblink-console-backup.timer` 原先就没启用），维护标记移进备份目录。数据库、订单、授权和账号没有改动。
- 核对：未登录的 `/console-api/session` 返回 401，后台首页、官网首页和下载页返回 200，授权服务 `/health` 正常。
