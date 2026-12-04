#!/usr/bin/env bun
/**
 * Aggregate the template sweep into a report: the Rust pass
 * (`examples/templates.rs --all --json rust.jsonl`) and the UI pass
 * (`e2e/template-sweep.ts`, `ui.jsonl` + `shots/`).
 *
 *     bun e2e/template-report.ts [~/dev/mycel-template-sweep]
 *
 * Writes `report.md` (for people and for the planning agent) and
 * `summary.json` (the same numbers, plus per-template rows) next to the inputs.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2] ?? join(process.env.HOME ?? ".", "dev/mycel-template-sweep");
const read = (f: string) =>
  existsSync(join(dir, f))
    ? readFileSync(join(dir, f), "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : [];

type Rust = {
  name: string;
  version: string;
  compiles: boolean | null;
  identical: boolean | null;
  first_diff_page: number | null;
  pages: number;
  has_template_header: boolean;
  top_blocks: number;
  top_raw: number;
  top_function: number;
  raw_source_bytes: number;
  source_bytes: number;
  kinds: Record<string, number>;
  raw_heads: Record<string, number>;
  functions: Record<string, number>;
  fonts: string[];
  compile_errors: string[];
  error: string | null;
  millis: number;
};
type Ui = {
  name: string;
  failure?: string;
  status?: string;
  settleMs?: number;
  diagnostics?: string[];
  topBlocks?: number;
  topKinds?: Record<string, number>;
  sourceViews?: Record<string, number>;
  renderedCrops?: number;
  optionFields?: number | null;
  missingFontsBanner?: string | null;
  consoleErrors?: string[];
};

const rust: Rust[] = read("rust.jsonl");
const ui = new Map<string, Ui>(read("ui.jsonl").map((r: Ui) => [r.name, r]));
const index: { name: string; description?: string; keywords?: string[]; template?: unknown }[] = await (
  await fetch("https://packages.typst.org/preview/index.json")
).json();
const describe = new Map(index.map((p) => [p.name, `${p.name} ${p.description ?? ""} ${(p.keywords ?? []).join(" ")}`.toLowerCase()]));

/** A rough kind of template, from its name, description and keywords. */
const GENRES: [string, RegExp][] = [
  ["slides", /slide|presentation|touying|polylux|beamer|deck/],
  ["cv/resume", /\bcv\b|resume|curriculum|vitae/],
  ["letter", /letter|brief\b|cover-letter|fax/],
  ["poster", /poster|flyer|leaflet/],
  ["thesis", /thesis|dissertation|bachelor|master|phd|diplom/],
  ["paper/article", /paper|article|journal|conference|ieee|acm|preprint|arxiv/],
  ["report/assignment", /report|assignment|homework|exam|lab|exercise|lecture|notes/],
  ["book", /book|novel/],
];
const genre = (name: string) => GENRES.find(([, re]) => re.test(describe.get(name) ?? name))?.[0] ?? "other";

const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}%` : "–");
const rawShare = (r: Rust) => (r.source_bytes ? r.raw_source_bytes / r.source_bytes : 0);
const bucket = (r: Rust) => {
  const s = rawShare(r);
  return s < 0.1 ? "native (<10% raw)" : s < 0.5 ? "mixed (10–50% raw)" : "mostly raw (≥50%)";
};

/** Key → how many templates have it, and how many times overall. */
function tally(get: (r: Rust) => Record<string, number> | string[]) {
  const t = new Map<string, { templates: number; total: number; examples: string[] }>();
  for (const r of rust) {
    const v = get(r);
    const entries: [string, number][] = Array.isArray(v) ? v.map((k) => [k, 1]) : Object.entries(v ?? {});
    for (const [k, n] of entries) {
      const e = t.get(k) ?? { templates: 0, total: 0, examples: [] };
      e.templates++;
      e.total += n;
      if (e.examples.length < 4) e.examples.push(r.name);
      t.set(k, e);
    }
  }
  return [...t.entries()].sort((a, b) => b[1].templates - a[1].templates);
}

const table = (rows: (string | number)[][], head: string[]) =>
  [`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");

const total = rust.length;
const notTemplate = rust.filter((r) => r.error === "not a template");
const checked = rust.filter((r) => r.error !== "not a template");
const compiles = checked.filter((r) => r.compiles);
const brokenUpstream = checked.filter((r) => r.compiles === false);
const identical = compiles.filter((r) => r.identical);
const differs = compiles.filter((r) => r.identical === false);
const otherFail = checked.filter((r) => r.compiles == null || (r.compiles && r.identical == null));

const errorGroups = new Map<string, string[]>();
for (const r of brokenUpstream) {
  const key = (r.compile_errors[0] ?? r.error ?? "?").replace(/\(searched at .*\)/, "(file)").replace(/"[^"]*"/g, '"…"').slice(0, 80);
  errorGroups.set(key, [...(errorGroups.get(key) ?? []), r.name]);
}

