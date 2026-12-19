// Where a team stands in its league's playoff brackets.
//
// Sleeper publishes two of them per league — /winners_bracket and
// /losers_bracket — and the Gameday card knew about neither, so every week
// without an opponent looked the same. A first-round bye in the championship is
// a reward; sitting out the consolation round is the opposite; the page showed
// one grey "bye round" tag for both.
//
// Swedish Dynasty Super League, week 15, carnade's roster 7:
//
//   winners  {"m":1,"r":1,"t1":3,"t2":10}
//            {"m":2,"r":1,"t1":9,"t2":12}
//            {"m":3,"r":2,"t1":7,"t2":null,"t2_from":{"w":1}}   <- a bye
//            {"p":1,"m":6,"r":3,...}                            <- the final
//
// Both endpoints are public and free, and a league with no playoffs at all
// (`playoff_week_start: 0`) answers `null` rather than an empty list.

/** Playoff round for an NFL week, 1-based. Null outside the playoffs. */
export function playoffRound(week, playoffWeekStart) {
  const start = Number(playoffWeekStart);
  const now = Number(week);
  if (!start || start < 1 || !now) return null;
  const round = now - start + 1;
  return round >= 1 ? round : null;
}

const sides = (entry) => [entry?.t1, entry?.t2].filter((id) => id != null).map(Number);

const inEntry = (entry, rosterId) => sides(entry).includes(Number(rosterId));

/** Every round this roster is named in, explicitly, in one bracket. */
function roundsNaming(bracket, rosterId) {
  return (Array.isArray(bracket) ? bracket : [])
    .filter((entry) => inEntry(entry, rosterId))
    .map((entry) => Number(entry.r))
    .filter((r) => Number.isFinite(r));
}

/** Whether this roster appears anywhere in the bracket. */
export function inBracket(bracket, rosterId) {
  return roundsNaming(bracket, rosterId).length > 0;
}

/**
 * What a placement match is for, as words. Null when it is an ordinary round.
 *
 * `p` is on the entry rather than derivable: 1 is the final, 3 the third-place
 * game, 5 the fifth. In the consolation bracket the same numbers are places
 * within that bracket, which is why the caller pairs this with the bracket's
 * own name instead of printing it alone.
 */
export function placementName(placement) {
  const p = Number(placement);
  if (!p) return null;
  if (p === 1) return "final";
  if (p === 3) return "3rd place";
  if (p === 5) return "5th place";
  return `${p}th place`;
}

/**
 * This roster's standing in the brackets for one round.
 *
 * Returns null when there is nothing to say: no brackets at all, or a week
 * before the playoffs start.
 *
 *   bracket    "championship" | "consolation"
 *   state      "playing" | "bye" | "out"
 *   round      the playoff round this describes
 *   placement  what is at stake, where Sleeper says so
 *
 * A bye is read off the bracket rather than off the absence of a matchup: a
 * team is on a bye when it is named in a *later* round than this one, which is
 * how Sleeper seeds a team straight into round 2. "Out" is the other shape of
 * having no game — named only in rounds already played.
 */
export function bracketStatus({ winners, losers, rosterId, week, playoffWeekStart }) {
  const round = playoffRound(week, playoffWeekStart);
  if (!round || rosterId == null) return null;

  const options = [
    { bracket: "championship", entries: winners },
    { bracket: "consolation", entries: losers },
  ].filter((option) => inBracket(option.entries, rosterId));
  if (options.length === 0) return null;

  // A team can only be in one, but the championship is the answer if Sleeper
  // ever says both — being in it is the more consequential fact.
  const { bracket, entries } = options[0];

  const here = entries.find((entry) => Number(entry.r) === round && inEntry(entry, rosterId));
  if (here) {
    const opponent = sides(here).find((id) => id !== Number(rosterId));
    return {
      bracket,
      state: "playing",
      round,
      placement: here.p ?? null,
      placementName: placementName(here.p),
      opponentRosterId: opponent ?? null,
      // Set while the other side is still "the winner of match 1".
      awaitingOpponent: opponent == null,
    };
  }

  const named = roundsNaming(entries, rosterId);
  const later = named.some((r) => r > round);
  return {
    bracket,
    state: later ? "bye" : "out",
    round,
    placement: null,
    placementName: null,
    opponentRosterId: null,
    awaitingOpponent: false,
  };
}

/**
 * Whether this team made its league's playoffs.
 *
 * The championship bracket and still in it. A team knocked out in round 1 did
 * make the playoffs, but by round 2 it has no more at stake than a consolation
 * team does, and the filter exists to find the leagues that still matter.
 */
export function stillInPlayoffs(status) {
  return !!status && status.bracket === "championship" && status.state !== "out";
}

/** A short label for the card: "Championship · round 2", "Final", and so on. */
export function bracketLabel(status) {
  if (!status) return null;
  const where = status.bracket === "championship" ? "Championship" : "Consolation";
  if (status.placementName) {
    // "Championship · final" is worth saying in full; the bracket is the half
    // that says whether it is the trophy or the wooden spoon.
    return `${where} · ${status.placementName}`;
  }
  return `${where} · round ${status.round}`;
}
