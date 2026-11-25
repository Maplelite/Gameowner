import type { StringTable } from '@mmorpg/sdk';
import type { AccountSettings } from './settings.js';

/**
 * The privacy policy, the terms of service and the account deletion page (B3.2b), served
 * by the game server so the store listing can link to them. Drafted for the owner with no
 * legal review (owner, privacy-terms-authorship); the retention numbers are the design's
 * defaults for the operator to review against local law (design 2.26.7). The text is in
 * the string table, so the editor's Text tab can change or translate it; raise
 * `termsVersion` or `privacyVersion` when it changes, and players accept it again.
 *
 * A section body is paragraphs split by a blank line; lines starting with "- " make a
 * list. Links and email addresses become links.
 */
export type LegalPage = 'privacy' | 'terms' | 'delete';

export const LEGAL_PAGES: Record<LegalPage, string[]> = {
  privacy: [
    'who',
    'collect',
    'why',
    'shared',
    'kept',
    'cookies',
    'rights',
    'children',
    'security',
    'changes',
  ],
  terms: [
    'agreement',
    'who',
    'account',
    'play',
    'items',
    'purchases',
    'ending',
    'liability',
    'changes',
    'contact',
  ],
  delete: ['game', 'web', 'what', 'undo'],
};

export const LEGAL_STRINGS: Record<string, string> = {
  'accounts.legal.version': 'Version {version}. {effective}',
  'accounts.legal.effective': 'In effect from {date}.',
  'accounts.legal.unset': '(not filled in yet)',
  'accounts.legal.links': 'Privacy policy: {privacyUrl} · Terms of service: {termsUrl}',

  'accounts.legal.privacy.title': '{game} privacy policy',
  'accounts.legal.privacy.who.heading': 'Who runs {game}',
  'accounts.legal.privacy.who.body':
    '{game} is run by {operator}, a private person, who decides what happens to your data. Write to {contact} about anything in this policy. {address}',
  'accounts.legal.privacy.collect.heading': 'What we keep',
  'accounts.legal.privacy.collect.body': `- Your account: your email address, a scrambled form (hash) of your password and of your second password if you set one, which versions of these terms and this policy you accepted and when, and when you passed the age check. We do not keep your birth date or the country you named.
- Signing in: when you signed in, your network (IP) address, your browser's name, and a random number your browser keeps for us (a device cookie), stored scrambled.
- If you sign in with Google, Discord or another service: which service, the number it uses for you, and the email it gives us. We keep none of its passwords or keys.
- Your characters: their names, looks, stats, levels, gold, fame and what they own, and the records of gold and fame changes.
- If you chat, send mail or report someone, what you wrote.
- If you buy something, what you bought and when. The payment itself is handled by Google Play or Xsolla, who keep your card details; we never see them.
- If you turn on notifications, the token your phone or browser gives us to send them.`,
  'accounts.legal.privacy.why.heading': 'Why we keep it',
  'accounts.legal.privacy.why.body': `- To run your account and the game you signed up for, and to send you account emails (confirming your email, resetting a password, deleting the account).
- To keep the game fair and safe: staff can see when several accounts sign in from the same device or network, and records of cheating or abuse. Nothing is punished automatically.
- Notifications only if you turn them on, and you can turn them off at any time.

We show no ads, use no tracking or analytics companies, and never sell your data.`,
  'accounts.legal.privacy.shared.heading': 'Who else sees it',
  'accounts.legal.privacy.shared.body': `- Other players see your characters' names, looks and levels, and what you say in public chat.
- Our server and its backups are in the United States.
- Services that work for us and see only what they need: the email service that sends account emails; Google Play Billing for purchases in the Android app, and Xsolla for card payments on the website (Xsolla is the seller of record); Google or Discord, if you sign in with them; Firebase in the Android app and your browser's push service, only if you turn notifications on.
- Authorities, only where the law requires it.`,
  'accounts.legal.privacy.kept.heading': 'How long we keep it',
  'accounts.legal.privacy.kept.body': `- Your account and characters: until you delete them. A deleted character can be restored for {characterDays} days, then it is removed.
- A deleted account can be kept by signing in within {deletionDays} days. After that it is removed with its characters, sign-in records and everything linked to it, and logs keep no name or email. Backups are kept {backupDays} days, so deleted data is gone from them within {goneDays} days.
- Sign-in sessions end after {sessionDays} days; a trusted device (its network address, browser name and scrambled device and trust codes) is kept until its trust ends: after {trustedDeviceDays} days, or when you remove it, change your password or turn off two-step, or the account is deleted; failed sign-in counts after a day; the list of devices and networks staff can see after 90 days.
- Chat and private messages: 30 days. Reports: until they are resolved, then 90 days.
- Purchase records: as long as tax law requires, without your name once the account is deleted.`,
  'accounts.legal.privacy.cookies.heading': 'Cookies',
  'accounts.legal.privacy.cookies.body':
    'We use two cookies, both needed for the game to work: one keeps you signed in, and one (the device cookie) helps protect your account and keeps one character in play per device. If you choose Trust this device when you enter your authenticator code, a third cookie (the trust cookie) lets this browser sign in without the code for a number of days; you can remove it any time in your account settings. While you sign in with another service, a short-lived cookie keeps that sign-in safe. There are no tracking or advertising cookies.',
  'accounts.legal.privacy.rights.heading': 'Your rights',
  'accounts.legal.privacy.rights.body': `You can ask for a copy of your data, have it corrected, object to how we use it, take it elsewhere, or have it deleted. Delete your account in the game, or from {deleteUrl}. For anything else write to {contact}; we answer within a month. If you are in the European Union or the United Kingdom, you can also complain to your data protection authority.`,
  'accounts.legal.privacy.children.heading': 'Age',
  'accounts.legal.privacy.children.body':
    'You must be at least {minimumAge}, or older where the law of your country sets a higher age for online services. We ask your birth date and country when you sign up and keep only that the check passed.',
  'accounts.legal.privacy.security.heading': 'Security',
  'accounts.legal.privacy.security.body':
    'Passwords and sign-in tokens are stored only in scrambled form, and the game talks to its server over encrypted connections.',
  'accounts.legal.privacy.changes.heading': 'Changes',
  'accounts.legal.privacy.changes.body':
    'When this policy changes, its version goes up and you are asked to accept the new one before you play again.',

  'accounts.legal.terms.title': '{game} terms of service',
  'accounts.legal.terms.agreement.heading': 'The agreement',
  'accounts.legal.terms.agreement.body':
    'These terms are between you and {operator}, a private person who runs {game}. By creating an account you accept them and the privacy policy ({privacyUrl}).',
  'accounts.legal.terms.who.heading': 'Who may play',
  'accounts.legal.terms.who.body':
    'You must be at least {minimumAge}, or older where the law of your country sets a higher age for online services. You may have more than one account, but play only one at a time on a device.',
  'accounts.legal.terms.account.heading': 'Your account',
  'accounts.legal.terms.account.body':
    'Keep your password and second password to yourself. You are responsible for what happens on your account. Do not sell, trade or share accounts.',
  'accounts.legal.terms.play.heading': 'Fair play',
  'accounts.legal.terms.play.body': `- No cheats, bots, modified clients or using bugs to get ahead. Report bugs instead.
- No harassment, hate, threats or scams against other players or staff.
- Staff may warn, mute, suspend or close accounts that break these rules. Shared devices and networks are only looked at by staff and never punished automatically.`,
  'accounts.legal.terms.items.heading': 'Items and game money',
  'accounts.legal.terms.items.body':
    'Items, gold and other game currencies have no value outside the game and cannot be exchanged for money with us. You get the right to use them in the game, not ownership. We may change how they work to keep the game balanced.',
  'accounts.legal.terms.purchases.heading': 'Purchases',
  'accounts.legal.terms.purchases.body': `- In the Android app you buy through Google Play only; on the website through Xsolla, who sells to you and handles taxes, including EU VAT.
- Refunds are given only where the law or the store requires them. A refunded purchase is taken back from your account, even if your balance goes below zero, and the shop stays closed to you until it is back at zero.
- A chargeback (asking your bank to reverse a payment) suspends the account until a moderator reviews it.
- Purchases are delivered at once. In the European Union and the United Kingdom you agree to that when you buy, which ends the 14-day right to withdraw.`,
  'accounts.legal.terms.ending.heading': 'Ending',
  'accounts.legal.terms.ending.body':
    'You can delete your account at any time (see {deleteUrl}). We may close accounts that break these terms, or end the game with notice in the game.',
  'accounts.legal.terms.liability.heading': 'Liability',
  'accounts.legal.terms.liability.body':
    'The game is offered as it is and may be down for maintenance or have bugs. We are not liable for losses beyond what the law allows us to limit. Nothing here takes away rights you have as a consumer where you live.',
  'accounts.legal.terms.changes.heading': 'Changes',
  'accounts.legal.terms.changes.body':
    'When these terms change, their version goes up and you are asked to accept the new one before you play again.',
  'accounts.legal.terms.contact.heading': 'Contact',
  'accounts.legal.terms.contact.body': 'Write to {contact}. {address}',

  'accounts.legal.delete.title': 'Deleting your {game} account',
  'accounts.legal.delete.game.heading': 'In the game',
  'accounts.legal.delete.game.body':
    'Log in and choose Delete account on the character screen, then type your password.',
  'accounts.legal.delete.web.heading': 'Without the game',
  'accounts.legal.delete.web.body':
    'Open {requestUrl}, type the email of your account, and open the link we send to it.',
  'accounts.legal.delete.what.heading': 'What is deleted',
  'accounts.legal.delete.what.body': `- Your account and every character on it, with everything linked to them: sign-in records, settings, items and messages.
- Logs keep what happened without your name or email.
- Purchase records are kept as long as tax law requires, without your name.
- Backups are kept {backupDays} days, so the data is gone from them within {goneDays} days.`,
  'accounts.legal.delete.undo.heading': 'Changing your mind',
  'accounts.legal.delete.undo.body':
    'The account is signed out everywhere at once and removed after {deletionDays} days. Until then you can log in and choose Keep my account.',
};

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Escaped text with links and email addresses made into links. */
function inline(text: string): string {
  return escape(text).replace(
    /(\bhttps?:\/\/[^\s<]+[^\s<.,;)]|(?<![\w/])\/api\/[^\s<]+[^\s<.,;)])|\b([\w.+-]+@[\w-]+(?:\.[\w-]+)+)/g,
    (_m, url: string | undefined, mail: string | undefined) =>
      url ? `<a href="${url}">${url}</a>` : `<a href="mailto:${mail}">${mail}</a>`,
  );
}

