# controls

The game's default controller layout (B5.9g). Foundation layer, no dependencies, no content,
tables or messages (Review D82). It has one group of settings, shown in the editor's
Settings as `controls`, and one route the browser client reads as it starts to play.

## Settings

| Setting | Holds                                                                                           |
| ------- | ----------------------------------------------------------------------------------------------- |
| `base`  | One action for each button: A, B, X, Y, LB, RB, LT, RT, Back, Start, L3, R3 and the D-pad       |
| `l`     | The L quick slots (face buttons and D-pad), used while the button holding `pad.quick.l` is down |
| `r`     | The R quick slots, used while the button holding `pad.quick.r` is down                          |
| `dpad`  | D-Pad Slots: `auto` (the held trigger's quick slots, else its own) or `fixed` (its own)         |

A slot is an action id of the client's key list (`attack`, `interact`, `pickup`, `hotbar.1`
to `hotbar.12`, `inventory`, `skills`, `target.cycle`, `menu`, `settings`, ...) or one only a
controller has (`pad.quick.l`, `pad.quick.r`, `pad.ok`, `pad.cancel`). An empty slot keeps the
engine's default for it, which the field's description shows; `none` leaves it with no action.
Players change their own layout on the Controller tab of the Key Bindings window; a player who
changed nothing follows the game's layout.

## Route

`GET /api/controls/layout` answers `{ layout }` with the settings above. A change in the editor
reaches players as they enter the game (and when the page loads).
