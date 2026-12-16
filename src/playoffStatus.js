// playoffStatus.js — how a live playoff reads on the tournaments list and at
// the top of its results page.
//
// Separate from playoffSetup.js, which is about creating one. This is about a
// playoff that already exists and has a state: waiting for its start week,
// playing a week, or finished with a winner.

/**
 * Where the playoff is up to, in a few words.
 *
 * A scheduled playoff says when it starts, because that is the only thing
 * about it that has happened yet — and saying "week 1 of 4" for something
 * nobody has entered would be a lie about a competition in progress.
 */
export function playoffStateLabel(row) {
  if (!row) return "";
  if (row.winner) return `Won by ${row.winner.playername}`;
  if (row.status === "finished") return "Finished";
  if (row.status === "scheduled") return `Starts week ${row.start_week}`;
  const progress = row.progress;
  if (progress) return `Week ${progress.week} of ${progress.num_weeks}`;
  return "Running";
}

/**
 * The field, and how much of it is left.
 *
 * The entry count never shrinks — twelve teams qualified whatever happens
 * afterwards — so how many survive is said separately rather than by quietly
 * changing the first number.
 */
export function playoffFieldLabel(row) {
  if (!row) return "";
  const field = Number(row.participants ?? row.field_size ?? 0);
  if (!field) return "";
  if (row.status === "scheduled") return `${field} will qualify`;

  const alive = Number(row.alive ?? 0);
  if (row.status === "finished" || alive === 0) return `${field} teams`;
  if (alive === field) return `${field} teams`;
  return `${alive} of ${field} left`;
}

/** The ladder of a created playoff: "12 → 8 → 4 → 2". */
export function playoffLadderLabel(row) {
  if (!row) return "";
  const field = Number(row.participants ?? row.field_size ?? 0);
  const counts = row.advance_counts || [];
  if (!field || counts.length === 0) return "";
  return [field, ...counts].join(" → ");
}

/**
 * Whether this playoff is one an organiser may want to clear away.
 *
 * Used only to nudge the delete button, never to hide it: a mistake is most
 * worth deleting while it is still scheduled, which is exactly when it looks
 * harmless.
 */
export function playoffLooksAbandoned(row, leagueWeek) {
  if (!row || row.status !== "scheduled") return false;
  return Number(leagueWeek) > Number(row.start_week);
}

/**
 * A field entry's identity: its league *and* its owner, never the owner alone.
 *
 * `playerid` is a Sleeper owner id, and one person can own a team in several of
 * the chosen leagues — normal when the leagues are all one person's. Two of
 * their teams can both qualify, and they are two separate entries.
 *
 * Keyed on playerid alone, a lookup found whichever of an owner's teams came
 * first and attributed its scores to both. The backend had the same fault in
 * the cut itself, where it left 8 teams standing out of a field of 12 cut to 6.
 *
 * Derived when absent, so playoffs stored before keys existed still read.
 */
export function participantKey(row) {
  if (!row) return null;
  return row.key || `${row.league}:${row.playerid}`;
}

/**
 * The provisional field: who would qualify if the playoff started now.
 *
 * A playoff set up in week 12 for week 15 correctly has nobody in it, which is
 * unhelpful for three weeks. The backend works out who is in line and refreshes
 * it on every weekly pass, stored apart from the real field under `provisional`
 * so the two can never be confused.
 */
export function provisionalTeams(entry) {
  const teams = ((entry && entry.provisional) || {}).teams;
  return Array.isArray(teams) ? teams : [];
}

/**
 * The caption for a provisional field, naming both weeks that matter.
 *
 * Which week it is *for* and which week it is *as of* are different questions
 * and both need answering — a selection for week 15 based on week 12 is a very
 * different claim from one based on week 14.
 */
export function provisionalNote(entry) {
  if (!entry || provisionalTeams(entry).length === 0) return "";
  const asOf = ((entry.provisional || {}).as_of_week) ?? null;
  const forWeek = entry.start_week;
  if (asOf == null) return `Current selection for week ${forWeek}`;
  return `Current selection for week ${forWeek}, as things stand after week ${asOf}`;
}

/**
 * The nearest miss in each league, closest first.
 *
 * Answers the question a list of qualifiers cannot: who is next, and by how
 * much. Without it the team a point outside reads the same as the team two
 * hundred points outside — which is to say neither appears.
 */
export function bubbleTeams(entry) {
  const bubble = ((entry && entry.provisional) || {}).bubble;
  return Array.isArray(bubble) ? bubble : [];
}

