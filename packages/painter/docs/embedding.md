# Putting KichiCreator Painter on another website

KichiCreator Painter is a folder of static files (`index.html`, `styles.css`, `src/`). A website can
host it in three ways; the second and third can be combined.

1. **As its own page.** Copy the folder into the site, for example at `/pixel-studio/`, and
   link to it. All paths are relative, so any sub-folder works.
2. **With the game server as a place to open and save files.** Give the page a server that
   speaks the small HTTP interface below. File › Open from … and Save to … then appear
   next to the local-file and GitHub options.
3. **Inside another page, in a frame.** Show it in an `<iframe>`. The host page can send it
   files, and gets them back when the user saves (the bridge below).

Opening and saving files on the user's own computer, and GitHub, keep working in all three.
(In a frame on another site, browsers do not allow writing straight back to a local file,
so Save offers a download there instead.)

## Settings: `pixel-studio.config.json`

The file beside `index.html` (the one in the repository only turns GitHub on; without it the
defaults apply):

```json
{
  "server": { "url": "/api/pixel-studio", "label": "My game" },
  "embed": { "allowedOrigins": ["https://editor.example.com"] },
  "github": true
}
```

- `server.url`: where the HTTP interface is (same site or another; with another site the
  server must allow it with CORS, credentials included). `server.label`: the name shown in the
  menus ("Save to My game…").
- `embed.allowedOrigins`: the sites that may show KichiCreator Painter in a frame and exchange files
  with it. A page on KichiCreator Painter's own site is always allowed.
- `github`: `false` hides the GitHub options.

Without the file, a server on the same site can also be given in the address:
`/pixel-studio/?server=/api/pixel-studio&serverLabel=My%20game`. (Only same-site servers are
accepted there, so a link cannot send someone's saves elsewhere.) A host page in a frame can
also send the server with the `configure` message below.

## The server interface

Three requests. Every request carries the site's cookies (`credentials: 'include'`), so the
server uses its own sign-in to decide who may read and change the art. Paths are relative,
use `/`, and never contain `.` or `..` segments; the server must still check them and keep
them inside its art folder.

| Request                          | Answer                                                                                                                        |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `GET {url}/files?path=<folder>`  | JSON list: `[{ "name": "hero.aseprite", "type": "file" }, { "name": "tiles", "type": "dir" }]`; `path` is `""` for the top    |
| `GET {url}/file?path=<file>`     | The file's bytes, with an `ETag` header; `404` if there is no such file                                                       |
| `PUT {url}/file?path=<file>`     | Body: the file's bytes (`application/octet-stream`). With `If-Match: <etag>`, answer `412` if the file changed since. Answer `{ "etag": "..." }` |

Errors: `401` or `403` when the user may not do it (KichiCreator Painter says to sign in), `404`,
`412`. A JSON body `{ "message": "..." }` is shown to the user.

KichiCreator Painter saves `.aseprite` files to the path the user picks; exports (PNG, GIF, sprite
sheet PNG and its JSON) go through the same `PUT`.

## The frame bridge

The host page talks to the frame with `postMessage`. Every message is an object with
`pixelStudio: 1` and a `type`.

From KichiCreator Painter to the host:

| `type`   | Fields                                   | When                                                                       |
| -------- | ---------------------------------------- | -------------------------------------------------------------------------- |
| `ready`  | `version`                                | It has started (sent to every allowed origin), and as the answer to `hello` |
| `opened` | `id`, `ok`, `error?`                     | After an `open`                                                            |
| `save`   | `requestId`, `id`, `name`, `bytes`       | The user saved a file that came from the host, or chose "The page around KichiCreator Painter" in Save As or an export (`id` is `null` then) |

From the host to KichiCreator Painter:

| `type`      | Fields                                  | What it does                                                          |
| ----------- | --------------------------------------- | --------------------------------------------------------------------- |
| `hello`     |                                         | Connects; KichiCreator Painter answers `ready`. Send it once the frame loaded |
| `open`      | `id`, `name`, `bytes` (an ArrayBuffer)  | Opens the file in a new tab. Saving it later sends `save` with this `id` |
| `configure` | `server: { url, label }`                | Sets the game server (as in the settings file)                         |
| `saved`     | `requestId`, `ok`, `id?`, `error?`      | The answer to a `save`. `ok: false` shows `error` to the user. A new `id` binds an unsaved file to the host's record |

KichiCreator Painter only listens to its parent window, and only when the parent's origin is its own
or in `embed.allowedOrigins`. The host should likewise check `event.origin` and
`event.source === frame.contentWindow`. A `save` that gets no `saved` within a minute is
reported to the user as not saved.

`examples/embed.html` is a working host page: it opens a file in the frame and lists what
comes back.
