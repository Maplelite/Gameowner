/** The island story's game text (plain, short English), by string key (G5). */
export function storyStrings(): Record<string, string> {
  return {
    // Main quests MS-01 to MS-14 (names, summaries and the step lines).
    'opening.quest.ms01.name': 'First Light',
    'opening.quest.ms01.summary': 'You wake up in Tidewick. A black and white cat is watching you.',
    'opening.quest.ms01.s1': 'Find Nell at the beach gate.',
    'opening.quest.ms02.name': 'Welcome to Tidewick',
    'opening.quest.ms02.summary': 'Nell sends you to the village elder.',
    'opening.quest.ms02.s1': 'Follow the minimap mark to Elder Hobb.',
    'opening.quest.ms03.name': 'Sticks and Slimes',
    'opening.quest.ms03.summary': 'Tide Slimes are cheap to beat and good for the first kills.',
    'opening.quest.ms03.s1': 'Kill 6 Tide Slimes on the beach.',
    'opening.quest.ms04.name': 'Pick It Up',
    'opening.quest.ms04.summary': 'Dorran needs slime jelly for his shop.',
    'opening.quest.ms04.s1': 'Collect 5 Slime Jelly. Pick each one up.',
    'opening.quest.ms05.name': 'A Snack for the Elder',
    'opening.quest.ms05.summary': 'Marta sells Fish Skewers. The elder is hungry.',
    'opening.quest.ms05.s1': 'Buy a Fish Skewer and take it to Hobb.',
    'opening.quest.ms06.name': 'Five Doors',
    'opening.quest.ms06.summary': 'Five teachers can each tell you what your stats need.',
    'opening.quest.ms06.s1': 'Talk to Corwin, Ione, Rusk, Mags and Brother Aldo.',
    'opening.quest.ms07.name': 'Petal Meadow',
    'opening.quest.ms07.summary': 'Odo wants the meadow cleared of bunnies and beetles.',
    'opening.quest.ms07.s1': 'Kill 8 Meadow Bunnies and 6 Dew Beetles.',
    'opening.quest.ms07.s2': 'Drink a Petal Tonic.',
    'opening.quest.ms08.name': "Saro's Big News",
    'opening.quest.ms08.summary': 'Saro has news for everyone on the island.',
    'opening.quest.ms08.s1': 'Find Saro and say hello.',
    'opening.quest.ms09.name': 'A Letter with a Paw Print',
    'opening.quest.ms09.summary': 'Oona has post for you. It is not a normal letter.',
    'opening.quest.ms09.s1': 'Get the postcard from the post office, then take it to Hobb.',
    'opening.quest.ms10.name': 'Herbs and a Mortar',
    'opening.quest.ms10.summary': 'Wenna wants honeycomb for her herb garden.',
    'opening.quest.ms10.s1': 'Collect 6 Honeycomb from the bees in the meadow.',
    'opening.quest.ms10.s2': 'Talk to Wenna.',
    'opening.quest.ms11.name': 'Mossy Cave',
    'opening.quest.ms11.summary': 'Gus needs the cave cleared. Bring a friend if you can.',
    'opening.quest.ms11.s1': 'Kill 10 Cave Rats, 8 Cave Bats and Old Gnawtooth.',
    'opening.quest.ms12.name': 'Grey in the Orchard',
    'opening.quest.ms12.summary': 'Grey slimes have crept out of the Old Orchard.',
    'opening.quest.ms12.s1': 'Kill 10 Ash Slimes and collect 5 Grey Ash.',
    'opening.quest.ms12.s2': 'Show the grey ash to Brother Aldo.',
    'opening.quest.ms13.name': 'Hollowbough',
    'opening.quest.ms13.summary': 'Something wild walks in the Hollow of the Old Orchard.',
    'opening.quest.ms13.s1':
      'Enter the Orchard Heart by the door in the Hollow and beat Hollowbough. Then report to Liesl.',
    'opening.quest.ms14.name': 'Kichi Speaks',
    'opening.quest.ms14.summary':
      'Your teacher has picked your family. The cat has something to say.',
    'opening.quest.ms14.s1': 'Let Kichi speak.',

    // The waking scene (E1).
    'opening.event.e0.1': 'Rain on a city street. The lights blur in the puddles.',
    'opening.event.e0.2': 'A black and white cat sits in the middle of the crosswalk.',
    'opening.event.e0.3': 'Headlights. You step into the road.',
    'opening.event.e0.4': 'White.',
    'opening.event.kichi.mrrp': 'Mrrp.',
    'opening.event.e1.1': 'Dawn. Sun on the water. The sound of the sea.',
    'opening.event.e1.2': "You don't remember how you got here.",
    'opening.event.e1.3': 'Something is watching you.',
    'opening.event.e1.4':
      'A black and white cat sits on a crate. It looks at you as if you are late.',
    // Kichi's walk (the touch steps).
    'opening.event.touch.1': 'The cat hops ahead, then looks back at you.',
    'opening.event.touch.2': 'The cat sits down on the path and waits.',
    'opening.event.touch.3': 'The cat trots on toward the gate.',

    // Teacher tips (E2): each names the stat line, then a choice.
    'opening.event.choice.more': 'Tell me more',
    'opening.event.choice.thanks': 'Thanks',
    'opening.event.teacher.bye':
      'Off you go. At level 10, the class halls in your capital will test you.',
    'opening.event.teacher.corwin':
      'Twenty in your main stat, child. Might, and a stubborn streak.',
    'opening.event.teacher.corwin.more': 'Sword, axe or mace: the heavy kit wants Might.',
    'opening.event.teacher.ione': 'Arcana. And curiosity.',
    'opening.event.teacher.ione.more': 'Staffs and wands answer to Arcana. Read a lot.',
    'opening.event.teacher.rusk': 'Finesse. And patience.',
    'opening.event.teacher.rusk.more': 'Bows and spears need steady hands. Wait for your shot.',
    'opening.event.teacher.mags': 'Finesse. And a light touch.',
    'opening.event.teacher.mags.more': 'Daggers and slings reward a light touch.',
    'opening.event.teacher.aldo': 'Spirit, and a kind heart. Mostly Spirit.',
    'opening.event.teacher.aldo.more':
      'Healers need Spirit above all. Be patient with your friends.',

    // Kichi speaks (E5).
    'opening.event.teacher.name': 'Your teacher',
    'opening.event.e5.1': 'The cat looks up at you.',
    'opening.event.e5.2': 'Good.',
    'opening.event.e5.3': 'Now you may go.',
    'opening.event.e5.4':
      '...It talked. Thirty years on this island, and it never once talked to me.',

    // The postcard.
    'opening.mail.postcard.sender': 'Oona Quill',
    'opening.mail.postcard.subject': 'A letter with a paw print',
    'opening.mail.postcard.body': 'It is blank but for a paw print.',

    // Items of the story.
    'opening.item.paper_postcard': 'Paw Print Postcard',
    'opening.item.paper_postcard.about': 'Blank but for a paw print.',
    'opening.item.kichi_bell': "Kichi's Bell",
    'opening.item.kichi_bell.about':
      'A small bell on a red cord. The cat does not seem to mind it.',
  };
}
