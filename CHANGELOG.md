# Changelog

## 0.1.2 (2027-01-01)

**Security release: yes. Host action: update to 0.1.2. No settings or code change is needed.**

- **Answers stay on the site in more cases.** The path a kind's `resolve` returns is now checked again after it's cleaned, and in each percent-decoded form, and refused when it would start with `//` or `/\`. Ordinary paths, including ones with escapes elsewhere in them, come back exactly as before.
- Tested: all 72 tests pass on Payload 3.92 with in-memory MongoDB and jsdom, and the new path tests fail without the fix. Not tested: a real browser.

## 0.1.1

**This is a security release. Upgrade to 0.1.1.** If a kind has `scopeOf`, return the site's id for the code, and `null` when there's no such code. The id must be a string with at least one non-space character, or a whole number of 1 or more. Any other answer now counts as no site, a site document such as `{ id }` or an ObjectId included, so read with `depth: 0` or return `site.id` as a string or number. Set `scopeOf` to a function or `false`, or leave it out. Anything else stops start-up.

- The `scopeOf` type now includes `false`. TypeScript code that calls a kind's `scopeOf` itself must check that it's a function first.
- Patterns with the g or y flag match the same on every scan, and a frozen pattern works. A y pattern still has to match from the first character. A pattern must be a plain `RegExp`.
- The README says that requests arriving together can let some past `perMinute`.
- Return the site's id itself from `scopeOf`, never `String()` of a document.
- More server tests (`docs/test-audit.md`).

Tested: 71 tests (41 server on in-memory MongoDB, 30 components and pages in jsdom). Not tested: a real camera, a real browser, a real site.

Also in this release:

- Earlier test audit, after 0.1.0 (`docs/test-audit.md`): 20 server tests added for access through the endpoint with real sign-in, odd input, the checks that fail closed, and what the rate limit stores. No change to the plugin's code. Tested: 64 tests (34 server on in-memory MongoDB, 30 components and pages in jsdom), and each new test was seen to fail under a one-line change to the source. Not tested: a real camera, a real browser, a real site.

## 0.1.0

First version, from design 0001 after review: scan-link answers by who is signed in with no probing, rate limits, a JSON endpoint, kinds from other plugins, the sign-in page that keeps the link's fragment, and the client Scanner, CameraScanButton and useScanner with typed and USB entry, repeat suppression, an in-memory offline queue and accessible announcements.

After the security read: the fragment kept as a fragment through sign-in, a browser-accurate off-site check, equal calls for real and missing codes, no table growth under a flood, and no double decoding.

Tested: 44 tests (14 server on in-memory MongoDB, 30 components and pages in jsdom). Not tested: a real camera, a real browser, a real site.
