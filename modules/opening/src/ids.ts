/**
 * The opening's ids. Each block of the game takes its own range, so parts never collide:
 * maps from 10 (Tidewick and its eight rooms take 10 to 19), jobs 0 and 99, skills 1 to 99
 * for players and 9000 on for the monster kit, items by the design's ranges (island gear
 * 1000 to 1099, consumables from 5000, ammo from 5200), NPCs from 100 (Tidewick 100 to 199),
 * shops from 1 and portals from 1000 (Tidewick 1000 to 1099).
 * The five base jobs (J1) take jobs 1 to 5 and skills 10 to 60 (helpers 95 to 97); branches and
 * specializations take skill ids from 100.
 */
/** The two sides (B8.1, opening.md 1.6): ids of `factions.faction` rows. */
export const FACTIONS = { aurenhold: 1, solmara: 2 } as const;

export const MAPS = {
  tidewick: 10,
  guardhouse: 11,
  loft: 12,
  hut: 13,
  tavern: 14,
  cellar: 15,
  store: 16,
  inn: 17,
  post: 18,
  /** The shore where newcomers wake (owner, 20 November): safe, linked only to Tidewick. */
  shore: 19,
  // The island fields (G4) take 20 to 29.
  beach: 20,
  meadow: 21,
  marsh: 22,
  cave: 23,
  orchard: 24,
  // The island's new maps (opening.md A4b, owner, 15 November): three fields and three secrets.
  cliffs: 25,
  farm: 26,
  ruins: 27,
  cove: 28,
  grotto: 29,
  hollow: 37,
  // The Orchard Heart and the five level-10 trials (G6) take 30 to 39.
  orchardHeart: 30,
  trialTollbearer: 31,
  trialWhetborn: 32,
  trialSparkbound: 33,
  trialTracer: 34,
  trialLonghand: 35,
  // The ferries (G7) take 38 and 39.
  ferryAurenhold: 38,
  ferrySolmara: 39,
  // Candlemere and its interiors (G7) take 40 to 59; Port Saffron (G7 stand-in, G8) 60 to 79.
  candlemere: 40,
  cathedral: 41,
  keep: 42,
  shieldhall: 43,
  library: 44,
  bowLodge: 45,
  quietHouse: 46,
  chapel: 47,
  forge: 48,
  cmInn: 49,
  auction: 50,
  portSaffron: 60,
} as const;

/** The island's monsters (G4): ids from 101; a spawner takes its monster's id plus 100. */
export const MOBS = {
  snail: 101,
  hen: 102,
  tideSlime: 103,
  bunny: 104,
  petalSlime: 105,
  beetle: 106,
  bigBun: 107,
  mouse: 108,
  bee: 109,
  capling: 110,
  oldCapling: 111,
  caveRat: 112,
  caveBat: 113,
  gnawtooth: 114,
  ashSlime: 115,
  ashcapWalker: 116,
  /** Hollowbough, the Orchard Heart's boss (G6). */
  hollowbough: 117,
  /** The level-10 trials' foes (G6): the island's kinds again, but they come for you. */
  trialSlime: 120,
  trialCapling: 121,
  pierBrute: 122,
  trialBat: 123,
  harbourGull: 124,
  trialRat: 125,
  trialAshSlime: 126,
  // The expanded island (opening.md A4b): the new fields' and secrets' monsters.
  cliffGull: 130,
  jellyDrifter: 131,
  piglet: 132,
  fieldMouse: 133,
  crow: 134,
  bigSow: 135,
  coveRat: 136,
  glimmerSnail: 137,
  grottoBat: 138,
  glowcap: 139,
  lichenSentinel: 140,
  ashImp: 141,
  greyWatcher: 142,
} as const;

/** The island fields' portals: 2000 on (Tidewick's own take 1000 to 1299). */
export const FIELD_PORTALS = 2000;

/** The Orchard Heart and the trials' portals (G6): both ways of each door. */
export const HEART_PORTALS = 2100;

/** The Beginner, and the job monster skills sit under (nobody takes it). */
export const JOBS = { beginner: 0, monsters: 99 } as const;

/**
 * The Beginner's skills (owner, 15 November: auto-target uses the real basic attack, so no
 * Swing). Heavy Blow takes Swing's old id, so an upgrade replaces that row.
 */
export const SKILLS = { heavyBlow: 1, secondWind: 2, quickFeet: 3 } as const;

/** The five base jobs at 10 (J1): Blade, Heavy, Reach, Ranged and Arcane. */
export const BASE_JOBS = {
  whetborn: 1,
  tollbearer: 2,
  longhand: 3,
  tracer: 4,
  sparkbound: 5,
} as const;

