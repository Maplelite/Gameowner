# The game as files (Save to GitHub)

The game you build in the editor lives in the server's database. **Save to GitHub** writes the
game as readable files and commits what changed to a branch of your GitHub repository. Two
reasons: the work is kept safe off your computer, and the admin can read exactly what you
changed, review it and merge it into the game's main branch.

This page explains the files, how a save reaches the main branch, and how the opening seed and
your saved game fit together. The buttons and the token are explained in plain words in
[server-app.md](server-app.md#save-the-game-to-github) and in the editor's
[README](../packages/editor/README.md#save-to-github).

## What a save writes

Only the **published** game (what players see), under `game/<world>/` (the world's name is
`opening` unless the game's setting `worldName` says otherwise):

| Path                        | What it holds                                                                                                          |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `game.json`                 | The file format (`format: 1`), the engine version, when the files were made, the content version and a count of parts. |
| `<content type>/<key>.json` | One file per row: `items.item/12.json` is the item whose id is 12. The file holds that row and nothing else.           |
| `<content type>/_type.json` | What the type is: its name, its module, its schema version and the field that names a row.                             |
| `strings/<locale>.json`     | The translations of one language, sorted by text key.                                                                  |
| `settings/<module>.json`    | A module's settings that belong to the game (what differs from the defaults).                                          |
| `assets/manifest.json`      | Every picture and sound with its hash, name, size, tags and the file that holds it.                                    |
| `assets/files/<hash>.<ext>` | The files themselves. The hash in the name is the file's sha256.                                                       |

**One file per row** is what lets your saves and the content creator's work meet in git
without conflicts: two people who change different items change different files. A type with
no rows keeps its `_type.json`, so the type is still there. A row's file is called after its
key: lowercase letters, digits, dashes, dots and underscores stay as they are; anything else
(capitals, spaces, accents, a leading dot or underscore) is written as `%XX`, so `Oak Tree`
is `%4Fak%20%54ree.json` and no row can ever be called `_type`. The key is also inside the
file, and `pnpm game:check` fails a file whose name does not fit its key.

The JSON is written the same way every time (two-space indent, keys in order, a newline at the
end), so a diff shows exactly what changed: edit one item and only that item's file changes
(`items.item/12.json`), and only its changed lines.

`game.json` has the time it was made, so it changes with every save. A save compares all the
other files first; if none of them changed, nothing is committed ("Nothing has changed"). If
something did, `game.json` is committed with it.

**What is never in the files:** accounts, characters, players' items, mail, logs, the audit
log, secrets and keys, passwords, the Save token, the server's own settings (its address, your name, email and address on the
legal pages,
mail, security, rate limits) and any setting marked as belonging to one server. The files are
built from the same data a game transfer moves between a test and a live server
([B4.8b](../modules/editor/README.md#moving-a-game-between-servers-b48b)), nothing more.

## How a save is made

Pressing **Save to GitHub** (in the editor, or in the server app's panel):

1. checks the settings first: the repository (`owner/name`), a branch that starts with
   `content/`, and that a Save token is set. If anything is wrong it says what, and writes
   nothing;
2. exports the published game as the files above;
3. reads the branch on GitHub and compares each file by its git hash;
4. if something changed, makes **one commit** (the text files go to GitHub many to a request, so a
   whole game is a handful of calls, not one per file) with your message (or "Game edits from
   &lt;server&gt; on &lt;date&gt;") through GitHub's API. No git is needed on your computer. Files
   that are no longer in the game are removed from `game/<world>/`; files outside that folder
   are never touched;
5. shows the link to the commit.

If the branch does not exist it is made from the repository's default branch. If someone else
(the admin, or another save) changed the branch since your last save, your commit goes **on
top** of what is there. A save never force-pushes; if the branch moves while the commit is
being made, the save starts again from what the branch holds now.

Every save and every refusal is in the audit log (who, which repository and branch, the
commit). The token is never in a log, an answer or an error.

## How a save reaches the main branch

Saves go to a branch that starts with `content/` (by default `content/game-edits`). That is on
purpose: the repository's rules say the owner's and the content creator's work reaches the main
branch only through the admin.

1. You edit in the editor, publish, and press **Save to GitHub**.
2. The admin checks out the branch and runs `pnpm game:check game/<world>`. It reads the files
   back and checks every row against the engine's schemas, every file against its hash, and
   every rule publish checks. It prints errors and warnings, and fails if there is an error.
3. The admin reads the diff, then merges `content/game-edits` into the main branch. The GitHub
   check "Content guard" fails any `content/...` branch that touches files outside the game's
   folders, so a save cannot change the engine. (The files are under `game/`, one of the
   game's folders.)
4. After a merge, the next save compares with the branch as it is. Delete the branch on GitHub,
   or keep saving to it; both work.

The admin makes the same files from a database with `pnpm game:export [--out <folder>]
[--seed]`. It writes `game/<world>/` from the published game of the database named by
`DATABASE_URL`. With `--seed` a new database gets the opening seeded and published first.
`pnpm game:check` boots the modules on `DATABASE_URL` like `pnpm db:migrate` does, so use a
scratch database for it.

## The opening seed and the saved game

- The **opening seed** (`modules/opening`) writes the starting game when a new database is made.
  Updates of the engine add new parts to the seed, and the seed adds them to a game that does
  not have them yet.
- The **saved game** (`game/<world>/`) is the owner's game as edited: what is published on the
  owner's server, row by row.
- They are not the same thing. The saved game is what the owner made from the seed; the seed
  keeps growing with the engine's updates.
- **Later:** a new server will be able to start from the saved game instead of from the seed
  (a later block). Until then, the saved files are a backup you can read and review, and
  `pnpm game:check` proves they still load. A saved game can also be put on a server today with
  the editor's Transfer tab, from a game file made on another server.
