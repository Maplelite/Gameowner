# A game's settings: who may change each one

Owner, 14 November: "Which game settings a creator may change. List settings". Every setting a game has today,
read from the code (each module's `src/settings.ts` and `serverSettingsSchema` in `packages/core/src/config.ts`),
296 in all. Owner, 14 November: "2nd password is nothing to do with game- editing basic game functions is obviously something a game creator can do." So the game's own settings are the creator's; the rest of the
**Proposed** column stands until the owner moves a line:

- **Creator** (confirmed by the owner): the game's own rules, look and text; the game's makers change it in that
  game's admin panel.
- **Hub only**: engine limits that guard the shared machine and fair play (CPU, memory, connection and cheat
  checks); only the hub's team changes them, from the hub's admin console.
- **Not the game's**: under one Kichi account these belong to the Kichi account or the machine, so a hosted game
  does not show them at all (fault 6 and fault 8 in `HANDOFF.md`). The second password is one of them (owner:
  "2nd password is nothing to do with game").
- **Test game only**: seeding the test game's content; not a creator setting.

Counts: Creator 203, Hub only 63, Not the game's 25, Test game only 5.

## accounts

| Setting                   | What it does                                                                                                                                           | Proposed       |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------- |
| `minPasswordLength`       | The shortest password a player may choose.                                                                                                             | Not the game's |
| `requireVerifiedEmail`    | Players confirm their email before they can log in. Off: they play at once, and until they confirm they cannot trade, send mail, use the auction house | Not the game's |
| `emailConfirmation`       | Confirming the email. auto: asked for only while the server sends mail (mail mode smtp). always: asked for. off: players are never asked, and staff ro | Not the game's |
| `termsVersion`            | Raise it when the terms change: players accept them again.                                                                                             | Creator        |
| `privacyVersion`          | Raise it when the privacy policy changes: players accept it again.                                                                                     | Creator        |
| `legal`                   | What the privacy policy, the terms and the emails name. Empty fields show as not filled in yet.                                                        | Creator        |
| `minimumAge`              | Younger players are turned away at sign-up.                                                                                                            | Not the game's |
| `minimumAgeByCountry`     | A higher minimum age by country code, where the law sets one.                                                                                          | Not the game's |
| `ageRetryHours`           | Hours a browser that was turned away waits before it may try again.                                                                                    | Not the game's |
| `deletionDays`            | Days a player can still keep a deleted account by signing in.                                                                                          | Not the game's |
| `deletionLinkMinutes`     | Minutes an emailed deletion link works.                                                                                                                | Not the game's |
| `sessionDays`             | Days a sign-in lasts.                                                                                                                                  | Not the game's |
| `rotateAfterMinutes`      | Minutes before a session gets a fresh token.                                                                                                           | Not the game's |
| `ticketSeconds`           | Seconds the game has to connect with its ticket.                                                                                                       | Not the game's |
| `verifyHours`             | Hours an email confirmation link works.                                                                                                                | Not the game's |
| `resetMinutes`            | Minutes a password reset link works.                                                                                                                   | Not the game's |
| `freeFailures`            | Failed logins before the waits start.                                                                                                                  | Not the game's |
| `maxLockSeconds`          | The longest wait after failed logins, in seconds.                                                                                                      | Not the game's |
| `totpRoles`               | Staff roles: they count only for a confirmed email (where confirmation is asked for), and after an authenticator code at login where that is required. | Creator        |
| `totpRequired`            | Staff roles need the authenticator code (on in production by default, off with TWO_STEP=off). The settings screen needs it too, unless TWO_STEP=off.   | Creator        |
| `trustedDeviceDays`       | Days a browser stays trusted after its owner enters the authenticator code and ticks "Trust this device". 0: the feature is off.                       | Not the game's |
| `trustCodeRoles`          | Staff roles that always need the authenticator code, even on a trusted device (none by default).                                                       | Creator        |
| `secondPassword`          | The second password at character select (required in production by default).                                                                           | Not the game's |
| `secondPasswordMinLength` | Its shortest length.                                                                                                                                   | Not the game's |
| `secondPasswordMaxLength` | Its longest length.                                                                                                                                    | Not the game's |
| `publicUrl`               | The address of the game for links in emails and sign-in redirects, for example https://play.example.com.                                               | Not the game's |
| `emailSignIn`             | Email and password sign-in and sign-up. Turn it off to let players in only with Kichi or the other sign-ins (it cannot be turned off while none of the | Not the game's |
| `signIn`                  | Sign-in with other services (B3.1c). Create an app in each provider's console, enter its redirect address there, and its client id and secret here.    | Not the game's |
| `secureCookies`           | Sign-in cookies only over HTTPS (on in production by default). On a plain-HTTP server it signs everyone out.                                           | Not the game's |

## audio

| Setting          | What it does                                      | Proposed |
| ---------------- | ------------------------------------------------- | -------- |
| `refreshSeconds` | How often playlists are chosen again, in seconds. | Hub only |

## characters

| Setting                | What it does                                                                 | Proposed |
| ---------------------- | ---------------------------------------------------------------------------- | -------- |
| `slots`                | Free character slots per account.                                            | Creator  |
| `maxExtraSlots`        | Slots an account can buy or earn on top.                                     | Creator  |
| `recoveryDays`         | Days a deleted character can be restored before it is gone.                  | Creator  |
| `nameHoldDays`         | Days an old name stays held after a rename.                                  | Creator  |
| `rollTotal`            | What the starting stat dice add up to; 0 rolls each stat on its own.         | Creator  |
| `salonCategories`      | What the salon can change.                                                   | Creator  |
| `autoAssignStats`      | Stats that AP auto-assign may spread over, at most.                          | Creator  |
| `windowResetGold`      | Gold the stats window charges to give back all AP spent; empty for no reset. | Creator  |
| `purgeIntervalMinutes` | How often deleted characters past their days are purged, in minutes.         | Hub only |
| `startingKit`          | Key of the starting kit new characters get.                                  | Creator  |
| `levelCap`             | The highest level.                                                           | Creator  |
| `expFormula`           | EXP from a level to the next, over level. The classes EXP table replaces it. | Creator  |
| `expRate`              | EXP multiplier for events and testing.                                       | Creator  |
| `deathExpLossPercent`  | EXP lost on death, in percent of the EXP to the next level.                  | Creator  |
| `respawnAt`            | Where a dead player wakes up: the nearest town, the map start, or in place.  | Creator  |
| `respawnHpPercent`     | HP a player wakes up with, in percent of its maximum.                        | Creator  |
| `autoRespawnSeconds`   | Seconds before a dead player wakes up by itself; 0 waits for the player.     | Creator  |
| `regenIntervalMs`      | How often MP and the other resources regenerate, in milliseconds.            | Creator  |
| `restBonus`            | Regeneration multiplier out of combat.                                       | Creator  |
| `levelUpRefill`        | Fill HP, MP and the other resources on every level gained.                   | Creator  |
| `relations`            | Who may attack whom when no other module decides.                            | Creator  |

## chat

| Setting          | What it does                                                                        | Proposed |
| ---------------- | ----------------------------------------------------------------------------------- | -------- |
| `maxLength`      | The longest chat line, in letters.                                                  | Creator  |
| `map`            | How fast a player may speak in the map channel.                                     | Creator  |
| `world`          | How fast a player may speak in the world channel.                                   | Creator  |
| `whisper`        | How fast a player may whisper.                                                      | Creator  |
| `group`          | How fast a player may speak in a party, guild or faction channel.                   | Creator  |
| `repeatLimit`    | How many times one line may be said within the repeat window.                       | Creator  |
| `repeatSeconds`  | The repeat window, in seconds.                                                      | Creator  |
| `floodFlag`      | Lines refused as too fast in a minute before staff are told.                        | Hub only |
| `historyLines`   | How many recent lines a player who joins a map or the world sees.                   | Creator  |
| `historyMinutes` | How old, in minutes, a line may be and still be shown to a player who joins.        | Creator  |
| `bubbleMs`       | How long a chat bubble stays over the speaker, in milliseconds.                     | Creator  |
| `whisperLogDays` | How many days whispers are kept for reports.                                        | Creator  |
| `maxMuteMinutes` | The longest mute a GM may give, in minutes.                                         | Creator  |
| `colors`         | The colour of each built-in channel in the chat box.                                | Creator  |
| `groupChannels`  | Group channels: the group kind, the slash command that speaks there and its colour. | Creator  |

## classes

| Setting      | What it does                                                           | Proposed |
| ------------ | ---------------------------------------------------------------------- | -------- |
| `tierLevels` | The level of each job advancement, by tier, unless a job sets its own. | Creator  |

## combat

| Setting              | What it does                                                                 | Proposed |
| -------------------- | ---------------------------------------------------------------------------- | -------- |
| `hitChance`          | Chance to hit, 0 to 1, over accuracy, avoid and the level gap.               | Creator  |
| `mitigation`         | Damage after defense and the level gap.                                      | Creator  |
| `stats`              | The stat keys combat reads; a game without one reads 0.                      | Creator  |
| `critRate`           | Base chance to crit, in percent.                                             | Creator  |
| `critDamage`         | Base extra damage on a crit, in percent.                                     | Creator  |
| `damageCap`          | The most damage one hit deals; 0 for no cap.                                 | Creator  |
| `blockRate`          | Base chance to block a hit, in percent.                                      | Creator  |
| `maxReduction`       | The most damage reduction counts for, in percent.                            | Creator  |
| `manaShieldResource` | The resource a mana shield spends instead of HP.                             | Creator  |
| `attackTime`         | Time between basic attacks, over attack_ms and attack_speed.                 | Creator  |
| `minAttackMs`        | The shortest time between basic attacks that attack speed can reach.         | Creator  |
| `knockback`          | Pixels a hit pushes its target away; 0 for none.                             | Creator  |
| `largeKnockback`     | Pixels from which a push cancels a cast; 0 for never.                        | Creator  |
| `flinchMs`           | How long a hit target flinches, in milliseconds; 0 for no flinch.            | Creator  |
| `blinkMs`            | How long a player cannot be hit after a hit, in milliseconds; 0 for none.    | Creator  |
| `reviveBlinkMs`      | How long a player cannot be hit after a revive, in milliseconds; 0 for none. | Creator  |
| `threatPerDamage`    | Threat per point of damage dealt.                                            | Creator  |
| `threatPerHeal`      | Threat per point healed.                                                     | Creator  |
| `inCombatSeconds`    | Seconds after the last hit that someone counts as in combat.                 | Creator  |
| `regenIntervalMs`    | How often HP regenerates, in milliseconds.                                   | Creator  |
| `restBonus`          | Regeneration multiplier out of combat.                                       | Creator  |
| `maxTargetSpeed`     | The fastest anything moves, in pixels per second.                            | Hub only |
| `maxRewindMs`        | The most lag compensation a hit gets, in milliseconds.                       | Hub only |
| `earlyAttackFlag`    | Attacks refused for cooldown in a row before staff are told.                 | Hub only |

## controls

| Setting | What it does                                                                                                                                          | Proposed |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| `base`  | The buttons on their own. A trigger or bumper holding pad.quick.l or pad.quick.r switches the face buttons (and the D-pad on Auto-Switch) to the L or | Creator  |
| `l`     | The L quick slots, used while the button holding pad.quick.l is held.                                                                                 | Creator  |
| `r`     | The R quick slots, used while the button holding pad.quick.r is held.                                                                                 | Creator  |
| `dpad`  | D-Pad Slots. Auto-Switch: the D-pad uses the quick slots of the trigger that is held, else its own. Fixed: the D-pad always uses its own.             | Creator  |

## core-world

| Setting     | What it does                                                                              | Proposed |
| ----------- | ----------------------------------------------------------------------------------------- | -------- |
| `titleMap`  | The map shown behind the login and character screens; 0 is the first map.                 | Creator  |
| `titleLogo` | The hash of an uploaded logo image shown in place of the game name; empty shows the name. | Creator  |

## crafting

| Setting             | What it does                                                                              | Proposed |
| ------------------- | ----------------------------------------------------------------------------------------- | -------- |
| `reachSlack`        | Extra pixels a gatherer may drift from a node before the gather stops.                    | Creator  |
| `interruptOnDamage` | Damage taken while gathering stops the gather (nothing is taken, the node stays full).    | Creator  |
| `confirmFromRank`   | Gear of this grade rank or higher, or with upgrades, asks twice before it is taken apart. | Creator  |

## demo-world

| Setting         | What it does                                                              | Proposed       |
| --------------- | ------------------------------------------------------------------------- | -------------- |
| `seed`          | A new database gets the demo world (DEMO_WORLD=1 turns it on by default). | Test game only |
| `starterSkills` | Skills a new character knows, on its skill bar from key 1.                | Test game only |
| `starterItems`  | Items on a new character’s skill bar: the slot (0 is key 1) and the item. | Test game only |

## dungeons

| Setting         | What it does                                                                  | Proposed |
| --------------- | ----------------------------------------------------------------------------- | -------- |
| `statusSeconds` | Seconds between the clock updates a player in a dungeon gets.                 | Hub only |
| `sweepMs`       | Milliseconds between checks of the clocks, the grace times and who is inside. | Hub only |

## editor

| Setting               | What it does                                                                                                                                           | Proposed |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- |
| `leaseSeconds`        | How long a map edit lock lasts, in seconds; it renews while the map is open.                                                                           | Hub only |
| `locales`             | Languages the game is translated into besides the default one, for example fr.                                                                         | Creator  |
| `playerLocales`       | Languages players may pick in the game settings, besides the default one, for example fr. The language choice shows only when this is not empty and th | Creator  |
| `missingStrings`      | Whether publish warns about or blocks text with no default-language text.                                                                              | Creator  |
| `bulkMaxRows`         | The most rows one spreadsheet import or template run may hold.                                                                                         | Hub only |
| `playUrl`             | The address of the game client that Play from here opens.                                                                                              | Creator  |
| `codeOnPublish`       | Ask for the authenticator code when publishing from a trusted device (off: a trusted device is not asked).                                             | Creator  |
| `worldName`           | The name of the game in the saved files: they go in game/<this name>.                                                                                  | Creator  |
| `github`              | Save to GitHub: where the saved game is committed. The Save token is kept secret.                                                                      | Creator  |
| `appName`             | The name under the app icon and in the install window; empty uses the game name.                                                                       | Creator  |
| `appShortName`        | The name that fits under a phone icon (12 letters); empty shortens the name.                                                                           | Creator  |
| `appIcon`             | The app icon: a square picture from the asset library, at least 512 pixels wide.                                                                       | Creator  |
| `appThemeColour`      | The colour of the phone bar around the app; empty follows the UI theme.                                                                                | Creator  |
| `appBackgroundColour` | The colour behind the icon while the app opens; empty follows the UI theme.                                                                            | Creator  |
| `transferMaxMb`       | The largest game file an import takes, in megabytes.                                                                                                   | Hub only |

## enhancement

| Setting      | What it does                                                                                                                                           | Proposed |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- |
| `enabled`    | Whether players can use scrolls. Off: every attempt is refused, nothing is spent.                                                                      | Creator  |
| `worn`       | Whether a scroll can be used on gear that is worn (else only on gear in the bag).                                                                      | Creator  |
| `menuButton` | Show a Scrolls button in the menu (and the N key), so players can scroll anywhere and not only at a scroll smith. Off: only a scroll smith opens the w | Creator  |

## events

| Setting          | What it does                                                                                                                         | Proposed |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------ | -------- |
| `budget`         | How many commands one event run may carry out in one tick.                                                                           | Hub only |
| `runawayTicks`   | Ticks in a row a run may use its whole budget without waiting before it is stopped.                                                  | Hub only |
| `actRange`       | How far, in pixels, outside an event a player may stand to use it.                                                                   | Creator  |
| `promptMs`       | How long a run waits for its player to answer before it ends, in milliseconds.                                                       | Creator  |
| `callDepth`      | How many lists may be running inside one another (calls of common events).                                                           | Hub only |
| `scriptMs`       | How long one script may run, in milliseconds, before it is cut off; also how long the scripts of one event run may take in one tick. | Hub only |
| `scriptMemoryMb` | How much memory one script may use, in megabytes, before it is cut off.                                                              | Hub only |
| `scriptCommands` | How many commands one script may queue to run after it.                                                                              | Hub only |

## factions

| Setting           | What it does                                                                                                                                          | Proposed |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| `minLevel`        | The level a character needs to choose a side (owner: level 10).                                                                                       | Creator  |
| `separated`       | The things that stay within a side: chat lines, party invites, mail, trade and guild invites. Whispers and the auction house are left out, so friends | Creator  |
| `sharedLandMixes` | Of those, the ones that cross sides when both players stand in shared land (the Ashfen).                                                              | Creator  |
| `smallerSide`     | The small welcome gift for the smaller side (owner, W7).                                                                                              | Creator  |

## friends

| Setting           | What it does                                                                                                                                          | Proposed |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| `maxFriends`      | Places in a friend list before any expansion (design 16.1: 20).                                                                                       | Creator  |
| `maxExtraFriends` | The most places an expansion item can add on top of the base list.                                                                                    | Creator  |
| `maxBlocked`      | The most players one character can block.                                                                                                             | Creator  |
| `maxGroups`       | The most friend groups one character can use.                                                                                                         | Creator  |
| `groupNameLength` | The longest group name, in letters.                                                                                                                   | Creator  |
| `noteLength`      | The longest note on a friend, in letters.                                                                                                             | Creator  |
| `maxRequests`     | Requests one player can have waiting at once (to stop a flood).                                                                                       | Creator  |
| `maxSentRequests` | Requests one player can have waiting for an answer at once (to stop a flood).                                                                         | Creator  |
| `reaskSeconds`    | Seconds before a player can ask the same player again after taking a request back or being turned down (0: at once).                                  | Creator  |
| `requestDays`     | Days a request waits for an answer before it ends (0: never).                                                                                         | Creator  |
| `blockKinds`      | What a block stops: whisper, party.invite (party invitations), trade, mail, guild.invite (guild invitations) and chat (the blocked player’s lines are | Creator  |

## hints

| Setting   | What it does                          | Proposed |
| --------- | ------------------------------------- | -------- |
| `enabled` | Show first-time hints to new players. | Creator  |

## inventory

| Setting            | What it does                                                            | Proposed |
| ------------------ | ----------------------------------------------------------------------- | -------- |
| `storage`          | (no description in the code)                                            | Creator  |
| `expiry`           | (no description in the code)                                            | Creator  |
| `ammoAttackStat`   | The stat ammo attack adds to for the shot it is spent on.               | Creator  |
| `ledgerStackGrade` | Stacks of this grade and up keep their instance ids in the item ledger. | Creator  |
| `deathCharms`      | Items that, kept in the bag, are used up on death so it costs no EXP.   | Creator  |
| `levelGifts`       | Items given once when a character reaches a level (gift boxes).         | Creator  |

## items

| Setting           | What it does                                                       | Proposed |
| ----------------- | ------------------------------------------------------------------ | -------- |
| `collectionScope` | Whose collection list it is: each character, or the whole account. | Creator  |

## loot

| Setting               | What it does                                                               | Proposed |
| --------------------- | -------------------------------------------------------------------------- | -------- |
| `ownerSeconds`        | Seconds only the top damage dealer (or their party) may pick up the drops. | Creator  |
| `droppedOwnerSeconds` | Seconds an item a player drops stays theirs alone.                         | Creator  |
| `groundSeconds`       | Seconds an item stays on the ground before it is gone.                     | Creator  |
| `pickupRange`         | How near, in pixels, a player must stand to pick something up.             | Creator  |
| `spread`              | Pixels between the drops of one kill.                                      | Creator  |
| `maxPerMap`           | The most items on one map; past it the oldest goes.                        | Hub only |
| `dropRate`            | Server drop rate: every drop chance is multiplied by it.                   | Creator  |
| `goldRate`            | Server gold rate: every gold drop is multiplied by it.                     | Creator  |
| `levelGap`            | (no description in the code)                                               | Creator  |

## mail

| Setting          | What it does                                                                                                            | Proposed |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------- | -------- |
| `playerMail`     | Whether players can send mail to each other (system mail always works).                                                 | Creator  |
| `capacity`       | How much mail a mailbox holds. Player mail to a full mailbox is refused; system mail waits and arrives as room is made. | Creator  |
| `maxAttachments` | The most item stacks one player mail can carry.                                                                         | Creator  |
| `postage`        | Gold the sender pays to send one player mail (gone, not given to anyone).                                               | Creator  |
| `maxGold`        | The most gold one player mail can carry.                                                                                | Creator  |
| `subjectMax`     | Letters in a subject.                                                                                                   | Creator  |
| `bodyMax`        | Letters in a message.                                                                                                   | Creator  |
| `expireDays`     | How many days mail waits. It goes at the daily reset after that; unclaimed player mail goes back to its sender once.    | Creator  |
| `verifiedOnly`   | Players whose email is not confirmed cannot send player mail (play first, sign-up). Needs accounts.                     | Creator  |
| `requireMailbox` | Mail can be read and sent only at a mailbox (an NPC with the mail role or an event); else also from the menu.           | Creator  |

## mobs

| Setting         | What it does                                                                               | Proposed |
| --------------- | ------------------------------------------------------------------------------------------ | -------- |
| `aiHz`          | How many times a second each monster decides what to do.                                   | Hub only |
| `corpseMs`      | How long a dead monster stays on the map, in milliseconds.                                 | Creator  |
| `stuckMs`       | Milliseconds a monster may stand blocked before it is stuck (four times that going round). | Hub only |
| `unreachableMs` | Milliseconds a monster ignores a player it could not reach, while that player stays put.   | Creator  |
| `returnMs`      | Milliseconds a monster may walk home before it is put there.                               | Creator  |
| `fleeMs`        | Milliseconds a fleeing monster runs before it fights again.                                | Creator  |
| `bossBarMs`     | Milliseconds between a boss HP bar update to the players near it.                          | Hub only |
| `bossBarRange`  | Pixels: players within this distance of a boss in a fight see its HP bar.                  | Creator  |
| `spawnTries`    | Random points tried to place each monster a spawner makes.                                 | Hub only |

## movement

| Setting       | What it does                                                    | Proposed |
| ------------- | --------------------------------------------------------------- | -------- |
| `baseSpeed`   | Speed of a mover nobody set a speed for, in pixels per second.  | Creator  |
| `radius`      | Collision radius of a mover, in pixels.                         | Creator  |
| `maxInputMs`  | The longest client frame one input may cover, in milliseconds.  | Hub only |
| `slackMs`     | Input time a lagging client may bank before inputs are refused. | Hub only |
| `maxCommands` | Most commands one input message may carry.                      | Hub only |
| `historyMs`   | Position history kept for lag compensation, in milliseconds.    | Hub only |

## npcs

| Setting          | What it does                                                                 | Proposed |
| ---------------- | ---------------------------------------------------------------------------- | -------- |
| `talkRange`      | How near, in pixels, a player must stand to speak to an NPC.                 | Creator  |
| `leaveSlack`     | Pixels past the talk range a player may walk before a conversation ends.     | Creator  |
| `faceMs`         | How long an NPC keeps facing a player after a conversation, in milliseconds. | Creator  |
| `idleMinMs`      | The shortest stand between two walks, in milliseconds.                       | Creator  |
| `idleMaxMs`      | The longest stand between two walks, in milliseconds.                        | Creator  |
| `thinkMs`        | How often a guard or an escort looks around for enemies, in milliseconds.    | Hub only |
| `escortLingerMs` | How long an escort stays at its goal before it goes, in milliseconds.        | Creator  |
| `escortBodyMs`   | How long a fallen escort lies there before it goes, in milliseconds.         | Creator  |

## opening

| Setting         | What it does                                                                 | Proposed       |
| --------------- | ---------------------------------------------------------------------------- | -------------- |
| `seed`          | A new database gets the opening (GAME_WORLD=opening turns it on by default). | Test game only |
| `starterSkills` | Skills a new character knows, on its skill bar from key 1.                   | Creator        |
| `seededParts`   | The parts of the game already written. Leave this alone.                     | Test game only |
| `starterItems`  | Items on a new character’s skill bar: the slot (0 is key 1) and the item.    | Creator        |

## parties

| Setting            | What it does                                                                                                                                          | Proposed |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| `maxMembers`       | The most members in one party (design 16.2: six).                                                                                                     | Creator  |
| `inviteSeconds`    | Seconds an invite waits for an answer.                                                                                                                | Creator  |
| `membersCanInvite` | Whether any member may invite, not only the leader.                                                                                                   | Creator  |
| `defaultLootRule`  | The loot rule of a new party: shared (every member on the map may take a drop), free (anyone at once), round-robin (each drop in turn) or leader (the | Creator  |
| `exp`              | (no description in the code)                                                                                                                          | Creator  |
| `gold`             | (no description in the code)                                                                                                                          | Creator  |
| `offline`          | (no description in the code)                                                                                                                          | Creator  |
| `refreshMs`        | How often members hear changed HP and levels, in milliseconds.                                                                                        | Hub only |

## players

| Setting     | What it does                                                                                                      | Proposed |
| ----------- | ----------------------------------------------------------------------------------------------------------------- | -------- |
| `factsMs`   | How often facts others add to a player (party, guild) are read again.                                             | Hub only |
| `shareGear` | Players let others see their worn gear.                                                                           | Creator  |
| `nameTags`  | How name tags look. Players can still hide names in their settings window.                                        | Creator  |
| `staff`     | Staff name colours. The first role in the list a player has decides. Others only get the colours, never the role. | Creator  |
| `badgesOn`  | Show badges beside names for the whole game.                                                                      | Creator  |
| `badges`    | How each badge looks (per faction too: the faction rank badges give their own ids).                               | Creator  |

## quests

| Setting             | What it does                                                                                    | Proposed |
| ------------------- | ----------------------------------------------------------------------------------------------- | -------- |
| `maxActive`         | The most quests a character can have going at once.                                             | Creator  |
| `maxTracked`        | The most quests the on-screen tracker follows at once.                                          | Creator  |
| `partyRange`        | Pixels: a party quest counts a kill for the members this near the one who made it.              | Creator  |
| `pointer`           | Whether the game points an arrow at the next quest target (B8.19).                              | Creator  |
| `pointerBelowLevel` | Below this level, a character with no quest going is pointed at the next quest giver. 0: never. | Creator  |
| `pointerColor`      | The quest arrow's colour.                                                                       | Creator  |
| `pointerShape`      | The quest arrow's shape: arrow, triangle, chevron, pointer, diamond or dot.                     | Creator  |
| `pointerSize`       | Pixels: how big the quest arrow is drawn.                                                       | Creator  |
| `pointerOpacity`    | How solid the quest arrow is: 1 is solid, 0.1 nearly see-through.                               | Creator  |
| `pointerDistance`   | Pixels: how far from the character the quest arrow circles.                                     | Creator  |
| `pointerPulse`      | Whether the quest arrow gently pulses.                                                          | Creator  |
| `pointerOutline`    | A dark edge around the quest arrow, so it reads on bright ground.                               | Creator  |

## security

| Setting                   | What it does                                                                     | Proposed |
| ------------------------- | -------------------------------------------------------------------------------- | -------- |
| `sharedWindowDays`        | How far back logins from one device or network are compared, in days.            | Hub only |
| `deviceAccounts`          | Accounts on one device at which they are flagged for staff.                      | Hub only |
| `networkAccounts`         | Accounts on one network address at which they are flagged (a hint, never proof). | Hub only |
| `longSessionHours`        | Hours in play without a break before a connection is flagged.                    | Hub only |
| `longSessionCheckMinutes` | How often long sessions are looked for, in minutes.                              | Hub only |
| `flagEverySeconds`        | At most one stored flag per connection and kind this often.                      | Hub only |
| `retentionDays`           | Days logins and closed flags are kept.                                           | Hub only |

## sessions

| Setting                 | What it does                                                                | Proposed |
| ----------------------- | --------------------------------------------------------------------------- | -------- |
| `reconnectGraceSeconds` | Seconds a dropped player may come back to the same place.                   | Creator  |
| `combatLogoutSeconds`   | Seconds a character that just fought stays in the world after a disconnect. | Creator  |
| `idleTimeoutMinutes`    | Minutes without input before a player is disconnected.                      | Creator  |
| `testPlayIdleSeconds`   | Seconds a test play with nobody in it stays open.                           | Hub only |
| `idleCheckSeconds`      | How often idle players are looked for, in seconds.                          | Hub only |

## shops

| Setting          | What it does                                                                                                                        | Proposed |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------- | -------- |
| `sellPercent`    | The share of an item's value a shop pays, in percent (a shop can set its own).                                                      | Creator  |
| `maxQuantity`    | The most a player can buy or sell in one go.                                                                                        | Creator  |
| `buybackMinutes` | How long a sold item waits to be bought back, in minutes (it also goes at logout).                                                  | Creator  |
| `repeatGuardMs`  | A second buy of the same entry and amount this soon after the first is refused, so a double click cannot buy twice. 0 turns it off. | Creator  |

## skills

| Setting          | What it does                                                                                                                                           | Proposed |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- |
| `pointsPerLevel` | Skill points per level when classes is off.                                                                                                            | Creator  |
| `hotbarSlots`    | Hotbar slots per character: three bars of five on a touch screen.                                                                                      | Creator  |
| `baseAttackMs`   | The weapon attack time at which skills cast at their written times.                                                                                    | Creator  |
| `showUnlearned`  | Skills the player has not learned yet in the skill window: "hide" lists only the learned ones, "raisable" also the ones the player can learn now, "all | Creator  |
| `nearbyRadius`   | Players this many pixels from a caster see the cast.                                                                                                   | Hub only |
| `earlyCastLog`   | Casts refused for cooldown in a row before staff are told.                                                                                             | Hub only |

## status-effects

| Setting              | What it does                                                              | Proposed |
| -------------------- | ------------------------------------------------------------------------- | -------- |
| `drWindowMs`         | Crowd control within this many milliseconds of the last one is shortened. | Creator  |
| `drSteps`            | Percent of its time each next crowd control lasts; past the list, immune. | Creator  |
| `resistStat`         | The stat that shortens crowd control, in percent (at most 90).            | Creator  |
| `pvpDurationPercent` | Percent of crowd control time between players.                            | Creator  |
| `tickPowerStat`      | The caster stat that damage and heal ticks grow with (`tick_power`).      | Creator  |
| `auraIntervalMs`     | How often auras look for who is near, in milliseconds.                    | Hub only |

## summons

| Setting       | What it does                                                               | Proposed |
| ------------- | -------------------------------------------------------------------------- | -------- |
| `aiHz`        | How many times a second each summon decides what to do.                    | Hub only |
| `ownerCap`    | How many summons one owner may have at once, of every kind.                | Creator  |
| `turretCap`   | How many turrets one owner may have at once.                               | Creator  |
| `followerCap` | How many followers one owner may have at once.                             | Creator  |
| `decoyCap`    | How many decoys one owner may have at once.                                | Creator  |
| `mapCap`      | How many summons one map may hold at once; 0 for no limit.                 | Hub only |
| `stuckMs`     | Milliseconds a follower may be blocked before it is put next to its owner. | Hub only |

## targeting

| Setting           | What it does                                                                                                                                          | Proposed |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| `colors`          | The ring colour under a target, by relation (#rrggbb): enemy, friendly, neutral.                                                                      | Creator  |
| `range`           | How far away a target can be selected or cycled to, in pixels.                                                                                        | Creator  |
| `leashFactor`     | A selected target farther than this many times the range is dropped.                                                                                  | Creator  |
| `autoTarget`      | With nothing selected in reach, attacks and skills take the nearest valid target in their range.                                                      | Creator  |
| `requireTarget`   | Attacks and skills aimed at enemies need a target: with none in reach they do nothing and cost nothing. Off, they go along the way you face.          | Creator  |
| `facingArc`       | Picked automatically, targets within this many degrees of the facing come first.                                                                      | Creator  |
| `attackOnSelect`  | Selecting an enemy starts hitting it while it is in reach, until it dies or the player walks away.                                                    | Creator  |
| `tapGroundClears` | Tapping or clicking where there is no target (the ground) clears the target.                                                                          | Creator  |
| `targetPanel`     | The target panel: the target's level and a big HP bar at the top of the screen, with a Clear button beside it on a phone. Off, the monster's own name | Creator  |
| `cycleCount`      | How many nearby targets the cycle key goes through, nearest first.                                                                                    | Creator  |

## Server (the game's server process)

| Setting                    | What it does                                                                                                                               | Proposed       |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | -------------- |
| `minClientBuild`           | The oldest game client build that may connect; older ones are asked to update. A build of the web client has its number in its build.json. | Creator        |
| `maintenance`              | (no description in the code)                                                                                                               | Creator        |
| `hub`                      | (no description in the code)                                                                                                               | Not the game's |
| `mail`                     | (no description in the code)                                                                                                               | Not the game's |
| `handshakeTimeoutMs`       | How long a new connection has to say hello, in milliseconds.                                                                               | Hub only       |
| `connectionTimeoutMs`      | A connection that sends nothing for this long is dropped, in milliseconds; 0 never.                                                        | Hub only       |
| `maxViolations`            | Bad messages (a score that fades) at which a connection is closed.                                                                         | Hub only       |
| `flagViolations`           | The score at which a connection is flagged for staff.                                                                                      | Hub only       |
| `violationDecayPerSecond`  | How fast the score fades, per second, so honest lag is forgiven.                                                                           | Hub only       |
| `defaultRateLimit`         | Each message type, per connection, unless it sets its own. New connections.                                                                | Hub only       |
| `connectionRateLimit`      | All messages of one connection together. New connections.                                                                                  | Hub only       |
| `connectRateLimit`         | New connections from one address. Addresses seen after the change.                                                                         | Hub only       |
| `maxConnectionsPerAddress` | Connections one address may have open at once; 0 for no cap.                                                                               | Hub only       |
| `routeRateLimits`          | Limits that replace a route's own, by "METHOD /api/<module><path>".                                                                        | Hub only       |
| `trustProxy`               | Proxies in front of the server (0: none, 1: one TLS proxy). Too high lets players fake their address.                                      | Hub only       |
| `maxPayloadBytes`          | The largest message a game client may send, in bytes.                                                                                      | Hub only       |
| `tickRate`                 | Simulation steps per second.                                                                                                               | Hub only       |
| `overload`                 | Under overload, logins stop and work is shed.                                                                                              | Hub only       |
| `interest`                 | What each player is sent about: the cells around them.                                                                                     | Hub only       |
| `writeBehindMs`            | How often changed game state is saved, in milliseconds.                                                                                    | Hub only       |
| `resetClock`               | When daily and weekly limits reset.                                                                                                        | Creator        |
| `sessionHeartbeatMs`       | How often this server says its players are still here, in milliseconds.                                                                    | Hub only       |
| `sessionStaleMs`           | A player whose server has not said so for this long is free to log in again.                                                               | Hub only       |
| `logLevel`                 | How much the server writes to its log.                                                                                                     | Hub only       |
| `defaultLocale`            | The language text falls back to, for example en.                                                                                           | Creator        |
