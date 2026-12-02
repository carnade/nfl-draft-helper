import {
  cutForCurrentWeek,
  rankLive,
  rosterProgress,
  liveWeek,
  fetchLeagueWeek,
  fetchGameStates,
  fetchPlayerTeams,
} from "./playoffLive";

// A playoff week as it is being played. The single-week tournament has always
// shown live points; a playoff showed nothing until the backend scored the
// week. The ranking here has to match the backend's exactly, or the live cut
// line would promise a result that Wednesday then contradicts.

function participant(playerid, playername, seed, league = "L1", extra = {}) {
  return {
    playerid,
    playername,
    seed,
    league,
    league_name: league === "L1" ? "Alpha" : "Beta",
    leagie_position: String(seed),
    qualifying_points: 1500 - seed,
    eliminated_week: null,
    ...extra,
  };
}

const ENTRY = {
  type: "playoff",
  status: "running",
  start_week: 15,
  num_weeks: 3,
  week: 15,
  advance_counts: [4, 2],
  participants: [
    participant("a1", "anna", 1),
    participant("a2", "bjorn", 2),
    participant("b1", "frida", 3, "L2"),
    participant("b2", "gustav", 4, "L2"),
    participant("a3", "carl", 5),
    participant("b3", "hanna", 6, "L2"),
  ],
};

const SCORES = {
  pointsByLeague: {
    L1: { a1: 140.2, a2: 120.0, a3: 95.5 },
    L2: { b1: 131.4, b2: 118.8, b3: 90.1 },
  },
  rostersByLeague: {},
  teamOf: {},
  gameStates: {},
};

describe("cutForCurrentWeek", () => {
  it("is the cut belonging to the week being played", () => {
    expect(cutForCurrentWeek(ENTRY)).toBe(4);
    expect(cutForCurrentWeek({ ...ENTRY, week: 16 })).toBe(2);
  });

  it("is null on the final week, which cuts nobody", () => {
    expect(cutForCurrentWeek({ ...ENTRY, week: 17 })).toBeNull();
  });

  it("is null for a week outside the playoff", () => {
    expect(cutForCurrentWeek({ ...ENTRY, week: 14 })).toBeNull();
    expect(cutForCurrentWeek(null)).toBeNull();
  });
});

describe("rankLive", () => {
  it("orders on points, best first, and stamps the rank", () => {
    const ranked = rankLive([
      { playerid: "a", points: 101.4, seed: 3 },
      { playerid: "b", points: 142.6, seed: 1 },
      { playerid: "c", points: 118.8, seed: 2 },
    ]);
    expect(ranked.map((r) => r.playerid)).toEqual(["b", "c", "a"]);
    expect(ranked.map((r) => r.rank)).toEqual([1, 2, 3]);
  });

  it("breaks a tie the way the backend does", () => {
    // Points, then qualifying points, then seed — rank_rows() in
    // playoff_tournaments.py. Any other order and the live cut line lies.
    const ranked = rankLive([
      { playerid: "a", points: 120, qualifying_points: 1301, seed: 5 },
      { playerid: "b", points: 120, qualifying_points: 1422, seed: 2 },
    ]);
    expect(ranked.map((r) => r.playerid)).toEqual(["b", "a"]);
  });

  it("falls to seed when points and qualifying points are level", () => {
    const ranked = rankLive([
      { playerid: "a", points: 120, qualifying_points: 1300, seed: 7 },
      { playerid: "b", points: 120, qualifying_points: 1300, seed: 3 },
    ]);
    expect(ranked.map((r) => r.playerid)).toEqual(["b", "a"]);
  });

  it("marks tied rows", () => {
    const ranked = rankLive([
      { playerid: "a", points: 120, seed: 1 },
      { playerid: "b", points: 120, seed: 2 },
      { playerid: "c", points: 99, seed: 3 },
    ]);
    const byId = Object.fromEntries(ranked.map((r) => [r.playerid, r]));
    expect(byId.a.tied).toBe(true);
    expect(byId.c.tied).toBe(false);
  });

  it("does not mutate what it was given", () => {
    const rows = [{ playerid: "a", points: 1 }];
    rankLive(rows);
    expect(rows[0].rank).toBeUndefined();
  });
});

describe("rosterProgress", () => {
  // Best ball: every player on the roster scores, so every player counts.
  const gameStates = { KC: "done", BUF: "live", SF: "pre", MIA: "off" };
  const teamOf = { p1: "KC", p2: "BUF", p3: "SF", p4: "KC" };

  it("counts players whose game has finished", () => {
    expect(rosterProgress(["p1", "p2", "p3", "p4"], teamOf, gameStates)).toEqual({
      played: 2,
      total: 4,
    });
  });

  it("counts a player on a bye as played", () => {
    // Nothing more is coming from them, which is what the number is for.
    const withBye = { ...teamOf, p5: "NYJ" };
    expect(rosterProgress(["p1", "p5"], withBye, gameStates)).toEqual({
      played: 2,
      total: 2,
    });
  });

  it("counts an unresolvable player as played rather than pending", () => {
    expect(rosterProgress(["p1", "ghost"], teamOf, gameStates)).toEqual({
      played: 2,
      total: 2,
    });
  });

  it("is zero of zero for an empty roster", () => {
    expect(rosterProgress([], teamOf, gameStates)).toEqual({ played: 0, total: 0 });
    expect(rosterProgress(null, teamOf, gameStates)).toEqual({ played: 0, total: 0 });
  });
});