function block(text: string): string {
  return text
    .split(/\n\s*\n/)
    .map((para) => {
      const lines = para.split('\n').filter((l) => l.trim() !== '');
      if (lines.length > 0 && lines.every((l) => l.startsWith('- '))) {
        return `<ul>${lines.map((l) => `<li>${inline(l.slice(2))}</li>`).join('')}</ul>`;
      }
      return `<p>${inline(lines.join(' '))}</p>`;
    })
    .join('\n');
}

/** Where the pages live, for links between them. */
export interface LegalLinks {
  privacyUrl: string;
  termsUrl: string;
  deleteUrl: string;
  /** The client screen that asks for an email and mails a deletion link. */
  requestUrl: string;
}

/** The values the text fills in, from the settings the owner fills in. */
export function legalParams(
  s: AccountSettings,
  links: LegalLinks,
  strings: StringTable,
): Record<string, string | number> {
  const unset = strings.t('accounts.legal.unset');
  return {
    game: s.legal.gameName,
    operator: s.legal.operatorName || unset,
    contact: s.legal.contactEmail || unset,
    address: s.legal.address,
    minimumAge: s.minimumAge,
    deletionDays: s.deletionDays,
    backupDays: s.legal.backupDays,
    goneDays: s.deletionDays + s.legal.backupDays,
    sessionDays: s.sessionDays,
    trustedDeviceDays: s.trustedDeviceDays,
    characterDays: s.legal.characterDays,
    ...links,
  };
}

