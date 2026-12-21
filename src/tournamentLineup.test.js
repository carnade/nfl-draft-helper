import { tournamentLineup, tournamentPoints } from "./tournamentLineup";

// The single-week tournament showed `matchup.points` as the score and worked
// out an optimal lineup by hand for the breakdown underneath. During a live week
// those two disagree, because Sleeper does not re-optimise a best-ball lineup
// until the week is over.

const POSITIONS = {
  qb1: ["QB"],
  rb1: ["RB"],
  rb2: ["RB"],
  wr1: ["WR"],
  wr2: ["WR"],
  te1: ["TE"],
};
const positionsOf = (id) => POSITIONS[String(id)] || [];

const SLOTS = ["QB", "RB", "WR", "FLEX", "BN", "BN"];

// Started a weak RB in the flex while a better WR sat on the bench — the shape
// of a mid-week best-ball lineup before Sleeper settles it.
const MATCHUP = {
  roster_id: 1,
  points: 55,
  starters: ["qb1", "rb1", "wr1", "rb2"],
  players: ["qb1", "rb1", "wr1", "rb2", "wr2", "te1"],
  players_points: { qb1: 20, rb1: 5, wr1: 18, rb2: 12, wr2: 17, te1: 9 },
};

const call = (over = {}) =>
  tournamentLineup({
    matchup: MATCHUP,
    rosterPositions: SLOTS,
    bestBall: true,
    positionsOf,
    ...over,
  });

describe("a best-ball week", () => {
  it("scores the best lineup, not the one that happens to be set", () => {
    // QB 20 + RB 12 + WR 18 + WR 17 in the flex = 67, against 55 as started.
    expect(call().totalPoints).toBeCloseTo(67, 2);
    expect(tournamentPoints({
      matchup: MATCHUP, rosterPositions: SLOTS, bestBall: true, positionsOf,
    })).toBeCloseTo(67, 2);
  });

  it("shows the lineup that total came from", () => {
    const { lineup } = call();
    expect(lineup.map((r) => [r.slot, r.playerId])).toEqual([
      ["QB", "qb1"],
      ["RB", "rb2"],
      ["WR", "wr1"],
      ["FLEX", "wr2"],
    ]);
  });

  it("adds up to the total printed under it", () => {
    // The whole point of one optimiser: the rows and the total cannot disagree.
    const { lineup, totalPoints } = call();
    const summed = lineup.reduce((n, r) => n + r.points, 0);
    expect(Math.round(summed * 100) / 100).toBeCloseTo(totalPoints, 2);
  });

  it("benches everyone the lineup did not take, best first", () => {
    const { bench } = call();
    expect(bench.map((r) => r.playerId)).toEqual(["te1", "rb1"]);
    expect(bench.every((r) => r.slot === "BN")).toBe(true);
  });

  it("says which kind of week it answered", () => {
    expect(call().bestBall).toBe(true);
    expect(call({ bestBall: false }).bestBall).toBe(false);
  });
});

describe("a league that is not best ball", () => {
  it("scores the lineup as set, because that is the score", () => {
    // The best lineup would be a total nobody scored.
    expect(call({ bestBall: false }).totalPoints).toBe(55);
  });

  it("shows the players who were actually started, in slot order", () => {
    const { lineup } = call({ bestBall: false });
    expect(lineup.map((r) => [r.slot, r.playerId])).toEqual([
      ["QB", "qb1"],
      ["RB", "rb1"],
      ["WR", "wr1"],
      ["FLEX", "rb2"],
    ]);
  });

  it("benches the rest", () => {
    expect(call({ bestBall: false }).bench.map((r) => r.playerId))
      .toEqual(["wr2", "te1"]);
  });
});

describe("when the best lineup cannot be trusted", () => {
  it("falls back to what was started rather than reporting less", () => {
    // No positions to go on, so nothing can be placed. Sleeper's own figure is
    // the floor, and the rows shown have to be the ones that produced it.
    const got = call({ positionsOf: () => [] });
    expect(got.totalPoints).toBe(55);
    expect(got.lineup.map((r) => r.playerId)).toEqual(["qb1", "rb1", "wr1", "rb2"]);
    expect(got.bestBall).toBe(false);
  });

  it("falls back where the league shape is unknown", () => {
    expect(call({ rosterPositions: [] }).totalPoints).toBe(55);
    expect(call({ rosterPositions: undefined }).totalPoints).toBe(55);
  });

  it("is empty for no matchup at all", () => {
    expect(tournamentLineup({})).toEqual({
      lineup: [], bench: [], totalPoints: 0, bestBall: false,
    });
    expect(tournamentLineup()).toEqual({
      lineup: [], bench: [], totalPoints: 0, bestBall: false,
    });
  });
});

describe("a settled week", () => {
  it("agrees with Sleeper, which is what makes the live figure safe", () => {
    // Once the week is over Sleeper has re-optimised, so the two are the same
    // number — measured on 24 of 24 rosters across weeks 13 and 14.
    const settled = {
      ...MATCHUP,
      points: 67,
      starters: ["qb1", "rb2", "wr1", "wr2"],
    };
    const got = tournamentLineup({
      matchup: settled, rosterPositions: SLOTS, bestBall: true, positionsOf,
    });
    expect(got.totalPoints).toBeCloseTo(67, 2);
  });
});

describe("the rows carry what the table prints", () => {
  it("gives each row a position for its badge", () => {
    const { lineup, bench } = call();
    expect(lineup.map((r) => r.position)).toEqual(["QB", "RB", "WR", "WR"]);
    expect(bench.map((r) => r.position)).toEqual(["TE", "RB"]);
  });

  it("says UNKNOWN rather than undefined where there is no position", () => {
    const got = call({ bestBall: false, positionsOf: () => [] });
    expect(got.lineup.every((r) => r.position === "UNKNOWN")).toBe(true);
  });
});
