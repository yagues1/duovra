<p align="center">
  <img src="assets/brand/app-icon-1024.png" width="96" height="96" alt="Duovra logo">
</p>

<h1 align="center">Duovra</h1>

<p align="center">
  A lightweight native workbench for running Claude Code, OpenAI Codex and Google Antigravity side by side.
</p>

<p align="center">
  <a href="https://github.com/yagues1/duovra/releases/latest"><img src="https://img.shields.io/github/v/release/yagues1/duovra?label=release&amp;color=526829" alt="GitHub Release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-526829" alt="License: MIT"></a>
  <a href="#installation"><img src="https://img.shields.io/badge/platforms-Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-526829" alt="Platforms: Windows · macOS · Linux"></a>
  <a href="https://duovra.dev"><img src="https://img.shields.io/badge/website-duovra.dev-526829" alt="Website: duovra.dev"></a>
</p>

<p align="center">
  <strong>English</strong> · <a href="docs/README.es.md" lang="es">Español</a>
</p>

## Overview

Duovra is a native desktop app built with Tauri, Rust and React, so it starts fast and stays light. It drives the official agent CLIs you already have installed and signed in, with your existing subscriptions, and needs no Duovra account or cloud service. It gives you a focused place to work with several agents without turning into a full IDE.

<p align="center">
  <img src="docs/screenshots/1.0.10/duovra-hero.webp" width="1280" alt="Duovra main window with a conversation between Claude Code and Codex next to a Git diff.">
</p>

## Features

### Multi-Agent Execution

- Run Claude Code, OpenAI Codex and Google Antigravity (`agy`) in parallel, and switch agents within the same conversation.
- Approve commands, file changes and other permissions from one unified card, whatever the agent.
- Track context usage per conversation, with alerts at 80 % and 90 %.
- Ask the other agent to review a branch: Duovra prepares the review in your draft and never sends it on its own.

### Isolated Git Worktrees

- Give each branch its own worktree, with its own conversations, files, changes and previews.
- Copy `.env*` files, or the patterns listed in `.worktreeinclude`, when a worktree is created.
- Run setup and teardown commands per project.
- Each worktree gets its own Live Preview port, so several dev servers can run at once.
- Clean up worktrees whose branches were already merged, including squash merges and rebases.

### Workbench & Diff Review

- Review local changes, the full branch diff against its base or each commit on its own.
- Click a diff line, or Shift-click a range, to add a comment to the composer draft.
- Commit, push and open a pull request from the Changes view.

### Composer & Project Workflows

- Queue messages while an agent is working and edit them before they run.
- Long pastes (32 KiB or more) are attached as a `.txt` file instead of flooding the message.
- Per-project snippets with `{branch}`, `{file}`, `{selection}` and `{clipboard}` variables.

## Installation

Download Duovra from [duovra.dev](https://duovra.dev/en) or from the [latest GitHub release](https://github.com/yagues1/duovra/releases/latest):

| Platform | Package |
| --- | --- |
| Windows 11 x64 | `.exe` installer or portable `.zip` (requires [WebView2](https://developer.microsoft.com/en-us/microsoft-edge/webview2/)) |
| macOS | Universal `.dmg` (Apple Silicon and Intel) |
| Linux x64 | `.AppImage` or `.deb` |

Updates are signed and installed from the app. On Linux, automatic updates work with the AppImage; to update the `.deb`, install the new package. The Windows installer has no Authenticode signature and the macOS app has no Apple certificate, so SmartScreen or Gatekeeper may ask you to confirm on first launch.

### Supported CLIs

Duovra uses the official CLIs and their local sessions. Install at least one:

| Agent | Binary | Sign-in |
| --- | --- | --- |
| [Claude Code](https://code.claude.com/docs/en/setup) | `claude` | `claude auth login` |
| [OpenAI Codex](https://developers.openai.com/codex/cli) | `codex` | `codex login` |
| Google Antigravity | `agy` | Run `agy` once in a terminal and sign in with Google |

Open **Settings → Agents and models** to confirm that Duovra detects them. Model access and billing follow your provider account.

## Build from source

Requirements: Node.js 22 with npm, Git, stable Rust and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your system (on Windows, Microsoft C++ Build Tools and WebView2).

```sh
git clone https://github.com/yagues1/duovra.git
cd duovra
npm install
npm run tauri dev
npm run tauri build
```

The build signs the update packages. Without your own `TAURI_SIGNING_PRIVATE_KEY`, use `npm run tauri build -- --no-sign`. See [CONTRIBUTING.md](CONTRIBUTING.md) for checks and conventions.

## Tech stack and privacy

- **Desktop:** Tauri 2 and Rust.
- **Interface:** React and TypeScript.
- **Storage:** local SQLite in WAL mode. Projects, drafts and conversations stay on your computer.
- **Telemetry:** optional and off by default. Daily totals without identifiers are sent only if you accept them.

Agent CLIs handle their own sign-in and send prompts and context to their providers during a turn.

[Changelog](CHANGELOG.md) · [Privacy policy](https://duovra.dev/en/privacy) · [Security](SECURITY.md) · [MIT License](LICENSE)