/** One page as a whole HTML document. */
export function renderLegal(
  page: LegalPage,
  s: AccountSettings,
  params: Record<string, string | number>,
  strings: StringTable,
): string {
  const t = (key: string) => strings.t(`accounts.legal.${key}`, params);
  const version = page === 'terms' ? s.termsVersion : page === 'privacy' ? s.privacyVersion : '';
  const effective = s.legal.effectiveDate
    ? strings.t('accounts.legal.effective', { date: s.legal.effectiveDate })
    : '';
  const sections = LEGAL_PAGES[page]
    .map(
      (id) => `<h2>${inline(t(`${page}.${id}.heading`))}</h2>\n${block(t(`${page}.${id}.body`))}`,
    )
    .join('\n');
  const title = t(`${page}.title`);
  return `<!doctype html>
<html lang="${escape(strings.defaultLocale)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<style>
body { max-width: 44rem; margin: 0 auto; padding: 1rem; font: 16px/1.5 system-ui, sans-serif; color: #1d2230; background: #fff; }
h1 { font-size: 1.6rem; } h2 { font-size: 1.15rem; margin-top: 1.6rem; }
footer { margin-top: 2rem; font-size: 0.9rem; color: #5a6275; }
@media (prefers-color-scheme: dark) { body { color: #e8ebf2; background: #12151c; } a { color: #9cc2ff; } footer { color: #aab1c2; } }
</style>
</head>
<body>
<h1>${escape(title)}</h1>
${version ? `<p>${inline(strings.t('accounts.legal.version', { version, effective }))}</p>` : ''}
${sections}
<footer>${inline(strings.t('accounts.legal.links', params))}</footer>
</body>
</html>
`;
}
