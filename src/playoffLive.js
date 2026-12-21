// playoffLive.js — a playoff week as it is being played.
//
// The single-week tournament has always shown live points: it fetches each
// league's matchups from Sleeper on every page load, and `matchup.points` moves
// as the games do. A playoff showed nothing until the backend had scored the
// week, because its results page reads only what the backend stored.
//
// This closes that gap, with the same source and the same ranking rules as the
// backend's, so the cut line shown live is the cut line Wednesday will apply.
// Nothing here is authoritative: the cut itself stays on Wednesday, because the
// NFL corrects stats into midweek and elimination cannot be undone.

import { gameStatesByTeam } from "./gamedayOutcome";
import { bestLineupSlots } from "./bestLineup";

const SLEEPER = "https://api.sleeper.app/v1";
const GRAPHQL = "https://sleeper.com/graphql";

const asNumber = (value, fallback = 0) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

/**
 * How many teams survive the week being played, or null on the final week.
 *
 * Indexed off the start week, exactly as the backend's _cut_for does, so a
 * playoff resumed after a missed pass shows the cut belonging to the week it
 * is actually playing.
 */
export function cutForCurrentWeek(entry) {
  if (!entry) return null;
  const index = asNumber(entry.week, NaN) - asNumber(entry.start_week, NaN);
  const counts = entry.advance_counts || [];
  if (!Number.isFinite(index) || index < 0 || index >= counts.length) return null;
  return asNumber(counts[index], null);
}

/**
 * Order a week's scores the way the backend does.
 *
 * Points, then the points that qualified the team, then seed — mirroring
 * rank_rows() in playoff_tournaments.py. It has to match: a live cut line
 * ordered differently would promise a result Wednesday then contradicts.
 */
export function rankLive(rows) {
  const ordered = [...(rows || [])].sort((a, b) => {
    const byPoints = asNumber(b.points) - asNumber(a.points);
    if (byPoints) return byPoints;
    const byQualifying =
      asNumber(b.qualifying_points) - asNumber(a.qualifying_points);
    if (byQualifying) return byQualifying;
    return asNumber(a.seed, 1e6) - asNumber(b.seed, 1e6);
  });

  const atPoints = {};
  ordered.forEach((row) => {
    const key = asNumber(row.points);
    atPoints[key] = (atPoints[key] || 0) + 1;
  });

  return ordered.map((row, index) => ({
    ...row,
    rank: index + 1,
    tied: atPoints[asNumber(row.points)] > 1,
  }));
}

/**
 * How much of a roster has finished playing, as {played, total}.
 *
 * Every player on the roster, not a starting lineup: these are best-ball
 * leagues, so the whole roster scores and the whole roster is what is still to
 * come. A player on a bye counts as played — nothing more is coming from them,
 * which is what the number is for.
 */
/**
 * Whether this player's week is over, so nothing more is coming from them.
 *
 * No team at all means a free agent or an id we cannot resolve, and a team with
 * no game state means no game this week — nothing is coming from either, so
 * both count as done.
 *
 * One rule for the counter and for the lineup behind it: "16 of 19 played" with
 * a lineup showing four players still to come would be two answers to the same
 * question.
 */
export function hasPlayed(playerId, teamOf = {}, gameStates = {}) {
  const team = teamOf[String(playerId)];
  if (!team) return true;
  const state = gameStates[team];
  return state === "done" || state === undefined;
}

export function rosterProgress(playerIds, teamOf, gameStates) {
  const ids = playerIds || [];
  const played = ids.filter((id) => hasPlayed(id, teamOf, gameStates)).length;
  return { played, total: ids.length };
}

/**
 * A playoff's week in progress, or null when there is nothing live to show.
 *
 * Null when no team has scored anything, which is the honest answer before the
 * week's first kickoff — a table of twenty zeroes is noise, not information.
 */
export function liveWeek(
  entry,
  { pointsByLeague, rostersByLeague, lineupsByLeague, teamOf, gameStates }
) {
  if (!entry || entry.status !== "running") return null;

  const week = asNumber(entry.week, null);
  const alive = (entry.participants || []).filter(
    (p) => p.eliminated_week == null
  );
  if (!week || alive.length === 0) return null;

  const advancing = cutForCurrentWeek(entry);

  // Whether player teams could be resolved at all. If not — an older backend
  // that does not return `team`, or a failed call — every player would look
  // like one with nothing left to come, and every roster would read a confident
  // "20 of 20 played" that happens to be false. Better to say nothing.
  const knowTeams = Object.keys(teamOf || {}).length > 0;

  const rows = alive.map((participant) => {
    const leaguePoints = (pointsByLeague || {})[participant.league] || {};
    const roster = ((rostersByLeague || {})[participant.league] || {})[
      participant.playerid
    ];
    return {
      ...participant,
      points: Math.round(asNumber(leaguePoints[participant.playerid]) * 100) / 100,
      progress: knowTeams
        ? rosterProgress(roster || [], teamOf, gameStates || {})
        : null,
      // The lineup behind the number, for a row that can be opened. Null where
      // it could not be worked out, which is what keeps the row closed rather
      // than opening onto nothing.
      lineup:
        ((lineupsByLeague || {})[participant.league] || {})[participant.playerid] || null,
    };
  });

  if (!rows.some((row) => row.points > 0)) return null;

  const ranked = rankLive(rows).map((row, index) => ({
    ...row,
    wouldAdvance: advancing == null || index + 1 <= advancing,
  }));

  return { week, rows: ranked, advancing, isFinalWeek: advancing == null };
}

