import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./StartSit.css";
import "./TableStyles.css";
import { getDvpColor } from "./dvpColor";
import {
  weekStatsUrl,
  seasonStatsUrl,
  scoringStatKeys,
  reduceStatRows,
  fptsPerGame,
  recentForm,
  playedWeeksBefore,
} from "./playerForm";
import { useSleeperAuth } from "./auth";
import { projectedPoints, hasProjection, fetchWeekProjectionsUrl } from "./leagueScoring";
import {
  evaluateLineup,
  countActionable,
  benchFrom,
  quickFixes,
  groupFixesByLeague,
  startersAfterFixes,
} from "./startSitModel";
import { fetchMatchups, startersFor } from "./sleeperLineup";
import { lockedTeamsFor, byeTeamsFor, opponentsFor, nflverseTeam } from "./nflSchedule";
import PositionPill from "./PositionPill";
import { positionKey, positionFill, shortSlotLabel } from "./positionColors";
import { optimalLineup, moveCount, reshuffleBeatsRows } from "./lineupOptimiser";
import { loadHiddenLeagues, visibleLeagues, useHiddenLeagues } from "./leagueVisibility";

const SEASON = 2026;
const BASE_URL = process.env.REACT_APP_MOCK
  ? "http://localhost:5000"
  : "https://shaggy-latashia-carnade-2ea2054a.koyeb.app";


// nflverse only ranks defences against these positions.
const DVP_POSITIONS = new Set(["qb", "rb", "wr", "te"]);

// Remembered so looking at someone else's leagues survives navigating away.
const OVERRIDE_KEY = "startsit_use_menu_name";

const PROJECTION_TTL_MS = 30 * 60 * 1000;
const DFS_TTL_MS = 60 * 60 * 1000;
// Finished weeks do not change, so these can be held longer than projections.
const STATS_TTL_MS = 6 * 60 * 60 * 1000;

function readCache(key, ttl) {
  try {
    const raw = sessionStorage.getItem(key);
    const at = sessionStorage.getItem(`${key}_timestamp`);
    if (!raw || !at || Date.now() - parseInt(at, 10) > ttl) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function writeCache(key, value) {
  // Storage can be full or blocked; the page works without it.
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
    sessionStorage.setItem(`${key}_timestamp`, Date.now().toString());
  } catch {
    /* ignore */
  }
}

// Sleeper publishes ~3300 rows a week but only a few hundred carry a real
// projection. Keep just what a lineup needs, so this fits in sessionStorage —
// the raw payload is over 2 MB and would blow the quota.
function reduceProjections(rows) {
  const out = {};
  for (const row of Array.isArray(rows) ? rows : []) {
    const player = row.player || {};
    out[String(row.player_id)] = {
      stats: row.stats || null,
      team: row.team || player.team_abbr || player.team || null,
      opponent: row.opponent || null,
      name: [player.first_name, player.last_name].filter(Boolean).join(" ").trim(),
      position: player.position || null,
      fantasyPositions: player.fantasy_positions || null,
      injuryStatus: player.injury_status || null,
    };
  }
  return out;
}

// DFS rows are keyed "{id}_W{week}_D{date}"; index them by player, keeping the
// earliest game so a player is judged against the game they actually play next.
function indexDfs(data) {
  const out = {};
  for (const row of Object.values(data || {})) {
    const id = row?.sleeper_id;
    if (!id) continue;
    const existing = out[id];
    if (!existing || String(row.game_date || "") < String(existing.game_date || "")) {
      out[id] = row;
    }
  }
  return out;
}

// Sleeper's own lineup change, captured from its web app. `starters` is the whole
// slot-ordered array, so a swap is that array with one index replaced. leg and
// round are both the NFL week in the regular season.
async function submitLineup({ leagueId, rosterId, week, starters, token, signal }) {
  const list = starters.map((id) => JSON.stringify(String(id))).join(",");
  const query = `mutation update_matchup_leg($starters_games: Map) {
    update_matchup_leg(league_id: ${JSON.stringify(String(leagueId))},roster_id: ${Number(rosterId)},leg: ${Number(week)},round: ${Number(week)},starters: [${list}],starters_games: $starters_games){
      league_id leg matchup_id roster_id round starters players starters_games
    }
  }`;

  const res = await fetch("https://sleeper.com/graphql", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-platform": "web",
      authorization: token,
      "x-sleeper-graphql-op": "update_matchup_leg",
    },
    body: JSON.stringify({ operationName: "update_matchup_leg", variables: {}, query }),
    signal,
  });

  const json = await res.json().catch(() => null);
  // Sleeper answers 200 with an errors array rather than an HTTP error code.
  if (json?.errors?.length) throw new Error(json.errors[0]?.message || "Sleeper rejected the change");
  if (!res.ok) throw new Error(`Sleeper returned ${res.status}`);
  const updated = json?.data?.update_matchup_leg;
  if (!updated?.starters) throw new Error("Sleeper returned no lineup");
  return updated;
}

function fmt(value, decimals = 1) {
  if (value == null || value === "" || Number.isNaN(Number(value))) return "—";
  return Number(value).toFixed(decimals);
}

function TeamCell({ team, opponent, onBye }) {
  if (!team) return <span className="ss-muted">—</span>;
  return (
    <span className="ss-matchup">
      {team}
      {/* A bye is a fact about the schedule, not about whether we happen to
          know the opponent. Read off a missing opponent, it put every player
          the projection feed omits — a backup quarterback projected 0.0, say —
          on a bye his team was not having. */}
      {onBye ? (
        <span className="ss-vs ss-bye"> bye</span>
      ) : opponent ? (
        <span className="ss-vs"> vs {opponent}</span>
      ) : null}
    </span>
  );
}

function DvpCell({ rank }) {
  if (!rank) return <span className="ss-muted">—</span>;
  const color = getDvpColor(rank);
  return (
    <span style={color ? { color, fontWeight: 600 } : undefined} title="Opponent rank vs this position (1 = toughest)">
      {rank}
    </span>
  );
}

function StatusCell({ player }) {
  // Bye first, whatever else is set. A player on bye listed Questionable is
  // being described by the wrong fact: the designation is about a game his
  // team is not playing this week.
  if (player?.onBye) return <span className="ss-status ss-status-Bye">Bye</span>;
  const status = player?.status;
  if (!status) return <span className="ss-muted">—</span>;
  return <span className={`ss-status ss-status-${String(status).replace(/\s+/g, "")}`}>{status}</span>;
}

const VERDICT_LABEL = {
  sit: "Sit",
  start: "Start",
  tossup: "Toss-up",
  locked: "Locked",
};

function VerdictCell({ row }) {
  const label = VERDICT_LABEL[row.verdict] || "—";
  const reason =
    row.verdict === "sit" && row.reason === "out" ? "not playing"
      : row.verdict === "sit" && row.reason === "bye" ? "on bye"
      : row.verdict === "sit" && row.reason === "empty" ? "slot empty"
      : row.verdict === "sit" && row.reason === "no projection" ? "no projection"
      : null;
  return (
    <span className={`ss-verdict ss-verdict-${row.verdict}`} title={reason || undefined}>
      {row.verdict === "locked" ? "🔒 " : ""}{label}
    </span>
  );
}

