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
#import "@mycel/github-card:0.2.0": repo-card
#repo-card("typst/typst")