const md: string[] = [];
md.push(`# Typst Universe templates in Mycel: sweep report`, "");
md.push(`Generated ${new Date().toISOString().slice(0, 10)} from \`${dir}\`. Newest version of each template package.`, "");
md.push(`## Headline`, "");
md.push(
  table(
    [
      ["Template packages swept", total],
      ["Listed as templates but no `[template]` in typst.toml", notTemplate.length],
      ["Starter compiles unmodified (Typst 0.15)", `${compiles.length} (${pct(compiles.length, checked.length)})`],
      ["…and renders identically after import → serialize", `${identical.length} (${pct(identical.length, compiles.length)} of compiling)`],
      ["…but renders differently after the round trip", differs.length],
      ["Starter doesn't compile even unmodified", brokenUpstream.length],
      ["Other failures (download, manifest, panic)", otherFail.length],
      ["Starter keeps a `#show: tpl.with(…)` template header (options form works)", `${compiles.filter((r) => r.has_template_header).length} (${pct(compiles.filter((r) => r.has_template_header).length, compiles.length)})`],
    ],
    ["", "count"],
  ),
  "",
);

md.push(`## How much of each starter becomes editable blocks`, "");
md.push("Raw share = bytes of the starter's source that end up in raw Typst blocks or inline raw.", "");
const byBucket = new Map<string, Rust[]>();
for (const r of compiles) byBucket.set(bucket(r), [...(byBucket.get(bucket(r)) ?? []), r]);
md.push(table([...byBucket.entries()].map(([b, rs]) => [b, rs.length, pct(rs.length, compiles.length), rs.slice(0, 6).map((r) => r.name).join(", ")]), ["bucket", "templates", "share", "examples"]), "");

md.push(`### By kind of template`, "");
const genres = new Map<string, Rust[]>();
for (const r of compiles) genres.set(genre(r.name), [...(genres.get(genre(r.name)) ?? []), r]);
md.push(
  table(
    [...genres.entries()]
      .sort((a, b) => b[1].length - a[1].length)
      .map(([g, rs]) => {
        const mostlyRaw = rs.filter((r) => rawShare(r) >= 0.5).length;
        const header = rs.filter((r) => r.has_template_header).length;
        const same = rs.filter((r) => r.identical).length;
        const median = rs.map(rawShare).sort((a, b) => a - b)[Math.floor(rs.length / 2)] ?? 0;
        return [g, rs.length, `${Math.round(median * 100)}%`, pct(mostlyRaw, rs.length), pct(header, rs.length), pct(same, rs.length)];
      }),
    ["kind", "templates", "median raw share", "mostly raw", "has template header", "round trip identical"],
  ),
  "",
);

md.push(`## What the raw blocks are (the blocks and layouts Mycel lacks)`, "");
md.push("What each raw Typst block starts with, counted by templates that have at least one. `block` = a whole raw block, `inline` = raw inside a paragraph.", "");
md.push(
  table(
    tally((r) => r.raw_heads)
      .slice(0, 60)
      .map(([k, e]) => [`\`${k.replace(/\|/g, "\\|")}\``, e.templates, e.total, e.examples.join(", ")]),
    ["starts with", "templates", "occurrences", "examples"],
  ),
  "",
);

md.push(`## Function blocks (calls Mycel shows as a function block)`, "");
md.push(
  table(
    tally((r) => r.functions)
      .slice(0, 40)
      .map(([k, e]) => [`\`${k}\``, e.templates, e.total, e.examples.join(", ")]),
    ["function", "templates", "occurrences", "examples"],
  ),
  "",
);

md.push(`## Native block kinds used`, "");
md.push(
  table(
    tally((r) => r.kinds)
      .slice(0, 30)
      .map(([k, e]) => [`\`${k}\``, e.templates, e.total]),
    ["kind", "templates", "occurrences"],
  ),
  "",
);

md.push(`## Fonts the starters ask for that aren't bundled`, "");
md.push("From the Rust pass (no font store), so this lists every non-default family; the UI column says how many of those the web app's font store still lacks.", "");
const uiMissing = new Map<string, number>();
for (const u of ui.values()) {
  const m = u.missingFontsBanner?.match(/have: (.*)\. A fallback/);
  for (const f of m?.[1].split(", ") ?? []) uiMissing.set(f, (uiMissing.get(f) ?? 0) + 1);
}
md.push(
  table(
    tally((r) => r.fonts)
      .slice(0, 40)
      .map(([k, e]) => [k, e.templates, uiMissing.get(k) ?? 0, e.examples.join(", ")]),
    ["family", "templates asking", "still missing in the app", "examples"],
  ),
  "",
);

md.push(`## Round trip differs (${differs.length})`, "");
md.push("Reproduce: `cargo run -p mycel-doc-model --release --example templates -- <name>`, then diff `/tmp/mycel-<name>.orig.typ` with `/tmp/mycel-<name>.typ`.", "");
md.push(table(differs.map((r) => [r.name, r.version, r.pages, r.first_diff_page ?? "?", genre(r.name)]), ["template", "version", "pages", "first differing page (0-based)", "kind"]), "");

