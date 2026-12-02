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
export function rosterProgress(playerIds, teamOf, gameStates) {
  const ids = playerIds || [];
  let played = 0;
  ids.forEach((id) => {
    const team = teamOf[id];
    // No team at all means a free agent or an id we cannot resolve: nothing is
    // coming from them either.
    if (!team) {
      played += 1;
      return;
    }
    const state = gameStates[team];
    if (state === "done" || state === undefined) played += 1;
  });
  return { played, total: ids.length };
}

/**
 * A playoff's week in progress, or null when there is nothing live to show.
 *
 * Null when no team has scored anything, which is the honest answer before the
 * week's first kickoff — a table of twenty zeroes is noise, not information.
 */
export function liveWeek(entry, { pointsByLeague, rostersByLeague, teamOf, gameStates }) {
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

/** A league's week: {owner_id: points} and {owner_id: [player ids]}. */
export async function fetchLeagueWeek(leagueId, week, fetchImpl = fetch) {
  const [rosters, matchups] = await Promise.all([
    fetchImpl(`${SLEEPER}/league/${leagueId}/rosters`).then((r) => r.json()),
    fetchImpl(`${SLEEPER}/league/${leagueId}/matchups/${week}`).then((r) => r.json()),
  ]);

  const ownerOf = {};
  const playersOf = {};
  (Array.isArray(rosters) ? rosters : []).forEach((roster) => {
    if (!roster?.owner_id) return;
    ownerOf[roster.roster_id] = String(roster.owner_id);
    playersOf[String(roster.owner_id)] = roster.players || [];
  });

  const points = {};
  (Array.isArray(matchups) ? matchups : []).forEach((matchup) => {
    const owner = ownerOf[matchup?.roster_id];
    if (owner) points[owner] = asNumber(matchup.points);
  });

  return { points, players: playersOf };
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

/** player id → NFL team, from our own backend. */
export async function fetchPlayerTeams(playerIds, baseUrl, fetchImpl = fetch) {
  const ids = [...new Set(playerIds || [])];
  if (ids.length === 0) return {};
  const res = await fetchImpl(`${baseUrl}/getplayers/bestball`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ playerlist: ids }),
  });
  const body = await res.json();
  const teamOf = {};
  (body?.players || []).forEach((player) => {
    if (player?.id) teamOf[String(player.id)] = player.team || null;
  });
  return teamOf;
}
