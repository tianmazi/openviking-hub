# OpenViking Hub 使用指南

本指南面向终端用户，介绍如何安装 **OpenViking Hub（OpenViking Desktop）**、连接远端 OpenViking 服务、一键接入本地编程 Agent（含 Desktop App 与 CLI）、交接项目任务和纠正记忆。

---

## 1. 安装与首次启动

前往仓库 [Releases](https://github.com/tianmazi/openviking-hub/releases) 页面下载对应平台的安装包：

- **macOS（Apple Silicon / M 系列）**：下载 `*_aarch64.dmg`
- **macOS（Intel）**：下载 `*_x64.dmg`
- **Windows x64**：下载 `*_x64-setup.exe`（NSIS 安装器）或 `*_x64_en-US.msi`
- **Linux x64**：Ubuntu / Debian 下载 `*_amd64.deb`，Fedora / RHEL 下载 `*.rpm`，通用发行版下载 `*_amd64.AppImage`

> **首次启动说明**：
> - **macOS**：由于尚未做 Apple Developer 公证，首次双击若提示“无法验证开发者”，请在「系统设置 → 隐私与安全性」中点击“仍要打开”，或在终端执行 `xattr -cr "/Applications/OpenViking Desktop.app"`。
> - **Linux（NVIDIA + Wayland）**：如果遇到窗口白屏，可附带 `--disable-gpu` 参数启动。
> - **本地文件初始化**：首次启动后，应用会在 `~/.openviking/`（Windows 为 `%USERPROFILE%\.openviking\`）下自动初始化：
>   - `ovcli.conf`：当前生效的远端连接凭据（Unix 权限 `0600`）
>   - `profiles.json`：多套远端实例 Profile
>   - `policy.toml`：内置记忆治理策略配置
>   - `desktop.db`：本地 SQLite（召回事件流、Dreaming 队列与免归档列表）
>   - `bin/ov-bridge`（Windows 为 `ov-bridge.exe`）：自动释放的零依赖纯 Rust 桥接二进制

---

## 2. 连接远端 OpenViking 服务

1. 在左侧栏 **「远端实例 Profile」** 右侧点击设置图标，打开实例管理弹窗。
2. 填写以下信息：
   - **Profile ID / 显示名称**：如 `prod-vps` / `自建远端 OpenViking`
   - **Server URL**：你的 OpenViking 服务地址（如 `http://127.0.0.1:1933` 或托管服务域名）
   - **User API Key**：**请务必使用 User Key，不要使用 Root Key**（Root Key 无法直接读写普通用户记忆空间）。
   - **Account / User**（可选）：仅在服务端为 `trusted` 模式时需要填写。
3. 点击 **「测试连通性」** 确认返回绿色延迟后，点击 **「保存并切换」**。
4. 顶部状态灯显示绿色延迟（如 `18ms`）即表示连接就绪；所有本地 Agent 通过 `ov-bridge` 自动共享这一份凭据，无需逐个配置密钥。

---

## 3. 一键接入本地 Agent

切换到左侧 **「连接」** 页面，应用会自动扫描本机已安装的编程 Agent（同时识别 Desktop App 与 CLI）：

| Agent | 接入方式 | 接入后注意事项 |
| :--- | :--- | :--- |
| **Claude Code** | 自动注入 `~/.claude.json`（MCP）与 `~/.claude/settings.json`（Hooks） | 启动注入自动限制在 9500 bytes 内，重启 Claude Code 会话即生效 |
| **Codex（Desktop App + CLI）** | 使用 `toml_edit` 无损合并全局 `$CODEX_HOME/config.toml`（默认 `~/.codex/config.toml`） | 桌面端与 CLI 共用全局配置；接入后请重启 Codex Desktop 并新建线程生效，CLI 首次启动选择 `Trust all and continue` |
| **pi** | 安装原生扩展至 `~/.pi/extensions/openviking-bridge/` | 自动拉取并注册 `openviking_*` 原生工具 |
| **Antigravity（反重力 2.0 Desktop / IDE / CLI）** | 同步注入全局 `~/.gemini/config/mcp_config.json` 与 `~/.gemini/config/hooks.json` | 接入后请在桌面端 **Customizations → Installed → MCP Servers** 点击 **Refresh** 或重启应用生效 |

### 备份回滚与原生记忆冷启动导入
- **安全回滚**：修改任何配置文件前，原文件会自动备份至 `~/.openviking/backups/<agent_id>/`。点击卡片上的 **「卸载并回滚」** 可一键清除 OpenViking 注入项。
- **冷启动导入**：如果检测到本地已有 `CLAUDE.md`、`AGENTS.md`、`MEMORY.md` 或 `GEMINI.md`，卡片下方会直接列出文件名，点击 **「导入远端」** 即可一键同步到 `viking://~/resources/inbox/` 等待归类。
- **Windows WSL 支持**：Windows 端会自动扫描已安装的 WSL 发行版，点击 **「一键注入 WSL」** 即可向 `\\wsl$\<Distro>\home\<user>\` 写入 LF 换行的 MCP 配置。

---

## 4. 搜索与纠正记忆

1. 打开「记忆」，选择用户记忆或项目范围，输入关键词搜索，查看条目的来源和原文。
2. 编辑后点击「预览修改」。已有新条目时可粘贴其 URI，点击「标记为已替代」。删除也需预览确认。
3. 提交时先核对远端原文并创建快照。如果其他人已修改该条目，请先复制需要保留的草稿，再重新读取。
4. 「撤销上次修改」只恢复当前连接最近一次修改或删除的条目。服务端需要支持快照与指定范围恢复。新建文件、目录浏览以及 L0 / L1 / L2 切换在「设置 → URI 目录」。

## 5. 项目映射与隐私

项目识别依次采用项目根目录的 `RESOURCE_POLICY.md`、设置中的工作目录映射、Git 远端地址。都未匹配时暂停自动项目注入，收件箱仍可接收未分类记录。两台设备可以将不同本地路径指向相同的项目目录，例如在仓库根目录写入以下内容。

```markdown
---
resource_uri: viking://resources/projects/my-service/
---
```

默认按相关度、总预算和条数上限返回 L0 摘要。可在设置调整各 Agent 的层级与预算。默认排除不匹配的项目、设备与明确冲突的环境，过滤显式过期和已替代条目。

| 模式 | 捕获、写入及同步 | 远端查询 |
| --- | --- | --- |
| 正常 | 按配置执行 | 开启 |
| 只读 | 暂停 | 开启，查询会发往服务端 |
| 隐私 | 暂停 | 暂停 |

旧配置 `capture_enabled=false` 对应只读。处理敏感内容前请在侧栏或托盘开启隐私模式。捕获不会自动脱敏。退出后跳过已标记的轮次。

## 6. 在另一台设备接手

让支持 MCP 的 Agent 用 `remember` 保存当前任务号、进度、决定及理由、缺口、下一步和来源。[参数示例](../README.zh-CN.md#2-跨设备交接)中使用 PR-42。另一端用 `recall` 传入 `{"list_tasks":true}` 列出任务，再传 `{"task_id":"PR-42"}` 读取指定进度。遇到版本不一致提示时先检查提交差异。未提交的代码仍在原设备。

## 7. 同步诊断与手动整理

- 在两个工作目录分别运行 `~/.openviking/bin/ov-bridge doctor`，比对服务地址、账号、用户、资源目录和项目标识。只查看本地状态可用 `status`。
- 在「连接」查看待发送、待核对和已提交批次，核对本地会话、远端会话与提取任务。使用「立即同步 / 核对」刷新提取结果。没有关联标识的旧记录无法追溯。
- 「设置 → 召回记录」显示候选条目、跳过原因和是否注入。注入仅说明上下文已提供给 Agent。
- 升级后停用定时和会话数触发、自动应用、冷热与大小归档。提交成功后不再额外复制正文。旧副本可在设置中手动清理，历史建议与快照在「手动整理与历史快照」查看。

## 8. 常见问题排查

- **Agent 启动后看不到 `openviking` 工具**：
  1. 确认 `~/.openviking/bin/ov-bridge`（Windows 为 `ov-bridge.exe`）存在且有可执行权限。
  2. 确认已在桌面端保存过有效的远端 Profile（`~/.openviking/ovcli.conf` 非空）。
  3. Antigravity 用户请在桌面端 **Customizations → Installed → MCP Servers** 手动点击 **Refresh**；Codex Desktop 用户请重启应用并新建线程；Claude Code / CLI 用户请重开终端会话。
- 手动整理时出现远端变更提示，请先核对最新原文，再决定是否应用建议。
- 通过 `⌘K` 或 `Ctrl+K` 切换主页面和隐私模式。
