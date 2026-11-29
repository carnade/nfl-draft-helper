// playoffSetup.js — the rules of a multi-week playoff, as the setup form needs
// them.
//
// These mirror validate_setup() in the backend's playoff_tournaments.py. The
// duplication is deliberate and one-directional: the form checks here so it can
// disable a button and say why without a round trip, and the backend checks
// again because it is the one that matters. Anything the form lets through and
// the server refuses comes back as an error the form shows verbatim, so a drift
// between the two is visible rather than silent.
//
// Named apart from PlayoffLadderForm.js on purpose. This filesystem is
// case-insensitive, so a module and a component cannot share a stem — a
// playoffSetup.js beside a PlayoffSetup.js is one file, and the second one
// written wins.

// Offered start weeks. Earlier than 12 leaves too much season for a playoff to
// mean anything; later than 17 leaves no room for a second week.
export const START_WEEKS = [12, 13, 14, 15, 16, 17];

// Most leagues start their own playoffs in 14 or 15, and 15 is the more common.
export const DEFAULT_START_WEEK = 15;

// The regular season ends here. Week 19 on is the NFL's postseason, where most
// fantasy leagues score nothing at all.
export const LAST_PLAYABLE_WEEK = 18;

// A week with one team in it is not a final.
export const MIN_FINALISTS = 2;

export const QUALIFY_MODES = [
  {
    value: "per_league",
    label: "Top of each league",
    hint: "Every league sends its best, so each one is represented.",
  },
  {
    value: "overall",
    label: "Top across all leagues",
    hint: "One pool. The strongest teams qualify even if several share a league.",
  },
];

/** How many weeks a playoff can run if it starts in this week. */
export function maxWeeksFrom(startWeek) {
  const start = Number(startWeek);
  if (!Number.isFinite(start)) return 0;
  return Math.max(0, LAST_PLAYABLE_WEEK - start + 1);
}

/** The weeks a playoff starting here could run for, as a list for a dropdown. */
export function weekOptionsFrom(startWeek) {
  const most = maxWeeksFrom(startWeek);
  const options = [];
  for (let weeks = 2; weeks <= most; weeks += 1) options.push(weeks);
  return options;
}

/** How many teams qualify. */
export function fieldSize(mode, count, leagueCount) {
  const n = Number(count) || 0;
  const leagues = Number(leagueCount) || 0;
  return mode === "per_league" ? n * leagues : n;
}

/**
 * A starting ladder for a field of this size over this many weeks: halve each
 * week, never below two, never flat.
 *
 * Only a suggestion — the organiser sets the real numbers. It exists so the
 * form opens with something valid in it rather than with blanks that fail on
 * first submit. Mirrors default_advance_counts() in the backend.
 */
export function defaultAdvanceCounts(size, numWeeks) {
  const counts = [];
  let remaining = Number(size) || 0;
  for (let i = 0; i < Math.max(0, Number(numWeeks) - 1); i += 1) {
    remaining = Math.max(MIN_FINALISTS, Math.floor(remaining / 2));
    counts.push(remaining);
  }

  // Halving bottoms out at two and then repeats it, which is flat and so
  // invalid. Walk back up from the end so the sequence descends.
  for (let i = counts.length - 2; i >= 0; i -= 1) {
    if (counts[i] <= counts[i + 1]) counts[i] = counts[i + 1] + 1;
  }
  return counts;
}

/**
 * Resize a ladder the organiser has already touched, keeping what still fits.
 *
 * Changing the number of weeks must not throw away numbers that are still
 * good — going from four weeks to five should keep 8/4/2 and add a step, not
 * reset the lot.
 */
export function resizeAdvanceCounts(counts, size, numWeeks) {
  const wanted = Math.max(0, Number(numWeeks) - 1);
  const suggestion = defaultAdvanceCounts(size, numWeeks);
  const kept = (counts || []).slice(0, wanted);
  while (kept.length < wanted) kept.push(suggestion[kept.length]);
  return kept;
}

/**
 * What is wrong with this setup, or null.
 *
 * One message at a time, in the order the form reads top to bottom, so the
 * error always points at the field nearest the top that needs attention.
 */
