# Contributing to Mycel

Thanks for your interest. Mycel is young and changes fast.

## What helps right now

- **Bug reports:** open an issue with the bug form. Say which app (web, desktop, Android, the OpenCloud app), its version and how to reproduce it. A `.typ` or `.mycel` file that shows the problem helps a lot.
- **Ideas:** open an issue with the feature form. Describe what you want to do before how it should work.
- **Templates and documents that don't compile or look wrong in Mycel** but work with the plain `typst` CLI: always worth an issue.
- **Security problems:** do not open an issue. See [SECURITY.md](SECURITY.md).

## Pull requests

**Code contributions aren't accepted yet.** How contributions will be licensed (a CLA or a DCO sign-off) isn't decided, and the app's license depends on it. Pull requests from outside the project are closed automatically with a pointer here. Please open an issue instead; if you have a fix, describe it there, and it may be picked up.

This will change; this file will say when.

## Licenses

The app is [AGPL-3.0-or-later](LICENSE). The libraries ([mycel-core](https://github.com/getmycel/mycel-core), the `core/` submodule), `@mycel/sdk`, the plugins ([mycel-plugins](https://github.com/getmycel/mycel-plugins)) and the `.typ` files compiled with documents are [MIT](LICENSE-MIT) or [Apache-2.0](LICENSE-APACHE), at your option; the themes ([mycel-themes](https://github.com/getmycel/mycel-themes)) are MIT. See the README.

## Building

The README's "Building" section and [`AGENTS.md`](AGENTS.md) list every command. In short:

```sh
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
bun install && bun run build:wasm && bun run fonts && bun run test
bun run dev
```

## Automated replies

New issues get a first reply and labels from an automated assistant. It can be wrong; a maintainer reads every issue. Maintainers can also ask it for help in a comment with `@claude`.
