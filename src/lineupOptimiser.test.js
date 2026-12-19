import { optimalLineup, moveCount, reshuffleBeatsRows } from "./lineupOptimiser";
import { evaluateLineup, quickFixes } from "./startSitModel";

// The case this module was written for, with the real figures.
//
// Trötta Farsor Dynasty, week 15, carnade's roster, priced with the league's own
// scoring. Every slot read "start, ahead" and Quick fix offered nothing — and
// the lineup was 2.17 short.

function player(id, name, position, proj, overrides = {}) {
  return {
    id,
    name,
    position,
    fantasyPositions: [position],
    team: "MIN",
    opponent: "GB",
    proj,
    hasProjection: true,
    status: null,
    onBye: false,
    locked: false,
    ...overrides,
  };
}

const index = (...players) => Object.fromEntries(players.map((p) => [p.id, p]));

const TF_SLOTS = ["QB", "RB", "RB", "WR", "WR", "WR", "TE", "FLEX", "FLEX", "SUPER_FLEX",
                  "BN", "BN", "BN"];

const TF_PLAYERS = index(
  player("purdy", "Brock Purdy", "QB", 22.61),
  player("cook", "James Cook III", "RB", 19.39),
  player("coleman", "Jonah Coleman", "RB", 16.15),
  player("chase", "Ja'Marr Chase", "WR", 20.01),
  player("mitchell", "Adonai Mitchell", "WR", 8.87),
  player("burden", "Luther Burden III", "WR", 13.96),
  player("fannin", "Harold Fannin Jr.", "TE", 13.0),
  player("concepcion", "KC Concepcion Jr.", "WR", 11.33),
  player("lamb", "CeeDee Lamb", "WR", 19.63),
  player("richardson", "Anthony Richardson Sr.", "QB", 17.49),
  // Bench
  player("brissett", "Jacoby Brissett", "QB", 12.42),
  player("etienne", "Travis Etienne Jr.", "RB", 11.04),
  player("ferguson", "Jake Ferguson", "TE", 10.11, { status: "Questionable" }),
  player("dell", "Tank Dell", "WR", 6.49),
  player("dobbins", "J.K. Dobbins", "RB", 5.12)
);

const TF_STARTERS = ["purdy", "cook", "coleman", "chase", "mitchell", "burden",
                     "fannin", "concepcion", "lamb", "richardson"];
const TF_BENCH = ["brissett", "etienne", "ferguson", "dell", "dobbins"];

const tf = (overrides = {}) =>
  optimalLineup({
    rosterPositions: TF_SLOTS,
    starters: TF_STARTERS,
    bench: TF_BENCH,
    playerById: TF_PLAYERS,
    ...overrides,
  });

describe("the lineup the row-by-row pass cannot see", () => {
  it("is invisible to evaluateLineup, which is why this exists", () => {
    const rows = evaluateLineup({
      rosterPositions: TF_SLOTS,
      starters: TF_STARTERS,
      bench: TF_BENCH,
      playerById: TF_PLAYERS,
    });
    // Every slot says start, and Quick fix has nothing to offer.
    expect(rows.every((r) => r.verdict === "start")).toBe(true);
    expect(
      quickFixes([{ id: "L", name: "TF", rosterId: 9, starterIds: TF_STARTERS, rows }])
    ).toEqual([]);
  });

  it("finds the 2.17 the lineup is short", () => {
    const best = tf();
    expect(best.current).toBeCloseTo(162.44, 2);
    expect(best.total).toBeCloseTo(164.61, 2);
    expect(best.gain).toBeCloseTo(2.17, 2);
  });

  it("benches Mitchell and starts Etienne", () => {
    const { moves } = tf();
    expect(moves.out.map((m) => m.player.name)).toEqual(["Adonai Mitchell"]);
    expect(moves.in.map((m) => m.player.name)).toEqual(["Travis Etienne Jr."]);
  });

  it("names the slot move that makes it possible", () => {
    // The thing no row can say: a WR-eligible starter leaves a FLEX to cover
    // the weak WR slot, and that is what lets Etienne in at all.
    const { moves } = tf();
    expect(moves.moved).toHaveLength(1);
    expect(moves.moved[0].from).toBe("FLEX");
    expect(moves.moved[0].to).toBe("WR");
  });

  it("moves as few players as it can", () => {
    // Five players fill three WR slots and two FLEXes and every arrangement of
    // them scores 164.61, so the solver's own answer is one of many. One player
    // changing slot is the fewest that reaches it — swapping Concepcion into WR
    // instead would move two.
    expect(tf().moves.moved).toHaveLength(1);
    expect(moveCount(tf())).toBe(3);
  });

  it("hands back a lineup ready to submit", () => {
    const { starters } = tf();
    // Sleeper's starters array is the lineup slots and nothing else — the bench
    // is not in it — so this is what goes back verbatim.
    expect(starters).toHaveLength(TF_STARTERS.length);
    expect(starters[0]).toBe("purdy");
    expect(starters.filter((id) => id === "etienne")).toHaveLength(1);
    expect(starters).not.toContain("mitchell");
    const total = starters
      .slice(0, 10)
      .reduce((n, id) => n + TF_PLAYERS[id].proj, 0);
    expect(total).toBeCloseTo(164.61, 2);
  });

  it("is worth offering, because a row could not have said it", () => {
    expect(reshuffleBeatsRows(tf())).toBe(true);
  });
});

