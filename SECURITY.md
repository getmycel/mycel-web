# Security

## Reporting a problem

Please report security problems privately, through GitHub: [open a private advisory](https://github.com/getmycel/mycel/security/advisories/new). Do not open a public issue.

Include what is affected (web app, desktop or Android app, OpenCloud app, a library, and the version), how to reproduce it, and what an attacker could do. You will get a reply within a week. Once a fix is released, the advisory is published with credit to you, unless you prefer otherwise.

## Supported versions

Only the latest release gets fixes. The desktop app checks for a newer release shortly after it starts.

## What is in scope

- A document (`.typ`, `.mycel`, a template or package) that, when opened, runs code outside Typst's sandbox, reads or writes files it shouldn't, or reaches the network without the user's allowance (`request()` and its host allowlist).
- Script injection in the web or desktop app: a document, page title, plugin or package that gets HTML or JavaScript run in the app, past its Content-Security-Policy.
- The embed (`/embed`) and the OpenCloud app: a framing page or OpenCloud file that can read or change other files, or act as the user beyond the file it opened.
- The desktop updater: anything that gets an app to install a release that isn't signed with Mycel's key, or an older release.
- Problems in the release files themselves (for example a bundled library with a known vulnerability).

Out of scope: an attacker who already controls the computer or phone, and a document making Typst compile slowly or use a lot of memory (report it as a bug).
