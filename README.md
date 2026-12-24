<p align="center">
  <img src="assets/brand/app-icon-1024.png" width="96" height="96" alt="Duovra logo">
</p>

<h1 align="center">Duovra</h1>

<p align="center">
  A lightweight native desktop app for running Claude Code, OpenAI Codex and Google Antigravity side by side.
</p>

<p align="center">
  <a href="https://github.com/yagues1/duovra/releases/latest"><img src="https://img.shields.io/github/v/release/yagues1/duovra?label=release&amp;color=526829" alt="GitHub Release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-526829" alt="License: MIT"></a>
  <a href="#installation"><img src="https://img.shields.io/badge/platforms-Windows%20%C2%B7%20Linux-526829" alt="Platforms: Windows · Linux"></a>
  <a href="https://duovra.dev"><img src="https://img.shields.io/badge/website-duovra.dev-526829" alt="Website: duovra.dev"></a>
</p>

<p align="center">
  <strong>English</strong> · <a href="docs/README.es.md" lang="es">Español</a>
</p>

## Overview

Duovra is a native desktop app for Windows and Linux built with Tauri, Rust and React, so it starts fast and stays light. It drives the official agent CLIs you already have installed and signed in, with your existing subscriptions, and needs no Duovra account or cloud service. It gives you a focused place to work with several agents without turning into a full IDE.

<p align="center">
  <img src="docs/screenshots/1.0.38/chat-en.webp" width="1280" alt="Duovra chat with a Claude Code reply, its steps folded into capsules and the composer below. Sample data.">
</p>

## Features

### Multi-Agent Execution

- Run Claude Code, OpenAI Codex and Google Antigravity (`agy`) in parallel, and switch agents within the same conversation.
- Approve commands, file changes and other permissions from one unified card, whatever the agent.
- Track context usage per conversation, with alerts at 80 % and 90 %.
- Ask the other agent to review a branch: Duovra prepares the review in your draft and never sends it on its own.

### Focused Chat

- Read replies in a single column. Commands, edits and reasoning fold into one capsule per block, with each diff and output inside its step.
- Errors and rejected steps stay inside the capsule; only a pending approval opens on its own.
- Open files mentioned in the chat with your system's default app, and view attached images in a viewer with zoom.

### Bots, Rooms & Office

- Create bots with their own instructions, memory, folder and routines, and bring them together in rooms with a leader.
- See the whole team in the Office, a 2.5D floor plan that grows with it: desks, a room per team, a game room and a café.
- Open a chat, stop a task or answer a permission request directly from a bot in the Office.

<p align="center">
  <img src="docs/screenshots/1.0.38/office-en.webp" width="1280" alt="Duovra Office with bots at their desks, in team rooms, in the game room and in the café. Sample data.">
</p>

### Isolated Git Worktrees

- Give each branch its own worktree, with its own conversations, files and changes.
- Copy `.env*` files, or the patterns listed in `.worktreeinclude`, when a worktree is created.
- Run setup and teardown commands per project.
- Each worktree gets its own dev server port, passed to its setup and teardown commands.
- Clean up worktrees whose branches were already merged, including squash merges and rebases.

### Composer & Project Workflows

- Queue messages while an agent is working and edit them before they run.
- Long pastes (32 KiB or more) are attached as a `.txt` file instead of flooding the message.
- Per-project snippets with `{branch}`, `{file}`, `{selection}` and `{clipboard}` variables.

### Settings & Statistics

- Find any setting with `Ctrl+F` and jump straight to its row.
- Follow tokens, cache and estimated cost by provider, model and project.

## Installation

Download Duovra from [duovra.dev](https://duovra.dev/en) or from the [latest GitHub release](https://github.com/yagues1/duovra/releases/latest):

| Platform | Package |
| --- | --- |
| Windows 11 x64 | `.exe` installer or portable `.zip` (requires [WebView2](https://developer.microsoft.com/en-us/microsoft-edge/webview2/)) |
| Linux x64 | `.AppImage` or `.deb` |

Updates are signed and installed from the app. On Linux, automatic updates work with the AppImage; to update the `.deb`, install the new package. The Windows installer has no Authenticode signature, so SmartScreen may ask you to confirm on first launch.

Duovra supports Windows and Linux only. Version 1.0.37 was the last one published for macOS and gets no further updates.

### Supported CLIs

Duovra uses the official CLIs and their local sessions. Install at least one:

| Agent | Binary | Sign-in |
| --- | --- | --- |
| [Claude Code](https://code.claude.com/docs/en/setup) | `claude` | `claude auth login` |
| [OpenAI Codex](https://developers.openai.com/codex/cli) | `codex` | `codex login` |
| Google Antigravity | `agy` | Run `agy` once in a terminal and sign in with Google |

Open **Settings → Providers** to confirm that Duovra detects them. Model access and billing follow your provider account.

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
