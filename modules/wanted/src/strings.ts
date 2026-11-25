export const WANTED_STRINGS: Record<string, string> = {
  'wanted.role.board': 'Wanted Board',
  'wanted.notice.posted': 'Bounty of {gold} gold posted on {name}.',
  'wanted.notice.collected': 'You collected {gold} gold in bounties on {name}. It is in your mail.',
  'wanted.mail.sender': 'Wanted Board',
  'wanted.mail.collected.subject': 'Bounty: {name}',
  'wanted.mail.collected.body':
    'You defeated {name}. Bounty {gold} gold, gold tax {tax}. Here is {get} gold.',
  'wanted.mail.returned.subject': 'Bounty unclaimed: {name}',
  'wanted.mail.returned.body':
    'No one collected your bounty on {name} in time. Here is {get} gold back (gold tax {tax}).',
  'wanted.error.off': 'The wanted board is closed.',
  'wanted.error.closed': 'Speak to a wanted board to post a bounty.',
  'wanted.error.who': 'No player called {name}.',
  'wanted.error.not_killer':
    'You can only post a bounty on someone who defeated you in the last {hours} hours.',
  'wanted.error.gold': 'A bounty is at least {min} gold.',
  'wanted.error.not_enough_gold': 'You do not have enough gold.',
  'wanted.error.failed': 'That did not work. Try again.',
  'wanted.ui.title': 'Wanted Board',
  'wanted.ui.nobody': 'No one is wanted right now.',
  'wanted.ui.total': '{gold} gold',
  'wanted.ui.count': 'Bounties: {n}',
  'wanted.ui.mine': 'yours: {gold}',
  'wanted.ui.post': 'Post a bounty',
  'wanted.ui.on': 'On',
  'wanted.ui.gold': 'Gold',
  'wanted.ui.post_do': 'Post',
  'wanted.ui.post_ask': 'Post a bounty of {gold} gold on {name}? The gold is taken now.',
  'wanted.ui.yes': 'Post',
  'wanted.ui.no': 'Back',
  'wanted.ui.rules':
    'Whoever defeats them collects it, less the gold tax ({rate}%). Unclaimed after {hours} hours, it comes back to you, less the tax.',
  'wanted.ui.no_killers':
    'You can post a bounty on someone who defeated you in PvP in the last day.',
  'wanted.ui.hours_left': '{hours}h left',
};
