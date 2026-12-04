// SPDX-License-Identifier: MIT OR Apache-2.0
// Mycel's preview niceties around the document (not in exported `.typ`):
// the portable task syntax `- [ ] text` / `- [x] text` shows real
// checkboxes, and lists of tasks drop their bullets, as in the editor.

#let mycel-checkbox(checked) = box(
  width: 0.75em, height: 0.75em, baseline: 0.1em, radius: 1.5pt,
  stroke: 0.6pt + luma(90), fill: if checked { luma(235) } else { none },
  // Placed, so the tick doesn't move the box's baseline.
  if checked { place(center + horizon, text(0.65em)[✓]) },
)
/// The plain text of content, enough to recognise a task item.
#let mycel-plain(it) = {
  if it == none { "" }
  else if type(it) == str { it }
  else if it.func() == text { it.text }
  else if it.func() == [ ].func() { " " }
  // An empty sequence joins to `none`, so `.trim()` on it would fail.
  else if it.has("children") { it.children.map(mycel-plain).join() + "" }
  else if it.has("body") { mycel-plain(it.body) }
  else { "" }
}
/// Whether a list item is a task: its text starts with `[ ]` or `[x]`.
#let mycel-is-task(item) = {
  let lead = mycel-plain(item.body).trim()
  lead.starts-with("[ ]") or lead.starts-with("[x]")
}
// Checkboxes only inside lists, so `[ ]` in code or prose stays text. A list
// of tasks only shows its checkboxes, like the editor. An element's fields
// are resolved before show rules run, so that list is rebuilt; the rebuilt
// one (marker []) is left alone.
#show list: it => {
  // With the word space after it, about the editor's 0.5em gap.
  show "[ ]": mycel-checkbox(false) + h(0.25em)
  show "[x]": mycel-checkbox(true) + h(0.25em)
  if it.marker == [] or it.children.len() == 0 or not it.children.all(mycel-is-task) {
    it
  } else {
    list(
      marker: [], body-indent: 0pt, indent: it.indent, tight: it.tight, spacing: it.spacing,
      ..it.children,
    )
  }
}
