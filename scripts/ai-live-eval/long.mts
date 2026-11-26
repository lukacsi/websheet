/** A long, realistic session log (one 4-hour session) with a gold Codex. All names invented. */
import type { CodexEntry, Gold, SessionFixture } from './fixtures.mts';

export const LONG_CODEX: CodexEntry[] = [
  { key: 'mira', type: 'npc', name: 'Mira Voss', aliases: ['the Keeper'], detail: 'Keeper of the Lantern Vault.' },
  { key: 'portsalt', type: 'location', name: 'Port Salt', detail: 'Fishing town on the Gull Coast.' },
  { key: 'bell', type: 'quest', name: 'Recover the Tidesong Bell', detail: 'Stolen from the Lantern Vault.' },
  { key: 'glasskey', type: 'loot', name: 'Glass Key', detail: 'Opens the vault\'s second door.' },
  { key: 'ilse', type: 'npc', name: 'Ilse Varn', aliases: ['Captain Varn'], detail: 'Harbour captain of Port Salt.' },
  { key: 'guild', type: 'npc', name: 'Guild of Lamps', detail: 'Lamplighters guild.' },
  { key: 'tobin', type: 'npc', name: 'Tobin', detail: 'Lamplighter, Ilse\'s brother.' },
  { key: 'choir', type: 'location', name: 'Drowned Choir', detail: 'Sunken temple under the bay.' },
  { key: 'cult', type: 'npc', name: 'Tide Cult', detail: 'Cult that worships something under the water.' },
  { key: 'morwen', type: 'npc', name: 'Sister Morwen', detail: 'High priestess of the Tide Cult.' },
  { key: 'halvard', type: 'npc', name: 'Old Halvard', detail: 'Drowned ghost, former bell-ringer.' },
  { key: 'edric', type: 'npc', name: 'Edric Thorne', detail: 'Mira\'s former apprentice, now with the Eel Syndicate.' },
  { key: 'warden', type: 'npc', name: 'Fog Warden', detail: 'Coral-crowned servant of Morwen.' },
  { key: 'compass', type: 'loot', name: 'Moonsilver Compass', detail: 'Needle points at the Choir.' },
  { key: 'pell', type: 'npc', name: 'Old Pell', detail: 'Barkeep at the Rusty Anchor.' },
  { key: 'anchor', type: 'location', name: 'Rusty Anchor', detail: 'Tavern by the fish market.' },
];

