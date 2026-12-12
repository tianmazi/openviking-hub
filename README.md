<div align="center">

# OpenViking Hub

**One shared long-term memory for all your local AI coding agents.**

[![Release](https://img.shields.io/github/v/release/tianmazi/openviking-hub?style=flat-square)](https://github.com/tianmazi/openviking-hub/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/tianmazi/openviking-hub/release.yml?branch=main&style=flat-square&label=CI)](https://github.com/tianmazi/openviking-hub/actions)
[![Platforms](https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%28WSL%29%20%7C%20Linux-blue?style=flat-square)](https://github.com/tianmazi/openviking-hub/releases)
[![Stack](https://img.shields.io/badge/built%20with-Tauri%20v2%20%2B%20Rust-orange?style=flat-square)](https://github.com/tianmazi/openviking-hub)
[![License: MIT](https://img.shields.io/badge/license-MIT-green?style=flat-square)](LICENSE)

**English** | [简体中文](README.zh-CN.md)

[Download Latest Release](https://github.com/tianmazi/openviking-hub/releases) · [User Guide](docs/USER_GUIDE.md) · [Architecture & Design](docs/DESIGN.md)

</div>

---

## What It Does

**OpenViking Hub** connects coding agents to one [OpenViking](https://docs.openviking.ai/en/) server through a Rust bridge (`ov-bridge`). Share project knowledge across workspaces and resume a specific task on another device.

```mermaid
flowchart LR
  subgraph Agents["Local AI Coding Agents"]
    CC["Claude Code<br/>MCP + Hooks"]
    CX["Codex<br/>Desktop App + CLI"]
    PI["pi<br/>MCP + Extension"]
    AG["Antigravity 2.0<br/>Desktop + IDE + CLI"]
  end

  Bridge["ov-bridge<br/>Single Rust Binary<br/>(stdio MCP + Lifecycle Hooks)"]
  Hub["OpenViking Hub<br/>Desktop Console<br/>(Tauri v2 + SQLite)"]
  Server["OpenViking Server<br/>Memories · Resources · Snapshots · Wiki"]

  Agents <--> Bridge
  Bridge <--> Server
  Bridge <--> Hub
  Hub <--> Server
```

---

## Supported Agents

| Agent | Surfaces Supported | Integration Mode | Auto-Backup & One-Click Rollback |
| :--- | :--- | :--- | :---: |
| **Claude Code** | CLI & IDE | MCP + Lifecycle Hooks (`~/.claude.json`, `~/.claude/settings.json`) | ✅ |
| **Codex** | Desktop App + CLI | MCP + Hooks (`$CODEX_HOME/config.toml`, comment-preserving `toml_edit`) | ✅ |
| **pi** | CLI | MCP + Native Extension (`~/.pi/extensions/openviking-bridge/`) | ✅ |
| **Antigravity (反重力 2.0)** | Desktop App + IDE + CLI | Global MCP + Hooks (`~/.gemini/config/`) | ✅ |
| **Windows WSL** | Any WSL distro | Cross-UNC injection with forced LF line endings | ✅ |

All config edits write atomically and save timestamped backups to `~/.openviking/backups/` before touching any file.

---

## Quick Start (3 Steps)

### 1. Install OpenViking Hub
Download the installer for your OS from [GitHub Releases](https://github.com/tianmazi/openviking-hub/releases):
- **macOS**: Apple Silicon (`aarch64.dmg`) or Intel (`x64.dmg`)
- **Windows**: `.msi` / `.exe` installer (includes WSL bridge support)
- **Linux**: `.AppImage` / `.deb`

### 2. Connect Your OpenViking Server
Open **OpenViking Hub**, enter your OpenViking server URL and API Key (multi-profile supported), and click **Test Connection**.

> **Don't have a local OpenViking Server running yet?** Spin one up in ~1 minute with either `uv` or Docker (see [OpenViking Quickstart](https://docs.openviking.ai/en/getting-started/02-quickstart)):
> ```bash
> # Option A: uv (Python 3.13)
> uv tool install --python 3.13 openviking
> openviking-server init
> openviking-server
>
> # Option B: Docker (run init once on a fresh ~/.openviking directory)
> docker run -d --name openviking -p 127.0.0.1:1933:1933 -v "$HOME/.openviking:/app/.openviking" ghcr.io/volcengine/openviking:latest
> docker exec -it openviking openviking-server init
> ```
> Want to explore the UI first without a server? Run `npm run dev` for the built-in mock preview.

### 3. One-Click Connect Your Agents
Go to the **Connections** tab, pick your installed agents (Claude Code, Codex, pi, Antigravity, or WSL distros), and click **Connect**.
- `ov-bridge` is automatically extracted to `~/.openviking/bin/` — **no Node.js, `npx`, Python, or Bash required**.
- Run `ov-bridge doctor` in each checkout. Compare server, account, user, resource URI and `project_peer`. Map unidentified workspaces in Settings or via `RESOURCE_POLICY.md` before automatic project recall.

> Capture does not scrub secrets. Legacy paused capture maps to read-only mode. Queries still reach the server while writes and sync pause. Privacy mode blocks remote memory requests. Skipped turns keep exclusion markers to prevent later backfill.

---

## Key Capabilities

### 1. Precision Context Assembly & Prompt-Injection Defense
- **Less-is-more recall gating**: Configurable minimum similarity threshold (`min_recall_score`, default `0.60`) and strict per-turn item cap (`max_recall_items`, default `3`) prevent noisy matches from diluting agent attention.
- Scope filters exclude mismatched projects, machines and explicitly conflicting environments. L0 summaries share a total token and item budget. Use `read_uri` for L1 or L2 details.
- **IFC read-only boundary**: Every recalled block is wrapped in `<openviking_memory_reference readonly="true">` with closing-tag escaping so untrusted memory text cannot hijack system instructions.
- **Protected rule files**: `CLAUDE.md`, `AGENTS.md`, `.cursorrules`, and `.agents/rules/**` are read-only by default and never overwritten by memory consolidation.

### 2. Task handoffs across devices

Ask an MCP-connected agent to save an explicit handoff. Each project keeps one current summary per task ID.

```json
{"name":"remember","arguments":{"task_id":"PR-42","content":"Callback updated","decision":"Use an idempotency key because locks expire","remaining":"Concurrency test","next_step":"Check migration","source_ref":"PR-42","source_session":"session-A"}}
```

Call `recall` with `{"list_tasks":true}`, then pass `{"task_id":"PR-42"}` in the other checkout. Handoffs record branch and commit and warn about revision drift. Share code separately through Git.

### 3. Diagnostics and corrections

- Check delivery, remote sessions and extraction tasks under Connections. Inspect matches and injection under Settings. Missing identifiers mean the source cannot be traced.
- Search, edit, supersede or delete a memory. Review the diff and confirm. The desktop checks remote content and snapshots the entry before changing it. Undo is scoped to the last correction or deletion per profile and requires server snapshot support.
- Upgrades disable schedules, session triggers, automatic application and hot, cold or size-based archival. Successful commits no longer duplicate transcripts. Settings includes optional cleanup of legacy copies, snapshot history and manual inbox sorting.

---

## Development & Testing

### Repository Layout
```text
openviking-hub/
├── Cargo.toml                         # 3-crate Rust workspace
├── crates/
│   ├── ov-core/                       # OpenViking client, policy engine, 4 Agent + WSL adapters, Dreaming + SQLite
│   └── ov-bridge/                     # Zero-dependency Rust sidecar (mcp / hook / sync / doctor) + E2E tests
├── src-tauri/                         # Tauri v2 desktop shell (tray, sidecar installer, scheduler, IPC)
├── src/                               # React + TypeScript + Tailwind CSS console & Dreaming workbench
├── docs/                              # USER_GUIDE.md & DESIGN.md
└── .github/workflows/release.yml      # 4-platform CI & release pipeline
```

### Build & Run Tests
```bash
# Rust unit + end-to-end tests (spawns mock OpenViking server + real ov-bridge)
cargo test -p ov-core -p ov-bridge

# Build standalone ov-bridge binary
cargo build --release -p ov-bridge

# Frontend dev preview (with mock data), typecheck/build, and E2E smoke test
npm install
npm run dev
npm run build
npm run test:e2e

# Run or bundle the Tauri v2 desktop app
npm run tauri dev
npm run tauri build
```

Pushing a version tag (e.g. `git tag v0.6.1 && git push origin v0.6.1`) automatically builds and publishes installers for macOS (Apple Silicon & Intel), Windows, and Linux to [GitHub Releases](https://github.com/tianmazi/openviking-hub/releases).