function SuggestionCell({ row, canEdit, onSwap, busy }) {
  if (row.verdict === "locked") return <span className="ss-muted">—</span>;
  if (row.noReplacement) return <span className="ss-muted">no eligible replacement</span>;
  if (row.benchSpokenFor) {
    return (
      <span className="ss-muted" title="The bench players who fit this slot are needed by another one">
        bench used elsewhere
      </span>
    );
  }
  if (!row.suggestion) return <span className="ss-muted">—</span>;
  const delta = row.delta;
  // Neither side may have kicked off: the outgoing player is leaving a lineup
  // that has already counted, and the incoming one cannot be added late.
  const swappable = canEdit && !row.locked && !row.starter?.locked && !row.suggestion.locked;
  return (
    <span className="ss-suggestion">
      → {row.suggestion.name}
      {delta != null && <span className="ss-delta"> (+{delta.toFixed(1)})</span>}
      {swappable && (
        <button type="button" className="ss-swap" onClick={onSwap} disabled={busy}>
          {busy ? "…" : "Make the change"}
        </button>
      )}
    </span>
  );
}

// Whether the position beside a player's name is telling you anything.
//
// In a QB slot the starter is a quarterback, so the slot pill and the position
// pill are two identical chips sitting next to each other. Only a flex slot —
// or the odd case where someone is in a slot their position does not match —
// makes the second one worth drawing.
function showPositionBeside(slot, position) {
  if (!position) return false;
  return positionKey(slot) !== positionKey(position);
}

function PlayerRow({ row, canEdit, onSwap, busy, formWindow }) {
  const p = row.starter;
  // Every unlocked slot with somewhere to go can be changed, not only the flagged
  // ones — otherwise a toss-up could never be acted on.
  const changeable = canEdit && !row.locked && !p?.locked && (row.candidates?.length || 0) > 0;
  const label = p ? p.name : "empty";
  return (
    <tr className={`ss-row ss-row-${row.verdict}`}>
      <td className="ss-slot"><PositionPill position={row.slot} /></td>
      <td className="ss-player">
        {changeable ? (
          <button type="button" className="ss-player-btn" onClick={onSwap} title="Change this slot">
            {label}
          </button>
        ) : (
          <span className={p ? undefined : "ss-muted"}>{label}</span>
        )}
        {showPositionBeside(row.slot, p?.position) && (
          <span className="ss-pos-pill">
            <PositionPill position={p.position} />
          </span>
        )}
      </td>
      <td><TeamCell team={p?.team} opponent={p?.opponent} onBye={p?.onBye} /></td>
      <td className="ss-num" title={p && !p.hasProjection ? "Sleeper has no projection for this player" : undefined}>
        {p?.hasProjection ? fmt(p.proj) : <span className="ss-muted">—</span>}
      </td>
      <td className="ss-num">{fmt(p?.fptsG)}</td>
      <td className="ss-num ss-num-form"><FormCell average={p?.l5} games={p?.l5Games} window={formWindow} /></td>
      <td className="ss-num"><DvpCell rank={p?.dvpRank} /></td>
      <td><StatusCell player={p} /></td>
      <td><VerdictCell row={row} /></td>
      <td className="ss-suggestion-cell">
        <SuggestionCell row={row} canEdit={canEdit} onSwap={onSwap} busy={busy} />
      </td>
    </tr>
  );
}

// The count matters: a two-game average is not a five-game one, and early in a
// season L5 is necessarily short.
// The heading says how many weeks were available; a row only speaks up when it
// found fewer, which is a quarter of rostered players and exactly the ones whose
// average deserves the least trust — a "1" is a single game, not an average.
function FormCell({ average, games, window }) {
  if (average == null) return <span className="ss-muted">—</span>;
  const short = games > 0 && games < (window || 5);
  return (
    <>
      {fmt(average)}
      {short && (
        <span className="ss-form-games" title={`Only ${games} of the last ${window} games played`}>
          ({games})
        </span>
      )}
    </>
  );
}

// A bench player's own position, and only that.
//
// This cell used to list the slots he fits, which in a SuperFlex league meant
// every bench player carried an SFLX beside his position — true of all of them,
// so it distinguished nobody and read as part of the furniture. What a bench is
// scanned for is who is on it, and the position answers that.
function BenchRow({ player, formWindow }) {
  return (
    <tr className="ss-row ss-row-bench">
      <td className="ss-slot">
        {player.position ? (
          <PositionPill position={player.position} />
        ) : (
          <span className="ss-muted">—</span>
        )}
      </td>
      <td className="ss-player">{player.name}</td>
      <td><TeamCell team={player.team} opponent={player.opponent} onBye={player.onBye} /></td>
      <td className="ss-num">{player.hasProjection ? fmt(player.proj) : <span className="ss-muted">—</span>}</td>
      <td className="ss-num">{fmt(player.fptsG)}</td>
      <td className="ss-num ss-num-form"><FormCell average={player.l5} games={player.l5Games} window={formWindow} /></td>
      <td className="ss-num"><DvpCell rank={player.dvpRank} /></td>
      <td><StatusCell player={player} /></td>
      <td className="ss-muted">bench</td>
      <td />
    </tr>
  );
}

// Columns in the lineup table, for the rows that span the whole of it.
const COLUMNS = 10;

/**
 * The lineup the row-by-row advice cannot reach, and the moves to get there.
 *
 * Only shown where a starter has to change slot: everything else the rows
 * already say one at a time with the reasoning attached, and two controls for
 * one change is worse than one. See reshuffleBeatsRows().
 */
