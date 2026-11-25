# audio

Sound definitions, music playlists and play requests (design 2.25). Foundation layer, no
dependencies. The server never plays audio: it names playlists and audio ids, and the client
plays them through client-core's `Audio` (Howler.js in client-web).

## Content

| Type             | Table             | Holds                                                                                                                                                            |
| ---------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `audio.def`      | `audio_defs`      | id (`bgm.town`), asset path, kind (`bgm`, `sfx`, `ambient`, `voice`), mixer category (null takes the kind's), loop, base volume, pitch range, memory class, tags |
| `audio.playlist` | `audio_playlists` | key, map (null: every map), region (null: the whole map), priority, condition, tracks (bgm ids; none is silence), shuffle, crossfade                             |

Publish refuses a playlist naming an unknown audio id, a track that is not music, or an
unknown condition, and a definition whose pitch range is reversed. Preloaded music is a
warning.

## Choosing the music

Each player hears the best playlist that applies to them: its map and region match and its
condition passes (time of day and season come from calendar's conditions). The highest
priority wins, then a region's playlist over a map's over a global one, then the lowest key.
The choice is made again when the player changes map or region, after a publish, when an
override changes, and every `refreshSeconds` (5) so the time of day takes effect without a
map change. A change is sent once, as `audio.music`.

An override plays a playlist instead, for one character or for everyone on a map space (a
boss intro for the whole instance): `setMusic(target, playlist)`, or the `audio.music`
command. `null` goes back to the chosen playlist.

## In the editor

The editor's Audio tab uploads sounds into the asset library and makes `audio.def` rows that
name them by URL (`/assets/<sha256>.<ext>`), plays a sound at its volume with a pitch from its
range, and plays a playlist track after track with its crossfade and shuffle (B4.7b).

## Messages and commands

| Name                            | Kind              | Does                                                                                          |
| ------------------------------- | ----------------- | --------------------------------------------------------------------------------------------- |
| `audio.music`                   | server message    | The playlist key, its track ids, shuffle and crossfade                                        |
| `audio.sound`                   | server message    | An audio id, and a point when the sound is positional                                         |
| `audio.play { id, to, x?, y? }` | command (scripts) | Plays a sound for the player, the map, a region or everyone; a script fills in its own player |
| `audio.music { playlist, to }`  | command (scripts) | Overrides the music for the player or the map; no playlist restores it                        |
| `GET /api/audio/defs`           | HTTP, public      | The definitions the client maps ids to assets with                                            |

Both commands need the `audio.play` permission from GMs.

## Client

`AudioClient` (from `@mmorpg/module-audio/client`, which holds no server code) turns the messages into calls on the platform's
`Audio`. Music that arrives before the definitions waits for them. A positional sound fades
linearly with ground-plane distance from the listener (the camera target) and is not played
beyond `hearingRadius` (640 px). Each play picks a rate in the definition's pitch range.

client-web's `HowlerAudio` implements `Audio`:

- Master, music, effects, ambient and voice volumes, kept in the browser. A muted category
  stays silent; its playing sounds stop.
- Music streams, crossfades between playlists, and moves to the next track (reshuffled each
  round when shuffled). The same playlist again keeps playing.
- At most `maxSounds` (24) sounds at once; the quietest stops, or a new sound quieter than all
  of them is dropped.
- Everything is muted while the tab is in the background.
- Low-memory mode (phones) unloads short sounds after they play.

## Later

- Preloading each map's short sounds, and the publish warning when a map's preload set is
  over the decoded memory budget, need asset sizes from the asset manager (B4.5).
- The audio library, playlist editor and mixer preview are B4.7.
