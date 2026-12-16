import React, { useState, useEffect, useMemo } from 'react';
import { SEASON } from './contenderLoad';
import {
  liveWeek,
  fetchLeagueWeek,
  fetchGameStates,
  fetchPlayerTeams,
} from './playoffLive';
import {
  playoffStateLabel,
  playoffFieldLabel,
  playoffLadderLabel,
  participantKey,
  provisionalTeams,
  provisionalNote,
  bubbleTeams,
  fieldMovement,
  hasMovement,
  finalCut,
  finalCutMoved,
  weeksPlayed,
  standingsTable,
} from './playoffStatus';
import './PlayoffLadderResults.css';

// A playoff's results.
//
// Nothing here is computed from Sleeper. The backend scores each week as it
// finishes and stores the result, so the page only has to read it — which is
// also why a week's scores never change once they are shown: the cut has
// already been made on them.

function Points({ value }) {
  const points = Number(value);
  return (
    <span className="plr-points">
      {Number.isFinite(points) ? points.toFixed(1) : '—'}
    </span>
  );
}

// Who came in and who fell out, used both for a week-to-week change in the
// provisional field and for the final cut that settled it. One component
// because the two must read identically — the whole value of the second is
// that it is the same list, still there after the field is fixed.
function MovementRows({ movement }) {
  return (
    <ul className="plr-movement">
      {movement.in.map((team) => (
        <li
          key={`in-${participantKey(team)}`}
          className="plr-movement-row plr-movement-in"
        >
          <span className="plr-movement-tag">in</span>
          <span className="plr-week-name">{team.playername}</span>
          <span className="plr-week-league">{team.league_name}</span>
          <Points value={team.qualifying_points} />
        </li>
      ))}
      {movement.out.map((team) => (
        <li
          key={`out-${participantKey(team)}`}
          className="plr-movement-row plr-movement-out"
        >
          <span className="plr-movement-tag">out</span>
          <span className="plr-week-name">{team.playername}</span>
          <span className="plr-week-league">{team.league_name}</span>
          <Points value={team.qualifying_points} />
        </li>
      ))}
    </ul>
  );
}


function FieldList({ teams, pointsLabel }) {
  return (
    <ol className="plr-week-list">
      {teams.map((team) => (
        <li key={participantKey(team)} className="plr-week-row">
          <span className="plr-week-rank">{team.seed}</span>
          <span className="plr-week-name">{team.playername}</span>
          <span className="plr-week-league">
            {team.league_name} #{team.leagie_position}
          </span>
          <Points value={team.qualifying_points} />
        </li>
      ))}
      {pointsLabel && <li className="plr-week-foot">{pointsLabel}</li>}
    </ol>
  );
}

/**
 * The week in progress, fetched from Sleeper on every load.
 *
 * The single-week tournament has always done this; a playoff showed nothing
 * until the backend had scored the week. Only unauthenticated calls are used,
 * so the page works for anyone holding the link — which is why player teams
 * come from our own backend rather than Sleeper's player_map, that needing a
 * login the viewer may not have.
 */
