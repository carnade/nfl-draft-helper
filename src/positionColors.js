// Turning whatever a data source calls a position into the one name we use.
//
// Deliberately holds no colours. Those live in positionColors.css as custom
// properties, which is the only way a value can be themed — this module just
// names things and assembles strings that point at those properties.
//
// It replaces five hand-rolled normalisers and three identical getPositionClass
// switches. They disagreed: DFS mapped D/ST four ways, DraftModal emitted a
// `def` class that no rule matched (so defences were simply uncoloured), and
// DFSResults treated every unrecognised position as a flex.

const ALIASES = {
  qb: ["QB"],
  rb: ["RB", "RB1", "RB2"],
  wr: ["WR", "WR1", "WR2", "WR3"],
  te: ["TE"],
  // P and P/K are the draft-list spelling; that bucket counts kickers.
  k: ["K", "PK", "P", "P/K"],
  // Every spelling of a defence seen across Sleeper, the DFS scrape and the
  // tournament entries. DEFENSE_POSITIONS in DFSResults.js is where the odder
  // ones (D, TEAM, TM) come from.
  dst: ["DST", "D/ST", "D_ST", "D-ST", "DEF", "DEFENSE", "D", "TEAM", "TM"],
  flx: ["FLX", "FLEX", "SUPER_FLEX", "SUPERFLEX", "SF", "REC_FLEX", "WRRB_FLEX"],
};

const KEY_BY_ALIAS = new Map();
for (const [key, aliases] of Object.entries(ALIASES)) {
  for (const alias of aliases) KEY_BY_ALIAS.set(alias, key);
}

/** Every key positionKey can return, for tests and for generating CSS. */
export const POSITION_KEYS = [...Object.keys(ALIASES), "default"];

/**
 * The canonical key for a position or roster slot.
 *
 * Unknown returns "default" rather than guessing. That matters: the results
 * page used to fall back to the flex colour, so a player whose metadata had not
 * loaded was rendered as though they were a flex.
 */
export function positionKey(raw) {
  if (raw == null) return "default";
  const cleaned = String(raw).trim().toUpperCase();
  if (!cleaned) return "default";
  return KEY_BY_ALIAS.get(cleaned) || "default";
}

/** The tone class to put on an element, e.g. "pos-dst". */
export function positionClass(raw) {
  return `pos-${positionKey(raw)}`;
}

/**
 * A colour for an inline style, pointing at the token rather than carrying a value.
 *
 * The fallback is not decoration. A custom property that does not resolve makes
 * the whole declaration invalid at computed-value time, and that fails silently
 * — no background, no error, nothing in the console. Naming --pos-default as the
 * fallback means the worst case is a grey chip.
 */
export function positionFill(raw, alpha = 1) {
  const key = positionKey(raw);
  const token = key === "default" ? "--pos-default" : `--pos-${key}`;
  return `hsl(var(${token}, var(--pos-default)) / ${alpha})`;
}

/**
 * What to print on a chip: the position without its depth-chart number.
 *
 * Roster slots arrive as RB1/RB2/WR1..WR3 and should read RB and WR. Anything
 * else is passed through unchanged, so FLX stays FLX and an unknown string is
 * shown as it came rather than being swallowed.
 */
export function positionLabel(slot) {
  if (slot == null) return "";
  const cleaned = String(slot).trim().toUpperCase();
  if (/^RB[12]$/.test(cleaned)) return "RB";
  if (/^WR[123]$/.test(cleaned)) return "WR";
  return String(slot);
}

/**
 * The shortest honest name for a slot, for somewhere with no room for a pill.
 *
 * A composite slot takes the label COMPOSITE_SLOTS already gives it — FLEX is
 * FLX and SUPER_FLEX is SFLX — rather than a second set of abbreviations
 * invented next to the first. Everything else is positionLabel's answer, so
 * RB1 is still RB and an unknown string still comes back unchanged.
 */
export function shortSlotLabel(slot) {
  return compositeSlot(slot)?.label || positionLabel(slot);
}

/**
 * The slots that hold more than one position, and how to draw them.
 *
 * Sleeper shows these as a split icon rather than a word, which is worth
 * copying: "SUPER_FLEX" tells you nothing about what fits, while four coloured
 * bands do.
 *
 * A superflex leads with the quarterback, because that is the thing that makes
 * it a superflex: the band that is not in a plain flex should be the one the
 * eye lands on first, not the one tacked on the end. The rest follow a flex's
 * own order, so the two read as the same icon with a band added.
 *
 * The label is spelled one character per band. FLX happens to be three
 * characters against three bands and SFLX four against four; the two variants
 * below do not line up, and fall back to the label centred across the pill.
 * Neither of those occurs in any league this app has seen — they exist in
 * SLOT_ELIGIBILITY and so must render something sane rather than nonsense.
 */
/**
 * The order positions are conventionally listed in.
 *
 * Anything unknown sorts to the end rather than to the front, so an IDP slot or
 * a position this app has not met does not lead a roster listing.
 */
export const POSITION_ORDER = ["qb", "rb", "wr", "te", "flx", "k", "dst"];

export function comparePositions(a, b) {
  // Through positionKey, so every spelling of a defence lands in one place
  // rather than DEF and D/ST sorting to opposite ends of a roster.
  const rank = (position) => {
    const at = POSITION_ORDER.indexOf(positionKey(position));
    return at === -1 ? POSITION_ORDER.length : at;
  };
  return rank(a) - rank(b);
}

export const COMPOSITE_SLOTS = {
  FLEX: { label: "FLX", bands: ["WR", "RB", "TE"] },
  SUPER_FLEX: { label: "SFLX", bands: ["QB", "WR", "RB", "TE"] },
  REC_FLEX: { label: "RFX", bands: ["WR", "TE"] },
  WRRB_FLEX: { label: "WRB", bands: ["WR", "RB"] },
};

// The same slot under the other names the app uses for it. The DFS roster
// calls a flex FLX; Sleeper calls it FLEX.
const COMPOSITE_ALIASES = {
  FLX: "FLEX",
  SF: "SUPER_FLEX",
  SUPERFLEX: "SUPER_FLEX",
  RECFLEX: "REC_FLEX",
};

/** How to draw this slot as a split pill, or null if it is a plain one. */
export function compositeSlot(slot) {
  if (slot == null) return null;
  const cleaned = String(slot).trim().toUpperCase();
  return COMPOSITE_SLOTS[COMPOSITE_ALIASES[cleaned] || cleaned] || null;
}

/**
 * The bands as a CSS gradient, for a chip that cannot be split into elements.
 *
 * Hard stops and no blending: Sleeper's icon butts the colours straight against
 * each other with no divider and no fade. Used where a badge has to keep its
 * existing size and text — the DFS roster — rather than becoming a lettered
 * pill.
 */
export function compositeGradient(slot, alpha = 1) {
  const composite = compositeSlot(slot);
  if (!composite) return null;
  const { bands } = composite;
  const stops = bands.map((band, i) => {
    const from = ((i * 100) / bands.length).toFixed(3);
    const to = (((i + 1) * 100) / bands.length).toFixed(3);
    return `${positionFill(band, alpha)} ${from}% ${to}%`;
  });
  return `linear-gradient(to right, ${stops.join(", ")})`;
}

/** The positions a composite slot accepts, in the order they are drawn. */
export function positionsForSlot(slot) {
  return compositeSlot(slot)?.bands || null;
}
