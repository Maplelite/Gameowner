# client-core

The headless client: the protocol client, the key bindings and the input devices' rules, with
no browser in it, so tests drive them with plain data.

## Key bindings (B2.19b)

`KeyBindings` keeps which keys do which action (`bindings.ts`), on the device under
`controls.keys`. Game code reads actions, never keys.

## Gamepads and the controller layout (B5.9g)

`pad-layout.ts` is the layout model. Every button of the standard mapping (`PAD_BUTTONS`: A,
B, X, Y, LB, RB, LT, RT, Back, Start, L3, R3 and the D-pad's four) holds one action id (the
ids of `KeyBindings`, plus `pad.quick.l`, `pad.quick.r`, `pad.ok` and `pad.cancel`). The
button that holds `pad.quick.l` (or `.r`) switches the face buttons to the L (or R) quick
slots while it is held, and the D-pad too when `dpad` is `auto` (Auto-Switch); `fixed` keeps
the D-pad on its own slots. Both held, or neither, is the base set. A slot is `base.a`,
`l.x`, `r.up`. `resolveButton` gives the action a button does as it goes down.
`defaultPadLayout()` is the engine's layout for an action game.

`PadBindings` keeps the player's layout on the device under `controls.pad`, apart from the
keyboard's. Only a layout that differs from the defaults is kept, and `setDefaults` (the
game's own layout from the editor's Controls settings) reaches players who changed nothing.
`bind`, `replace`, `reset` (Default) and `clearAll` change it.

`gamepad.ts`: `GamepadInput` is an `Input`. The page hands it one `PadFrame` a frame
(`update(frame, now)`); it starts and ends actions as buttons go down and up (a button ends
what it started even if the trigger was let go first), and gives the left stick as the
movement vector in eight directions past a dead zone (`stickDirection`), or the buttons that
hold Move up, down, left and right. In `play` mode the right stick sends `cursor` moves
(`onNav`); in `menu` mode (a window is open) the layout is set aside: the D-pad and sticks
send `dir`, A `ok`, B `cancel`, the bumpers `tab-prev` and `tab-next`, Start `menu`.
Buttons held across a mode change wait for their release.
