# Worker block h4e: no local links on the server app's screen

Branch `worker/h4e`. You may change only the files listed for `h4e` in
docs/admin/worker-blocks.json (the guard refuses anything else): `packages/server-app/src/page.ts`,
new or changed tests in `packages/server-app/test/`, `packages/server-app/README.md` and
`docs/server-app.md`.

## What the owner asked

PLAN row H4e (owner, 9 November): "I dont think we need the localhost links anymore on server-
I am hosting the test and engine users will be accessing via hub."

## What to build

The server app's page (`panelPage` in packages/server-app/src/page.ts, the card with
`id="addresses"` and the `addr()` rows filled in `render()`) lists "Play (this computer)",
"Editor (this computer)" and the home network addresses, each with Copy and Open.

1. By default the card shows none of the local addresses (`localhost`, `127.0.0.1`, home network).
   When a public address is set (the Settings field "Public address", `s-url`, which the page
   already loads), the card shows "Play" and "Editor" with that address (the editor is the
   address followed by `/editor/`), with Copy and Open as today. With no public address it says,
   in plain words, that players reach the game through its public address and where to set it.
2. A "More options" control (a `<details>` element is enough) under the card holds the local
   addresses exactly as they are shown today, closed by default, for someone who hosts on their
   own computer.
3. Nothing else on the page changes. Do not change the server app's state (packages/agent):
   if something you need is missing, say so in your report.

## Tests (each seen failing before the change)

- A test in `packages/server-app/test/` that loads the page the way
  `packages/server-app/test/keys-browser.test.ts` does (read it first and follow its way of
  starting the page in a browser), with a state that has local and network addresses:
  no `localhost`, `127.0.0.1` or home network address is visible on the page; opening More
  options shows all four; with a public address set, "Play" and "Editor" show it.
- `pnpm vitest run packages/server-app` stays green apart from the slow tests, which need a
  quiet machine (say in your report if you could not run them).

## Done

`pnpm typecheck`, `pnpm lint`, `pnpm format:check`, the tests above green; the README and
docs/server-app.md say where the local addresses went; one commit or a few small ones, pushed to
`worker/h4e`; your report as the last commit's message body: what changed, the tests and their
failing line before the change, every check's result, and anything not done.
