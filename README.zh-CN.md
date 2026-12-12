<div align="center">

# OpenViking Hub

**让你的所有本地 AI 编程助手，共享同一套长期记忆。**

[![Release](https://img.shields.io/github/v/release/tianmazi/openviking-hub?style=flat-square)](https://github.com/tianmazi/openviking-hub/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/tianmazi/openviking-hub/release.yml?branch=main&style=flat-square&label=CI)](https://github.com/tianmazi/openviking-hub/actions)
[![Platforms](https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%28WSL%29%20%7C%20Linux-blue?style=flat-square)](https://github.com/tianmazi/openviking-hub/releases)
[![Stack](https://img.shields.io/badge/built%20with-Tauri%20v2%20%2B%20Rust-orange?style=flat-square)](https://github.com/tianmazi/openviking-hub)
[![License: MIT](https://img.shields.io/badge/license-MIT-green?style=flat-square)](LICENSE)

[English](README.md) | **简体中文**

[下载最新版本](https://github.com/tianmazi/openviking-hub/releases) · [完整使用手册](docs/USER_GUIDE.md) · [架构与设计文档](docs/DESIGN.md)

</div>

---

## 这个项目解决什么问题？

如果你日常会在 **Claude Code**、**Codex**、**pi** 和 **Antigravity（反重力 2.0）** 之间切换，每个 Agent 都有自己割裂的上下文，在一个工具里踩过的坑、定好的项目规范，换个工具又要从头讲一遍。

**OpenViking Hub** 通过 Rust 桥接程序 `ov-bridge` 把本地 Agent 接入同一个 [OpenViking](https://docs.openviking.ai/en/) 服务，让不同工作区共享项目经验，按任务接手进度。

```mermaid
flowchart LR
  subgraph Agents["本地 AI 编程助手"]
    CC["Claude Code<br/>MCP + Hooks"]
    CX["Codex<br/>Desktop App + CLI"]
    PI["pi<br/>MCP + 原生扩展"]
    AG["Antigravity 2.0<br/>Desktop + IDE + CLI"]
  end

  Bridge["ov-bridge<br/>纯 Rust 单文件桥接<br/>(stdio MCP + 生命周期 Hooks)"]
  Hub["OpenViking Hub<br/>桌面控制台<br/>(Tauri v2 + SQLite)"]
  Server["OpenViking Server<br/>记忆库 · 项目资源 · 快照 · Wiki"]

  Agents <--> Bridge
  Bridge <--> Server
  Bridge <--> Hub
  Hub <--> Server
```

---

## 支持的 Agent 与平台

| Agent | 支持形态 | 接入方式 | 修改前自动备份 & 一键回滚 |
| :--- | :--- | :--- | :---: |
| **Claude Code** | CLI / IDE | MCP + Hooks（`~/.claude.json`、`~/.claude/settings.json`） | ✅ |
| **Codex** | Desktop App + CLI | MCP + Hooks（`$CODEX_HOME/config.toml`，`toml_edit` 无损保留注释） | ✅ |
| **pi** | CLI | MCP + 原生扩展（`~/.pi/extensions/openviking-bridge/`） | ✅ |
| **Antigravity（反重力 2.0）** | Desktop App + IDE + CLI | 全局 MCP + Hooks（`~/.gemini/config/`） | ✅ |
| **Windows WSL** | 任意 WSL 发行版 | 跨 UNC 路径自动注入（强制 LF 换行） | ✅ |

所有配置文件修改均采用原子写入，并在改动前备份至 `~/.openviking/backups/`，可随时一键卸载恢复。

---

## 3 步快速上手

### 1. 下载安装
前往 [GitHub Releases](https://github.com/tianmazi/openviking-hub/releases) 下载对应平台安装包：
- **macOS**：Apple Silicon（`aarch64.dmg`）或 Intel（`x64.dmg`）
- **Windows**：`.msi` / `.exe` 安装包（内置 WSL 注入支持）
- **Linux**：`.AppImage` / `.deb`

### 2. 连接 OpenViking 服务
打开 **OpenViking Hub**，填入你的 OpenViking 服务地址和 API Key（支持多套工作/个人 Profile 隔离切换），点击 **测试连通**。

> **本机还没启动 OpenViking Server？** 用 `uv` 或 Docker 约 1 分钟即可拉起本地服务（详见 [OpenViking 官方快速开始](https://docs.openviking.ai/en/getting-started/02-quickstart)）：
> ```bash
> # 方式 A：uv（Python 3.13）
> uv tool install --python 3.13 openviking
> openviking-server init
> openviking-server
>
> # 方式 B：Docker（首次使用需执行 init 初始化配置；国内如拉取慢可替换为 openviking-cn-beijing.cr.volces.com/volcengine/openviking:latest）
> docker run -d --name openviking -p 127.0.0.1:1933:1933 -v "$HOME/.openviking:/app/.openviking" ghcr.io/volcengine/openviking:latest
> docker exec -it openviking openviking-server init
> ```
> 如果只想先体验界面，直接运行 `npm run dev` 即可进入零后端 Mock 预览模式。

### 3. 一键接入本地 Agent
进入 **连接** 页面，勾选本机已安装的 Agent（Claude Code、Codex、pi、Antigravity 或 WSL 发行版），点击 **一键接入**：
- 内置 `ov-bridge` 单文件二进制会自动释放至 `~/.openviking/bin/`，**无需宿主机安装 Node.js、`npx`、Python 或 Bash**。
- 在两端项目目录运行 `ov-bridge doctor`，核对服务地址、账号、用户、资源目录与 `project_peer`。未识别项目时，先在设置中添加目录映射，或配置 `RESOURCE_POLICY.md`。

> 捕获不会自动脱敏。旧版暂停捕获升级为只读，暂停写入和同步，查询仍会发到服务端。隐私模式暂停所有远端记忆请求。跳过的轮次只保留排除标识，恢复时不补传。

---

## 核心能力

### 1. 精准上下文组装与安全防注入
- **宁缺毋滥的召回门控**：内置最低相似度阈值（`min_recall_score`，默认 `0.60`）与单次最大条数上限（`max_recall_items`，默认 `3`），避免松散匹配干扰 Agent 注意力。
- 默认使用 L0 摘要，按相关度、条数和总预算选取。项目、机器和明确的环境冲突会被过滤。用 `read_uri` 按需读取 L1 或 L2。
- **IFC 只读数据边界**：所有召回记忆均包裹在 `<openviking_memory_reference readonly="true">` 中并转义闭合标签，防止恶意记忆文本劫持 Agent 指令。
- **规则文件写保护**：`CLAUDE.md`、`AGENTS.md`、`.cursorrules`、`.agents/rules/**` 默认只读保护，沉淀流程绝不覆盖。

### 2. 跨设备交接

在同一个项目中向支持 MCP 的 Agent 明确提出交接。以下是工具参数示例。每个任务号保留最新一份进度。

```json
{"name":"remember","arguments":{"task_id":"PR-42","content":"已修改回调处理","decision":"锁会过期，改用业务幂等键","remaining":"并发测试","next_step":"核对数据库迁移","source_ref":"PR-42","source_session":"session-A"}}
```

在另一端用 `recall` 和 `{"list_tasks":true}` 查看任务号，选定后传 `{"task_id":"PR-42"}`。交接会记录当前分支和提交，版本不一致时提示核对。代码文件仍需通过 Git 共享。

### 3. 诊断与纠错

- 在连接页查看同步队列、远端会话和提取任务。设置中的召回记录可核对命中与注入情况。缺少关联标识时无法确认来源。
- 在记忆页搜索、编辑、标记替代或删除。确认前查看差异，写入前核对远端原文并创建单条快照。每个连接可撤销最近一次修改或删除。若内容已变化，请重新读取。此功能依赖服务端快照支持。
- 升级后停用定时及按会话数整理、自动应用、冷热和大小归档。已提交对话不再新增校验副本。可在设置中清理旧副本，查看历史快照或手动整理收件箱。

---

## 开发者指南与测试

### 工程结构
```text
openviking-hub/
├── Cargo.toml                         # Rust 3-Crate Workspace 根配置
├── crates/
│   ├── ov-core/                       # REST 客户端、策略引擎、4 Agent + WSL 适配器、Dreaming + SQLite
│   └── ov-bridge/                     # 纯 Rust 单文件 Sidecar（mcp / hook / sync / doctor）与 E2E 测试
├── src-tauri/                         # Tauri v2 桌面端外壳（系统托盘、Sidecar 释放、调度器、IPC）
├── src/                               # React + TypeScript + Tailwind CSS 控制台与 Dreaming 审核台
├── docs/                              # USER_GUIDE.md 与 DESIGN.md
└── .github/workflows/release.yml      # macOS / Windows / Linux 四平台 CI 与自动发布流水线
```

### 本地构建与测试
```bash
# 运行 Rust 单元测试与全链路 E2E 测试（自动拉起 Mock OpenViking 与真实 ov-bridge）
cargo test -p ov-core -p ov-bridge

# 单独编译纯 Rust 桥接二进制
cargo build --release -p ov-bridge

# 前端开发预览（内置 Mock 数据）、类型检查/构建与前端 E2E
npm install
npm run dev
npm run build
npm run test:e2e

# 启动或打包 Tauri v2 桌面端
npm run tauri dev
npm run tauri build
```

推送版本标签（例如 `git tag v0.6.1 && git push origin v0.6.1`）会自动触发 GitHub Actions 构建四平台安装包并发布至 [GitHub Releases](https://github.com/tianmazi/openviking-hub/releases)。