describe("when it should say nothing", () => {
  it("is null for a lineup that is already the best one", () => {
    const best = tf();
    // Apply it, then ask again.
    const again = optimalLineup({
      rosterPositions: TF_SLOTS,
      starters: best.starters.slice(0, 10),
      bench: ["brissett", "mitchell", "ferguson", "dell", "dobbins"],
      playerById: TF_PLAYERS,
    });
    expect(again).toBeNull();
  });

  it("is null when the gain is inside the projection's error", () => {
    // Half a point, the same bar a single row has to clear.
    const players = index(
      player("a", "Starter", "RB", 10),
      player("b", "Bencher", "RB", 10.5)
    );
    expect(
      optimalLineup({
        rosterPositions: ["RB", "BN"],
        starters: ["a"],
        bench: ["b"],
        playerById: players,
      })
    ).toBeNull();
  });

  it("is null when there are no lineup slots at all", () => {
    expect(optimalLineup({ rosterPositions: ["BN", "BN"], starters: [], bench: [] }))
      .toBeNull();
    expect(optimalLineup()).toBeNull();
  });

  it("is not offered when the rows already say the whole of it", () => {
    // A plain bench-for-starter upgrade with no slot move: the row says it, with
    // the reasoning attached, and two controls for one change is worse than one.
    const players = index(
      player("a", "Starter", "RB", 4),
      player("b", "Bencher", "RB", 14)
    );
    const best = optimalLineup({
      rosterPositions: ["RB", "BN"],
      starters: ["a"],
      bench: ["b"],
      playerById: players,
    });
    expect(best.gain).toBeCloseTo(10, 2);
    expect(best.moves.moved).toEqual([]);
    expect(reshuffleBeatsRows(best)).toBe(false);
  });

  it("counts nothing for nothing", () => {
    expect(moveCount(null)).toBe(0);
    expect(reshuffleBeatsRows(null)).toBe(false);
  });
});

describe("what cannot move", () => {
  it("gives up the whole gain rather than move a locked slot", () => {
    // Sunday afternoon: Mitchell's game has kicked off. His slot leaves the
    // problem, and with it the only WR place the reshuffle had to work with —
    // Burden then takes the FLEX that Etienne needed. There is no honest gain
    // left, so there is no suggestion. The alternative would be proposing a
    // lineup Sleeper will not accept.
    const players = { ...TF_PLAYERS, mitchell: { ...TF_PLAYERS.mitchell, locked: true } };
    expect(tf({ playerById: players })).toBeNull();
  });

  it("does not start a bench player whose game has started", () => {
    const players = { ...TF_PLAYERS, etienne: { ...TF_PLAYERS.etienne, locked: true } };
    const best = tf({ playerById: players });

    // Etienne is not offered; the next best bench player is, for what he is
    // actually worth.
    expect(best.moves.in.map((m) => m.player.id)).toEqual(["ferguson"]);
    expect(best.starters).not.toContain("etienne");
    expect(best.gain).toBeCloseTo(1.24, 2);
  });

  it("keeps a locked slot in place, and in both totals", () => {
    // Purdy is in neither half of the decision, but he is in the lineup — the
    // totals must still be the lineup's, or the gain would be wrong rather than
    // merely incomplete.
    const players = { ...TF_PLAYERS, purdy: { ...TF_PLAYERS.purdy, locked: true } };
    const best = tf({ playerById: players });

    expect(best.starters[0]).toBe("purdy");
    expect(moveCount(best)).toBe(3);
    expect(best.current).toBeCloseTo(162.44, 2);
    expect(best.total).toBeCloseTo(164.61, 2);
    expect(best.gain).toBeCloseTo(2.17, 2);
  });
});

describe("a ruled-out player", () => {
  it("is worth nothing however good the stale projection looks", () => {
    // Sleeper leaves the number on a player who has since been ruled out.
    const players = index(
      player("hurt", "Ruled Out", "RB", 18, { status: "Out" }),
      player("fit", "Available", "RB", 9)
    );
    const best = optimalLineup({
      rosterPositions: ["RB", "BN"],
      starters: ["hurt"],
      bench: ["fit"],
      playerById: players,
    });
    expect(best.moves.in.map((m) => m.player.id)).toEqual(["fit"]);
    expect(best.moves.out.map((m) => m.player.id)).toEqual(["hurt"]);
  });

  it("still fills a slot nothing else can", () => {
    // Zero rather than excluded: emptying the slot would be worse, and Sleeper
    // would not take the lineup.
    const players = index(player("hurt", "Ruled Out", "QB", 14, { status: "Out" }));
    const best = optimalLineup({
      rosterPositions: ["QB", "BN"],
      starters: ["hurt"],
      bench: [],
      playerById: players,
    });
    expect(best).toBeNull();
  });
});

describe("an empty slot", () => {
  it("is filled by anyone eligible", () => {
    const players = index(player("spare", "Spare", "TE", 7));
    const best = optimalLineup({
      rosterPositions: ["TE", "BN"],
      starters: ["0"],
      bench: ["spare"],
      playerById: players,
    });
    expect(best.gain).toBeCloseTo(7, 2);
    expect(best.moves.in.map((m) => m.player.id)).toEqual(["spare"]);
    expect(best.moves.out).toEqual([]);
  });
});