function useLiveWeek(entry, baseUrl, reloadKey) {
  const [live, setLive] = useState(null);
  const leagueIds = useMemo(
    () => (entry?.leagues || []).map((l) => l.league_id).join(','),
    [entry]
  );

  useEffect(() => {
    if (!entry || entry.status !== 'running') {
      setLive(null);
      return undefined;
    }
    let cancelled = false;

    (async () => {
      try {
        const ids = leagueIds ? leagueIds.split(',') : [];
        const perLeague = await Promise.all(
          ids.map((id) => fetchLeagueWeek(id, entry.week))
        );

        const pointsByLeague = {};
        const rostersByLeague = {};
        ids.forEach((id, index) => {
          pointsByLeague[id] = perLeague[index].points;
          rostersByLeague[id] = perLeague[index].players;
        });

        // Only the rosters still in it need resolving to teams.
        const wanted = [];
        (entry.participants || [])
          .filter((p) => p.eliminated_week == null)
          .forEach((p) => {
            ((rostersByLeague[p.league] || {})[p.playerid] || []).forEach((id) =>
              wanted.push(String(id))
            );
          });

        const [gameStates, teamOf] = await Promise.all([
          fetchGameStates(entry.week, SEASON),
          fetchPlayerTeams(wanted, baseUrl),
        ]);

        if (cancelled) return;
        setLive(liveWeek(entry, {
          pointsByLeague, rostersByLeague, teamOf, gameStates,
        }));
      } catch (error) {
        // Live scores are a courtesy; the settled standings below do not
        // depend on them, so a failure shows nothing rather than an error.
        console.error('Could not read the playoff week live:', error);
        if (!cancelled) setLive(null);
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry?.id, entry?.week, entry?.status, leagueIds, baseUrl, reloadKey]);

  return live;
}

function PlayoffLadderResults({ entry, baseUrl, reloadKey }) {
  const live = useLiveWeek(entry, baseUrl, reloadKey);
  const weeks = weeksPlayed(entry);
  const { weeks: columns, rows } = standingsTable(entry);
  const [openWeek, setOpenWeek] = useState(weeks[0] ?? null);

  const field = (entry.participants || []).length;
  const header = {
    ...entry,
    participants: field || entry.field_size,
    alive: (entry.participants || []).filter((p) => p.eliminated_week == null).length,
  };

  return (
    <div className="plr">
      <div className="plr-summary">
        <span className="plr-chip plr-chip-state">{playoffStateLabel(header)}</span>
        <span className="plr-chip">{playoffFieldLabel(header)}</span>
        {playoffLadderLabel(header) && (
          <span className="plr-chip plr-chip-ladder">
            {playoffLadderLabel(header)}
          </span>
        )}
        <span className="plr-chip">
          weeks {entry.start_week}–{entry.start_week + entry.num_weeks - 1}
        </span>
      </div>

      {entry.winner && (
        <div className="plr-winner">
          <span className="plr-winner-label">Winner</span>
          <span className="plr-winner-name">{entry.winner.playername}</span>
          <span className="plr-winner-league">{entry.winner.league_name}</span>
          <Points value={entry.winner.points} />
        </div>
      )}

      {live && (
        <div className="plr-section">
          <h2 className="plr-heading">Week {live.week} — as it stands</h2>
          <p className="plr-live-note">
            Live from Sleeper, and nothing here is settled.{' '}
            {live.isFinalWeek
              ? 'No winner is declared until Wednesday morning.'
              : 'The cut is made Wednesday morning, because the NFL corrects stats into midweek and being eliminated cannot be undone.'}
          </p>
          <ol className="plr-week-list">
            {live.rows.map((row, index) => (
              <li
                key={participantKey(row)}
                className={
                  row.wouldAdvance
                    ? 'plr-week-row plr-prelim-in'
                    : 'plr-week-row plr-prelim-out'
                }
                data-cut={
                  live.advancing != null && index + 1 === live.advancing
                    ? 'last'
                    : undefined
                }
              >
                <span className="plr-week-rank">{row.rank}</span>
                <span className="plr-week-name">{row.playername}</span>
                <span className="plr-week-league">{row.league_name}</span>
                {row.progress && row.progress.total > 0 && (
                  <span
                    className="plr-live-progress"
                    title="Players whose game has finished. Best ball, so the whole roster counts."
                  >
                    {row.progress.played} of {row.progress.total} played
                  </span>
                )}
                <Points value={row.points} />
                {live.advancing != null && (
                  <span
                    className={
                      row.wouldAdvance
                        ? 'plr-tag plr-tag-through'
                        : 'plr-tag plr-tag-out'
                    }
                  >
                    {row.wouldAdvance ? 'would go through' : 'would go out'}
                  </span>
                )}
                {row.tied && (
                  <span
                    className="plr-tag plr-tag-tied"
                    title="Level on the week; the place would be decided on season points, then on seed."
                  >
                    tied
                  </span>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}

      {entry.status === 'scheduled' && (
        <>
          <p className="plr-empty">
            Nobody is in it yet. The field is settled from the league standings
            when week {entry.start_week} comes around, so the teams that qualify
            are whoever is leading then — not whoever is leading now.
          </p>

          {provisionalTeams(entry).length > 0 ? (
            <div className="plr-section">
              <h2 className="plr-heading">{provisionalNote(entry)}</h2>
              <p className="plr-provisional-warn">
                Not final. This is who would get in on today's standings, and it
                is worked out again every week until week {entry.start_week}
                {' '}arrives.
              </p>
              <FieldList
                teams={provisionalTeams(entry)}
                pointsLabel="Season points so far. Seeded across every league; the seed breaks a tie on any week's score."
              />

              {bubbleTeams(entry).length > 0 && (
                <>
                  <h3 className="plr-subheading">Still chasing</h3>
                  <ul className="plr-bubble">
                    {bubbleTeams(entry).map((team) => (
                      <li
                        key={participantKey(team)}
                        className={
                          team.nearest
                            ? 'plr-bubble-row plr-bubble-next'
                            : 'plr-bubble-row'
                        }
                      >
                        <span className="plr-week-name">{team.playername}</span>
                        <span className="plr-week-league">
                          {team.league_name} #{team.leagie_position}
                        </span>
                        {team.nearest && (
                          <span
                            className="plr-bubble-tag"
                            title="The first team outside the cut in its league"
                          >
                            next in line
                          </span>
                        )}
                        <Points value={team.qualifying_points} />
                        <span className="plr-bubble-gap">
                          {Number(team.behind).toFixed(1)} behind
                        </span>
                      </li>
                    ))}
                  </ul>
                  <p className="plr-note">
                    How far each is off its own league's cut. Every league's next
                    in line is here however far back it is, along with anyone
                    else within about one week's scoring of getting in.
                  </p>
                </>
              )}

              {fieldMovement(entry) && (
                <>
                  <h3 className="plr-subheading">
                    In and out since week {fieldMovement(entry).sinceWeek ?? '?'}
                  </h3>
                  {hasMovement(entry) ? (
                    <MovementRows movement={fieldMovement(entry)} />
                  ) : (
                    <p className="plr-note">
                      Nobody moved — the same teams are in line as last week.
                    </p>
                  )}
                </>
              )}
            </div>
          ) : (
            <p className="plr-note">
              No provisional selection yet — the league standings could not be
              read. It is worked out again on the next weekly pass.
            </p>
          )}
        </>
      )}

      {entry.status !== 'scheduled' && weeks.length === 0 && (
        <p className="plr-empty">
          The field is set and week {entry.week} is being played. Scores appear
          once the week has finished.
        </p>
      )}

      {/* ── How the field was settled ──────────────────────────────────────
          The one reckoning that decided anything, kept for the life of the
          playoff. The weekly previews each said what had moved and then the
          final move — the one that actually put a team in or left it out —
          used to disappear along with the provisional field it was measured
          against. */}
      {entry.status !== 'scheduled' && finalCut(entry) && (
        <div className="plr-section">
          <h2 className="plr-heading">
            How the field was settled
            {finalCut(entry).asOfWeek != null &&
              ` — on the standings after week ${finalCut(entry).asOfWeek}`}
          </h2>
          {finalCutMoved(entry) ? (
            <>
              <p className="plr-note">
                What changed between the last selection
                {finalCut(entry).sinceWeek != null &&
                  `, after week ${finalCut(entry).sinceWeek},`}
                {' '}and the field that actually started. Points are the season
                totals these teams finished the qualifying period on.
              </p>
              <MovementRows movement={finalCut(entry)} />
            </>
          ) : (
            <p className="plr-note">
              Nobody moved at the last reckoning — the teams in line
              {finalCut(entry).sinceWeek != null &&
                ` after week ${finalCut(entry).sinceWeek}`}
              {' '}are the teams that started.
            </p>
          )}

          {finalCut(entry).bubble.length > 0 && (
            <>
              <h3 className="plr-subheading">Just missed</h3>
              <ul className="plr-bubble">
                {finalCut(entry).bubble.map((team) => (
                  <li
                    key={participantKey(team)}
                    className={
                      team.nearest
                        ? 'plr-bubble-row plr-bubble-next'
                        : 'plr-bubble-row'
                    }
                  >
                    <span className="plr-week-name">{team.playername}</span>
                    <span className="plr-week-league">
                      {team.league_name} #{team.leagie_position}
                    </span>
                    {team.nearest && (
                      <span
                        className="plr-bubble-tag"
                        title="The first team outside the cut in its league"
                      >
                        first out
                      </span>
                    )}
                    <Points value={team.qualifying_points} />
                    <span className="plr-bubble-gap">
                      {Number(team.behind).toFixed(1)} short
                    </span>
                  </li>
                ))}
              </ul>
              <p className="plr-note">
                How far each finished off its own league's cut.
              </p>
            </>
          )}
        </div>
      )}

      {/* ── The standings grid: a row per team, a column per week ─────────── */}
      {rows.length > 0 && (
        <div className="plr-section">
          <h2 className="plr-heading">Standings</h2>
          <div className="plr-table-wrap">
            <table className="plr-table">
              <thead>
                <tr>
                  <th className="plr-th-seed">#</th>
                  <th>Team</th>
                  <th>League</th>
                  {columns.map((week) => (
                    <th key={week} className="plr-th-week">
                      W{week}
                    </th>
                  ))}
                  <th className="plr-th-total">Total</th>
                  <th>Out</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr
                    key={participantKey(row)}
                    className={row.out != null ? 'plr-row-out' : 'plr-row-in'}
                  >
                    <td className="plr-td-seed">{row.seed}</td>
                    <td className="plr-td-name">{row.playername}</td>
                    <td className="plr-td-league">{row.league_name}</td>
                    {columns.map((week) => {
                      const cell = row.byWeek[week];
                      return (
                        <td key={week} className="plr-td-week">
                          {cell ? (
                            <span
                              className={
                                cell.advanced
                                  ? 'plr-cell plr-cell-through'
                                  : 'plr-cell'
                              }
                            >
                              <Points value={cell.points} />
                            </span>
                          ) : (
                            <span className="plr-cell plr-cell-absent">–</span>
                          )}
                        </td>
                      );
                    })}
                    <td className="plr-td-total">
                      <Points value={row.total} />
                    </td>
                    <td className="plr-td-out">
                      {row.out != null ? `week ${row.out}` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="plr-note">
            The total is for interest only. Each week is scored on its own, and
            the teams with the highest scores that week are the ones that go
            through.
          </p>
        </div>
      )}

      {/* ── Week by week, newest first ────────────────────────────────────── */}
      {weeks.length > 0 && (
        <div className="plr-section">
          <h2 className="plr-heading">Week by week</h2>
          {weeks.map((week) => {
            const rowsForWeek = entry.results[String(week)] || [];
            const through = rowsForWeek.filter((r) => r.advanced).length;
            const isOpen = openWeek === week;
            return (
              <div key={week} className="plr-week">
                <button
                  type="button"
                  className="plr-week-head"
                  onClick={() => setOpenWeek(isOpen ? null : week)}
                  aria-expanded={isOpen}
                >
                  <span className="plr-week-arrow">{isOpen ? '▼' : '▶'}</span>
                  <span className="plr-week-title">Week {week}</span>
                  <span className="plr-week-meta">
                    {rowsForWeek.length} played
                    {through > 0
                      ? ` · ${through} through`
                      : ' · the final'}
                  </span>
                </button>
                {isOpen && (
                  <ol className="plr-week-list">
                    {rowsForWeek.map((row) => (
                      <li
                        key={participantKey(row)}
                        className={
                          row.advanced
                            ? 'plr-week-row plr-week-row-through'
                            : 'plr-week-row'
                        }
                      >
                        <span className="plr-week-rank">{row.rank}</span>
                        <span className="plr-week-name">{row.playername}</span>
                        <span className="plr-week-league">{row.league_name}</span>
                        <Points value={row.points} />
                        {row.tied && (
                          <span
                            className="plr-tag plr-tag-tied"
                            title="Level on the week; the place was decided on season points, then on seed."
                          >
                            tied
                          </span>
                        )}
                        {through > 0 && (
                          <span
                            className={
                              row.advanced
                                ? 'plr-tag plr-tag-through'
                                : 'plr-tag plr-tag-out'
                            }
                          >
                            {row.advanced ? 'through' : 'out'}
                          </span>
                        )}
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* ── Who is in it, before a week has been played ───────────────────── */}
      {weeks.length === 0 && rows.length > 0 && (
        <div className="plr-section">
          <h2 className="plr-heading">The field</h2>
          <FieldList
            teams={rows.slice().sort((a, b) => (a.seed || 0) - (b.seed || 0))}
          />
          <p className="plr-note">
            Seeded on season points across every league. The seed breaks a tie
            on any week's score.
          </p>
        </div>
      )}
    </div>
  );
}

export default PlayoffLadderResults;
