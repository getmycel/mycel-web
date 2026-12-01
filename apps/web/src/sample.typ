= Welcome to Mycel

Mycel keeps documents as *blocks* and renders them with _Typst_. Edit on the left; the preview on the right is compiled on every change. This page uses Mycel's default template, which looks like the editor: change its fonts and paper under ⋯ → Template options, or start a page from a Typst Universe template with "From template".

== Writing <writing>
Type `#` for blocks (or write a call like `#line()`), `= ` for a heading, `- ` for a list and `[ ] ` for a task. Inline math like $a^2 + b^2 = c^2$ works, and so does display math:

$ sum_(i=1)^n i = (n (n + 1)) / 2 $

#quote(block: true)[
  Click anything in the preview to jump to its block.
]

== Tasks
- [x] Typst engine in WebAssembly
- [x] Blocks ↔ Typst round trip
- [ ] Mobile build

== A live plugin
#import "@mycel/sdk:0.1.0": request, when-ready
#when-ready(request("https://api.github.com/repos/typst/typst"), res => box(stroke: 0.5pt, radius: 4pt, inset: 8pt, width: 100%)[
  *#res.json.full_name* \
  #res.json.description \
  #text(gray)[★ #res.json.stargazers_count]
])