/** The skills of the five base jobs, ten to a job; helpers (casts of other skills) from 95. */
export const BASE_SKILLS = {
  // Whetborn (Blade)
  whetstroke: 10,
  fleetstep_cut: 11,
  rend: 12,
  sweep_arc: 13,
  counterwhet: 14,
  pinpoint_cut: 15,
  honing_pause: 16,
  keen_eye: 17,
  edge_memory: 18,
  counter_cut: 95,
  // Tollbearer (Heavy)
  heftstrike: 20,
  shield_thump: 21,
  brace: 22,
  ground_knell: 23,
  cracking_blow: 24,
  toll_cadence: 25,
  thick_skin: 26,
  dent: 27,
  shoulder_drive: 28,
  sounding_release: 29,
  toll_stroke: 96,
  // Longhand (Reach)
  tip_strike: 30,
  skip_step: 31,
  long_sweep: 32,
  pin: 33,
  vault_lunge: 34,
  keep_off: 35,
  gauge_eye: 36,
  far_hand: 37,
  shaft_block: 38,
  // Tracer (Ranged)
  quick_loose: 40,
  sidestep: 41,
  mark: 42,
  pull_back: 43,
  spread: 44,
  tracer_eye: 45,
  snare_shot: 46,
  stake_post: 47,
  steady_aim: 48,
  pull_back_far: 97,
  // Sparkbound (Arcane)
  mote: 50,
  glim_burst: 51,
  needle_light: 52,
  spark_chain: 53,
  soft_shove: 54,
  drift_step: 55,
  bright_skin: 56,
  tether: 57,
  kindle: 58,
  mote_sip: 59,
  focus_weave: 60,
} as const;

export const ITEMS = {
  driftwoodClub: 1001,
  fishersGaff: 1002,
  orchardCudgel: 1003,
  sailclothShirt: 1004,
  sailclothTrousers: 1005,
  ropeSandals: 1006,
  fishersCap: 1007,
  strawHat: 1008,
  oilskinGloves: 1009,
  driftwoodBuckler: 1010,
  netmendersVest: 1011,
  netmendersTrousers: 1012,
  practiceSword: 1020,
  practiceMace: 1021,
  practiceSpear: 1022,
  practiceBow: 1023,
  practiceWand: 1024,
  // The island's side quest and secret rewards (opening.md A4b, B12), 1030 on.
  pebbleCharm: 1030,
  tillysLantern: 1031,
  smugglersCompass: 1032,
  glowmossCharm: 1033,
  farmhandGloves: 1034,
  brambleHat: 1035,
  scholarsBookmark: 1036,
  greyGlassRing: 1037,
  // Monster parts and island materials (G4), 3001 on.
  snailShell: 3001,
  shinyPebble: 3002,
  henFeather: 3003,
  slimeJelly: 3004,
  bunnyTail: 3005,
  beetleCarapace: 3006,
  softBunPelt: 3007,
  mouseWhisker: 3008,
  honeycomb: 3009,
  caplingCap: 3010,
  sporeSack: 3011,
  ratTail: 3012,
  batWing: 3013,
  gnawtoothFang: 3014,
  greyAsh: 3015,
  ashcapSpore: 3016,
  tideCopper: 3017,
  /** Hollowbough's story drop (G6). */
  hollowHeartwood: 3020,
  /** The island story (G5): the postcard that comes by mail, and Kichi's Bell (kept for good). */
  paperPostcard: 3018,
  kichiBell: 3019,
  // The expanded island's parts and finds (opening.md A4b), 3030 on.
  gullFeather: 3030,
  jellyGoo: 3031,
  pigletSnout: 3032,
  crowFeather: 3033,
  sowBristle: 3034,
  glimmerShell: 3035,
  glowcapSpore: 3036,
  lichenChip: 3037,
  ashEmber: 3038,
  watchersEye: 3039,
  messageBottle: 3040,
  marshReed: 3041,
  /** SQ-I3: Oona's candles for Ione, and the star chart Ione sends back. */
  lighthouseCandles: 3042,
  starChart: 3043,
  /** The Hollow's chest (A4b): a cushion of Kichi's, kept as a keepsake. */
  catsCushion: 3044,
  petalTonic: 5001,
  dewdropTonic: 5002,
  herbDraught: 5003,
  moonwater: 5004,
  heartleafDraught: 5005,
  clearMoonwater: 5006,
  lifebloomDraught: 5007,
  starwater: 5008,
  lanternElixir: 5009,
  fishSkewer: 5020,
  orchardApple: 5021,
  troutPie: 5022,
  spicedFlatbread: 5023,
  highlandStew: 5024,
  dateTagine: 5025,
  pineNeedleTea: 5026,
  hibiscusTea: 5027,
  frostberryTea: 5028,
  saffronTea: 5029,
  /** The five tonics, then the five strong ones, in `FIVE_STATS` order. */
  tonicMight: 5040,
  strongTonicMight: 5045,
  ironbark: 5050,
  huntersEye: 5051,
  swiftfoot: 5052,
  antidote: 5060,
  thawingSalve: 5061,
  lamplightScroll: 5062,
  wardingCharm: 5063,
  satchelPatchUse: 5064,
  satchelPatchEtc: 5065,
  satchelPatchEquip: 5066,
  glassVial: 5067,
  blankParchment: 5068,
  woodenArrow: 5201,
  woodenBolt: 5202,
  ironStar: 5203,
} as const;