describe("liveWeek", () => {
  it("ranks the week and marks who would go through", () => {
    const live = liveWeek(ENTRY, SCORES);
    expect(live.week).toBe(15);
    expect(live.advancing).toBe(4);
    expect(live.rows.map((r) => r.playername)).toEqual([
      "anna", "frida", "bjorn", "gustav", "carl", "hanna",
    ]);
    expect(live.rows.filter((r) => r.wouldAdvance).map((r) => r.playername))
      .toEqual(["anna", "frida", "bjorn", "gustav"]);
  });

  it("is null before anyone has scored", () => {
    // A table of zeroes is noise, not information.
    expect(liveWeek(ENTRY, { ...SCORES, pointsByLeague: {} })).toBeNull();
  });

  it("is null for a playoff that has not started or is over", () => {
    expect(liveWeek({ ...ENTRY, status: "scheduled" }, SCORES)).toBeNull();
    expect(liveWeek({ ...ENTRY, status: "finished" }, SCORES)).toBeNull();
    expect(liveWeek(null, SCORES)).toBeNull();
  });

  it("leaves out teams already eliminated", () => {
    const entry = {
      ...ENTRY,
      participants: ENTRY.participants.map((p) =>
        p.playername === "hanna" ? { ...p, eliminated_week: 15 } : p
      ),
    };
    const live = liveWeek(entry, SCORES);
    expect(live.rows.map((r) => r.playername)).not.toContain("hanna");
    expect(live.rows).toHaveLength(5);
  });

  it("marks everyone as going through on the final week", () => {
    const live = liveWeek({ ...ENTRY, week: 17 }, SCORES);
    expect(live.advancing).toBeNull();
    expect(live.isFinalWeek).toBe(true);
    expect(live.rows.every((r) => r.wouldAdvance)).toBe(true);
  });

  it("carries each team's roster progress", () => {
    const live = liveWeek(ENTRY, {
      ...SCORES,
      rostersByLeague: { L1: { a1: ["p1", "p2"] } },
      teamOf: { p1: "KC", p2: "BUF" },
      gameStates: { KC: "done", BUF: "live" },
    });
    const anna = live.rows.find((r) => r.playername === "anna");
    expect(anna.progress).toEqual({ played: 1, total: 2 });
  });

  it("says nothing about progress when no player teams are known", () => {
    // SCORES carries no teamOf, so claiming anything would be a guess.
    const live = liveWeek(ENTRY, SCORES);
    expect(live.rows[0].progress).toBeNull();
  });

  it("is zero of zero for a team whose roster could not be read", () => {
    // Teams are known, so progress is meaningful — this roster simply is not.
    const live = liveWeek(ENTRY, {
      ...SCORES,
      rostersByLeague: { L1: { a1: ["p1"] } },
      teamOf: { p1: "KC" },
      gameStates: { KC: "done" },
    });
    const bjorn = live.rows.find((r) => r.playername === "bjorn");
    expect(bjorn.progress).toEqual({ played: 0, total: 0 });
  });
});

// ── Fetching ───────────────────────────────────────────────────────────────

const jsonOf = (payload) => () =>
  Promise.resolve({ json: () => Promise.resolve(payload) });

describe("fetchLeagueWeek", () => {
  it("keys points by owner, not by roster", () => {
    // Roster ids are per league, so two leagues both have a roster 1.
    const fetchImpl = jest.fn((url) =>
      url.includes("/rosters")
        ? Promise.resolve({ json: () => Promise.resolve([
            { roster_id: 1, owner_id: "a1", players: ["p1", "p2"] },
            { roster_id: 2, owner_id: "a2", players: ["p3"] },
          ]) })
        : Promise.resolve({ json: () => Promise.resolve([
            { roster_id: 1, points: 142.64 },
            { roster_id: 2, points: 98.1 },
          ]) })
    );

    return fetchLeagueWeek("L1", 15, fetchImpl).then((got) => {
      expect(got.points).toEqual({ a1: 142.64, a2: 98.1 });
      expect(got.players).toEqual({ a1: ["p1", "p2"], a2: ["p3"] });
    });
  });

  it("skips a roster with no owner", () => {
    const fetchImpl = jest.fn((url) =>
      url.includes("/rosters")
        ? Promise.resolve({ json: () => Promise.resolve([
            { roster_id: 1, owner_id: null, players: ["p9"] },
          ]) })
        : Promise.resolve({ json: () => Promise.resolve([
            { roster_id: 1, points: 900 },
          ]) })
    );
    return fetchLeagueWeek("L1", 15, fetchImpl).then((got) => {
      expect(got.points).toEqual({});
      expect(got.players).toEqual({});
    });
  });

  it("copes with either call answering with nothing", () => {
    const fetchImpl = jest.fn(jsonOf(null));
    return fetchLeagueWeek("L1", 15, fetchImpl).then((got) => {
      expect(got).toEqual({ points: {}, players: {} });
    });
  });
});

