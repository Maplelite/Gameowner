/**
 * The world's towns and maps, levels 10 to 100, as the Project's design writes them
 * (plans/settlement-npcs.md, world-monsters-by-map.md, world-maps-added.md; imported 19
 * November). One line each, so the owner can read and change them:
 *
 * - `T code | Name | kind | biome | services | named people (;-separated)`: a town.
 * - `@ town` starts a run of maps leading out of that town (`candlemere` and `saffron` are the
 *   capitals already built). Each map joins the one before it; the first joins the town.
 * - `[flag]Name | level | monsters [| > parent]`: a map. Flags: `C` contested, `H` hidden,
 *   `D` dungeon, `R` raid. `> parent` joins it to that map instead (a side branch).
 * - A monster is `[recolour:]kind@level`; `*Name=…` a field mini-boss, `!Name=…` a dungeon or
 *   raid boss. Kinds are in kinds.ts.
 */
export const WORLD = `
T pinefall | Pinefall | village | dark | St Gs Wp Ar Cr In Qb Mt | Foreman Brann; Elder Wynn
T ochrewell | Ochre Well | village | sand | St Gs Wp Ar Cr In Qb Mt | Dig-mistress Ama; Elder Kofi
T greywatch | Greywatch | camp | ash | St Gs In Bf Qb | Commander Strake
T sunpost | Sunpost | camp | ash | St Gs In Bf Qb | Commander Merrow
T frostgate | Frostgate | city | snow | St Gs Wp Ar En Bf Gw Pt Mt Tr In Qb | Warden of Frostgate
T icewharf | Icewharf | city | snow | St Gs Wp Ar En Bf Gw Pt Mt Tr In Qb | Warden of Icewharf
T coldwell | Coldwell | neutral | snow | St Gs Ah Cr Sa In Qb | Hesper Coal; Stylist Ivo; Grothak
T sandhaven | Sandhaven | city | sand | St Gs Wp Ar En Bf Gw Pt Mt Tr In Qb | Warden of Sandhaven
T duneharbor | Duneharbor | city | sand | St Gs Wp Ar En Bf Gw Pt Mt Tr In Qb | Warden of Duneharbor
T bazaar | Grand Bazaar | neutral | sand | St Gs Ah Cr Sa Pt Tr In Qb | Zahir; Auctioneer Faruq; Stylist Nadira; Chief Ssareth
T deepmine | Deepmine | camp | stone | St Gs Cr In | Foreman Dunn
T stormlanding | Stormlanding | city | coast | St Gs Wp Ar Jb En Bf Gw Mt Tr In Qb | Captain of Stormlanding
T tidefort | Tidefort | city | coast | St Gs Wp Ar Jb En Bf Gw Mt Tr In Qb | Captain of Tidefort
T driftport | Driftport | neutral | coast | St Gs Ah Cr Sa Tr In Qb | Old Kettle; Stylist Lilo
T gingerspire | Gingerspire | town | grass | St Gs Pt In Qb | Toy Shop Owner
T sugarport | Sugarport | town | grass | St Gs Pt In Qb | Toy Shop Owner
T clocksquare | Clock Square | neutral | stone | St Gs Ah Cr En In Qb | Tock; Kichi
T silverhelm | Silverhelm | city | grass | St Gs Wp Ar Jb Ah Cr En Bf Gw Sa Pt Mt Tr In Qb Ms | Lord of Silverhelm
T goldcolumn | Goldcolumn | city | grass | St Gs Wp Ar Jb Ah Cr En Bf Gw Sa Pt Mt Tr In Qb Ms | Lord of Goldcolumn
T marblecross | Marblecross | neutral | stone | St Gs Ah Cr Sa Pt Mt Tr In Qb | Mother Fleece; Lord Kestrel; Auctioneer Corvin; Stylist Aurea; The Rat King
T lanternhook | Lanternhook | village | dark | St Gs In Qb | Reeve of Lanternhook
T mirewatch | Mirewatch | village | dark | St Gs In Qb | Reeve of Mirewatch
T ferrymansrest | Ferryman's Rest | neutral | dark | St Gs Cr Tr In | The Ferryman; Freed Hero Maddox
T brassward | Brass Ward | city | stone | St Gs Wp Ar En Bf Gw Mt Tr In Qb | House Master Pell
T copperward | Copper Ward | city | stone | St Gs Wp Ar En Bf Gw Mt Tr In Qb | House Master Oriane
T exchange | The Exchange | neutral | stone | St Gs Ah Cr Sa In Qb | Auctioneer Vey; Stylist Quill
T ashpost | Ashpost | camp | ash | St Gs Cr In Bf | Camp Smith of Ashpost
T slagwall | Slagwall | camp | ash | St Gs Cr In Bf | Camp Smith of Slagwall
T emberhall | Emberhall | neutral | ash | St Gs Cr En In Qb | Forgemother Brakka
T wingrest | Wingrest | city | stone | St Gs Wp Ar Bf Mt Tr In Qb | Outpost Captain of Wingrest
T talonhold | Talonhold | city | stone | St Gs Wp Ar Bf Mt Tr In Qb | Outpost Captain of Talonhold
T dragonsleep | Dragonsleep | neutral | stone | St Gs Pt In | Ysolde; Kichi

@ candlemere
Candlemere: Shorelight Meadow | 10 | fox@10 crow@11
Candlemere: Road to Pinefall | 11 | deer@11 ywolf@12
Candlemere: Mill Road | 12 | pig@12 chicken@12 | > Candlemere: Road to Pinefall
Candlemere: Reedshore Cove | 10 | gull@10 worm@11 | > Candlemere: Shorelight Meadow
Candlemere: Gullcliff Path | 11 | gull@11 ram@12
Candlemere: Northwater Bay | 12 | ram@12 arcticfox@13 *Old Shagmane=ram@13
Candlemere: Bellheather Downs I | 13 | ash:sheep@13 deer@14
Candlemere: Bellheather Downs II | 14 | buck@15 *Old Greyhorn=ram@16
Candlemere: Bellheather Barrows | 14 | tinyskel@14 bat@14 | > Candlemere: Bellheather Downs I

@ pinefall
Pinefall: Whisperpine Wood | 15 | boar@15 beaver@16
Pinefall: Forest West of Pinefall | 16 | wolf@17 mush@16
Pinefall: Fernwood Glade | 17 | mush@17 fox@17 | > Pinefall: Forest West of Pinefall
Pinefall: Mine Approach | 17 | shadow:spider@18 bwolf@19 *Packmother Frost=snow:wolf@21 !The Webmother=shadow:spider@19
Pinefall: Lakeheart Isles | 16 | beaver@16 frog@17 | > Pinefall: Whisperpine Wood
Pinefall: Lakeshore Reeds | 18 | frog@18 beaver@18 | > Pinefall: Lakeheart Isles
Pinefall: The Lake's North Arm | 18 | bog:frog@18 fish@19 | > Pinefall: Lakeheart Isles
Pinefall: Sawtooth Ridge I | 20 | goblin@20 ash:slinger@21 | > Pinefall: Mine Approach
Pinefall: Sawtooth Ridge II | 21 | goblin@21 bear@22
Pinefall: Ironhorn Outpost | 25 | orc@25 orcpunk@25 | > Pinefall: Sawtooth Ridge II
Pinefall: Goblin Scrapyard | 22 | goblin@22 scrapper@23 *Scrapjaw=lava:goblin@24
Pinefall: Goblin Warrens | 23 | goblin@23 kobold@23 | > Pinefall: Goblin Scrapyard
Pinefall: Rimefall Slopes | 23 | snow:bear@23 snow:slime@24
HPinefall: The Frozen Shrine | 24 | snow:statue@24 !The Rime Colossus=snow:statue@29 | > Pinefall: Rimefall Slopes
Pinefall: Mossback Hollow | 25 | plantent@25 bog:faun@26 *Elder Rootwarden=treeent@27
Pinefall: Hollow Oaks | 26 | plantent@26 butterfly@26 *Old Ironhide=bear2@27 | > Pinefall: Mossback Hollow
Pinefall: Hornfell Pass | 27 | minotaur@27 bear2@28 *Bullhorn=minotaur@30
Pinefall: Greyfen Moors | 29 | wolfman@29 ash:centaur@30 observer@30
Pinefall: Highmoor | 29 | wolfman@29 centaur@29 | > Pinefall: Greyfen Moors

@ saffron
Port Saffron: Saffron Strand | 10 | snake@10 gull@11
Port Saffron: Road to Ochre Well | 11 | sand:chicken@11 jackal@12
Port Saffron: Date Groves | 12 | sand:turkey@12 pig@12 | > Port Saffron: Road to Ochre Well
Port Saffron: Palm Shoals | 10 | fish@10 gull@11 | > Port Saffron: Saffron Strand
Port Saffron: Salt Pans | 11 | sand:snake@11 sand:worm@12
Port Saffron: Coral Point | 12 | sea:fish@12 sand:llama@13 *Old Flatback=fish@13
Port Saffron: Shellback Shallows I | 13 | bigworm@13 eagle@14
Port Saffron: Shellback Shallows II | 14 | eagle@15 *Old Sandmaw=bigworm@16
Port Saffron: Dune Cemetery | 14 | sand:tinyskel@14 sand:bat@14 | > Port Saffron: Shellback Shallows I

@ ochrewell
Ochre Well: Sunscorch Savanna | 15 | cobra@15 shadow:aurochs@16
Ochre Well: Savanna East of Ochre Well | 16 | hyena@17 bigworm@16
Ochre Well: Acacia Hills | 17 | wildboar@17 eagle@17 | > Ochre Well: Savanna East of Ochre Well
Ochre Well: Grotto Mouth | 17 | sand:bat@18 sand:cat@19 *Queen of the Kopjes=gold:cat@21
Ochre Well: Baobab Flats | 16 | shadow:aurochs@16 sand:snake@17 | > Ochre Well: Sunscorch Savanna
Ochre Well: The Waterhole | 18 | sand:frog@18 snake@18 !King Brackwater=bog:frog@19 | > Ochre Well: Baobab Flats
Ochre Well: Dry Riverbed | 18 | cobra@18 jackal@19 | > Ochre Well: Baobab Flats
Ochre Well: Tusk Thicket I | 20 | boarman@20 wildboar@21 | > Ochre Well: Grotto Mouth
Ochre Well: Tusk Thicket II | 21 | boarman@21 wildboar@22
Ochre Well: Ironhorn Raidcamp | 25 | orc@25 orcpunk@25 | > Ochre Well: Tusk Thicket II
Ochre Well: Boarman Stockade | 22 | boarman@22 armourboar@23 *Ironback=armourboar@24
Ochre Well: Kobold Diggings | 23 | sand:kobold@23 sand:goblin@23 | > Ochre Well: Boarman Stockade
Ochre Well: Temple Slopes | 23 | flower@23 sand:slime@24
HOchre Well: The Sun Shrine | 24 | gold:statue@24 !The Sand Djinn=djinn@29 | > Ochre Well: Temple Slopes
Ochre Well: Bloomrot Jungle | 25 | predator@25 naga@26 *The Coiled Matron=naga@27
Ochre Well: Vinechoke Ruins | 26 | flower@26 naga@26 *Mother Scute=bog:lizard@27 | > Ochre Well: Bloomrot Jungle
Ochre Well: Scutewater Delta | 27 | bog:lizard@27 bog:troll@28 *Mudhide=troll@30
Ochre Well: Sunken Causeway | 29 | bog:lizard@29 ogre@29 | > Ochre Well: Scutewater Delta
Ochre Well: Broken Aqueduct | 29 | ogre@29 imp@30

@ greywatch
CAshfen: Smoulder Marsh | 31 | skeleton@31 ash:slime@32 zombie@33
CAshfen: Cinder Flats | 32 | ash:skeleton@32 zombie@33 ash:hulk@34
CAshfen: The Grey Hollow | 33 | ash:ghost@34 *The Gravewarden=skeleton@37
CAshfen: Mire of Banners | 35 | zombie@35 ash:skeleton@35 | > Ashfen: The Grey Hollow
CAshfen: The Starscar | 36 | skeleton@36 ghost@37 cultist@38
CAshfen: Withered Copse | 36 | ash:treeent@36 ash:ghost@36 | > Ashfen: The Starscar
CAshfen: Barrow Road | 38 | death@38 grue@39 *Ash Revenant=ash:skeleton@40 !The Ash-Crowned King=ash:undeadking@38

@ sunpost
CWild Coast: Wreckers' Shore | 32 | wrecker@32 sea:zombie@34
CWild Coast: Tidepools | 31 | sea:seaslime@31 sea:fish@31 | > Wild Coast: Wreckers' Shore
CWild Coast: Smugglers' Cliffs | 33 | smuggler@33 shadow:bat@34
CWild Coast: Wreck of the Gull | 36 | wrecker@36 sea:zombie@36 | > Wild Coast: Smugglers' Cliffs
HWild Coast: Northern Cache | 30 | mimic@30 | > Wild Coast: Smugglers' Cliffs
HWild Coast: Southern Cache | 30 | mimic@30 | > Wild Coast: Wreckers' Shore

@ frostgate
Frostgate: Snowy Foothills | 40 | swolf@40 snow:slime@40
Frostgate: West Pinewood | 41 | arcticfox@41 bear@41
Frostgate: West Switchback I | 42 | whitewolfman@42 howl@42
Frostgate: West Switchback II | 43 | whitewolfman@43 snow:rabbit@43
Frostgate: West Ledges | 44 | polar@44 snow:kobold@44
Frostreach: Glacier Steps (West) | 45 | snow:spider@45 whitegolem@46
Frostreach: Frost Caves I | 47 | snow:bat@47 snow:kobold@47 | > Frostreach: Glacier Steps (West)
Frostreach: Frost Caves II | 49 | snow:spider@49 whitegolem@49 | > Frostreach: Frost Caves I

@ icewharf
Icewharf: Snowy Foothills | 40 | swolf@40 snow:rabbit@40
Icewharf: East Pinewood | 41 | arcticfox@41 bear@41
Icewharf: East Switchback I | 42 | whitewolfman@42 howl@42
Icewharf: East Switchback II | 43 | whitewolfman@43 snow:slime@43
Icewharf: East Ledges | 44 | polar@44 snow:kobold@44
Frostreach: Glacier Steps (East) | 45 | snow:spider@45 whitegolem@46

@ coldwell
Coldwell: Hot Spring Valley | 44 | frostbandit@44 snow:kobold@44
Coldwell: Steam Vents | 47 | snow:slime@47 snow:elemental@47 | > Coldwell: Hot Spring Valley
Coldwell: Frozen Steppe | 45 | wolfman@45 polar@45
Coldwell: Frozen Steppe North | 46 | wolfman@46 howl@46 | > Coldwell: Frozen Steppe
Coldwell: Hoarfrost Plain | 46 | snow:kobold@46 whitewolfman@47 *The Pale Alpha=snow:werewolf@48
Coldwell: Ironhorn Camp | 48 | snow:orc@48 snow:orcpunk@48 *Grothak=snow:orc@47 | > Coldwell: Hoarfrost Plain
HFrostreach: Hermit's Hollow | 47 | snow:gnome@47 | > Coldwell: Hoarfrost Plain
CFrostreach: The High Plateau | 49 | snow:troll@49 whitegolem@50
CFrostreach: Icefall | 50 | snow:troll@50 snow:arachne@51
CFrostreach: Avalanche Run | 52 | snow:troll@52 werewolf@52 | > Frostreach: Icefall
CWhitecrown: Summit Pass I | 51 | werewolf@52 snow:statue@52
CWhitecrown: Summit Pass II | 53 | werewolf@53 snow:drake@54
Whitecrown: Frozen Shrine Road | 54 | snow:statue@54 snow:ghost@54 | > Whitecrown: Summit Pass II
DWhitecrown: Hollow Glacier | 55 | snow:troll@55 whitegolem@55 !The Rimebound Giant=whitegolem@55 | > Whitecrown: Summit Pass II

@ sandhaven
Sandhaven: Red Mesa I | 45 | dwolf@45 wildboar@45
Sandhaven: Red Mesa II | 46 | wildboar@46 sand:slime@46
Sandhaven: Canyon Road | 47 | raider@47 sand:snake@47
Sandhaven: Ochre Canyon | 48 | raider@48 wildboar@48 | > Sandhaven: Canyon Road

@ duneharbor
Duneharbor: Red Mesa III | 45 | dwolf@45 wildboar@45
Duneharbor: Palm Gully | 46 | sand:slime@46 sand:snake@46
Duneharbor: Palm Gully II | 48 | sand:slime@48 sand:snake@48 | > Duneharbor: Palm Gully
Duneharbor: Canyon Road | 47 | raider@47 sand:llama@47 | > Duneharbor: Palm Gully

@ bazaar
Grand Bazaar: North Oasis Trail | 48 | sand:kobold@48 cobra@48
Grand Bazaar: Caravan Road | 49 | caravanguard@49 sand:llama@49 | > Grand Bazaar: North Oasis Trail
Grand Bazaar: Palm Oasis | 49 | lizard@49 sand:snake@50
Grand Bazaar: South Oasis Trail | 50 | cobra@50 sand:kobold@50
Grand Bazaar: Salt Lake | 51 | lizard@51 sand:giantworm@52
Grand Bazaar: Webbed Gulch | 51 | sand:spider@51 sand:kobold@51 | > Grand Bazaar: Salt Lake
CEmbersands: Northern Dunes | 53 | bluecobra@53 lizard@53
CEmbersands: Sandsea Ruins | 53 | sand:statue@53 sand:mimic@53 | > Embersands: Northern Dunes
HEmbersands: The Lost Caravan | 52 | sand:mimic@52 | > Embersands: Northern Dunes
CEmbersands: The Singing Dunes | 54 | lizard@54 *The Dune Serpent=bluecobra@54
CEmbersands: Glassfields | 55 | sand:elemental@55 sand:troll@55
CEmbersands: Southern Dunes | 55 | sand:naga@55 sand:skeleton@55
CEmbersands: Mirage Lake | 57 | djinn@57 sand:naga@57 | > Embersands: Southern Dunes
CDynasty Road I | 54 | sand:troll@54 sand:elemental@54 | > Embersands: Glassfields
CDynasty Road II | 56 | sand:naga@56 sand:skeleton@56
CEmbersands: Bone Wastes | 56 | sand:skeleton@56 sand:zombie@56 | > Dynasty Road II
CDynasty Road III | 58 | djinn@58 gold:skeleton@58 | > Dynasty Road II
DSunken Dynasty: Tomb of the Sand Kings | 60 | sand:skeleton@60 djinn@60 !The Last Sand King=gold:undeadking@60 | > Dynasty Road III

@ deepmine
Deepmine: North Shaft | 55 | golem@55 imp@55
Deepmine: Middle Shaft | 56 | golem@56 imp@56
Deepmine: South Shaft | 57 | imp@57 flameskull@57
RDeepmine: The Seal Chamber | 60 | !The Molten Idol=lava:statue@60

@ stormlanding
Stormlanding: Grey Beach | 60 | sea:seaslime@60 gull@60
Stormlanding: North Strand | 61 | frogman2@61 sea:seaslime@61
Stormlanding: Driftwood Dunes | 61 | sea:frog@61 gull@61 | > Stormlanding: North Strand

@ tidefort
Tidefort: Grey Beach | 60 | sea:seaslime@60 gull@60
Tidefort: South Strand | 61 | sea:frog@61 sea:seaslime@61
Tidefort: Kelp Flats | 61 | frogman2@61 sea:seaslime@61 | > Tidefort: South Strand

@ driftport
CDriftport: Cliffs Above Driftport I | 62 | frogman2@62 pirate@62
Driftport: Smugglers' Caves | 63 | smuggler@63 bat@63 | > Driftport: Cliffs Above Driftport I
CDriftport: Cliffs Above Driftport II | 63 | sea:naga@63 bat@63
Wrackcoast: Saltcliff Rookery | 63 | cyansnake@63 bluebird@64
Wrackcoast: Galleon Point | 64 | sea:ghost@64 sea:sailor@65
Wrackcoast: Wreck Field | 65 | sea:zombie@65 sea:ghost@65 | > Wrackcoast: Galleon Point
Wrackcoast: The Shallows | 62 | shark@62 sea:fish@62 | > Wrackcoast: Saltcliff Rookery
Wrackcoast: Kelp Forest | 65 | sea:naga@65 sea:fish@65 | > Wrackcoast: The Shallows
Wrackcoast: The Deep Shelf | 63 | shark@64 sea:ghost@63 | > Wrackcoast: The Shallows
Wrackcoast: Trench Edge | 64 | shadow:shark@65 naga@64
HWrackcoast: Sea Cave | 63 | sea:mimic@63 | > Wrackcoast: Saltcliff Rookery
DWrackcoast: The Sunken Galleon | 66 | sea:ghost@66 sea:sailor@66 !Captain Brineheart=sea:vampire@66 | > Wrackcoast: Galleon Point
DWrackcoast: Leviathan's Trench | 66 | !The Leviathan=shark@66 | > Wrackcoast: Trench Edge
Westshard: Coastal Road to Toyhold I | 64 | cyansnake@64 sea:candybear@64 | > Wrackcoast: Galleon Point
Westshard: Lighthouse Ruins | 64 | sea:seaslime@64 cyansnake@64 | > Westshard: Coastal Road to Toyhold I
Westshard: Coastal Road to Toyhold II | 65 | candybear@65 bluebird@65 | > Westshard: Coastal Road to Toyhold I

@ gingerspire
Gingerspire: Lollipop Lane | 65 | candy:gnome@65
Gingerspire: North Avenue I | 65 | candybear@65 candy:pumpkin@65
Gingerspire: North Avenue II | 66 | candybear@66 candy:pumpkin@66
Toyhold: Candy Orchard | 66 | candybear@66 candy:flower@66 | > Gingerspire: North Avenue II

@ sugarport
Sugarport: Gumdrop Lane | 65 | candy:gnome@65
Sugarport: South Avenue I | 65 | candybear@65 candy:pumpkin@65
Sugarport: South Avenue II | 66 | candybear@66 candy:pumpkin@66
Toyhold: Gingerbread Ruins | 67 | candy:gnome@67 candy:pumpkin@67 | > Sugarport: South Avenue II

@ clocksquare
Clock Square: Clockwork Way | 67 | cutiebot@67 candy:mimic@67
Toyhold: Windup Yard | 68 | cutiebot@68 candy:minimare@68 | > Clock Square: Clockwork Way
CToyhold: East Street I | 68 | cutiebot@68 candy:toysoldier@68
CToyhold: East Street II | 69 | mimic@69 shadow:gnome@69
Toyhold: Toy Graveyard | 70 | candy:tinyskel@70 candy:mimic@70 | > Toyhold: East Street II
Toybox Tower: 1st Floor | 68 | candybear@68 | > Clock Square: Clockwork Way
Toybox Tower: 2nd Floor | 69 | cutiebot@69
Toybox Tower: 3rd Floor | 70 | candy:minimare@70 *Jack-in-the-Box=mimic@70
Toybox Tower: 4th Floor | 71 | pumpkin@71 gold:toysoldier@71
Toybox Tower: 5th Floor | 72 | shadow:gnome@72
RToybox Tower: The Stopped Clock | 72 | !The Timekeeper=bronze:brain@72

@ silverhelm
Silverhelm: Highland Road I | 70 | sheepfolk@70 horse@70
Silverhelm: Highland Road II | 70 | sheepfolk@70 ash:cow@70
Silverhelm: Shepherd's Vale | 71 | sheepfolk@71 sheep@71 | > Silverhelm: Highland Road II

@ goldcolumn
Goldcolumn: Highland Road I | 70 | sheepfolk@70 horse@70
Goldcolumn: Highland Road II | 70 | sheepfolk@70 ash:cow@70
Goldcolumn: Vineyard Slopes | 71 | sheepfolk@71 gold:pig@71 | > Goldcolumn: Highland Road II

@ marblecross
Marblecross: Olive Terraces I | 71 | sheepfolk@71 centaur@71
Marblecross: Olive Terraces II | 71 | centaur@71 thief@71
Marblecross: Olive Terraces III | 72 | centaur@72 shadow:sheepfolk@72
Highlands: Centaur Plains | 74 | centaur@74 horse@74 | > Marblecross: Olive Terraces III
Marblecross: Aqueduct North I | 72 | statue@72 rat@72 | > Marblecross: Olive Terraces I
Marblecross: Aqueduct North II | 73 | statue@73 golem@73
Marblecross: Aqueduct South | 73 | statue@73 rat@73 | > Marblecross: Olive Terraces I
Marblecross: The Undercity I | 73 | rat@73 bat@73 | > Marblecross: Aqueduct North I
Marblecross: The Undercity II | 74 | rat@74 tinyskel@74
Marblecross: The Undercity III | 75 | rat@75 *The Rat King=rat@75
CHighlands: Arena Road I | 75 | orc@75 gladiator@75 | > Marblecross: Olive Terraces II
CHighlands: Arena Road II | 76 | minotaur@76 orc@76
CHighlands: Gladiator Camp | 77 | gladiator@77 orc@77 | > Highlands: Arena Road II
CHighlands: The Old Arena | 77 | minotaurred@77 gold:gladiator@77 | > Highlands: Arena Road II
CHighlands: Ring Road I | 74 | bronze:statue@74 shadow:centaur@74 | > Marblecross: Aqueduct North II
CHighlands: Ring Road II | 75 | bronze:statue@75 ash:legionnaire@75
CHighlands: Ring Road III | 76 | *The Bronze Colossus=bronze:golem@76
HHighlands: The Forgotten Shrine | 74 | angel@74 | > Highlands: Ring Road I
DHighlands: Labyrinth of Horns | 78 | minotaur@78 !The Horned King=minotauraxe@78 | > Highlands: The Old Arena
CHeartshard: Old Imperial Road I | 76 | bog:zombie@76 shadow:sheepfolk@76 | > Highlands: Ring Road III
CHeartshard: Old Imperial Road II | 77 | ash:deserter@77 bog:statue@77

@ lanternhook
Lanternhook: Gloamfen Path I | 76 | flower@76 worm@76
Lanternhook: Gloamfen Path II | 77 | worm@77 bog:plantent@77
Lanternhook: Gloamfen Path III | 78 | bog:treeent@78 shadow:butterfly@78

@ mirewatch
Mirewatch: Gloamfen Path I | 76 | predator@76 worm@76
Mirewatch: Gloamfen Path II | 77 | worm@77 bog:plantent@77
Mirewatch: Gloamfen Path III | 78 | bog:treeent@78 predator@78
Thornmere: Sinking Village | 80 | bog:zombie@80 bog:villager@80 | > Mirewatch: Gloamfen Path III

@ ferrymansrest
Ferryman's Rest: The Grue's Grove | 81 | grue@82 bog:bat@81
Thornmere: Bog Islets | 79 | bog:frog@79 bog:frogman2@79 | > Ferryman's Rest: The Grue's Grove
CThornmere: Witchwood North | 79 | witchdoctor@79 bogwitch@79 | > Ferryman's Rest: The Grue's Grove
CThornmere: Witchwood East | 80 | eyeball@80 pumpking@80
CThornmere: Witchwood South | 80 | bog:pumpkin@80 bogwitch@80
CThornmere: Hag's Hollow | 81 | witchdoctor@81 bog:flower@81 !Matron Velith=bogwitch@81 | > Thornmere: Witchwood South
CThornmere: The Watching Moor | 81 | observer@81 googon@81
CThornmere: Graveyard Road I | 81 | zombie@81 skeleton@81
CThornmere: Graveyard Road II | 82 | ghost@82 ghost@82
CThornmere: Graveyard Road III | 83 | skeleton@83 death@83
Thornmere: Bone Orchard | 83 | ash:treeent@83 tinyskel@83
HThornmere: The Mourning Chapel | 82 | princess@82 | > Thornmere: Graveyard Road II
DThornmere: Barrow of Whispers | 84 | bat@84 vampire@84 !The Vampire Countess=vampire@84 | > Thornmere: Graveyard Road III

@ brassward
Brass Ward: Foundry Street I | 82 | armor@82 bronze:cutiebot@82
Brass Ward: Foundry Street II | 83 | armor@83 alchguard@83
Brass Ward: Foundry Street III | 84 | bronze:armor@84 cutiebot@84
Cogspire: Rooftops | 88 | cutiebot@88 bronze:observer@88 | > Brass Ward: Foundry Street III

@ copperward
Copper Ward: Foundry Street I | 82 | armor@82 bronze:cutiebot@82
Copper Ward: Foundry Street II | 83 | armor@83 alchguard@83
Copper Ward: Foundry Street III | 84 | bronze:armor@84 cutiebot@84

@ exchange
CThe Exchange: The Drop I | 85 | mech@85 brain@85
Cogspire: Slag Canals | 85 | shadow:slime@85 mech@85 | > The Exchange: The Drop I
CThe Exchange: The Drop II | 86 | mech@86 bronze:observer@86
Cogspire: West Pipeworks I | 86 | bronze:mech@86 shadow:slime@86
Cogspire: West Pipeworks II | 87 | brain@87 bronze:observer@87
Cogspire: East Pipeworks I | 86 | bronze:mech@86 shadow:slime@86 | > The Exchange: The Drop II
Cogspire: East Pipeworks II | 87 | brain@87 *The Iron Colossus=mech@88
Cogspire: Scrap Heaps | 89 | bronze:mimic@89 armor@89 | > Cogspire: East Pipeworks II
HCogspire: The Backroom | 88 | experiment@88 experiment@88 | > Cogspire: West Pipeworks II
DCogspire: The Homunculus Vats | 90 | brain@90 experiment@90 !The Failed Experiment=shadow:brain@90 | > Cogspire: West Pipeworks II

@ ashpost
Ashpost: Slag Fields I | 86 | imp@86 ash:boarman@86
Ashpost: Slag Fields II | 87 | imp@87 flameskull@87
CSkyshard: Ash Road I | 86 | ash:armor@86 imp@86 | > Ashpost: Slag Fields I
CSkyshard: Ash Road II | 87 | firecultist@87 flameskull@87

@ slagwall
Slagwall: Slag Fields I | 86 | greenimp@86 ash:boarman@86
Slagwall: Slag Fields II | 87 | blueimp@87 flameskull@87

@ emberhall
CEmberhall: The Spiral, Outer Ring | 87 | imp@87 firecultist@87
CCinderdeep: The Spiral, Ash Terrace | 88 | lava:elemental@88 lava:drake@88
CCinderdeep: The Spiral, Molten Mines | 88 | lava:mimic@88 lava:elemental@88
CCinderdeep: The Spiral, Obsidian Ridge | 89 | daemon@89 *The Twin-Headed Flamewyrm=twinwyrm@90
Cinderdeep: Lava Falls | 90 | lava:elemental@90 flameskull@90 | > Cinderdeep: The Spiral, Obsidian Ridge
CCinderdeep: The Spiral, Riftmouth | 90 | warlock@90 daemon@90
Cinderdeep: Cinder Caves | 91 | lava:bat@91 imp@91 | > Cinderdeep: The Spiral, Riftmouth
CCinderdeep: The Spiral, Burning Depths | 91 | batdemon@91 warlock@91
CCinderdeep: The Spiral, Throne Steps | 92 | lava:daemon@92 lava:hellknight@92
HCinderdeep: The Obsidian Vent | 90 | shadow:elemental@90 | > Cinderdeep: The Spiral, Riftmouth
RCinderdeep: The Molten Throne | 92 | imp@92 !The Devil Queen=devilqueen@92

@ wingrest
Wingrest: Dragonbone Slopes I | 90 | drake@90 darkelf@90
Wingrest: Dragonbone Slopes II | 91 | dragonfly@91 drake@91
Wingrest: Dragonbone Slopes III | 92 | rider@92 dragonfly@92
Skyshard: Cog Pass | 90 | snow:mech@90 | > Wingrest: Dragonbone Slopes I

@ talonhold
Talonhold: Dragonbone Slopes I | 90 | drake@90 darkelf@90
Talonhold: Dragonbone Slopes II | 91 | dragonfly@91 drake@91
Talonhold: Dragonbone Slopes III | 92 | rider@92 dragonfly@92
Skyshard: Ember Pass | 90 | lava:drake@90 | > Talonhold: Dragonbone Slopes I

@ dragonsleep
Dragonsleep: Wyvern Rise I | 92 | wyvern@92 dragonfly@92
Wyrmroost: Scale Tribe Steppe | 93 | lizard@93 drake@93 | > Dragonsleep: Wyvern Rise I
Dragonsleep: Wyvern Rise II | 93 | wyvern@93 shadow:darkelf@93
CWyrmroost: The Rookery, West Rim | 94 | reddragon@94
Wyrmroost: Cloud Ledges | 95 | reddragon@95 angel@95 | > Wyrmroost: The Rookery, West Rim
HWyrmroost: Eyrie of Lost Eggs | 95 | gold:drake@95 | > Wyrmroost: The Rookery, West Rim
CWyrmroost: The Rookery, East Rim | 96 | golddragon@96
Wyrmroost: West Peak | 97 | shadow:reddragon@97 | > Wyrmroost: The Rookery, West Rim
Wyrmroost: East Peak | 98 | shadow:golddragon@98 | > Wyrmroost: The Rookery, East Rim
RWyrmroost: Nest of the Three | 100 | !Nest of the Three=twinwyrm@100 | > Wyrmroost: West Peak
CPale Citadel: The Skyroad I | 96 | angel@96 fallen@96 | > Wyrmroost: The Rookery, East Rim
CPale Citadel: The Skyroad II | 97 | elderskel@97 floating@97
CPale Citadel: The Skyroad III | 98 | avenger@98 death@98 *The Fallen Seraph=fallen@98
CPale Citadel: Hall of Shattered Saints | 97 | angel@97 fallen@97 | > Pale Citadel: The Skyroad III
CPale Citadel: Outer Walls | 99 | elderskel@99 snow:knight@99 | > Pale Citadel: Hall of Shattered Saints
Pale Citadel: Frozen Gardens | 99 | snow:statue@99 snow:ghost@99 | > Pale Citadel: Outer Walls
DPale Citadel: The Pale Throne | 100 | elderskel@100 death@100 snow:knight@100 !The Undying King=snow:undeadking@100 | > Pale Citadel: Frozen Gardens
`;
