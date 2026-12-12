<h1 align="center">Duovra</h1>

<p align="center">
  <strong>Claude Code, OpenAI Codex and Google Antigravity in one native desktop workbench.</strong><br>
  Open a project and choose who handles each message in the same conversation.
</p>

<p align="center">
  <a href="https://github.com/yagues1/duovra/releases/latest"><strong>Download</strong></a> ·
  <a href="https://duovra.dev/en">Official website</a> ·
  <a href="docs/README.es.md" lang="es">Español</a>
</p>

<p align="center">
  <a href="https://github.com/yagues1/duovra/releases/latest"><img src="https://img.shields.io/github/v/release/yagues1/duovra?display_name=tag&amp;label=release&amp;color=526829" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/yagues1/duovra?color=526829" alt="MIT license"></a>
  <a href="#download-and-get-started"><img src="https://img.shields.io/badge/platform-Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-526829" alt="Windows, macOS and Linux"></a>
  <a href="https://github.com/yagues1/duovra/releases"><img src="https://img.shields.io/github/downloads/yagues1/duovra/total?label=downloads&amp;color=526829" alt="Total GitHub release asset downloads"></a>
</p>

<p align="center">
  <a href="docs/screenshots/1.0.10/conversation.webp"><img src="docs/screenshots/1.0.10/duovra-hero.webp" width="1280" height="700" alt="Open the full-size screenshot of Duovra, where Claude Code and Codex share a conversation beside a Git diff. Aura and Flujo frame the window."></a>
</p>

Duovra is a free, open-source desktop app (Tauri, Rust and React) for the official Claude Code, Codex and Antigravity CLIs. Choose the agent, model and reasoning effort in the composer. Duovra passes recent context when you switch agents and stores your projects, drafts and conversation history locally.

## What's in 1.0.30

- **Three agents, three systems.** Claude Code, OpenAI Codex and Google Antigravity (`agy`) in the same conversation, on Windows, macOS and Linux.
- **Worktrees ready on creation.** Copy `.env*` files or the patterns in `.worktreeinclude`, run setup and teardown scripts, give each worktree its own Live Preview port and clean up branches already merged with squash or rebase.
- **Full review in Workbench.** Branch and per-commit diffs, inline comments that go to your draft, commit, push and PR from Changes, and *Review with the other agent*, which prepares the review in the draft without sending anything.
- **Accurate context.** The context meter follows real compactions and alerts you at 80 % and 90 %.
- **Approvals for Google.** Operations blocked by Antigravity open the same permission card as the other agents.
- **Per-project snippets** with `{branch}`, `{file}`, `{selection}` and `{clipboard}` variables.

See the [changelog](CHANGELOG.md#1030) for details.

## Agents in one conversation

Switch agents mid-conversation. Follow streamed responses and tool activity, review approvals inline, stop a run or queue the next message.

<p><a href="docs/screenshots/1.0.10/conversation.webp"><img src="docs/screenshots/1.0.10/agents.webp" width="760" alt="Claude Code and Codex messages in a shared conversation, with a shared-context note between turns."></a></p>

## Worktrees, Live Preview and Workbench

Keep conversations, files, changes and previews tied to each worktree. Open a local dev server in Live Preview, browse files and review Git changes in Workbench.

<p><img src="docs/screenshots/1.0.10/live-preview.webp" width="760" alt="The Fieldnotes demo running in Duovra’s expanded Live Preview with browser and inspection controls."></p>

The images show Duovra 1.0.10 with a sample project and conversation.

## Download and get started

Get the package for your system from the [latest release](https://github.com/yagues1/duovra/releases/latest):

- **Windows 11 x64:** per-user installer or portable ZIP. Needs [WebView2 Evergreen](https://developer.microsoft.com/en-us/microsoft-edge/webview2/). SmartScreen may appear because the installer lacks an Authenticode signature.
- **macOS:** universal DMG (Apple Silicon and Intel). It has no Apple certificate: the first time, allow it in System Settings → Privacy & Security.
- **Linux x64:** AppImage (with automatic updates) or `.deb`.

Then install and sign in to at least one CLI: `claude auth login` for [Claude Code](https://code.claude.com/docs/en/setup), `codex login` for [Codex](https://developers.openai.com/codex/cli), or run `agy` once for Antigravity. Open **Settings → Agents and models** to confirm Duovra detects them, add a folder as a project and press `Ctrl+N` (`⌘N` on macOS). Model access and billing follow your provider account. [Distribution guide](docs/distribution.md)

## Privacy and permissions

Duovra keeps its workspace data locally in SQLite. Usage statistics are voluntary, daily totals without identifiers, and only sent if you accept them. The CLIs handle authentication and may send prompts, context, attachments or project information to their providers during a turn. [Privacy policy](https://duovra.dev/en/privacy) · [Telemetry specification](docs/telemetry-analytics.md) · [Report a security issue](SECURITY.md)

## Support Duovra

Duovra is free and open source. Everyone gets the same features. You can help by reporting an issue, starring the repository or contributing through the links below. Payments are handled by those platforms. [Official support page](https://duovra.dev/en#support)

<p>
  <a href="https://ko-fi.com/duovra"><img src="https://img.shields.io/badge/Ko--fi-Support%20Duovra-526829?logo=ko-fi&amp;logoColor=white" alt="Support Duovra on Ko-fi"></a>
  <a href="https://giveth.io/project/duovra"><img src="https://img.shields.io/badge/Giveth-Donate%20with%20crypto-526829" alt="Support Duovra on Giveth"></a>
</p>

## Build and contribute

Duovra uses Tauri 2, React, TypeScript, Rust and SQLite. [Build from source](CONTRIBUTING.md#set-up-the-environment) · [Architecture](docs/architecture.md) · [Agent integration](docs/agent-integration.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

## License

[MIT](LICENSE). Third-party components retain their own terms. See the [third-party notices](THIRD_PARTY_NOTICES.md).
