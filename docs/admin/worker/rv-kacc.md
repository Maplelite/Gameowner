# Worker block rv-kacc: security review and finish kacc, "One Kichi account for the hub and every hosted game"

Branch `worker/rv-kacc`. Read docs/admin/worker/review-block.md and follow it for the branch `worker/kacc`.
Its brief is docs/admin/worker/kacc.md. You may change only the files listed for `rv-kacc` in
docs/admin/worker-blocks.json (the same files as kacc).

This is accounts and security code that ships to the owner's live site at 6 am PST: review it as an
attacker would before anything else. Session cookie scope and flags; what a hostile or broken hosted game
can do with the shared session at the hub or at other games; how a game proves itself to the hub when it
checks a session; staleness after sign-out; CSRF on every write across subdomains (SameSite=Lax is
site-wide); open redirects in sign-in and sign-out returns; the two-step step-up through the hub (replay,
a code for one account used for another, one game asking about another game's player); the editor's and
the painter's sign-in; rate limits and audit entries. Then the owner's words: signed in at the hub is
signed in on every game's website, /play, /editor/ and painter, at PC and phone size, with no button and
no second sign-in; sign-out reaches everywhere; no game shows its own password, sign-up or two-step;
the hub has no editor, painter or game of its own. Fix every real finding with a test that fails without
the fix, run every check and the e2e files hub-kichi-sign-in, hub-beta-path, web-update, website,
creator-hub and hub-launch-stop, and say plainly in the report what is left.
