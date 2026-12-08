# Themes

The Mycel app's colour themes, one JSON file each, chosen in Settings (Ctrl/⌘+,).

- `themes/<name>.json` is a theme of its own, listed under "Other".
- `themes/<family>/<name>.json` is one of a family, listed under the folder's name (or the file's `family`), ordered by `order`.

A theme's id is its path (`catppuccin/latte.json` is `catppuccin-latte`), and that is what a device remembers, so renaming a file resets anyone who chose it. The format and what each colour is for are in [`theme.schema.json`](theme.schema.json).

Every colour drawn as text (`text`, `muted`, `accent`, the status colours, `code` and the `syntax-*` colours) needs 4.5:1 against both `bg` and `surface`, and `on-accent` against `accent`. `cd apps/web && bun test test/themes.test.ts` checks every file here.

The app bundles these files at build time; a new file shows after a reload of the dev server, or in the next build.

## Catppuccin

[Catppuccin](https://catppuccin.com) (MIT) mapped by its [style guide](https://github.com/catppuccin/catppuccin/blob/main/docs/style-guide.md): Base for `bg` and `on-accent`, Mantle for `surface`, Surface 1 for `border`, Text, Subtext 0 for `muted` (Subtext 1 in Latte), Mauve as the accent, Red, Yellow, Blue for files on disk, Maroon for inline code. Syntax follows its code-editor table: Mauve keywords, Green strings, Peach numbers, Blue functions, Overlay 2 comments and punctuation, Sky operators, Lavender references, Maroon variables.

Frappé, Macchiato and Mocha are the exact palette. Latte's pastels are under 3:1 on its light Base, and the guide puts legibility first, so the colours used as text are darkened in OKLCH (same hue and chroma, lower lightness) just far enough for 4.5:1 on Mantle:

| Latte | Palette | Here |
| --- | --- | --- |
| Overlay 2 | `#7c7f93` | `#63667a` |
| Red | `#d20f39` | `#ce0436` |
| Maroon | `#e64553` | `#c7233b` |
| Peach | `#fe640b` | `#b34403` |
| Yellow | `#df8e1d` | `#935a02` |
| Green | `#40a02b` | `#1f7803` |
| Sky | `#04a5e5` | `#056e99` |
| Blue | `#1e66f5` | `#135cea` |
| Lavender | `#7287fd` | `#4c5bcd` |
| Mauve | `#8839ef` | `#8535eb` |
