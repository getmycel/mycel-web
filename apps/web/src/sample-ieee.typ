#import "@preview/charged-ieee:0.1.4": ieee
#show: ieee.with(
  title: [Mycel: a Typst-native workspace],
  authors: ((name: "Mycel", organization: [getmycel]),),
  abstract: [Edit this document as blocks on the left. It is serialized to Typst and compiled by the WebAssembly engine in a worker on every change.],
)

= Introduction <intro>
Mycel keeps documents as *blocks* and renders them with _Typst_. Inline math like $a^2 + b^2 = c^2$ works, and so does display math:

$ sum_(i=1)^n i = (n (n + 1)) / 2 $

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
