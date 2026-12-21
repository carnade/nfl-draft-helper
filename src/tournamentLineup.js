// A tournament entrant's week: the score, and the lineup it came from.
//
// The single-week tournament read `matchup.points` for the score while working
// out an optimal lineup by hand for the breakdown underneath it. Two answers to
// one question, from two bits of code, and during a live week they disagree —
// `matchup.points` is the lineup as it currently stands, and Sleeper does not
// re-optimise a best-ball lineup until the week is over.
//
// Measured in Skarin BB60-5: in weeks 13 and 14, both settled, Sleeper's figure
// equalled the best lineup on all twelve rosters to the cent; in week 15, still
// being played, all twelve were short. One roster read 123.04 against a best
// lineup of 172.14.
//
// So both come from one place here, and the total under the breakdown is the
// sum of the rows above it by construction.

import { bestLineupSlots } from "./bestLineup";
import { buildSlots } from "./startSitModel";

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const asRow = (playerId, points, slot, positionsOf) => ({
  playerId: String(playerId),
  points: Number(points) || 0,
  slot,
  position: (positionsOf(playerId) || [])[0] || "UNKNOWN",
});

/**
 * The lineup as it is actually set, for a league that does not pick it for you.
 *
 * `starters` is in slot order, which is what lets each one be labelled. Anyone
 * on the roster and not in it is bench.
 */
function startedLineup({ matchup, rosterPositions, positionsOf }) {
  const slots = buildSlots(rosterPositions || []);
  const points = matchup.players_points || {};
  const starters = (matchup.starters || []).map(String);

  const lineup = starters.map((id, index) =>
    asRow(id, points[id], slots[index] || "FLEX", positionsOf)
  );
  const started = new Set(starters);
  const bench = (matchup.players || [])
    .map(String)
    .filter((id) => !started.has(id))
    .map((id) => asRow(id, points[id], "BN", positionsOf))
    .sort((a, b) => b.points - a.points);

  return {
    lineup,
    bench,
    totalPoints: round2(matchup.points),
    // Said plainly so the caller does not have to infer it from the shape.
    bestBall: false,
  };
}

/**
 * What this roster is worth this week, and the lineup behind it.
 *
 * In a best-ball league that is the best lineup available, because that is what
 * the league will score it as — not the lineup Sleeper happens to have set
 * mid-week. Anywhere else the lineup as set *is* the score, and the best one
 * would be a total nobody scored.
 *
 * Never below Sleeper's own figure: once the week is settled the two agree, and
 * a roster whose players cannot all be placed must not come out under the
 * lineup that was actually fielded. Where that happens — no positions to go on,
 * an unfamiliar slot — the started lineup is shown instead, so the rows still
 * add up to the total above them.
 */
export function tournamentLineup({
  matchup,
  rosterPositions,
  bestBall = false,
  positionsOf = () => [],
} = {}) {
  if (!matchup) return { lineup: [], bench: [], totalPoints: 0, bestBall: false };

  const started = () => startedLineup({ matchup, rosterPositions, positionsOf });
  if (!bestBall || !(rosterPositions || []).length) return started();

  const picked = bestLineupSlots({
    rosterPositions,
    players: matchup.players || [],
    playerPoints: matchup.players_points || {},
    positionsOf,
  });
  if (!picked || picked.total < round2(matchup.points)) return started();

  const points = matchup.players_points || {};
  return {
    lineup: picked.assignments.map((a) => asRow(a.playerId, a.points, a.slot, positionsOf)),
    bench: picked.benched
      .map((id) => asRow(id, points[String(id)], "BN", positionsOf))
      .sort((a, b) => b.points - a.points),
    totalPoints: round2(picked.total),
    bestBall: true,
  };
}

/** Just the score, for the rows that show nothing else. */
export function tournamentPoints(args) {
  return tournamentLineup(args).totalPoints;
}
