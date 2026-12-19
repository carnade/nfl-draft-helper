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
  if (named.some((r) => r > round)) {
    return { bracket, state: "bye", round, placement: null, placementName: null,
             opponentRosterId: null, awaitingOpponent: false };
  }

  // Named only in rounds already gone by. That is "out" when the bracket says
  // so — Sleeper records the loser of a decided match as `l` — and "pending"
  // when it has simply not been advanced yet. Asking about week 17 on a bracket
  // whose round 2 has not been played is not a question with an answer, and
  // answering "knocked out" is the worst of the available wrong answers.
  const beaten = entries.some((entry) => Number(entry.l) === Number(rosterId));
  return {
    bracket,
    state: beaten ? "out" : "pending",
    round,
    placement: null,
    placementName: null,
    opponentRosterId: null,
    awaitingOpponent: false,
  };
}

/** What this bracket is called. */
function bracketName(bracket) {
  return bracket === "championship" ? "Championship" : "Consolation";
}

/** A short label for the card: "Championship · round 2", "Final", and so on. */
export function bracketLabel(status) {
  if (!status) return null;
  const where = bracketName(status.bracket);
  // A team knocked out is still in the bracket it was knocked out of, and
  // saying only "Championship · round 2" would read as though it were playing.
  if (status.state === "out") return `${where} · knocked out`;
  if (status.state === "pending") return `${where} · to be decided`;
  if (status.placementName) {
    // "Championship · final" is worth saying in full; the bracket is the half
    // that says whether it is the trophy or the wooden spoon.
    return `${where} · ${status.placementName}`;
  }
  return `${where} · round ${status.round}`;
}

// A card with something to play for comes before one without. Within a bracket
// only — the brackets themselves are ordered by the sections.
const STATE_ORDER = { playing: 0, bye: 1, pending: 2, out: 3 };

/**
 * Which round a set of leagues is in, as words.
 *
 * Usually one: every league of a manager's tends to start its playoffs in the
 * same week. A league that starts earlier is in a later round at the same time,
 * and then the heading says the span rather than picking one of them and being
 * wrong about the others.
 */
export function roundLabel(rounds = []) {
  const seen = [...new Set(rounds.filter((r) => Number.isFinite(r)))].sort((a, b) => a - b);
  if (seen.length === 0) return null;
  if (seen.length === 1) return `round ${seen[0]}`;
  return `rounds ${seen[0]}–${seen[seen.length - 1]}`;
}

/**
 * What is at stake, for a card, or null when it is an ordinary round.
 *
 * The one per-league fact a bracket heading cannot carry: in the last round one
 * league is playing its final while another plays for third, and both sit under
 * the same heading.
 */
export function placementTag(status) {
  return status?.placementName ? status.placementName : null;
}

/**
 * The page's sections, in the order they should be read.
 *
 * Four of them during the playoffs — Dynasty and Redraft, championship before
 * consolation — because a filter hides leagues where an order merely ranks them,
 * and the leagues that still matter want to be where the eye already is. The
 * rest of the season it is the two it has always been.
 *
 * A league with no bracket at all keeps the plain heading and goes last: it is
 * neither in a championship nor out of one, and inventing a bracket for it
 * would be a worse answer than leaving it where it was.
 *
 * `typeOf` reads the Dynasty/Redraft split off an entry, and `statusOf` its
 * bracket standing, so this stays pure and the component keeps its own shapes.
 */
export function gamedaySections(entries = [], { typeOf, statusOf } = {}) {
  const type = typeOf || ((entry) => entry.leagueType);
  const status = statusOf || ((entry) => entry.playoff);
  const rows = Array.isArray(entries) ? entries : [];

  const pick = (leagueType, bracket) =>
    rows
      .filter((entry) => type(entry) === leagueType)
      .filter((entry) => {
        const where = status(entry);
        return bracket ? where?.bracket === bracket : !where;
      })
      .sort(
        (a, b) =>
          (STATE_ORDER[status(a)?.state] ?? 0) - (STATE_ORDER[status(b)?.state] ?? 0)
      );

  const wanted = rows.some((entry) => status(entry))
    ? [
        ["Dynasty", "championship"],
        ["Redraft", "championship"],
        ["Dynasty", "consolation"],
        ["Redraft", "consolation"],
        // Anything with no bracket, under the heading it has always had.
        ["Dynasty", null],
        ["Redraft", null],
      ]
    : [
        ["Dynasty", null],
        ["Redraft", null],
      ];

  return wanted
    .map(([leagueType, bracket]) => {
      const items = pick(leagueType, bracket);
      const round = roundLabel(items.map((entry) => status(entry)?.round));
      return {
        key: `${leagueType}-${bracket || "none"}`,
        // Two parts, because they are coloured differently: the league type is
        // the page's own furniture, the bracket is the thing being said.
        title: leagueType,
        bracket: bracket || null,
        detail: bracket ? [bracketName(bracket), round].filter(Boolean).join(" · ") : null,
        items,
      };
    })
    // An empty heading is worse than no heading.
    .filter((section) => section.items.length > 0);
}