/** Tidewick's people (`tw.<name>` in the design), by NPC id. */
export const NPCS = {
  nell: 100,
  hobb: 101,
  marta: 102,
  dorran: 103,
  wenna: 104,
  oona: 105,
  teague: 106,
  saro: 107,
  abel: 108,
  odo: 109,
  liesl: 110,
  pim: 111,
  corwin: 112,
  ione: 113,
  rusk: 114,
  mags: 115,
  aldo: 116,
  kichi: 117,
  /** Gus Murk, cave warden at the Mossy Cave mouth (G5, MS-11). */
  gus: 118,
  /** The sleeping Hollowbough that stands in the Hollow once he is beaten (G6). */
  sleepingHollowbough: 119,
  /** The recruiters on the island's piers (G7): Dame Elsabet (north) and Captain Idris (south). */
  elsabet: 120,
  idris: 121,
  /** Tidewick's scroll smith (B6.5). */
  scrollsmith: 122,
  /** Tilly Murk, Gus's niece, lost in the cave's back tunnel (SQ-I4, an escort). */
  tilly: 123,
  /** The shore's guide, who points newcomers north and explains portals (owner, 20 November). */
  shoreGuide: 124,
  /** Kichi on her crate on the shore, where newcomers wake (a placement of Kichi, NPCS.kichi). */
  shoreKichi: 125,
} as const;

/**
 * The capitals' people (G7 and G8): Candlemere 300 to 399, Port Saffron 400 to 499. A role's
 * twin in the other kingdom is the same number plus 100.
 */
export const CAPITAL_NPC_BASE = { aurenhold: 300, solmara: 400 } as const;

/**
 * The job trials of each side (owner, 19 November: "No job advancing on island- that is when
 * you reach the Capitol", "Make trial maps specific to factions"): Aurenhold's are maps 31 to 35
 * and dungeons 11 to 15 as before; Solmara's copies are 50 maps and 5 dungeons on. Each
 * capital's five trial trainers are its people 60 to 64.
 */
export const SOLMARA_TRIAL = { map: 50, dungeon: 5, trainer: 60 } as const;

/** Tidewick's shops. */
export const SHOPS = { store: 1, smithy: 2, herbalist: 3 } as const;

/** The five stats (owner, 5 November: "I like the 5 stat system"). */
export const FIVE_STATS = ['might', 'finesse', 'arcana', 'spirit', 'vigor'] as const;
export type FiveStat = (typeof FIVE_STATS)[number];

/** The weapon types of the five bases (docs/game/weapons-and-stats.md, section 4). */
export const BASES = {
  blade: ['sword', 'dagger', 'axe'],
  heavy: ['mace', 'flail', 'club'],
  reach: ['spear', 'halberd', 'scythe', 'trident'],
  ranged: ['bow', 'crossbow', 'slingshot'],
  arcane: ['staff', 'wand', 'crystal', 'cane'],
} as const;
export type Base = keyof typeof BASES;

/**
 * What a character needs at the class pick on the island (level 10), two stats for each
 * base: 20 in the main stat and 10 in the second (opening.md B6: "20 in the main stat").
 * Ten numbers in all. G2 puts them on the base jobs as `stat_minimums`.
 */
export const BASE_MINIMUMS: Record<Base, Record<string, number>> = {
  blade: { might: 20, finesse: 10 },
  heavy: { might: 20, vigor: 10 },
  reach: { finesse: 20, might: 10 },
  ranged: { finesse: 20, might: 10 },
  arcane: { arcana: 20, spirit: 10 },
};

/** The trial kits' skills (G6): two for each base job, lent on the trial's map and never stored. */
export const TRIAL_SKILLS = {
  tollbearer: { arc: 8001, dash: 8002 },
  whetborn: { stabs: 8011, step: 8012 },
  sparkbound: { bolt: 8021, blink: 8022 },
  tracer: { shot: 8031, tumble: 8032 },
  longhand: { thrust: 8041, keepOff: 8042 },
} as const;

/** Hollowbough's own attacks (G6): ids from 8200, apart from the monster kit's 9000 on. */
export const HEART_SKILLS = { sweep: 8201, snare: 8202, ashCloud: 8203 } as const;

/** The dungeon rows (G6): the Orchard Heart, then one trial for each base job. */
export const DUNGEONS = {
  orchardHeart: 1,
  trialTollbearer: 11,
  trialWhetborn: 12,
  trialSparkbound: 13,
  trialTracer: 14,
  trialLonghand: 15,
} as const;

/** The class-pick quests (CL, G6): CL-TOL is 201 and so on in the order of `BASE_JOBS`. */
export const CL = {
  whetborn: 201,
  tollbearer: 202,
  longhand: 203,
  tracer: 204,
  sparkbound: 205,
} as const;
