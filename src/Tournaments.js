import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useIsPrivilegedUser, loadSleeperAuth } from './auth';
import {
  playoffStateLabel,
  playoffFieldLabel,
  playoffLadderLabel,
  playoffLooksAbandoned,
} from './playoffStatus';
import './Tournaments.css';

// Add a mock flag
const mock = process.env.REACT_APP_MOCK === 'true';

// Define the base URL based on the mock flag
const BASE_URL = mock
  ? "http://localhost:5000"
  : "https://shaggy-latashia-carnade-2ea2054a.koyeb.app";

// Deleting a tournament is organiser-only and the backend checks the Sleeper
// token rather than trusting that the button rendered, so the request has to
// carry it.
function sleeperAuthHeaders() {
  const token = loadSleeperAuth()?.token;
  return token ? { Authorization: token } : {};
}

const TYPE_LABEL = {
  h2h: 'Head to head',
  pts: 'Points',
  playoff: 'Playoff',
};

function Tournaments() {
  const navigate = useNavigate();
  const isOrganiser = useIsPrivilegedUser();
  const [tournaments, setTournaments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [leagueWeek, setLeagueWeek] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [notice, setNotice] = useState('');

  // Fetch list of tournaments
  const fetchTournaments = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch(`${BASE_URL}/tournament/list`);

      if (!response.ok) {
        throw new Error('Failed to fetch tournaments');
      }

      const data = await response.json();
      // The row arrives ready to render; a playoff carries rather more of it
      // than a one-week tournament, so it is kept whole instead of being
      // mapped down to four fields.
      setTournaments(data.tournaments || []);
    } catch (e) {
      console.error('Error fetching tournaments:', e);
      setError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchTournaments();
  }, [fetchTournaments]);

  // Only used to point out a playoff whose start week has gone by without its
  // field being settled, so a failure to fetch it costs nothing.
  useEffect(() => {
    fetch('https://api.sleeper.app/v1/state/nfl')
      .then((r) => r.json())
      .then((state) => setLeagueWeek(state?.week ?? null))
      .catch(() => setLeagueWeek(null));
  }, []);

  const handleCreateTournament = () => {
    navigate('/tournaments/create');
  };

  const handleResultsClick = (tournamentId) => {
    navigate(`/tournaments/${tournamentId}/results`);
  };

  const handleDelete = async (tournament) => {
    const confirmed = window.confirm(
      `Delete "${tournament.name}"? This cannot be undone` +
        (tournament.type === 'playoff'
          ? ', and takes its standings with it.'
          : '.')
    );
    if (!confirmed) return;

    setBusyId(tournament.id);
    setNotice('');
    try {
      const response = await fetch(`${BASE_URL}/admin/tournament/${tournament.id}`, {
        method: 'DELETE',
        headers: sleeperAuthHeaders(),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || `Could not delete it (${response.status})`);
      }
      setNotice(`Deleted "${tournament.name}".`);
      fetchTournaments();
    } catch (e) {
      setNotice(e.message);
    } finally {
      setBusyId(null);
    }
  };

  const handleAdvance = async (tournament) => {
    // Asked for, because it writes. Advancing scores a finished week and makes
    // the cut that goes with it, and an elimination cannot be undone — so a
    // mis-click on the wrong row is not a mis-click you can take back. It is
    // often a no-op mid-week, but "often" is not a reason to skip the question.
    const confirmed = window.confirm(
      `Advance "${tournament.name}" now?\n\n` +
        'This settles the field if it is due, and scores any week that has ' +
        'finished — making the cut that goes with it. Teams eliminated cannot ' +
        'be brought back.\n\n' +
        'If no week has finished since the last run, nothing happens.'
    );
    if (!confirmed) return;

    setBusyId(tournament.id);
    setNotice('');
    try {
      const response = await fetch(
        `${BASE_URL}/admin/tournament/${tournament.id}/advance`,
        { method: 'POST', headers: sleeperAuthHeaders() }
      );
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(body.error || `Could not advance it (${response.status})`);
      }
      // An empty list is the normal answer mid-week rather than a failure, and
      // saying so is better than a silent button.
      setNotice(
        body.did && body.did.length > 0
          ? body.did.join(' · ')
          : 'Nothing to do yet — no playoff week has finished since the last run.'
      );
      fetchTournaments();
    } catch (e) {
      setNotice(e.message);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="tournaments-container">
      <div className="tournaments-header">
        <h1 className="tournaments-title">Tournaments</h1>
        <button
          className="tournaments-create-btn"
          onClick={handleCreateTournament}
        >
          Create Tournament
        </button>
      </div>

      {notice && <div className="tournaments-notice">{notice}</div>}

      {loading && (
        <div className="tournaments-loading">
          Loading tournaments...
        </div>
      )}

      {error && (
        <div className="tournaments-error">
          {error}
          <button className="tournaments-retry-btn" onClick={fetchTournaments}>
            Retry
          </button>
        </div>
      )}

      {!loading && !error && tournaments.length === 0 && (
        <div className="tournaments-empty">
          No tournaments found.
        </div>
      )}

      {!loading && !error && tournaments.length > 0 && (
        <div className="tournaments-table-wrapper">
          <table className="tournaments-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Format</th>
                <th>When</th>
                <th>Entries</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {tournaments.map((tournament) => {
                const isPlayoff = tournament.type === 'playoff';
                const stale = isPlayoff &&
                  playoffLooksAbandoned(tournament, leagueWeek);
                return (
                  <tr key={tournament.id || tournament.name}>
                    <td>
                      {tournament.name}
                      {isPlayoff && playoffLadderLabel(tournament) && (
                        <span className="tournaments-ladder">
                          {playoffLadderLabel(tournament)}
                        </span>
                      )}
                    </td>
                    <td>
                      <span className="tournaments-type">
                        {TYPE_LABEL[tournament.type] || 'Head to head'}
                      </span>
                      {isPlayoff && (
                        <span className="tournaments-sub">
                          weeks {tournament.start_week}–{tournament.end_week}
                        </span>
                      )}
                    </td>
                    <td>
                      {isPlayoff
                        ? playoffStateLabel(tournament)
                        : `Week ${tournament.week || 'N/A'}`}
                      {stale && (
                        <span
                          className="tournaments-warn"
                          title="Its start week has passed and no field has been settled. Advance it, or delete it if it was a mistake."
                        >
                          needs attention
                        </span>
                      )}
                    </td>
                    <td>
                      {isPlayoff
                        ? playoffFieldLabel(tournament)
                        : tournament.participants || 0}
                      {isPlayoff && tournament.status === 'scheduled' &&
                        tournament.provisional_count > 0 && (
                          <span
                            className="tournaments-sub"
                            title="Who would get in on the latest standings. Open Results to see them."
                          >
                            selection as of week{' '}
                            {tournament.provisional_as_of_week ?? '?'}
                          </span>
                        )}
                    </td>
                    <td className="tournaments-actions">
                      <button
                        className="tournaments-results-btn"
                        onClick={() => handleResultsClick(tournament.id)}
                      >
                        Results
                      </button>
                      {/* The two that write are set apart from the one that
                          only reads, and from each other. Results is clicked
                          every visit; these two are clicked a handful of times
                          a season and one of them cannot be undone, so they
                          should not sit under the cursor that was aiming at
                          Results. */}
                      {isOrganiser && (
                        <span className="tournaments-admin-group">
                          {isPlayoff && tournament.status !== 'finished' && (
                            <button
                              className="tournaments-admin-btn"
                              disabled={busyId === tournament.id}
                              onClick={() => handleAdvance(tournament)}
                              title="Settle the field or score any finished week now, instead of waiting for Wednesday. Asks first."
                            >
                              {busyId === tournament.id ? '…' : 'Advance'}
                            </button>
                          )}
                          <button
                            className="tournaments-admin-btn tournaments-delete-btn"
                            disabled={busyId === tournament.id}
                            onClick={() => handleDelete(tournament)}
                          >
                            Delete
                          </button>
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default Tournaments;