function ReshuffleBanner({ optimal, canEdit, busy, onApply }) {
  const { gain, moves } = optimal;
  return (
    <div className="ss-reshuffle">
      <div className="ss-reshuffle-head">
        <span className="ss-reshuffle-gain">Best lineup +{gain.toFixed(1)}</span>
        <span className="ss-reshuffle-note">
          {moveCount(optimal)} change{moveCount(optimal) === 1 ? "" : "s"}, including a
          slot the rows cannot see
        </span>
        {canEdit && (
          <button
            type="button"
            className="ss-reshuffle-btn"
            onClick={onApply}
            disabled={busy}
            title="Rearrange the whole lineup to its best projected total"
          >
            {busy ? "Changing…" : "Reshuffle"}
          </button>
        )}
      </div>
      <ul className="ss-reshuffle-moves">
        {moves.out.map((m) => (
          <li key={`out-${m.player.id}`} className="ss-reshuffle-out">
            <span className="ss-reshuffle-verb">out</span>
            <span className="ss-reshuffle-name">{m.player.name}</span>
            <span className="ss-reshuffle-slot">{shortSlotLabel(m.from)}</span>
            <span className="ss-reshuffle-proj">{fmt(m.player.proj)}</span>
          </li>
        ))}
        {moves.in.map((m) => (
          <li key={`in-${m.player.id}`} className="ss-reshuffle-in">
            <span className="ss-reshuffle-verb">in</span>
            <span className="ss-reshuffle-name">{m.player.name}</span>
            <span className="ss-reshuffle-slot">{shortSlotLabel(m.to)}</span>
            <span className="ss-reshuffle-proj">{fmt(m.player.proj)}</span>
          </li>
        ))}
        {moves.moved.map((m) => (
          <li key={`mv-${m.player.id}`} className="ss-reshuffle-moved">
            <span className="ss-reshuffle-verb">moves</span>
            <span className="ss-reshuffle-name">{m.player.name}</span>
            <span className="ss-reshuffle-slot">
              {shortSlotLabel(m.from)} → {shortSlotLabel(m.to)}
            </span>
            <span className="ss-reshuffle-proj">{fmt(m.player.proj)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function LeagueCard({ league, onlyActionable, benchOpen, onToggleBench, canEdit, onSwap, busyRow, formWindow, optimal, onReshuffle, reshuffling }) {
  const { rows, bench, flagged } = league;
  const shown = onlyActionable ? rows.filter((r) => r.verdict === "sit") : rows;
  const showReshuffle = reshuffleBeatsRows(optimal);

  return (
    <section className="ss-card">
      <header className="ss-card-head">
        <h3 className="ss-league-name">{league.name}</h3>
        <span className={`ss-flag-count ${flagged || showReshuffle ? "ss-flag-on" : ""}`}>
          {flagged
            ? `${flagged} to look at`
            : showReshuffle
            ? `${optimal.gain.toFixed(1)} left on the bench`
            : "lineup looks right"}
        </span>
      </header>
      {showReshuffle && (
        <ReshuffleBanner
          optimal={optimal}
          canEdit={canEdit}
          busy={reshuffling}
          onApply={() => onReshuffle(league, optimal)}
        />
      )}
      <div className="ss-table-wrap">
        <table className="ss-table">
          <thead>
            <tr>
              <th>Slot</th><th>Player</th><th>Matchup</th>
              <th className="ss-num" title="Sleeper's projection for this week, priced in this league's scoring — so TE premium and SuperFlex are included">
                Proj
              </th>
              <th className="ss-num" title="Points per game across the season so far, in this league's scoring">
                FPTS/G
              </th>
              <th
                className="ss-num ss-num-form"
                title={
                  `Average over the last ${formWindow || 5} game${formWindow === 1 ? "" : "s"} played, ` +
                  "in this league's scoring. A player who missed a week shows his own count beside the figure."
                }
              >
                L5{formWindow > 0 && formWindow < 5 && <span className="ss-form-games">({formWindow})</span>}
              </th>
              <th className="ss-num" title="Opponent's rank against this position, 1 = toughest">DvP</th>
              <th>Status</th><th>Verdict</th><th>Suggestion</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <PlayerRow
                formWindow={formWindow}
                key={`${row.slot}-${row.index}`}
                row={row}
                canEdit={canEdit}
                busy={busyRow === `${league.id}:${row.index}`}
                onSwap={() => onSwap(league, row)}
              />
            ))}
            {/*
              The toggle is a row of its own, between the starters and the bench,
              rather than a button under the table. Under the table it was pushed
              down by whatever it had just revealed, so closing a long bench meant
              scrolling to find the control that had been under the cursor a
              moment earlier. Here it stays put and the bench opens beneath it.
            */}
            {bench.length > 0 && (
              <tr className="ss-bench-row">
                <td colSpan={COLUMNS}>
                  <button className="ss-bench-toggle" onClick={onToggleBench} aria-expanded={benchOpen}>
                    {benchOpen ? "▼" : "►"} Bench ({bench.length})
                  </button>
                </td>
              </tr>
            )}
            {benchOpen && bench.map((p) => <BenchRow key={p.id} player={p} formWindow={formWindow} />)}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function StartSit({ userName }) {
  const auth = useSleeperAuth();
  const [week, setWeek] = useState(null);
  // How many weeks the L5 average has to draw on. Early in a season that is
  // fewer than five, and it belongs in the heading rather than repeated down
  // every row — most players will have found exactly this many.
  const formWindow = week ? playedWeeksBefore(week, 5).length : 0;
  const [leagues, setLeagues] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [onlyActionable, setOnlyActionable] = useState(false);
  const [openBenches, setOpenBenches] = useState(() => new Set());
  const [busyRow, setBusyRow] = useState(null);
  const [pendingSwap, setPendingSwap] = useState(null);
  const [swapError, setSwapError] = useState(null);
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickChecked, setQuickChecked] = useState(() => new Set());
  const [quickBusy, setQuickBusy] = useState(false);
  const [quickResults, setQuickResults] = useState(null);
  // A reshuffle has no dialog of its own, so its failures need somewhere to go.
  const [notice, setNotice] = useState(null);
  const [problems, setProblems] = useState([]);
  const projectionsRef = useRef(null);

  const [useMenuName, setUseMenuName] = useState(() => {
    try {
      return localStorage.getItem(OVERRIDE_KEY) === "1";
    } catch {
      return false;
    }
  });

  // Signing in normally decides whose lineups these are, but the menu name can
  // take over — the page reads only public data, so any user works.
  const loginName = auth?.display_name || null;
  const menuName = (userName || "").trim();
  const canOverride =
    !!loginName && !!menuName && menuName.toLowerCase() !== loginName.toLowerCase();
  const displayName = canOverride && useMenuName ? menuName : loginName || menuName;
  const hiddenLeagues = useHiddenLeagues();

  // Writing a lineup acts as whoever the token belongs to, so it is offered only
  // when the page is showing that same account. With the override on, the lineup
  // on screen belongs to someone else and must stay read-only.
  const canEdit =
    !!auth?.token && !!loginName && displayName.toLowerCase() === loginName.toLowerCase();

  const toggleOverride = (checked) => {
    setUseMenuName(checked);
    try {
      localStorage.setItem(OVERRIDE_KEY, checked ? "1" : "0");
    } catch {
      /* preference is not important enough to fail over */
    }
  };

  const load = useCallback(async (name, signal) => {
    setLoading(true);
    setError(null);
    try {
      const state = await fetch("https://api.sleeper.app/v1/state/nfl", { signal }).then((r) => r.json());
      const currentWeek = state?.week > 0 ? state.week : 1;
      setWeek(currentWeek);

      const user = await fetch(`https://api.sleeper.app/v1/user/${name}`, { signal }).then((r) => r.json());
      if (!user?.user_id) throw new Error(`No Sleeper user called "${name}"`);

      const allLeagues = await fetch(
        `https://api.sleeper.app/v1/user/${user.user_id}/leagues/nfl/${SEASON}`,
        { signal }
      ).then((r) => r.json());

      // Head-to-head only: best ball has no lineup to set. Leagues switched off
      // in Settings are dropped here too, so they never reach a request.
      const playable = visibleLeagues(
        (Array.isArray(allLeagues) ? allLeagues : []).filter((l) => {
          const t = l.settings?.type;
          return (t === 0 || t === 2) && l.settings?.best_ball !== 1;
        }),
        loadHiddenLeagues()
      );
      if (playable.length === 0) {
        setLeagues([]);
        return;
      }

      const projKey = `sleeper_proj_week_${currentWeek}`;
      const dfsKey = `dfs_projections_week_${currentWeek}`;

      // Everything below that comes from our own backend is optional: the page is
      // still useful without it, but a silently blank column is indistinguishable
      // from a player having no data, so failures are collected and shown.
      const failed = [];

      // Only the stats these leagues actually score are kept, which takes a week
      // from ~640 KB to ~40 KB. The set is stored with the payload so a cache
      // trimmed for a narrower set of leagues is refetched rather than reused.
      const keepKeys = scoringStatKeys(playable);
      const statsCache = (key, url) => async () => {
        const cached = readCache(key, STATS_TTL_MS);
        if (cached?.stats && [...keepKeys].every((k) => cached.keys?.includes(k))) {
          return cached.stats;
        }
        try {
          const rows = await fetch(url, { signal }).then((r) => {
            if (!r.ok) throw new Error(String(r.status));
            return r.json();
          });
          const stats = reduceStatRows(rows, keepKeys);
          writeCache(key, { keys: [...keepKeys], stats });
          return stats;
        } catch (err) {
          if (err.name !== "AbortError") failed.push("recent form");
          return {};
        }
      };

      const formWeeks = playedWeeksBefore(currentWeek, 5);

      const [projections, dfsRaw, teamStats, schedule, rosterLists, matchupLists, seasonStats, weeklyStats] = await Promise.all([
        (async () => {
          if (projectionsRef.current?.week === currentWeek) return projectionsRef.current.data;
          const cached = readCache(projKey, PROJECTION_TTL_MS);
          if (cached) return cached;
          const rows = await fetch(fetchWeekProjectionsUrl(SEASON, currentWeek), { signal }).then((r) => r.json());
          const reduced = reduceProjections(rows);
          writeCache(projKey, reduced);
          return reduced;
        })(),
        (async () => {
          const cached = readCache(dfsKey, DFS_TTL_MS);
          if (cached) return cached;
          // Only the current week is kept server-side; an older week 404s and the
          // page simply goes without recent-form numbers.
          try {
            const res = await fetch(`${BASE_URL}/dfs-salaries/week/${currentWeek}`, { signal });
            if (!res.ok) throw new Error(String(res.status));
            const data = await res.json();
            writeCache(dfsKey, data);
            return data;
          } catch (err) {
            // Recent form no longer comes from here — this is now only a
            // fallback for a player's name, team and opponent.
            if (err.name !== "AbortError") failed.push("player details");
            return {};
          }
        })(),
        fetch(`${BASE_URL}/stats/teams`, { signal })
          .then((r) => {
            if (!r.ok) throw new Error(String(r.status));
            return r.json();
          })
          // Older backends wrap this in {teams: [...]}; accept either shape.
          .then((d) => (Array.isArray(d) ? d : d?.teams || []))
          .catch((err) => {
            if (err.name !== "AbortError") failed.push("matchup ranks");
            return [];
          }),
        fetch(`https://api.sleeper.app/schedule/nfl/regular/${SEASON}`, { signal })
          .then((r) => (r.ok ? r.json() : [])).catch(() => []),
        Promise.all(
          playable.map((l) =>
            fetch(`https://api.sleeper.app/v1/league/${l.league_id}/rosters`, { signal })
              .then((r) => r.json())
              .catch(() => [])
          )
        ),
        // The lineup itself comes from here rather than from the roster above.
        // See sleeperLineup.js: the roster's own `starters` lags, and this is
        // also where a change is written, so reading it keeps the two in step.
        Promise.all(
          playable.map((l) => fetchMatchups(l.league_id, currentWeek, { signal }))
        ),
        statsCache(`sleeper_stats_season_${SEASON}`, seasonStatsUrl(SEASON))(),
        // Newest week first, which is the order recentForm walks.
        Promise.all(
          formWeeks.map((w) =>
            statsCache(`sleeper_stats_week_${SEASON}_${w}`, weekStatsUrl(SEASON, w))()
          )
        ),
      ]);

      projectionsRef.current = { week: currentWeek, data: projections };

      const dfsById = indexDfs(dfsRaw);
      const locked = lockedTeamsFor(schedule, currentWeek);
      const byeTeams = byeTeamsFor(schedule, currentWeek);
      // The feeds carry an opponent only for players they list at all, so the
      // schedule is the fallback — and the only source for a player nobody has
      // projected.
      const scheduleOpponents = opponentsFor(schedule, currentWeek);
      const teamByAbbr = {};
      for (const t of Array.isArray(teamStats) ? teamStats : []) {
        if (t?.team) teamByAbbr[t.team] = t;
      }

      // One metadata call for every rostered player across every league. It is the
      // freshest injury source we have — the backend refreshes it hourly on gamedays.
      const rosters = playable.map((l, i) => {
        const list = Array.isArray(rosterLists[i]) ? rosterLists[i] : [];
        return list.find((r) => r.owner_id === user.user_id) || null;
      });
      const everyId = new Set();
      rosters.forEach((r) => (r?.players || []).forEach((id) => everyId.add(id)));

      let meta = {};
      if (everyId.size > 0) {
        meta = await fetch(`${BASE_URL}/getplayers/data`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ playerlist: [...everyId] }),
          signal,
        })
          .then((r) => {
            if (!r.ok) throw new Error(String(r.status));
            return r.json();
          })
          .then((d) => d.players || d || {})
          .catch((err) => {
            if (err.name !== "AbortError") failed.push("injury status");
            return {};
          });
      }

      const built = playable.map((league, i) => {
        const roster = rosters[i];
        const starters = startersFor(matchupLists[i], roster);
        const reserve = roster?.reserve || [];
        const taxi = roster?.taxi || [];
        const all = roster?.players || [];
        const bench = benchFrom({ players: all, starters, reserve, taxi });

        const playerById = {};
        for (const id of new Set([...all, ...starters])) {
          if (!id || id === "0") continue;
          const proj = projections[String(id)] || {};
          const info = meta[id] || {};
          const dfs = dfsById[id] || {};
          const position = proj.position || info.position || dfs.position || null;
          const team = proj.team || info.team || dfs.team || null;
          const opponent =
            proj.opponent || dfs.opponent || (team ? scheduleOpponents[team] : null) || null;
          const status = info.injury_status || proj.injuryStatus || null;
          const posKey = String(position || "").toLowerCase();
          const oppStats = teamByAbbr[nflverseTeam(opponent)];

          playerById[id] = {
            id,
            name:
              proj.name ||
              [info.first_name, info.last_name].filter(Boolean).join(" ").trim() ||
              dfs.name ||
              id,
            position,
            fantasyPositions: proj.fantasyPositions || (position ? [position] : []),
            team,
            opponent,
            proj: projectedPoints(proj.stats, league.scoring_settings),
            hasProjection: hasProjection(proj.stats),
            status,
            // From the schedule, not from injury_status, which only says "Bye"
            // when the player has no other designation.
            onBye: status === "Bye" || (!!team && byeTeams.has(team)),
            locked: !!team && locked.has(team),
            // Priced in this league's scoring, so these sit on the same scale
            // as Proj. The DFS scrape's own l5_avg is DraftKings scoring and
            // cannot be compared with it — a TE premium alone moved Trey
            // McBride 4.3 points a game.
            fptsG: fptsPerGame(seasonStats[id], league.scoring_settings, projectedPoints),
            ...(() => {
              const form = recentForm(weeklyStats, id, league.scoring_settings, projectedPoints);
              return { l5: form.average, l5Games: form.games };
            })(),
            dvpRank: DVP_POSITIONS.has(posKey)
              ? oppStats?.def_rank_vs_position?.season?.[posKey] ?? null
              : null,
          };
        }

        const rows = evaluateLineup({
          rosterPositions: league.roster_positions || [],
          starters,
          bench,
          playerById,
        });

        return {
          id: league.league_id,
          name: league.name,
          // Same test the league page uses: type 2 is dynasty, 0 is redraft.
          isDynasty: league.settings?.type === 2,
          // Kept so a lineup change can be submitted and applied without refetching.
          rosterId: roster?.roster_id ?? null,
          // Sleeper's lineup mutation returns neither of these, and a swap cannot
          // change them, so they are carried over rather than re-fetched.
          reserveIds: reserve,
          taxiIds: taxi,
          rosterPositions: league.roster_positions || [],
          starterIds: starters,
          benchIds: bench,
          playerById,
          rows,
          bench: bench.map((id) => playerById[id]).filter(Boolean).sort((a, b) => (b.proj ?? 0) - (a.proj ?? 0)),
          flagged: countActionable(rows),
        };
      });

      built.sort((a, b) => Number(b.isDynasty) - Number(a.isDynasty));
      setLeagues(built);
      setProblems(failed);
    } catch (err) {
      if (err.name !== "AbortError") setError(err.message || String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!displayName) return undefined;
    const controller = new AbortController();
    load(displayName, controller.signal);
    return () => controller.abort();
    // hiddenLeagues is a dependency so hiding a league in Settings takes effect
    // on return without a reload; load() reads the current set itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayName, load, hiddenLeagues]);

  const totalFlagged = useMemo(
    () => leagues.reduce((n, l) => n + l.flagged, 0),
    [leagues]
  );

  const visible = useMemo(
    () => leagues.filter((l) => !onlyActionable || l.flagged > 0),
    [leagues, onlyActionable]
  );

  // Clicking only opens the confirmation; nothing is sent until it is accepted.
  const requestSwap = (league, row) => {
    if (!canEdit) return;
    const options = row.candidates || [];
    if (row.locked || row.starter?.locked || options.length === 0) return;
    setSwapError(
      league.rosterId == null ? "Could not tell which roster is yours in this league." : null
    );
    // The recommendation is preselected, so the common case is still open-and-confirm.
    setPendingSwap({ league, row, selectedId: (row.suggestion || options[0]).id });
  };

  // Rebuild a league from what Sleeper says its lineup now is, rather than from
  // what was sent. Shared by the single swap and the quick fix, because getting
  // it wrong once has already cost a bug: the response is the whole roster with
  // no taxi or reserve list, so those have to come from what was loaded or every
  // taxi and IR player rejoins the bench and becomes suggestable.
  const applyUpdatedLineup = useCallback((leagueId, updated) => {
    const confirmedStarters = (updated.starters || []).map(String);
    setLeagues((prev) =>
      prev.map((l) => {
        if (l.id !== leagueId) return l;
        const benchIds = benchFrom({
          players: updated.players || l.benchIds,
          starters: confirmedStarters,
          reserve: l.reserveIds,
          taxi: l.taxiIds,
        });
        const rows = evaluateLineup({
          rosterPositions: l.rosterPositions,
          starters: confirmedStarters,
          bench: benchIds,
          playerById: l.playerById,
        });
        return {
          ...l,
          starterIds: confirmedStarters,
          benchIds,
          rows,
          bench: benchIds
            .map((id) => l.playerById[id])
            .filter(Boolean)
            .sort((a, b) => (b.proj ?? 0) - (a.proj ?? 0)),
          flagged: countActionable(rows),
        };
      })
    );
  }, []);

  // Every swap the page is recommending, across all the leagues. Tossups are
  // not here — see quickFixes().
  const fixes = useMemo(() => (canEdit ? quickFixes(leagues) : []), [canEdit, leagues]);

  // The best lineup each league could field, which is a different question from
  // the rows: it is allowed to move a starter between slots. Derived rather than
  // stored on the league, so it cannot be left stale by a swap.
  const optimalByLeague = useMemo(() => {
    const map = new Map();
    for (const league of leagues) {
      map.set(
        league.id,
        optimalLineup({
          rosterPositions: league.rosterPositions,
          starters: league.starterIds,
          bench: league.benchIds,
          playerById: league.playerById,
        })
      );
    }
    return map;
  }, [leagues]);

  const applyReshuffle = async (league, optimal) => {
    if (!canEdit || !optimal || league.rosterId == null) return;
    const key = `${league.id}:reshuffle`;
    setBusyRow(key);
    setSwapError(null);
    try {
      const updated = await submitLineup({
        leagueId: league.id,
        rosterId: league.rosterId,
        week,
        starters: optimal.starters,
        token: auth.token,
      });
      applyUpdatedLineup(league.id, updated);
    } catch (err) {
      // No dialog is open for this one, so it goes where the page's other
      // failures go rather than into a popup of its own.
      setNotice(
        /illegal/i.test(err.message)
          ? `${league.name}: Sleeper would not allow it — a game may have started `
            + "since this page loaded."
          : `${league.name}: ${err.message}`
      );
    } finally {
      setBusyRow(null);
    }
  };

  const openQuickFix = () => {
    setQuickResults(null);
    // Pre-checked: the list is the page's own advice, so the common case is
    // open-and-accept and the checkboxes are there to take things out of it.
    const reshuffled = new Set(reshuffles.map((r) => r.league.id));
    setQuickChecked(
      new Set([
        ...reshuffles.map((r) => reshuffleKey(r.league.id)),
        // Not the rows of a league whose whole lineup is already selected.
        ...fixes.filter((f) => !reshuffled.has(f.leagueId)).map((f) => f.key),
      ])
    );
    setQuickOpen(true);
  };

  const closeQuickFix = () => {
    if (quickBusy) return;
    setQuickOpen(false);
    setQuickResults(null);
  };

  const toggleFix = (key) =>
    setQuickChecked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  // A league's own checkbox. Whole league off when all of it is on, otherwise
  // whole league on — which is what the half-ticked state in between invites.
  const toggleKeys = (keys) =>
    setQuickChecked((prev) => {
      const next = new Set(prev);
      const allOn = keys.every((key) => next.has(key));
      keys.forEach((key) => (allOn ? next.delete(key) : next.add(key)));
      return next;
    });


  const reshuffleKey = (leagueId) => `${leagueId}:reshuffle`;

  // Leagues whose reshuffle is on offer in the dialog. Only where a starter has
  // to change slot — anywhere else the rows say the whole of it already.
  const reshuffles = useMemo(
    () =>
      leagues
        .map((l) => ({ league: l, optimal: optimalByLeague.get(l.id) }))
        .filter((r) => canEdit && reshuffleBeatsRows(r.optimal) && r.league.rosterId != null),
    [canEdit, leagues, optimalByLeague]
  );

  const takenOver = (leagueId) => quickChecked.has(reshuffleKey(leagueId));

  /**
   * Tick or untick a league's whole-lineup option.
   *
   * Its rows leave the selection with it, rather than staying ticked and being
   * ignored: the best lineup already contains them, and two answers for one
   * league would be two writes fighting over the same slots. Unticking it hands
   * the rows back, pre-checked, which is where they started.
   */
  const toggleReshuffle = (group) =>
    setQuickChecked((prev) => {
      const next = new Set(prev);
      const key = reshuffleKey(group.leagueId);
      if (next.has(key)) {
        next.delete(key);
        group.fixes.forEach((f) => next.add(f.key));
      } else {
        next.add(key);
        group.fixes.forEach((f) => next.delete(f.key));
      }
      return next;
    });

  // A reshuffle already contains its league's row swaps — it is the best lineup
  // — so the two must not both be sent. Ticking it takes the rows out.
  const chosenFixes = fixes.filter(
    (f) => quickChecked.has(f.key) && !takenOver(f.leagueId)
  );

  const chosenReshuffles = reshuffles.filter((r) => takenOver(r.league.id));

  const quickGroups = useMemo(() => {
    const byLeague = new Map(
      groupFixesByLeague(fixes).map((g) => [g.leagueId, g])
    );
    const groups = [];
    for (const league of leagues) {
      const group = byLeague.get(league.id);
      const optimal = reshuffles.find((r) => r.league.id === league.id)?.optimal || null;
      // A league can have a reshuffle and no rows at all — that is the case the
      // whole thing was built for, so the dialog cannot be driven off the rows.
      if (!group && !optimal) continue;
      groups.push({
        leagueId: league.id,
        leagueName: league.name,
        fixes: group ? group.fixes : [],
        optimal,
      });
    }
    return groups;
  }, [fixes, leagues, reshuffles]);

  // Every tickable thing in the dialog, for the counter and Select all.
  const quickKeys = useMemo(
    () =>
      quickGroups.flatMap((g) =>
        takenOver(g.leagueId)
          ? [reshuffleKey(g.leagueId)]
          : [
              ...(g.optimal ? [reshuffleKey(g.leagueId)] : []),
              ...g.fixes.map((f) => f.key),
            ]
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [quickGroups, quickChecked]
  );

  const chosenCount = chosenFixes.length + chosenReshuffles.length;

  const applyQuickFixes = async () => {
    if (!canEdit || chosenFixes.length + chosenReshuffles.length === 0) return;
    setQuickBusy(true);

    // Grouped by league, because a lineup is written whole: all of a league's
    // chosen changes go in one array and therefore one request. One request per
    // change would be several writes against a lineup each one moves, and a
    // failure halfway would leave it in a state nobody chose. The same grouping
    // the dialog draws, so a tick cannot apply to a league it was not shown
    // under.
    const done = [];
    const failed = [];
    // One league at a time, so a failure can be attributed to the league it
    // belongs to and the others still go through.
    // A reshuffle replaces its league's rows rather than joining them, so the
    // two lists are walked as one set of leagues with one request each.
    const work = [
      ...groupFixesByLeague(chosenFixes).map((g) => ({
        leagueId: g.leagueId,
        fixes: g.fixes,
        optimal: null,
      })),
      ...chosenReshuffles.map((r) => ({
        leagueId: r.league.id,
        fixes: [],
        optimal: r.optimal,
      })),
    ];

    for (const { leagueId, fixes: leagueFixes, optimal } of work) {
      const league = leagues.find((l) => l.id === leagueId);
      const count = optimal ? moveCount(optimal) : leagueFixes.length;
      if (!league || league.rosterId == null) {
        failed.push({
          name: league?.name || leagueId,
          count,
          error: "Could not tell which roster is yours in this league.",
        });
        continue;
      }
      try {
        const updated = await submitLineup({
          leagueId: league.id,
          rosterId: league.rosterId,
          week,
          starters: optimal
            ? optimal.starters
            : startersAfterFixes(league.starterIds, leagueFixes),
          token: auth.token,
        });
        applyUpdatedLineup(league.id, updated);
        done.push({ name: league.name, count });
      } catch (err) {
        failed.push({
          name: league.name,
          count,
          error: /illegal/i.test(err.message)
            ? "Sleeper would not allow it — a game may have started since this page loaded."
            : err.message,
        });
      }
    }

    setQuickBusy(false);
    // Kept on screen rather than closed, so a league that failed is still named
    // next to the ones that did not.
    setQuickResults({ done, failed });
  };

  const closeSwap = () => {
    if (busyRow) return;
    setPendingSwap(null);
    setSwapError(null);
  };

  const confirmSwap = async () => {
    if (!pendingSwap) return;
    const { league, row, selectedId } = pendingSwap;
    const outgoing = row.starter;
    const incoming =
      (row.candidates || []).find((c) => c.id === selectedId) || row.suggestion;
    if (!canEdit || !incoming || league.rosterId == null) return;
    // The same checks the button applies, repeated because this is what writes.
    if (row.locked || outgoing?.locked || incoming.locked) {
      setSwapError("That game has already started, so the lineup is locked.");
      return;
    }

    const rowKey = `${league.id}:${row.index}`;
    setBusyRow(rowKey);
    try {
      const nextStarters = [...league.starterIds];
      nextStarters[row.index] = incoming.id;

      const updated = await submitLineup({
        leagueId: league.id,
        rosterId: league.rosterId,
        week,
        starters: nextStarters,
        token: auth.token,
      });

      applyUpdatedLineup(league.id, updated);
      setPendingSwap(null);
      setSwapError(null);
    } catch (err) {
      // Kept in the dialog rather than thrown away in a second popup, so the
      // change it refers to is still on screen.
      setSwapError(
        /illegal/i.test(err.message)
          ? "Sleeper would not allow it — a game may have started since this page loaded, "
            + "or the player is not eligible for that slot."
          : err.message
      );
    } finally {
      setBusyRow(null);
    }
  };

  const allBenchesOpen =
    visible.length > 0 && visible.every((l) => openBenches.has(l.id));

  const toggleAllBenches = () =>
    setOpenBenches(allBenchesOpen ? new Set() : new Set(visible.map((l) => l.id)));

  if (!displayName) {
    return (
      <div className="ss-page">
        <h1 className="ss-title">Start/Sit</h1>
        <p className="ss-empty">
          To see your lineups, enter a user name in the menu or sign in with Sleeper in
          Settings — either one is enough.
        </p>
      </div>
    );
  }

  return (
    <div className="ss-page">
      <header className="ss-head">
        <h1 className="ss-title">
          Start/Sit{week ? <span className="ss-week"> — week {week}</span> : null}
        </h1>
        {canOverride && (
          <div className="ss-whose">
            <label className="ss-override">
              <input
                type="checkbox"
                checked={useMenuName}
                onChange={(e) => toggleOverride(e.target.checked)}
              />
              Use the menu name ({menuName}) instead of {loginName}
            </label>
            {useMenuName && <span className="ss-whose-note">showing {displayName}'s leagues</span>}
          </div>
        )}
        {!loading && leagues.length > 0 && (
          <div className="ss-summary">
            <span>{leagues.length} leagues</span>
            <span className={totalFlagged ? "ss-flag-on" : ""}>
              {totalFlagged} to look at
            </span>
            <label className="ss-filter">
              <input
                type="checkbox"
                checked={onlyActionable}
                onChange={(e) => setOnlyActionable(e.target.checked)}
              />
              Only show flagged
            </label>
            {quickKeys.length > 0 && (
              <button
                type="button"
                className="ss-quickfix-btn"
                onClick={openQuickFix}
                title="Make every recommended change at once"
              >
                Quick fix
                <span className="ss-quickfix-count">{quickKeys.length}</span>
              </button>
            )}
            <button
              type="button"
              className="ss-bulk-btn"
              onClick={toggleAllBenches}
              aria-expanded={allBenchesOpen}
            >
              <span>{allBenchesOpen ? "Collapse benches" : "Expand benches"}</span>
              {/* Sized for the longer label so the button never changes width. */}
              <span className="ss-bulk-ghost" aria-hidden="true">Collapse benches</span>
            </button>
          </div>
        )}
      </header>

      {!loading && problems.length > 0 && (
        <p className="ss-warning" title={BASE_URL}>
          Couldn't reach the stats backend for {problems.join(" and ")}, so those columns
          show “—”. Everything else comes straight from Sleeper and is unaffected.
        </p>
      )}

      {notice && (
        <p className="ss-error" onClick={() => setNotice(null)} title="Dismiss">
          {notice}
        </p>
      )}

      {loading && <p className="ss-empty">Reading your lineups…</p>}
      {error && <p className="ss-error">{error}</p>}
      {!loading && !error && leagues.length === 0 && (
        <p className="ss-empty">No head-to-head leagues found for {displayName}.</p>
      )}

      {!loading && visible.map((league, i) => {
        const previous = visible[i - 1];
        const startsGroup = !previous || previous.isDynasty !== league.isDynasty;
        return (
          <React.Fragment key={league.id}>
            {startsGroup && (
              <h2 className="ss-group-header">{league.isDynasty ? "Dynasty" : "Redraft"}</h2>
            )}
            <LeagueCard
              league={league}
              formWindow={formWindow}
              onlyActionable={onlyActionable}
              canEdit={canEdit}
              onSwap={requestSwap}
              busyRow={busyRow}
              optimal={optimalByLeague.get(league.id)}
              onReshuffle={applyReshuffle}
              reshuffling={busyRow === `${league.id}:reshuffle`}
              benchOpen={openBenches.has(league.id)}
              onToggleBench={() =>
                setOpenBenches((prev) => {
                  const next = new Set(prev);
                  if (next.has(league.id)) next.delete(league.id);
                  else next.add(league.id);
                  return next;
                })
              }
            />
          </React.Fragment>
        );
      })}

      {!loading && leagues.length > 0 && (
        <p className="ss-footnote">
          Projections are Sleeper's, priced with each league's own scoring. A suggestion means
          the bench player projects at least a point higher — small gaps sit inside the
          projection's own error, so treat them as a prompt to look, not an instruction.
          One player is only ever suggested for one slot, and only where the swap is
          actually recommended. Where a starter is on bye or ruled out, anyone who can play
          is an improvement, so a backup Sleeper does not project may be offered — shown
          with a dash instead of a number.
        </p>
      )}
      {quickOpen && (
        <div className="ss-modal-overlay" onClick={closeQuickFix}>
          <div
            className="ss-modal ss-quick-modal"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Quick fix"
          >
            <div className="ss-quick-head">
              <h2>Quick fix</h2>
              <button
                type="button"
                className="ss-quick-close"
                onClick={closeQuickFix}
                disabled={quickBusy}
                aria-label="Close"
                title="Close"
              >
                ✕
              </button>
            </div>

            {quickKeys.length === 0 ? (
              <p className="ss-quick-empty">
                Nothing left to change — every lineup matches the advice on the page.
              </p>
            ) : (
              <>
                <div className="ss-quick-sub">
                  <span>
                    {chosenCount} of {quickKeys.length} selected
                  </span>
                  {/* With twenty rows, clearing them one at a time is worse than
                      the problem this button exists to solve. */}
                  <button
                    type="button"
                    className="ss-quick-all"
                    onClick={() =>
                      setQuickChecked(
                        chosenCount === quickKeys.length ? new Set() : new Set(quickKeys)
                      )
                    }
                    disabled={quickBusy}
                  >
                    {chosenCount === quickKeys.length ? "Select none" : "Select all"}
                  </button>
                </div>

                {/* Scrolls, because a manager with a dozen leagues has more of
                    these than fit on a phone. */}
                <div className="ss-quick-list">
                  {quickGroups.map((group) => {
                    // A ticked reshuffle is the whole lineup, so the league's
                    // individual rows are no longer separate decisions and do
                    // not count towards what is selected.
                    const superseded = takenOver(group.leagueId);
                    const keysHere = superseded
                      ? [reshuffleKey(group.leagueId)]
                      : [
                          ...(group.optimal ? [reshuffleKey(group.leagueId)] : []),
                          ...group.fixes.map((f) => f.key),
                        ];
                    const chosenHere = keysHere.filter((k) => quickChecked.has(k)).length;
                    const allHere = chosenHere === keysHere.length;
                    return (
                      <React.Fragment key={group.leagueId}>
                        <label className="ss-quick-league">
                          <input
                            type="checkbox"
                            checked={allHere}
                            // Half-ticked when part of the league is selected.
                            // Only settable from script, so it goes on through a
                            // ref rather than as a prop.
                            ref={(el) => {
                              if (el) el.indeterminate = chosenHere > 0 && !allHere;
                            }}
                            onChange={() => toggleKeys(keysHere)}
                            disabled={quickBusy}
                          />
                          <span className="ss-quick-league-name">{group.leagueName}</span>
                          <span className="ss-quick-league-count">
                            {chosenHere}/{keysHere.length}
                          </span>
                        </label>
                        {group.optimal && (
                          <label
                            className="ss-quick-row ss-quick-reshuffle"
                            style={{ "--ss-pos": "hsl(var(--primary))" }}
                          >
                            <input
                              type="checkbox"
                              checked={quickChecked.has(reshuffleKey(group.leagueId))}
                              onChange={() => toggleReshuffle(group)}
                              disabled={quickBusy}
                            />
                            <span className="ss-quick-slot">all</span>
                            <span className="ss-quick-swap">
                              <span className="ss-quick-in">Best lineup</span>
                              <span className="ss-quick-why ss-quick-why-inline">
                                {group.optimal.moves.moved
                                  .map(
                                    (m) =>
                                      `${m.player.name} ${shortSlotLabel(m.from)}→${shortSlotLabel(m.to)}`
                                  )
                                  .join(", ")}
                              </span>
                            </span>
                            <span className="ss-quick-why">
                              {moveCount(group.optimal)} moves
                            </span>
                            <span className="ss-quick-delta">
                              +{group.optimal.gain.toFixed(1)}
                            </span>
                          </label>
                        )}
                        {group.fixes.map((fix) => (
                        <label
                          className={`ss-quick-row${superseded ? " ss-quick-row-off" : ""}`}
                          key={fix.key}
                          // The indent guide doubles as the position cue, so the
                          // colour is still there when a row is unticked —
                          // accent-color only paints a checkbox that is on, and
                          // scanning matters most while things are being taken
                          // out of the list.
                          style={{ "--ss-pos": positionFill(fix.in.position) }}
                        >
                          <input
                            type="checkbox"
                            checked={quickChecked.has(fix.key)}
                            onChange={() => toggleFix(fix.key)}
                            disabled={quickBusy || superseded}
                            title={
                              superseded
                                ? "Covered by the best lineup above"
                                : undefined
                            }
                            // Tinted by the position of the player coming in,
                            // from the same tokens the pills use — so a list of
                            // a dozen changes can be scanned for "which of these
                            // are my receivers" without reading any of it. The
                            // player's own position rather than the slot's: a
                            // FLEX says nothing about who is going into it.
                            style={{ accentColor: positionFill(fix.in.position) }}
                          />
                          <span className="ss-quick-slot" title={fix.slot}>
                            {shortSlotLabel(fix.slot)}
                          </span>
                          <span className="ss-quick-swap">
                            <span className="ss-quick-out">
                              {fix.out ? fix.out.name : "empty slot"}
                            </span>
                            <span className="ss-quick-arrow">→</span>
                            <span className="ss-quick-in">
                              {fix.in.name}
                              <span className="ss-pos"> {fix.in.position}</span>
                            </span>
                          </span>
                          <span className="ss-quick-why">{fix.reason}</span>
                          <span className="ss-quick-delta">
                            {fix.delta == null
                              ? "—"
                              : `+${fix.delta.toFixed(1)}`}
                          </span>
                        </label>
                        ))}
                      </React.Fragment>
                    );
                  })}
                </div>

              </>
            )}

            {quickResults && (
              <div className="ss-quick-results">
                {quickResults.done.map((r) => (
                  <p key={r.name} className="ss-quick-ok">
                    {r.name}: {r.count} change{r.count === 1 ? "" : "s"} made.
                  </p>
                ))}
                {quickResults.failed.map((r) => (
                  <p key={r.name} className="ss-modal-error">
                    {r.name}: {r.error}
                  </p>
                ))}
              </div>
            )}

            {quickKeys.length > 0 && (
              <div className="ss-modal-buttons">
                <button
                  type="button"
                  className="ss-modal-confirm"
                  onClick={applyQuickFixes}
                  disabled={quickBusy || chosenCount === 0}
                >
                  {quickBusy
                    ? "Changing…"
                    : `Change${chosenCount ? ` (${chosenCount})` : ""}`}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
      {pendingSwap && (
        <div className="ss-modal-overlay" onClick={closeSwap}>
          <div className="ss-modal" onClick={(e) => e.stopPropagation()}>
            <h2>Change this lineup?</h2>
            <p className="ss-modal-league">{pendingSwap.league.name}</p>
            <div className="ss-modal-out">
              <span className="ss-modal-label">Out of {pendingSwap.row.slot}</span>
              <span className="ss-modal-name">
                {pendingSwap.row.starter ? pendingSwap.row.starter.name : "empty slot"}
              </span>
              <span className="ss-modal-proj">
                {pendingSwap.row.starter?.hasProjection ? fmt(pendingSwap.row.starter.proj) : "—"}
              </span>
            </div>

            <span className="ss-modal-label ss-modal-inlabel">Bring in</span>
            <div className="ss-modal-options">
              {(pendingSwap.row.candidates || []).slice(0, 5).map((c) => {
                const outProj = pendingSwap.row.starter?.hasProjection
                  ? pendingSwap.row.starter.proj
                  : null;
                // Sleeper does not project backups, and projectedPoints returns 0
                // for a missing stat line — which must not read as a genuine zero,
                // nor produce a gain figure computed against one.
                const gain =
                  outProj == null || !c.hasProjection ? null : c.proj - outProj;
                const chosen = c.id === pendingSwap.selectedId;
                return (
                  <button
                    key={c.id}
                    type="button"
                    className={`ss-modal-option${chosen ? " ss-modal-option-on" : ""}`}
                    onClick={() => setPendingSwap((prev) => ({ ...prev, selectedId: c.id }))}
                    disabled={!!busyRow}
                  >
                    <span className="ss-modal-opt-name">
                      {c.name}
                      <span className="ss-pos"> {c.position}</span>
                    </span>
                    <span className="ss-modal-opt-proj">
                      {c.hasProjection ? fmt(c.proj) : "—"}
                    </span>
                    <span
                      className={
                        gain == null || gain === 0
                          ? "ss-modal-opt-gain"
                          : gain > 0
                          ? "ss-delta"
                          : "ss-modal-opt-loss"
                      }
                    >
                      {gain == null ? "" : `${gain >= 0 ? "+" : ""}${gain.toFixed(1)}`}
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="ss-modal-note">This changes your lineup on Sleeper.</p>
            {swapError && <p className="ss-modal-error">{swapError}</p>}
            <div className="ss-modal-buttons">
              <button
                type="button"
                className="ss-modal-confirm"
                onClick={confirmSwap}
                disabled={!!busyRow}
              >
                {busyRow ? "Changing…" : "Make the change"}
              </button>
              <button type="button" className="ss-modal-cancel" onClick={closeSwap} disabled={!!busyRow}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default StartSit;