export function validateSetup({
  name,
  leagues,
  mode,
  count,
  startWeek,
  numWeeks,
  advanceCounts,
}) {
  if (!String(name || "").trim()) return "Give the playoff a name.";
  if (String(name).trim().length > 60) {
    return "That name is too long — 60 characters at most.";
  }

  const leagueIds = (leagues || []).filter(Boolean);
  if (leagueIds.length === 0) return "Choose at least one league.";
  if (new Set(leagueIds).size !== leagueIds.length) {
    return "The same league is in there twice.";
  }

  if (!QUALIFY_MODES.some((m) => m.value === mode)) {
    return "Choose how teams qualify.";
  }
  if (!(Number(count) >= 1)) return "How many teams qualify?";

  const start = Number(startWeek);
  if (!START_WEEKS.includes(start)) {
    return `A playoff can start between weeks ${START_WEEKS[0]} and ${
      START_WEEKS[START_WEEKS.length - 1]
    }.`;
  }

  const weeks = Number(numWeeks);
  if (!(weeks >= 2)) return "A playoff runs for at least two weeks.";
  if (start + weeks - 1 > LAST_PLAYABLE_WEEK) {
    return `Starting in week ${start} it can run for ${maxWeeksFrom(
      start
    )} weeks at most — week ${LAST_PLAYABLE_WEEK} is the last one played.`;
  }

  const size = fieldSize(mode, count, leagueIds.length);
  if (size < MIN_FINALISTS) {
    return `The field needs at least ${MIN_FINALISTS} teams.`;
  }

  const counts = advanceCounts || [];
  if (counts.length !== weeks - 1) {
    return `A ${weeks}-week playoff needs ${weeks - 1} cuts.`;
  }
  for (let i = 0; i < counts.length; i += 1) {
    if (!(Number(counts[i]) >= 1)) return `Week ${i + 1}'s cut is missing.`;
  }
  if (Number(counts[counts.length - 1]) < MIN_FINALISTS) {
    return `The last cut has to leave at least ${MIN_FINALISTS} teams — a final of one is not a final.`;
  }

  let previous = size;
  let previousLabel = "the field";
  for (let i = 0; i < counts.length; i += 1) {
    const keep = Number(counts[i]);
    if (keep >= previous) {
      return `Week ${i + 1} keeps ${keep} of ${previous}, which knocks nobody out of ${previousLabel}. Each week has to keep fewer than the week before.`;
    }
    previous = keep;
    previousLabel = `week ${i + 1}`;
  }

  return null;
}

/**
 * The ladder as a line of text: "12 qualify → 8 → 4 → 2 → winner".
 *
 * The one thing worth showing back before creating a playoff, because the cuts
 * are the part that is easy to get wrong and hard to picture from four number
 * inputs.
 */
export function describeLadder({ mode, count, leagues, advanceCounts }) {
  const size = fieldSize(mode, count, (leagues || []).filter(Boolean).length);
  if (!size) return "";
  const steps = (advanceCounts || [])
    .filter((n) => Number(n) >= 1)
    .map((n) => String(Number(n)));
  return [`${size} qualify`, ...steps, "winner"].join(" → ");
}

/** Each playoff week with the week it is played in and how many play it. */
export function ladderRows({ mode, count, leagues, startWeek, numWeeks, advanceCounts }) {
  const size = fieldSize(mode, count, (leagues || []).filter(Boolean).length);
  const weeks = Number(numWeeks) || 0;
  const rows = [];
  let playing = size;
  for (let i = 0; i < weeks; i += 1) {
    const keep = i < (advanceCounts || []).length ? Number(advanceCounts[i]) : null;
    rows.push({
      nflWeek: Number(startWeek) + i,
      playoffWeek: i + 1,
      playing,
      advancing: keep,
      isFinal: i === weeks - 1,
    });
    if (keep != null) playing = keep;
  }
  return rows;
}

/** The request body the backend's POST /tournament expects. */
export function buildPayload({
  name,
  leagues,
  leagueNames,
  mode,
  count,
  startWeek,
  numWeeks,
  advanceCounts,
}) {
  return {
    name: String(name).trim(),
    type: "playoff",
    leagues: (leagues || []).filter(Boolean).map((id) => ({
      league_id: String(id),
      name: (leagueNames || {})[id] || `League ${id}`,
    })),
    qualify: { mode, count: Number(count) },
    start_week: Number(startWeek),
    num_weeks: Number(numWeeks),
    advance_counts: (advanceCounts || []).map((n) => Number(n)),
  };
}