md.push(`## Starters that don't compile unmodified (${brokenUpstream.length})`, "");
md.push(table([...errorGroups.entries()].sort((a, b) => b[1].length - a[1].length).map(([k, ns]) => [k.replace(/\|/g, "\\|"), ns.length, ns.slice(0, 8).join(", ")]), ["first error", "templates", "examples"]), "");
if (otherFail.length) {
  md.push(`### Other failures`, "");
  md.push(table(otherFail.map((r) => [r.name, (r.error ?? "").slice(0, 120)]), ["template", "error"]), "");
}

// UI pass.
const uiRows = [...ui.values()];
const uiFail = uiRows.filter((u) => u.failure);
const settle = uiRows.map((u) => u.settleMs ?? 0).filter(Boolean).sort((a, b) => a - b);
const q = (p: number) => settle[Math.floor((settle.length - 1) * p)] ?? 0;
md.push(`## In the web app (UI pass: ${uiRows.length} templates)`, "");
md.push(
  table(
    [
      ["Started from the gallery and settled", uiRows.length - uiFail.length],
      ["Failed in the app (timeout, no card, error)", uiFail.length],
      ["Settle time p50 / p90 / max", `${q(0.5)} / ${q(0.9)} / ${q(1)} ms`],
      ["Show compile diagnostics after settling", uiRows.filter((u) => u.diagnostics?.length).length],
      ["Options form has no fields", uiRows.filter((u) => u.optionFields === 0 || u.optionFields == null).length],
      ["Missing-fonts banner shown", uiRows.filter((u) => u.missingFontsBanner).length],
      ["Console errors", uiRows.filter((u) => u.consoleErrors?.length).length],
    ],
    ["", "count"],
  ),
  "",
);
if (uiFail.length) {
  md.push(`### Failed in the app`, "");
  md.push(table(uiFail.map((u) => [u.name, (u.failure ?? "").replace(/\|/g, "\\|").slice(0, 140), u.status ?? ""]), ["template", "failure", "status"]), "");
}
const consoleGroups = new Map<string, string[]>();
for (const u of uiRows)
  for (const e of new Set((u.consoleErrors ?? []).map((e) => e.replace(/https?:\/\/\S+/g, "<url>").replace(/\d+/g, "N").slice(0, 100))))
    consoleGroups.set(e, [...(consoleGroups.get(e) ?? []), u.name]);
if (consoleGroups.size) {
  md.push(`### Console errors`, "");
  md.push(table([...consoleGroups.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 20).map(([e, ns]) => [e.replace(/\|/g, "\\|"), ns.length, ns.slice(0, 5).join(", ")]), ["error", "templates", "examples"]), "");
}
const diagGroups = new Map<string, string[]>();
for (const u of uiRows) for (const d of new Set((u.diagnostics ?? []).map((d) => d.replace(/"[^"]*"/g, '"…"').slice(0, 90)))) diagGroups.set(d, [...(diagGroups.get(d) ?? []), u.name]);
if (diagGroups.size) {
  md.push(`### Diagnostics shown in the app`, "");
  md.push(table([...diagGroups.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 20).map(([d, ns]) => [d.replace(/\|/g, "\\|"), ns.length, ns.slice(0, 5).join(", ")]), ["diagnostic", "templates", "examples"]), "");
}

// Screenshot samples per group, for visual review.
const samples: Record<string, string[]> = {};
const pick = (rs: Rust[], n: number) => {
  const step = Math.max(1, Math.floor(rs.length / n));
  return rs.filter((_, i) => i % step === 0).slice(0, n).map((r) => r.name);
};
for (const [g, rs] of genres) samples[`kind: ${g}`] = pick(rs.filter((r) => ui.has(r.name)), 4);
for (const [b, rs] of byBucket) samples[`bucket: ${b}`] = pick(rs.filter((r) => ui.has(r.name)), 4);
samples["round trip differs"] = differs.filter((r) => ui.has(r.name)).slice(0, 6).map((r) => r.name);
md.push(`## Screenshot samples`, "");
md.push("`shots/<name>.webp` is the split view (editor beside preview); `shots/<name>.edit.webp` is the editor alone, 2400 px tall.", "");
for (const [k, ns] of Object.entries(samples)) md.push(`- **${k}:** ${ns.join(", ")}`);
md.push("");

writeFileSync(join(dir, "report.md"), md.join("\n"));
writeFileSync(
  join(dir, "summary.json"),
  JSON.stringify(
    {
      samples,
      rows: rust.map((r) => ({
        name: r.name,
        kind: genre(r.name),
        compiles: r.compiles,
        identical: r.identical,
        rawShare: Math.round(rawShare(r) * 100) / 100,
        header: r.has_template_header,
        ui: ui.get(r.name) ? { failure: ui.get(r.name)?.failure ?? null, optionFields: ui.get(r.name)?.optionFields, diagnostics: ui.get(r.name)?.diagnostics?.length ?? 0 } : null,
      })),
    },
    null,
    1,
  ),
);
console.log(`report.md + summary.json written to ${dir} (${total} Rust rows, ${uiRows.length} UI rows)`);
