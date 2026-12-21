import React, { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import PlayoffLadderResults from './PlayoffLadderResults';
import './TournamentResults.css';
import { positionFill, positionLabel } from "./positionColors";
import { tournamentLineup } from "./tournamentLineup";

// Add a mock flag
const mock = process.env.REACT_APP_MOCK === 'true';

// Define the base URL based on the mock flag
const BASE_URL = mock
  ? "http://localhost:5000"
  : "https://shaggy-latashia-carnade-2ea2054a.koyeb.app";

function TournamentResults() {
  const { tournamentId } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [tournamentData, setTournamentData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [leagueInfo, setLeagueInfo] = useState({}); // league_id -> { startingPositions, rosters }
  const [playerToRosterMap, setPlayerToRosterMap] = useState({}); // league_id -> { player_id -> roster_id }
  const [matchupData, setMatchupData] = useState({}); // league_id -> matchup data
  const [playerPositions, setPlayerPositions] = useState({}); // player_id -> position
  const [playerMetadata, setPlayerMetadata] = useState({}); // player_id -> { name, position }
  const [expandedRows, setExpandedRows] = useState(new Set()); // Track expanded rows
  // Bumped on refresh so a playoff re-reads its live week as well as its
  // stored entry — the entry object alone changing is not enough, since the
  // live fetch keys on the week and status rather than on identity.
  const [playoffReload, setPlayoffReload] = useState(0);

  // Get week from query param or tournament data
  const getEffectiveWeek = useCallback((tournamentWeek) => {
    const weekParam = searchParams.get('week');
    return weekParam ? parseInt(weekParam, 10) : tournamentWeek;
  }, [searchParams]);

  // Fetch matchup data for all leagues
  const fetchMatchupData = useCallback(async (uniqueLeagues, effectiveWeek, playerRosterMap, leagueInfoMap) => {
    const matchupDataMap = {};
    
    for (const leagueId of uniqueLeagues) {
      try {
        // Step 3: Fetch matchups using effective week
        const matchupsResponse = await fetch(`https://api.sleeper.app/v1/league/${leagueId}/matchups/${effectiveWeek}`);
        if (!matchupsResponse.ok) {
          throw new Error(`Failed to fetch matchups for league ${leagueId} week ${effectiveWeek}`);
        }
        const matchupsData = await matchupsResponse.json();
        
        // Store matchup data in local map (will set state once after loop)
        matchupDataMap[leagueId] = matchupsData;
      } catch (error) {
        console.error(`Error fetching matchups for league ${leagueId}:`, error);
      }
    }
    
    return matchupDataMap;
  }, []);

  // Fetch tournament data and process league information
  useEffect(() => {
    const loadTournamentData = async () => {
      setLoading(true);
      setError('');
      try {
        // Fetch tournament data from API
        const response = await fetch(`${BASE_URL}/tournament/${tournamentId}`);
        
        if (!response.ok) {
          throw new Error('Failed to fetch tournament data');
        }
        
        const apiTournamentData = await response.json();

        // A playoff is scored by the backend as each week finishes and stored
        // whole, so there is nothing to work out here: no rosters, no matchups,
        // no player positions. Stopping now also means a week's scores never
        // move after the fact, which matters because the cut was made on them.
        if (apiTournamentData.type === 'playoff') {
          setTournamentData(apiTournamentData);
          setLoading(false);
          return;
        }

        // API response: { id, week, name, games: [...], created_at }
        const tournamentWeek = apiTournamentData.week;
        const effectiveWeek = getEffectiveWeek(tournamentWeek);
        const tournamentType = apiTournamentData.type || 'h2h';
        const games = apiTournamentData.games || [];
        const players = apiTournamentData.players || [];

        // Get unique league IDs (ensure they're strings to avoid precision loss)
        const uniqueLeagues = new Set();
        if (tournamentType === 'h2h') {
          games.forEach(game => {
            const league1 = String(game.player1.league);
            const league2 = String(game.player2.league);
            uniqueLeagues.add(league1);
            uniqueLeagues.add(league2);
          });
        } else {
          // PTS mode: collect leagues from players array
          players.forEach(player => {
            uniqueLeagues.add(String(player.league));
          });
        }

        // Fetch league info and rosters for each unique league first
        const leagueInfoMap = {};
        const playerRosterMap = {};

        for (const leagueId of uniqueLeagues) {
          try {
            // Step 1: Fetch league info to get roster_positions
            const leagueResponse = await fetch(`https://api.sleeper.app/v1/league/${leagueId}`);
            if (!leagueResponse.ok) {
              throw new Error(`Failed to fetch league ${leagueId}`);
            }
            const leagueData = await leagueResponse.json();
            
            // Count starting positions (everything that's not "BN")
            const startingPositions = leagueData.roster_positions.filter(pos => pos !== 'BN').length;
            
            leagueInfoMap[leagueId] = {
              startingPositions,
              rosterPositions: leagueData.roster_positions,
              // Whether the league picks the lineup for you. It decides what a
              // week is worth: best ball scores the best lineup available,
              // where anywhere else the lineup as set is the score.
              bestBall: leagueData.settings?.best_ball === 1,
            };

            // Step 2: Fetch rosters to map player_id to roster_id
            const rostersResponse = await fetch(`https://api.sleeper.app/v1/league/${leagueId}/rosters`);
            if (!rostersResponse.ok) {
              throw new Error(`Failed to fetch rosters for league ${leagueId}`);
            }
            const rostersData = await rostersResponse.json();
            
            // Create map: player_id -> roster_id (and owner_id for each roster)
            const playerMap = {};
            const rosterOwnerMap = {}; // roster_id -> owner_id
            
            rostersData.forEach(roster => {
              rosterOwnerMap[roster.roster_id] = roster.owner_id;
              // Map all players in this roster
              if (roster.players && Array.isArray(roster.players)) {
                roster.players.forEach(playerId => {
                  playerMap[playerId] = roster.roster_id;
                });
              }
            });
            
            playerRosterMap[leagueId] = {
              playerToRoster: playerMap,
              rosterToOwner: rosterOwnerMap
            };

          } catch (leagueError) {
            console.error(`Error processing league ${leagueId}:`, leagueError);
          }
        }

        // Collect player IDs only from rosters that belong to teams in the tournament
        // We need to find the rosters for each tournament participant and collect their players
        const allPlayerIds = new Set();
        
        if (tournamentType === 'h2h') {
          // For each game, find the roster for each player and collect their player IDs
          games.forEach(game => {
          // Player 1
          const league1Id = String(game.player1.league);
          const owner1Id = String(game.player1.playerid);
          const rosterMap1 = playerRosterMap[league1Id];
          if (rosterMap1 && rosterMap1.rosterToOwner) {
            // Find roster_id that matches this owner_id
            const rosterId1 = Object.keys(rosterMap1.rosterToOwner).find(
              rosterId => String(rosterMap1.rosterToOwner[rosterId]) === owner1Id
            );
            if (rosterId1 && rosterMap1.playerToRoster) {
              // Get all players from this roster
              Object.entries(rosterMap1.playerToRoster).forEach(([playerId, rosterId]) => {
                if (String(rosterId) === rosterId1) {
                  allPlayerIds.add(playerId);
                }
              });
            }
          }
          
          // Player 2
          const league2Id = String(game.player2.league);
          const owner2Id = String(game.player2.playerid);
          const rosterMap2 = playerRosterMap[league2Id];
          if (rosterMap2 && rosterMap2.rosterToOwner) {
            // Find roster_id that matches this owner_id
            const rosterId2 = Object.keys(rosterMap2.rosterToOwner).find(
              rosterId => String(rosterMap2.rosterToOwner[rosterId]) === owner2Id
            );
            if (rosterId2 && rosterMap2.playerToRoster) {
              // Get all players from this roster
              Object.entries(rosterMap2.playerToRoster).forEach(([playerId, rosterId]) => {
                if (String(rosterId) === rosterId2) {
                  allPlayerIds.add(playerId);
                }
              });
            }
          }
        });
        } else {
          // PTS mode: collect player IDs from players array
          players.forEach(player => {
            const leagueId = String(player.league);
            const ownerId = String(player.playerid);
            const rosterMap = playerRosterMap[leagueId];
            if (rosterMap && rosterMap.rosterToOwner) {
              // Find roster_id that matches this owner_id
              const rosterId = Object.keys(rosterMap.rosterToOwner).find(
                rosterId => String(rosterMap.rosterToOwner[rosterId]) === ownerId
              );
              if (rosterId && rosterMap.playerToRoster) {
                // Get all players from this roster
                Object.entries(rosterMap.playerToRoster).forEach(([playerId, mappedRosterId]) => {
                  if (String(mappedRosterId) === rosterId) {
                    allPlayerIds.add(playerId);
                  }
                });
              }
            }
          });
        }

        // Fetch matchup data using the helper function
        const matchupDataMap = await fetchMatchupData(
          uniqueLeagues,
          effectiveWeek,
          playerRosterMap,
          leagueInfoMap
        );

        // Fetch player positions from bestball endpoint only for players on tournament teams
        const playerIdsArray = Array.from(allPlayerIds);
        let positionMap = {}; // Initialize outside so it's available after the if block
        let metadataMap = {}; // Store player metadata (name, position)
        if (playerIdsArray.length > 0) {
          try {
            console.log('Fetching player positions for', playerIdsArray.length, 'players:', playerIdsArray.slice(0, 5), '...');
            const positionsResponse = await fetch(`${BASE_URL}/getplayers/bestball`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({ playerlist: playerIdsArray })
            });
            
            console.log('Positions response status:', positionsResponse.status, positionsResponse.ok);
            
            if (positionsResponse.ok) {
              const positionsData = await positionsResponse.json();
              console.log('Raw positions response:', positionsData);
              console.log('Response type:', typeof positionsData, 'is array:', Array.isArray(positionsData));
              
              // Handle different response formats
              // Format 1: { playerId: { position: ... }, ... } - object with player IDs as keys
              // Format 2: { players: [{ id: ..., position: ... }] } - array in players property
              // Format 3: [{ id: ..., position: ... }] - direct array
              
              let playersToProcess = [];
              
              if (Array.isArray(positionsData)) {
                // Direct array
                playersToProcess = positionsData;
              } else if (positionsData.players && Array.isArray(positionsData.players)) {
                // Array in players property
                playersToProcess = positionsData.players;
              } else {
                // Object format - convert to array of entries
                playersToProcess = Object.entries(positionsData).map(([key, value]) => {
                  // If value is an object with an id, use it; otherwise key is the id
                  if (value && typeof value === 'object') {
                    return { id: key, ...value };
                  }
                  return { id: key, ...value };
                });
              }
              
              console.log('Processed playersToProcess (first 3):', playersToProcess.slice(0, 3));
              
              // Map player_id -> position and metadata
              playersToProcess.forEach(player => {
                const playerId = player.id || player.sleeper_id || player.player_id;
                const fantasyPositions = Array.isArray(player.fantasy_positions)
                  ? player.fantasy_positions
                  : null;
                const position = player.position || player.pos
                               || (fantasyPositions ? fantasyPositions[0] : undefined);
                const name = player.name || [player.first_name, player.last_name].filter(Boolean).join(' ').trim() || `Player ${playerId}`;
                
                if (playerId) {
                  positionMap[playerId] = position;
                  // Every slot the player is eligible for, which is what a best
                  // lineup has to know: a WR/TE fills a REC_FLEX that "WR"
                  // alone would not admit him to.
                  metadataMap[playerId] = {
                    name,
                    position,
                    fantasyPositions: fantasyPositions
                      || (position ? [position] : []),
                  };
                } else {
                  console.log('Missing id for player:', player);
                }
              });
              
              console.log('Player positions loaded:', positionMap, 'count:', Object.keys(positionMap).length);
            } else {
              const errorText = await positionsResponse.text();
              console.error('Positions response error:', positionsResponse.status, errorText);
            }
          } catch (error) {
            console.error('Error fetching player positions:', error);
          }
        } else {
          console.log('No player IDs to fetch positions for');
        }

        // Set all state at once after all data is fetched
        setLeagueInfo(leagueInfoMap);
        setPlayerToRosterMap(playerRosterMap);
        setMatchupData(matchupDataMap);
        setPlayerPositions(positionMap);
        setPlayerMetadata(metadataMap);
        
        console.log('All data loaded:', {
          leagueInfo: leagueInfoMap,
          playerToRosterMap: playerRosterMap,
          matchupData: matchupDataMap,
          playerPositionsCount: Object.keys(positionMap).length,
          playerCount: playerIdsArray.length
        });

        setTournamentData({
          id: apiTournamentData.id,
          name: apiTournamentData.name || 'Tournament',
          week: tournamentWeek,
          effectiveWeek: effectiveWeek,
          type: apiTournamentData.type || 'h2h',
          games: apiTournamentData.games || [],
          players: apiTournamentData.players || []
        });
      } catch (error) {
        console.error('Error loading tournament data:', error);
        setError('Failed to load tournament data');
      } finally {
        setLoading(false);
      }
    };

    loadTournamentData();
  }, [tournamentId, getEffectiveWeek, fetchMatchupData]);

  /**
   * This entrant's week: the score, and the lineup it came from.
   *
   * Both from one place, because two answers to one question disagree. The
   * score used to be `matchup.points` while the breakdown underneath was an
   * optimal lineup worked out separately — and during a live week Sleeper's
   * figure is the lineup as it currently stands, since it does not re-optimise
   * a best-ball lineup until the week is over. Measured in Skarin BB60-5: the
   * two agreed on all twelve rosters in the settled weeks 13 and 14, and on
   * none of them in week 15 while it was being played.
   */
  const entrantWeek = (player) => {
    const leagueId = String(player.league);
    const ownerId = String(player.playerid);

    const leagueRosterMap = playerToRosterMap[leagueId];
    const rosterId = leagueRosterMap?.rosterToOwner
      ? Object.keys(leagueRosterMap.rosterToOwner).find(
          rid => String(leagueRosterMap.rosterToOwner[rid]) === ownerId
        )
      : null;
    if (!rosterId) return tournamentLineup({});

    const matchups = matchupData[leagueId];
    const rosterMatchup = Array.isArray(matchups)
      ? matchups.find(m => String(m.roster_id) === String(rosterId))
      : null;
    if (!rosterMatchup) return tournamentLineup({});

    const leagueData = leagueInfo[leagueId] || {};
    return tournamentLineup({
      matchup: rosterMatchup,
      rosterPositions: leagueData.rosterPositions,
      bestBall: leagueData.bestBall,
      positionsOf: (id) => playerMetadata[String(id)]?.fantasyPositions || [],
    });
  };

  const getPlayerPoints = (player) => entrantWeek(player).totalPoints;

  const getOptimalLineup = (player) => entrantWeek(player);

  // Get player name from player ID
  const getPlayerName = (playerId) => {
    return playerMetadata[playerId]?.name || `Player ${playerId}`;
  };

  const toggleRowExpansion = (rowId) => {
    setExpandedRows(prev => {
      const newSet = new Set(prev);
      if (newSet.has(rowId)) {
        newSet.delete(rowId);
      } else {
        newSet.add(rowId);
      }
      return newSet;
    });
  };

  // A badge saying what the slot is, and for a flex or bench slot, who is in it.
  //
  // The two split branches used to be written out separately although they
  // differed only in the first colour. The comment above the old one claimed it
  // was "same as DFS"; it was not — this file ran a different palette entirely,
  // and its K was byte-identical to its RB, so every kicker was drawn green.
  const renderPositionBadge = (slot, actualPosition) => {
    const label = slot === 'BN' ? 'BN' : positionLabel(slot);
    const isBench = slot === 'BN';
    const slotFill = isBench
      ? 'hsl(var(--pos-bn) / 0.8)'
      : positionFill('FLX', 0.8);
    const known = actualPosition && actualPosition !== 'UNKNOWN';

    if (known && (isBench || slot === 'FLEX' || slot === 'SUPER_FLEX')) {
      const playerFill = positionFill(actualPosition, 0.8);
      return (
        <div
          className="position-badge position-badge-split"
          style={{ background: `linear-gradient(to right, ${slotFill} 50%, ${playerFill} 50%)` }}
        >
          {label}
        </div>
      );
    }

    return (
      <div
        className="position-badge"
        style={{ backgroundColor: isBench ? slotFill : positionFill(slot || actualPosition, 0.8) }}
      >
        {label}
      </div>
    );
  };

  // Render team view (lineup + bench) similar to DFS team table
  const renderTeamView = (lineupData) => {
    const { lineup, bench, totalPoints } = lineupData;
    
    return (
      <div className="tournament-team-table-wrapper">
        <div className="tournament-team-section">
          <table className="tournament-team-table">
            <thead>
              <tr>
                <th>Position</th>
                <th>Player</th>
                <th>Points</th>
              </tr>
            </thead>
            <tbody>
              {lineup.map((player, idx) => (
                <tr key={idx}>
                  <td>
                    {renderPositionBadge(player.slot, player.position)}
                  </td>
                  <td className="player-name-cell">
                    {getPlayerName(player.playerId)}
                  </td>
                  <td className="fpts-cell">
                    {player.points.toFixed(1)}
                  </td>
                </tr>
              ))}
              <tr className="total-row">
                <td colSpan="2"><strong>Total</strong></td>
                <td className="fpts-cell">
                  <strong>{totalPoints.toFixed(1)}</strong>
                </td>
              </tr>
              {bench.length > 0 && (
                <>
                  <tr className="bench-separator">
                    <td colSpan="3"></td>
                  </tr>
                  {bench.map((player, idx) => (
                    <tr key={`bench-${idx}`}>
                      <td>
                        {renderPositionBadge('BN', player.position)}
                      </td>
                      <td className="player-name-cell">
                        {getPlayerName(player.playerId)}
                      </td>
                      <td className="fpts-cell">
                        {player.points.toFixed(1)}
                      </td>
                    </tr>
                  ))}
                </>
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  if (loading) {
    return (
      <div className="tournament-results-container">
        <div className="tournament-results-loading">Loading tournament results...</div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="tournament-results-container">
        <div className="tournament-results-error">{error}</div>
      </div>
    );
  }

  if (!tournamentData) {
    return (
      <div className="tournament-results-container">
        <div className="tournament-results-error">Tournament not found</div>
      </div>
    );
  }

  const handleRefresh = async () => {
    if (!tournamentData) return;
    
    setRefreshing(true);
    setError('');

    // A playoff has neither games nor players, so the matchup refresh below
    // does not apply to it — and nothing needs working out anyway. Re-reading
    // the stored entry is the whole of its refresh.
    if (tournamentData.type === 'playoff') {
      try {
        const response = await fetch(`${BASE_URL}/tournament/${tournamentId}`);
        if (!response.ok) throw new Error('Failed to fetch tournament data');
        setTournamentData(await response.json());
        setPlayoffReload((n) => n + 1);
      } catch (e) {
        console.error('Error refreshing playoff:', e);
        setError('Failed to refresh the playoff');
      } finally {
        setRefreshing(false);
      }
      return;
    }

    try {
      const effectiveWeek = getEffectiveWeek(tournamentData.week);
      
      // Get unique league IDs
      const uniqueLeagues = new Set();
      if (tournamentData.type === 'h2h') {
        tournamentData.games.forEach(game => {
          uniqueLeagues.add(String(game.player1.league));
          uniqueLeagues.add(String(game.player2.league));
        });
      } else {
        tournamentData.players.forEach(player => {
          uniqueLeagues.add(String(player.league));
        });
      }
      
      // Re-fetch matchup data only
      const matchupDataMap = await fetchMatchupData(
        uniqueLeagues,
        effectiveWeek,
        playerToRosterMap,
        leagueInfo
      );
      
      setMatchupData(matchupDataMap);
      
      // Update effective week in tournament data
      setTournamentData(prev => ({
        ...prev,
        effectiveWeek: effectiveWeek
      }));
    } catch (error) {
      console.error('Error refreshing matchup data:', error);
      setError('Failed to refresh matchup data');
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="tournament-results-container">
      <div className="tournament-results-header">
        <button
          className="tournament-back-btn"
          onClick={() => navigate('/tournaments')}
        >
          ← Back
        </button>
        <div className="tournament-results-title-wrapper">
          <h1 className="tournament-results-title">{tournamentData.name}</h1>
          <div className="tournament-results-week">
            {tournamentData.type === 'playoff' ? (
              <>
                Weeks {tournamentData.start_week}–
                {tournamentData.start_week + tournamentData.num_weeks - 1}
              </>
            ) : (
              <>
                Week {tournamentData.week}
                {tournamentData.effectiveWeek !== tournamentData.week && (
                  <span className="tournament-results-week-override">
                    {' '}(Showing Week {tournamentData.effectiveWeek})
                  </span>
                )}
              </>
            )}
          </div>
        </div>
        <button
          className="tournament-refresh-btn"
          onClick={handleRefresh}
          disabled={refreshing}
        >
          {refreshing ? 'Refreshing...' : 'Refresh'}
        </button>
      </div>

      <div className="tournament-results-content">
        {tournamentData.type === 'playoff' ? (
          <PlayoffLadderResults
            entry={tournamentData}
            baseUrl={BASE_URL}
            reloadKey={playoffReload}
          />
        ) : tournamentData.type === 'h2h' ? (
          <div className="tournament-matchups">
            {tournamentData.games.map((game, index) => {
              // Only calculate points if we have the essential data loaded
              // Note: playerPositions might be empty, but we can still calculate (will use 'UNKNOWN' as fallback)
              const hasEssentialData = Object.keys(leagueInfo).length > 0 && 
                                       Object.keys(playerToRosterMap).length > 0 && 
                                       Object.keys(matchupData).length > 0;
              
              const player1Points = hasEssentialData ? getPlayerPoints(game.player1) : 0;
              const player2Points = hasEssentialData ? getPlayerPoints(game.player2) : 0;
              
              console.log('Rendering game:', index, 'hasEssentialData:', hasEssentialData, 
                         'playerPositions count:', Object.keys(playerPositions).length,
                         'player1Points:', player1Points, 'player2Points:', player2Points);

              const rowId = `h2h-${index}`;
              const isExpanded = expandedRows.has(rowId);
              const player1Lineup = hasEssentialData ? getOptimalLineup(game.player1) : { lineup: [], bench: [], totalPoints: 0 };
              const player2Lineup = hasEssentialData ? getOptimalLineup(game.player2) : { lineup: [], bench: [], totalPoints: 0 };

              return (
                <div key={index} className="tournament-matchup-row">
                  <div 
                    className="tournament-matchup-grid tournament-matchup-clickable"
                    onClick={() => toggleRowExpansion(rowId)}
                    style={{ cursor: 'pointer' }}
                  >
                    <span className="tournament-expand-icon">
                      {isExpanded ? '▼' : '▶'}
                    </span>
                    {/* Player 1: League_name #position username points */}
                    <span className="tournament-league-name">{game.player1.league_name}</span>
                    <span className="tournament-position">#{game.player1.leagie_position}</span>
                    <span className="tournament-player-name">{game.player1.playername}</span>
                    <span className="tournament-player-points">{player1Points}</span>
                    
                    <span className="tournament-matchup-separator">vs</span>
                    
                    {/* Player 2: points username #position leaguename */}
                    <span className="tournament-player-points">{player2Points}</span>
                    <span className="tournament-player-name">{game.player2.playername}</span>
                    <span className="tournament-position">#{game.player2.leagie_position}</span>
                    <span className="tournament-league-name">{game.player2.league_name}</span>
                  </div>
                  {isExpanded && (
                    <div className="tournament-team-views-h2h">
                      <div className="tournament-team-view">
                        <h3>{game.player1.playername}</h3>
                        {renderTeamView(player1Lineup)}
                      </div>
                      <div className="tournament-team-view">
                        <h3>{game.player2.playername}</h3>
                        {renderTeamView(player2Lineup)}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="tournament-players-list">
            {(() => {
              // Calculate points for all players and sort by points (highest first)
              const hasEssentialData = Object.keys(leagueInfo).length > 0 && 
                                       Object.keys(playerToRosterMap).length > 0 && 
                                       Object.keys(matchupData).length > 0;
              
              const playersWithPoints = tournamentData.players.map(player => ({
                ...player,
                points: hasEssentialData ? getPlayerPoints(player) : 0
              })).sort((a, b) => b.points - a.points);
              
              return playersWithPoints.map((player, index) => {
                const rowId = `pts-${index}`;
                const isExpanded = expandedRows.has(rowId);
                const playerLineup = hasEssentialData ? getOptimalLineup(player) : { lineup: [], bench: [], totalPoints: 0 };

                return (
                  <div key={index} className="tournament-player-row">
                    <div 
                      className="tournament-player-grid tournament-player-clickable"
                      onClick={() => toggleRowExpansion(rowId)}
                      style={{ cursor: 'pointer' }}
                    >
                      <span className="tournament-expand-icon">
                        {isExpanded ? '▼' : '▶'}
                      </span>
                      <span className="tournament-league-name">{player.league_name}</span>
                      <span className="tournament-position">#{player.leagie_position}</span>
                      <span className="tournament-player-name">{player.playername}</span>
                      <span className="tournament-colon">:</span>
                      <span className="tournament-player-points">{player.points}</span>
                    </div>
                    {isExpanded && (
                      <div className="tournament-team-view-pts">
                        {renderTeamView(playerLineup)}
                      </div>
                    )}
                  </div>
                );
              });
            })()}
          </div>
        )}
      </div>
    </div>
  );
}

export default TournamentResults;