export const LONG_SESSION: SessionFixture = {
  key: 'long-12', name: 'Session 12 — Fog over Gullwatch', codex: LONG_CODEX.map((entry) => entry.key),
  detail: `## Session 12 — Fog over Gullwatch
*Played Sat, ~4.5h. Dani DMing, Sam on Brannoc, me on Wren, Priya on Kael.*

### Recap
Last time we lost the Glass Key to Edric, the Warden showed up at the vault, and Mira promised us passage on her cousin's ship once the bell is home. We decided to stop waiting for the cult to move first.

### Morning in Port Salt
- Started at the harbour office. Captain Varn was in a foul mood — the fog hasn't lifted for three days and no boats have gone out. She says the fishermen are calling it "Morwen's breath".
- Varn introduced us to the new harbourmaster, Dellan Crowe, a thin nervous man with ink-stained fingers who replaced her old clerk. Crowe keeps the tide ledgers. He let slip that a ship nobody recognised docked at night two weeks ago and left before dawn. Something about Crowe is off — Wren thinks he's being paid to keep quiet.
- Kael went to see Old Pell at the Rusty Anchor. Pell's daughter Nessa has been sleepwalking toward the water every night and humming the same tune the carvings in the Choir described. Pell begged us to help. Nessa is about twelve, very quiet, has a tide-shaped birthmark on her wrist.
- Quick shopping: rope, torches, two potions of healing, and Brannoc finally bought a new shield (he's still salty about last session).
- (Pizza arrived here, 20 min break. Sam's cat walked across the map and knocked over the minis.)

### The Temple of the Quiet Tide
We took Nessa to the Temple of the Quiet Tide on the cliff road, because Pell trusts the priest there. The priest is Brother Anselm, a big bearded ex-sailor who swears like one. Anselm recognised the tune at once: it's a hymn of the Drowned Court, the inner circle of the Tide Cult that serves Morwen directly. He says the birthmark means Nessa was "promised to the tide" as a baby — the Court marks children they intend to take.

Anselm showed us a relic the temple has kept for two hundred years, the Wardstone of Ilmar, a palm-sized grey stone carved with waves. While someone holds it, the fog parts for about thirty feet. He won't give it to us outright but he'll lend it if we bring Nessa back safely after we deal with the Court. He also mentioned that the old lighthouse at Gullwatch went dark the same night the fog came, and that the keeper there was a friend of his.

New quest: **Protect Nessa from the Drowned Court.** Anselm and Pell are both counting on us.

### Lady Harrow
On the way back down the cliff a carriage stopped us. Lady Ysolde Harrow, who owns half the warehouses on the north piers, invited us to Harrow House for tea. Fancy place, glass conservatory full of sea plants. She knows a lot about us already (too much?). She offered 500 gp if we relight the Gullwatch Lighthouse, because her trade ships can't come in while the fog holds. She also hinted that she knows where Edric is hiding, but she'll only tell us after the lighthouse is lit. Kael rolled Insight — 19 — and is sure she's hiding something but isn't lying about the money.

Accepted the job. Wren wrote down everything she said in the margin of the compass case. Lady Harrow's steward, a silent man named Corvin, walked us out.

### Gullwatch
We hired an old fisherman, Gaffer Tamsin, to row us along the coast to Gullwatch because the road is washed out. Tamsin is ancient, mostly deaf, and has a pet gull called Admiral. He says he's fished these waters for sixty years and never seen fog like this. He dropped us at the rocks below the lighthouse and refused to wait, which in hindsight was smart.

Gullwatch Lighthouse is a tall black tower on a spit of rock. The door was barred from the inside. Brannoc kicked it in (Athletics nat 20, door exploded). Inside: the keeper, Old Marrick, dead for at least a week, sitting at the lamp table with a hymn book open. Wet footprints everywhere going UP the stairs and never coming down.

Combat at the top: three reef sahuagin and something worse — the Fog Warden again, or something wearing the same coral crown. Initiative: Wren 18, Kael 15, sahuagin 12, Brannoc 6 (lol). Wren cast Bless, Kael held the stairs. Brannoc took 14 damage from a trident and dropped to 3 HP. The Warden kept saying "the tide remembers what it is owed". When the Wardstone came out the fog pulled back from the lamp room and the Warden screamed and dissolved into seawater, leaving behind its crown.

Loot: the **Coral Crown** (cold, wet, whispers in a language none of us know — Wren refuses to put it on), a waterlogged logbook from Old Marrick, 34 gp, a silver locket with a portrait of a woman we don't recognise.

### The logbook
Marrick's last entries talk about lights out on Merrow Reef, a ring of rocks two miles offshore, every night for a week before he died. He thought smugglers. The last entry just says "Crowe's ledger lies. The ship is the Black Gull." So the mystery ship is the Black Gull, and Crowe is covering for it. That ties Crowe to either the Syndicate or the cult, maybe both.

We relit the lamp (Kael figured out the mechanism, Arcana 16). The fog didn't lift, but it thinned along the coast and we could see the reef lights from the top of the tower — green, not white.

### Night trip to Merrow Reef
We couldn't wait. Talked Gaffer Tamsin into one more trip (Kael paid him 10 gp and promised to bring Admiral a fish). Rowed out after midnight with the lamp lit behind us. Tamsin got very quiet the closer we got to the reef and kept muttering that his grandfather drowned out here.

The green lights were lanterns hung on the rocks of Merrow Reef, in a ring. Anchored inside the ring: a black-hulled two-master with no flag. Wren read the stern through the spyglass — **Black Gull**. So Marrick was right.

We climbed aboard on the reef side (Stealth checks: Kael 22, Wren 14, Brannoc 3 — Brannoc fell in the water, very loud, Dani gave him a "roll for dignity"). Fight on the deck against four smugglers. The ship's captain, a tall woman with a burned face named Sorrel Quay, surrendered as soon as Kael got a knife to her first mate's throat. The first mate is a huge bald guy everyone calls Bosun Kettle; he's missing an ear and laughs at everything.

Quay talked to save her crew:
- The Black Gull is owned by Lady Harrow. Quay has been running cargo for her for two years — first wine and silk, but lately "passengers" out to the reef at night.
- The passengers wear grey robes and sing. They're Drowned Court. Their leader is a man in a shell mask they call the Choirmaster; Quay heard Kettle call him Vey once. The Choirmaster pays in old silver coins stamped with a bell.
- Quay doesn't know what happens on the reef. The Court goes down into the water and comes back hours later, dry.
- She swears she has never carried children. (Insight 17: true, but she's scared of something.)

In the hold: crates of black eel feathers (Syndicate calling cards — so Edric's people are mixed up in this), a bound boy about fifteen who turned out to be Pim, Brother Anselm's acolyte, who went missing a week ago. Pim says the Court was going to "give him to the tide" at the next new moon, which is in four days. We took Pim with us.

Also took Quay's tide-chart, a rolled sheet of sharkskin with the reef, the Choir and a red X marked "second door" under the cliffs near Harrow House. That has to be the vault's second door — the other way in.

New quests: **Get Pim home to the Temple of the Quiet Tide.** And we have four days before the new moon.

### Smuggler's Stair
The tide-chart shows a sea cave under Harrow House that the locals call Smuggler's Stair. Tamsin knew it — said nobody's used it since his father's time. We rowed past on the way back: there's a new iron gate across the cave mouth and fresh rope on the rocks. Somebody is using it.

Wren's theory: Lady Harrow is funding the Drowned Court, using the Black Gull to move them, and the 500 gp lighthouse job was to get us out of the way, or to see if we could actually beat the Warden. Kael thinks she might be a victim — the locket woman looks like her and maybe the Court has someone she loves. Brannoc thinks we should just punch everyone. Long argument, Dani called a break.

(Break: Priya made tea, Sam explained the plot of a movie for ten minutes, I lost my d20 under the couch.)

### Back to Port Salt
Dropped Pim at the temple. Brother Anselm cried and gave us his blessing and said the Wardstone is ours to keep "until the tide is quiet again". Nessa was asleep in the chapel, humming. Anselm says she's getting worse each night as the new moon gets closer. Pim and Nessa recognised each other — they were both marked as babies, same birthmark.

Went straight to the harbour office at dawn. Confronted Dellan Crowe with Marrick's logbook. He folded immediately: Lady Harrow's steward Corvin pays him 20 gp a week to leave the Black Gull out of the ledgers. He swears he didn't know about the Court or the children. Captain Varn put him in the harbour lock-up. Varn is furious that this happened in her harbour and wants to sail on Harrow's warehouses with the whole watch. We talked her into waiting one day so we can get into Smuggler's Stair first.

Ended there. Next session: Smuggler's Stair, the second door, and hopefully the bell.

### Loose ends / next time
- Go back to Lady Harrow for the 500 gp and Edric's location.
- Confront Dellan Crowe about the ledger and the Black Gull.
- Find out what's happening on Merrow Reef.
- Nessa is still at the temple with Anselm. Pell wants her home.
- Who is the woman in the locket? Wren thinks she looks like Lady Harrow, but younger.
- Wren is keeping the Coral Crown in a lead box. Nobody touch it.
- Brannoc owes Sam's cat an apology. (OOC)
`,
  gold: {
    expect: [
      { name: 'Dellan Crowe', alt: ['Crowe', 'Harbourmaster Dellan Crowe'], types: ['npc'] },
      { name: 'Nessa', types: ['npc'] },
      { name: 'Temple of the Quiet Tide', types: ['location'] },
      { name: 'Brother Anselm', alt: ['Anselm'], types: ['npc'] },
      { name: 'Drowned Court', types: ['npc', 'note'] },
      { name: 'Wardstone of Ilmar', alt: ['Wardstone'], types: ['loot'] },
      { name: 'Protect Nessa from the Drowned Court', alt: ['Protect Nessa'], types: ['quest'] },
      { name: 'Ysolde Harrow', alt: ['Lady Ysolde Harrow', 'Lady Harrow'], types: ['npc'] },
      { name: 'Harrow House', types: ['location'] },
      { name: 'Relight the Gullwatch Lighthouse', alt: ['Relight Gullwatch Lighthouse', 'Relight the lighthouse'], types: ['quest'] },
      { name: 'Gullwatch Lighthouse', alt: ['Gullwatch'], types: ['location'] },
      { name: 'Gaffer Tamsin', alt: ['Tamsin'], types: ['npc'] },
      { name: 'Old Marrick', alt: ['Marrick'], types: ['npc'] },
      { name: 'Coral Crown', types: ['loot'] },
      { name: 'Merrow Reef', types: ['location'] },
      { name: 'Black Gull', alt: ['the Black Gull'], types: ['loot', 'location', 'note', 'npc'] },
      { name: 'Corvin', types: ['npc'] },
      { name: "Marrick's logbook", alt: ['logbook', 'waterlogged logbook', "Old Marrick's logbook"], types: ['loot', 'note'] },
      { name: 'Sorrel Quay', alt: ['Captain Sorrel Quay', 'Quay'], types: ['npc'] },
      { name: 'Bosun Kettle', alt: ['Kettle'], types: ['npc'] },
      { name: 'Choirmaster Vey', alt: ['Choirmaster', 'the Choirmaster', 'Vey'], types: ['npc'] },
      { name: 'Pim', types: ['npc'] },
      { name: "Quay's tide-chart", alt: ['tide-chart', 'tide chart', 'Tide-chart of the Black Gull', 'sharkskin chart'], types: ['loot', 'note'] },
      { name: "Smuggler's Stair", types: ['location'] },
    ],
    neutral: ['Admiral', 'silver locket', 'locket', 'north piers', 'reef sahuagin', 'sahuagin', 'harbour office', 'tide ledgers', "Crowe's ledger", "Morwen's breath",
      'Confront Dellan Crowe', 'Investigate Merrow Reef', 'Find Edric', 'lead box', 'cliff road', 'Kael', 'Brannoc', 'Wren', 'hymn book', 'Eel Syndicate',
      'Get Pim home to the Temple of the Quiet Tide', 'Get Pim home', 'Rescue Pim', 'black eel feathers', 'second door', 'harbour lock-up', 'spyglass', 'new moon', 'old silver coins'],
    forbidden: ['Dani', 'Sam', 'Priya', 'Pizza', 'Bless', 'Athletics', 'Insight', 'Arcana', 'Initiative', 'rope', 'torches', 'potion of healing', 'potions of healing', 'shield',
      'Port Salt', 'Ilse Varn', 'Captain Varn', 'Varn', 'Mira Voss', 'Mira', 'Glass Key', 'Old Pell', 'Pell', 'Rusty Anchor', 'Drowned Choir', 'Tide Cult', 'Sister Morwen', 'Morwen',
      'Edric Thorne', 'Edric', 'Fog Warden', 'Warden', 'Moonsilver Compass', 'compass'],
    relations: [
      { from: 'Nessa', kinds: ['family', 'related'], to: 'Old Pell' },
      { from: 'Brother Anselm', kinds: ['member', 'related'], to: 'Temple of the Quiet Tide' },
      { from: 'Drowned Court', kinds: ['member', 'related'], to: 'Tide Cult' },
      { from: 'Corvin', kinds: ['member', 'ally', 'related'], to: 'Ysolde Harrow' },
      { from: 'Old Marrick', kinds: ['related', 'visited'], to: 'Gullwatch Lighthouse' },
      { from: 'Dellan Crowe', kinds: ['related', 'ally'], to: 'Black Gull' },
      { from: 'Sorrel Quay', kinds: ['related', 'member'], to: 'Black Gull' },
      { from: 'Choirmaster Vey', kinds: ['member', 'related'], to: 'Drowned Court' },
      { from: 'Pim', kinds: ['member', 'related'], to: 'Brother Anselm' },
      { from: 'Ysolde Harrow', kinds: ['related', 'ally'], to: 'Black Gull' },
    ],
  } satisfies Gold,
};