// ── Fetching ────────────────────────────────────────────────────────────────
//
// Only what can be had without a Sleeper login, so the page works for anyone
// holding the link. That rules out Sleeper's GraphQL matchup legs, which is why
// player teams come from our own backend rather than from a player_map.

/**
 * A league's week: {owner_id: points}, {owner_id: [player ids]} and, in a
 * best-ball league, {owner_id: {player id: points}} so the best lineup can be
 * worked out rather than taken on trust.
 *
 * Why it cannot be taken on trust: `matchup.points` is the sum of the lineup as
 * it currently stands, and **Sleeper does not re-optimise a best-ball lineup
 * until the week is over**. Measured in Skarin BB60-5: in weeks 13 and 14, both
 * settled, `points` equalled the best lineup on all twelve rosters to the cent.
 * In week 15, still being played, all twelve were short — Chukwuemeka's roster
 * read 123.04 against a best lineup of 172.14, and 172.14 is what the Sleeper
 * app showed and what Wednesday went on to store.
 *
 * So the live figure is computed the way the settled one will be. The league's
 * own shape is needed for that, which is the extra request.
 */
export async function fetchLeagueWeek(leagueId, week, fetchImpl = fetch) {
  const [rosters, matchups, league] = await Promise.all([
    fetchImpl(`${SLEEPER}/league/${leagueId}/rosters`).then((r) => r.json()),
    fetchImpl(`${SLEEPER}/league/${leagueId}/matchups/${week}`).then((r) => r.json()),
    fetchImpl(`${SLEEPER}/league/${leagueId}`)
      .then((r) => r.json())
      .catch(() => null),
  ]);

  const ownerOf = {};
  const playersOf = {};
  (Array.isArray(rosters) ? rosters : []).forEach((roster) => {
    if (!roster?.owner_id) return;
    ownerOf[roster.roster_id] = String(roster.owner_id);
    playersOf[String(roster.owner_id)] = roster.players || [];
  });

  const points = {};
  const playerPoints = {};
  const byOwner = {};
  (Array.isArray(matchups) ? matchups : []).forEach((matchup) => {
    const owner = ownerOf[matchup?.roster_id];
    if (!owner) return;
    points[owner] = asNumber(matchup.points);
    playerPoints[owner] = matchup.players_points || {};
    // The row whole as well as summed: the lineup behind the score needs its
    // starters and its slot order, which only the row has.
    byOwner[owner] = matchup;
  });

  return {
    points,
    players: playersOf,
    playerPoints,
    matchups: byOwner,
    // Only a best-ball league gets its lineup chosen for it. Anywhere else the
    // lineup as set is the score, and the best one would be a total nobody
    // scored.
    bestBall: league?.settings?.best_ball === 1,
    rosterPositions: league?.roster_positions || [],
  };
}

/**
 * What a best-ball roster is really worth this week: its best lineup.
 *
 * The same optimiser the Start/Sit reshuffle and Gameday's "max" use, which
 * reproduces Sleeper's own settled figures exactly — 24 of 24 rosters across two
 * finished weeks. Given a non-best-ball league, or no way to tell which slots a
 * player fills, it hands back the figure Sleeper gave rather than guessing.
 */
export function bestBallPoints({
  bestBall,
  rosterPositions,
  players,
  playerPoints,
  points,
  positionsOf,
}) {
  if (!bestBall || !(rosterPositions || []).length || !positionsOf) return points || {};

  const out = { ...(points || {}) };
  Object.keys(players || {}).forEach((owner) => {
    const best = bestLineupSlots({
      rosterPositions,
      players: players[owner] || [],
      playerPoints: (playerPoints || {})[owner] || {},
      positionsOf,
    });
    // Never below what Sleeper says. Once the week is settled the two agree,
    // and a roster we cannot place every player in must not come out lower than
    // the lineup that was actually fielded.
    if (best && best.total > asNumber(out[owner])) out[owner] = best.total;
  });
  return out;
}

/** team → "done" | "live" | "pre" | "off", for every game in the week. */
export async function fetchGameStates(week, season, fetchImpl = fetch) {
  const query =
    `{scores(sport:"nfl",season:"${season}",season_type:"regular",` +
    `week:${week}){status metadata}}`;
  const res = await fetchImpl(GRAPHQL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-platform": "web" },
    body: JSON.stringify({ query }),
  });
  const json = await res.json();
  return gameStatesByTeam(json?.data?.scores || []);
}

/**
 * player id → {team, positions}, from our own backend.
 *
 * The team says which game a player is in and so whether they have played; the
 * positions say which slots they can fill, which is what makes a best-ball total
 * computable. `fantasy_positions` rather than the primary one: a WR/TE fills a
 * REC_FLEX that "WR" alone would not admit him to.
 */
export async function fetchPlayerTeams(playerIds, baseUrl, fetchImpl = fetch) {
  const ids = [...new Set(playerIds || [])];
  if (ids.length === 0) return { teamOf: {}, positionsOf: {}, nameOf: {} };
  const res = await fetchImpl(`${baseUrl}/getplayers/bestball`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ playerlist: ids }),
  });
  const body = await res.json();
  const teamOf = {};
  const positionsOf = {};
  const nameOf = {};
  (body?.players || []).forEach((player) => {
    if (!player?.id) return;
    const id = String(player.id);
    teamOf[id] = player.team || null;
    // For the lineup behind a score, where an id on its own says nothing.
    nameOf[id] = player.name || null;
    // An older backend returns neither; the primary position is the honest
    // fallback and covers every player who has only one.
    const positions = player.fantasy_positions
      || (player.position ? [player.position] : []);
    positionsOf[id] = positions;
  });
  return { teamOf, positionsOf, nameOf };
}
