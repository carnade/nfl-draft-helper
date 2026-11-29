import React, { useState, useMemo, useEffect } from 'react';
import {
  START_WEEKS,
  DEFAULT_START_WEEK,
  QUALIFY_MODES,
  weekOptionsFrom,
  maxWeeksFrom,
  fieldSize,
  resizeAdvanceCounts,
  validateSetup,
  describeLadder,
  ladderRows,
  buildPayload,
} from './playoffSetup';
import './PlayoffLadderForm.css';

// The second step of creating a playoff: the leagues are already chosen, and
// what is left is the shape of the ladder.
//
// There are no participants to pick here, which is the whole point — the field
// is settled from the standings when the start week arrives, so a playoff set up
// in week 12 for week 15 qualifies whoever is leading then rather than whoever
// is leading today.

function PlayoffLadderForm({ leagues, baseUrl, onBack, onCreated }) {
  const [name, setName] = useState('');
  const [startWeek, setStartWeek] = useState(DEFAULT_START_WEEK);
  const [numWeeks, setNumWeeks] = useState(() =>
    Math.min(4, maxWeeksFrom(DEFAULT_START_WEEK))
  );
  const [mode, setMode] = useState('per_league');
  const [count, setCount] = useState(4);
  const [advanceCounts, setAdvanceCounts] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const leagueIds = useMemo(() => leagues.map((l) => l.id), [leagues]);
  const leagueNames = useMemo(
    () => Object.fromEntries(leagues.map((l) => [l.id, l.name])),
    [leagues]
  );
  const size = fieldSize(mode, count, leagueIds.length);

  // Keep the ladder the right length for the number of weeks, and keep the
  // numbers the organiser has already set. Changing from four weeks to five
  // adds a step rather than starting over.
  useEffect(() => {
    setAdvanceCounts((previous) => resizeAdvanceCounts(previous, size, numWeeks));
  }, [size, numWeeks]);

  // A start week late in the season cannot run as long. Pull the length down
  // rather than leaving an impossible setup on screen.
  useEffect(() => {
    const most = maxWeeksFrom(startWeek);
    setNumWeeks((weeks) => Math.min(Math.max(2, weeks), most));
  }, [startWeek]);

  const setup = { name, leagues: leagueIds, mode, count, startWeek, numWeeks, advanceCounts };
  const problem = validateSetup(setup);
  const rows = ladderRows(setup);

  const setCut = (index, value) => {
    setAdvanceCounts((previous) => {
      const next = [...previous];
      next[index] = value === '' ? '' : Math.max(1, parseInt(value, 10) || 1);
      return next;
    });
  };

  const handleCreate = async () => {
    if (problem) {
      setError(problem);
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const response = await fetch(`${baseUrl}/tournament`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildPayload({ ...setup, leagueNames })),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        // The server checks the same rules and is the authority on them, so its
        // wording is shown as it comes rather than replaced with a guess.
        throw new Error(body.error || body.message || 'Could not create the playoff');
      }
      onCreated(body);
    } catch (e) {
      setError(e.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="ply-setup">
      <div className="ply-section">
        <label className="ply-label" htmlFor="ply-name">
          Playoff name
        </label>
        <input
          id="ply-name"
          className="ply-input"
          type="text"
          value={name}
          maxLength={60}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. The Big Playoff"
        />
      </div>

      <div className="ply-section">
        <span className="ply-label">Leagues</span>
        <div className="ply-leagues">
          {leagues.map((league) => (
            <span key={league.id} className="ply-league-pill">
              {league.name}
            </span>
          ))}
        </div>
      </div>

      <div className="ply-section">
        <span className="ply-label">Who qualifies</span>
        <div className="ply-modes">
          {QUALIFY_MODES.map((option) => (
            <label
              key={option.value}
              className={`ply-mode${mode === option.value ? ' ply-mode-on' : ''}`}
            >
              <input
                type="radio"
                name="ply-mode"
                value={option.value}
                checked={mode === option.value}
                onChange={() => setMode(option.value)}
              />
              <span className="ply-mode-title">{option.label}</span>
              <span className="ply-mode-hint">{option.hint}</span>
            </label>
          ))}
        </div>

        <div className="ply-count-row">
          <label className="ply-inline-label" htmlFor="ply-count">
            {mode === 'per_league' ? 'Teams from each league' : 'Teams in total'}
          </label>
          <input
            id="ply-count"
            className="ply-input ply-input-number"
            type="number"
            min="1"
            value={count}
            onChange={(e) =>
              setCount(e.target.value === '' ? '' : Math.max(1, parseInt(e.target.value, 10) || 1))
            }
          />
          <span className="ply-field-size">
            {size > 0
              ? mode === 'per_league'
                ? `${size} in the field (${count} × ${leagueIds.length} leagues)`
                : `${size} in the field`
              : 'No field yet'}
          </span>
        </div>
      </div>

      <div className="ply-section ply-section-split">
        <div>
          <label className="ply-label" htmlFor="ply-start">
            Starts in week
          </label>
          <select
            id="ply-start"
            className="ply-input ply-select"
            value={startWeek}
            onChange={(e) => setStartWeek(parseInt(e.target.value, 10))}
          >
            {START_WEEKS.map((week) => (
              <option key={week} value={week}>
                Week {week}
                {week === DEFAULT_START_WEEK ? ' (usual)' : ''}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="ply-label" htmlFor="ply-weeks">
            Runs for
          </label>
          <select
            id="ply-weeks"
            className="ply-input ply-select"
            value={numWeeks}
            onChange={(e) => setNumWeeks(parseInt(e.target.value, 10))}
          >
            {weekOptionsFrom(startWeek).map((weeks) => (
              <option key={weeks} value={weeks}>
                {weeks} weeks
              </option>
            ))}
          </select>
          <span className="ply-aside">
            Ends week {Number(startWeek) + Number(numWeeks) - 1}, and week 18 is
            the last one played.
          </span>
        </div>
      </div>

      <div className="ply-section">
        <span className="ply-label">How many go through each week</span>
        <div className="ply-ladder">
          {rows.map((row, index) => (
            <div
              key={row.nflWeek}
              className={`ply-rung${row.isFinal ? ' ply-rung-final' : ''}`}
            >
              <span className="ply-rung-week">Week {row.nflWeek}</span>
              <span className="ply-rung-playing">
                {Number.isFinite(row.playing) && row.playing > 0
                  ? `${row.playing} play`
                  : '—'}
              </span>
              {row.isFinal ? (
                <span className="ply-rung-final-label">the final — one winner</span>
              ) : (
                <>
                  <input
                    className="ply-input ply-input-number"
                    type="number"
                    min="1"
                    max={row.playing || undefined}
                    value={advanceCounts[index] ?? ''}
                    onChange={(e) => setCut(index, e.target.value)}
                    aria-label={`Teams through from week ${row.nflWeek}`}
                  />
                  <span className="ply-rung-suffix">go through</span>
                </>
              )}
            </div>
          ))}
        </div>
        {describeLadder(setup) && (
          <p className="ply-summary">{describeLadder(setup)}</p>
        )}
        <p className="ply-note">
          Each week is scored on its own — the teams with the highest scores that
          week go through, and the running total counts for nothing.
        </p>
      </div>

      {(error || problem) && (
        <p className="ply-error">{error || problem}</p>
      )}

      <div className="ply-actions">
        <button type="button" className="ply-btn" onClick={onBack}>
          Back
        </button>
        <button
          type="button"
          className="ply-btn ply-btn-primary"
          onClick={handleCreate}
          disabled={submitting || !!problem}
        >
          {submitting ? 'Creating…' : 'Create playoff'}
        </button>
      </div>

      <p className="ply-note ply-note-last">
        Nobody is in it yet. The field is worked out from the league standings
        when week {startWeek} comes around, so the teams that qualify are the
        ones leading then.
      </p>
    </div>
  );
}

export default PlayoffLadderForm;
