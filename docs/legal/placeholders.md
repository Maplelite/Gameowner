# Legal placeholders

The owner asked for editable placeholders in every legal place, to fill in later (31 October:
"Add place holders we can edit later in all legal places"; "Don't worry about legal stuff
yet"). This file lists each one and where to change it. Later blocks add their own here.

## Names and contact (accounts module settings, `legal`)

Edited in the editor's settings screen (B4.2c): log in to the editor with two-step sign-in
on an account with the `admin` role, open **Settings**, pick **accounts**, fill in the
`legal` fields and press **Save accounts**. The pages and emails use the new values at
once; no restart. Each change is in the audit log. Empty values show "(not filled in yet)"
on the pages, and a production server warns at start until they are filled in.

| Setting                          | What it is                                                   | Now                                                  |
| -------------------------------- | ------------------------------------------------------------ | ---------------------------------------------------- |
| `legal.gameName`                 | The game's name on the pages, emails and two-factor label    | Sample Realm (working title until the lore names it) |
| `legal.operatorName`             | The owner's legal name (the owner sells the game personally) | empty                                                |
| `legal.contactEmail`             | The contact address on the policies                          | empty                                                |
| `legal.address`                  | A postal address, where one is listed                        | empty                                                |
| `legal.effectiveDate`            | The date the policies take effect                            | empty                                                |
| `legal.backupDays`               | Days deleted data can stay in backups                        | 30                                                   |
| `legal.siteUrl`                  | The server's public address, for links on the pages          | empty (same server)                                  |
| `termsVersion`, `privacyVersion` | Raise one to ask every player to accept again                | first versions                                       |

## Ages (accounts module settings)

The minimum age (13) and the higher ages some European countries set (the per-country
table) are settings with defaults for the operator to check against local law. They are in
the same **accounts** form of the settings screen (`minimumAge`, `minimumAgeByCountry`,
`ageRetryHours`).

## Policy and terms text (string table)

Every heading and paragraph of the privacy policy, the terms and the deletion page is a
string key under `accounts.legal.*` (privacy, terms, delete), drafted by Claude to match what
the engine does, with no legal review (owner's choice). Edit or translate them in the editor's
Text tab. The text reads the names above, so it changes when they are filled in.

## Store forms

- `docs/legal/play-data-safety.md`: the Google Play data-safety answers, and where each kind
  of kept data lives. To check before the Play listing.

## Still to come (later blocks, from the "Before launch" list in PLAN.md)

- Published odds for paid random items (B7.11).
- EU VAT handling and prices per currency for the cash shop (B7.11).
- Receipts naming the operator (B7.11).