describe("fetchGameStates", () => {
  it("reduces the scores payload to team states", () => {
    const fetchImpl = jest.fn(jsonOf({
      data: {
        scores: [
          { status: "complete", metadata: { home_team: "KC", away_team: "BUF" } },
          { status: "in_game", metadata: { home_team: "SF", away_team: "SEA" } },
          { status: "pre_game", metadata: { home_team: "NYJ", away_team: "MIA" } },
        ],
      },
    }));

    return fetchGameStates(15, "2026", fetchImpl).then((states) => {
      expect(states.KC).toBe("done");
      expect(states.BUF).toBe("done");
      expect(states.SF).toBe("live");
      expect(states.NYJ).toBe("pre");
    });
  });

  it("sends no authorization, so it works without a Sleeper login", () => {
    // The matchup-legs query needs a token; this one does not, which is why
    // player teams come from our own backend instead of a player_map.
    const fetchImpl = jest.fn(jsonOf({ data: { scores: [] } }));
    return fetchGameStates(15, "2026", fetchImpl).then(() => {
      const [, options] = fetchImpl.mock.calls[0];
      expect(options.headers.authorization).toBeUndefined();
    });
  });

  it("is empty when the query fails", () => {
    const fetchImpl = jest.fn(jsonOf({ errors: [{ message: "nope" }] }));
    return fetchGameStates(15, "2026", fetchImpl).then((states) => {
      expect(states).toEqual({});
    });
  });
});

describe("fetchPlayerTeams", () => {
  it("maps player ids to teams", () => {
    const fetchImpl = jest.fn(jsonOf({
      players: [
        { id: "p1", name: "Trevor Lawrence", position: "QB", team: "JAX" },
        { id: "p2", name: "Derrick Henry", position: "RB", team: "BAL" },
      ],
    }));
    return fetchPlayerTeams(["p1", "p2"], "http://x", fetchImpl).then((teamOf) => {
      expect(teamOf).toEqual({ p1: "JAX", p2: "BAL" });
    });
  });

  it("asks once for a player wanted by several teams", () => {
    const fetchImpl = jest.fn(jsonOf({ players: [] }));
    return fetchPlayerTeams(["p1", "p1", "p2"], "http://x", fetchImpl).then(() => {
      const body = JSON.parse(fetchImpl.mock.calls[0][1].body);
      expect(body.playerlist).toEqual(["p1", "p2"]);
    });
  });

  it("asks for nothing when there is nothing to ask about", () => {
    const fetchImpl = jest.fn();
    return fetchPlayerTeams([], "http://x", fetchImpl).then((teamOf) => {
      expect(teamOf).toEqual({});
      expect(fetchImpl).not.toHaveBeenCalled();
    });
  });

  it("keeps a null team rather than dropping the player", () => {
    const fetchImpl = jest.fn(jsonOf({
      players: [{ id: "p3", name: "Someone Unsigned", team: null }],
    }));
    return fetchPlayerTeams(["p3"], "http://x", fetchImpl).then((teamOf) => {
      expect(teamOf).toEqual({ p3: null });
    });
  });
});

describe("liveWeek when player teams cannot be resolved", () => {
  // An older backend that does not return `team`, or a failed call. Every
  // player would then look like one with nothing left to come, and every
  // roster would read a confident "20 of 20 played" that is simply false.
  const withRosters = {
    ...SCORES,
    rostersByLeague: { L1: { a1: ["p1", "p2"] } },
    gameStates: { KC: "done", BUF: "live" },
  };

  it("says nothing about progress rather than claiming everyone has played", () => {
    const live = liveWeek(ENTRY, { ...withRosters, teamOf: {} });
    expect(live).not.toBeNull();
    expect(live.rows.every((r) => r.progress === null)).toBe(true);
  });

  it("still shows the scores and the cut, which do not depend on it", () => {
    const live = liveWeek(ENTRY, { ...withRosters, teamOf: {} });
    expect(live.rows[0].playername).toBe("anna");
    expect(live.rows.filter((r) => r.wouldAdvance)).toHaveLength(4);
  });

  it("reports progress as soon as any team is known", () => {
    const live = liveWeek(ENTRY, { ...withRosters, teamOf: { p1: "KC" } });
    const anna = live.rows.find((r) => r.playername === "anna");
    // p2 is unresolvable, so it counts as nothing-left-to-come; p1 is done.
    expect(anna.progress).toEqual({ played: 2, total: 2 });
  });
});