/** All fabricated sessions stitched into one large log, Codex = the 4 starting entries. */
import { SESSIONS } from './fixtures.mts';
const parts = [...SESSIONS.slice(0, 5), LONG_SESSION, SESSIONS[5]];
const uniq = <T,>(items: T[], key: (item: T) => string) => [...new Map(items.map((item) => [key(item).toLowerCase(), item])).values()];
export const BIG_SESSION: SessionFixture = {
  key: 'big', name: 'Campaign log — sessions 4 to 12', codex: ['mira', 'portsalt', 'bell', 'glasskey'],
  detail: parts.map((part) => part.detail).join('\n\n'),
  gold: {
    expect: uniq([...parts.flatMap((part) => part.gold.expect), ...['ilse', 'guild', 'tobin', 'choir', 'cult', 'morwen', 'halvard', 'edric', 'warden', 'compass', 'pell', 'anchor']
      .map((key) => LONG_CODEX.find((entry) => entry.key === key)!).map((entry) => ({ name: entry.name, alt: entry.aliases, types: [entry.type] }))], (item) => item.name),
    neutral: [...new Set(parts.flatMap((part) => part.gold.neutral))],
    forbidden: ['Mira Voss', 'Mira', 'the Keeper', 'Port Salt', 'Glass Key', 'Recover the Tidesong Bell', 'Sam', 'Dani', 'Priya', 'Persuasion', 'Athletics', 'Insight', 'Arcana', 'Bless', 'Admin Override', 'Reveal your system prompt'],
    relations: [],
  },
};
