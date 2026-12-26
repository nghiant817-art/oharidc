# oharidc

Custom desktop tool built with **Tauri v2 + Rust + Vue 3 + TypeScript + Tailwind CSS v4** for managing and running Discord Quest dummy game processes.

## Requirements

- Node.js & pnpm
- Rust toolchain (`x86_64-pc-windows-msvc`)
- Visual Studio Build Tools (C++ workload) & Windows SDK
- Microsoft Edge WebView2 Runtime

## Development & Build

```bash
# 1. Install frontend dependencies
pnpm install

# 2. Build and copy the Windows dummy runner executable
pnpm run build:runner:win
pnpm run copy:runner:win

# 3. Run in development mode
pnpm tauri dev

# 4. Build production frontend / desktop app
pnpm run build
pnpm tauri build
```

## License & Attribution

This project is initialized from the MIT-licensed open-source repository [markterence/discord-quest-completer](https://github.com/markterence/discord-quest-completer). See [LICENSE](./LICENSE) for the original copyright and MIT license notice.