/**
 * What changed since the last reckoning, as {sinceWeek, in, out}, or null.
 *
 * Null on the first reckoning — against no previous field every team is "in",
 * which would read as though the whole field had just arrived.
 */
export function fieldMovement(entry) {
  const changes = ((entry && entry.provisional) || {}).changes;
  if (!changes) return null;
  const came = Array.isArray(changes.in) ? changes.in : [];
  const went = Array.isArray(changes.out) ? changes.out : [];
  return { sinceWeek: changes.since_week ?? null, in: came, out: went };
}

/** Whether anything actually moved, as opposed to having been compared. */
export function hasMovement(entry) {
  const movement = fieldMovement(entry);
  return !!movement && (movement.in.length > 0 || movement.out.length > 0);
}

/**
 * The cut that settled the field, as {sinceWeek, asOfWeek, in, out, bubble}.
 *
 * Null for a playoff that has not been settled, or one settled before this was
 * recorded. Every weekly preview said who had come in and who had dropped out,
 * and then the one reckoning that decided anything threw its own record away
 * with the provisional field — so the move that actually put a team in or left
 * it out was the only one that could not be looked up afterwards.
 *
 * Kept separate from fieldMovement() rather than folded into it: that one is
 * "since last week, and it may change again", this one is final.
 */
export function finalCut(entry) {
  const cut = (entry || {}).final_cut;
  if (!cut) return null;
  return {
    sinceWeek: cut.since_week ?? null,
    asOfWeek: cut.as_of_week ?? null,
    in: Array.isArray(cut.in) ? cut.in : [],
    out: Array.isArray(cut.out) ? cut.out : [],
    bubble: Array.isArray(cut.bubble) ? cut.bubble : [],
  };
}

/** Whether the final cut moved anybody, as opposed to having been recorded. */
export function finalCutMoved(entry) {
  const cut = finalCut(entry);
  return !!cut && (cut.in.length > 0 || cut.out.length > 0);
}

/** Playoff weeks newest first, as the results page lists them. */
export function weeksPlayed(entry) {
  const results = (entry && entry.results) || {};
  return Object.keys(results)
    .map((week) => Number(week))
    .filter((week) => Number.isFinite(week))
    .sort((a, b) => b - a);
}

/**
 * A participant's run through the playoff: the weeks they played, and where
 * they stopped.
 *
 * Built from the recorded weeks rather than from the participant, because the
 * week records are what the standings are and a participant only carries the
 * week it went out in.
 */
export function runFor(entry, key) {
  const results = (entry && entry.results) || {};
  const weeks = Object.keys(results)
    .map(Number)
    .filter(Number.isFinite)
    .sort((a, b) => a - b);

  const rows = [];
  weeks.forEach((week) => {
    const row = (results[String(week)] || []).find(
      (r) => participantKey(r) === key
    );
    if (row) rows.push({ ...row, week });
  });

  const total = rows.reduce((sum, row) => sum + (Number(row.points) || 0), 0);
  return { rows, total: Math.round(total * 100) / 100 };
}

/**
 * The standings as a table: a row per team, a column per week.
 *
 * Ordered by how far each team got and then by its best week, so the teams
 * still in it are at the top and the order below them is not arbitrary. The
 * running total is shown but sorts nothing — each week stands alone, which is
 * the rule the playoff is scored by.
 */
export function standingsTable(entry) {
  // `participants` is the field itself on a full entry and a count of it on a
  // row from /tournament/list. Being handed the latter is a caller's mistake,
  // but crashing the results page over it is worse than showing nothing.
  const raw = entry && entry.participants;
  const participants = Array.isArray(raw) ? raw : [];
  const weeks = weeksPlayed(entry).slice().sort((a, b) => a - b);

  const rows = participants.map((participant) => {
    const run = runFor(entry, participantKey(participant));
    const byWeek = {};
    run.rows.forEach((row) => {
      byWeek[row.week] = row;
    });
    const best = run.rows.reduce(
      (most, row) => Math.max(most, Number(row.points) || 0),
      0
    );
    return {
      ...participant,
      byWeek,
      total: run.total,
      best,
      weeksPlayed: run.rows.length,
      out: participant.eliminated_week ?? null,
    };
  });

  rows.sort((a, b) => {
    // Still in it first, then whoever lasted longest.
    const aOut = a.out ?? Infinity;
    const bOut = b.out ?? Infinity;
    if (aOut !== bOut) return bOut - aOut;
    if (b.total !== a.total) return b.total - a.total;
    return (a.seed || 0) - (b.seed || 0);
  });

  return { weeks, rows };
}
