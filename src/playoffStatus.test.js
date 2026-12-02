import {
  participantKey,
  provisionalTeams,
  provisionalNote,
  bubbleTeams,
  fieldMovement,
  hasMovement,
  preliminaryWeek,
  playoffStateLabel,
  playoffFieldLabel,
  playoffLadderLabel,
  playoffLooksAbandoned,
  weeksPlayed,
  runFor,
  standingsTable,
} from "./playoffStatus";

// How a playoff reads once it exists. The states are the thing to get right:
// a scheduled playoff has had nothing happen to it yet, and must not be
// described as though a week were in progress.

const SCHEDULED = {
  type: "playoff",
  status: "scheduled",
  start_week: 15,
  num_weeks: 4,
  participants: 12,
  field_size: 12,
  alive: 0,
  advance_counts: [8, 4, 2],
  progress: { week: 1, num_weeks: 4 },
  winner: null,
};

const RUNNING = {
  ...SCHEDULED,
  status: "running",
  alive: 4,
  progress: { week: 3, num_weeks: 4 },
};

const FINISHED = {
  ...SCHEDULED,
  status: "finished",
  alive: 2,
  progress: { week: 4, num_weeks: 4 },
  winner: { playerid: "a1", playername: "anna", points: 142.6 },
};

describe("playoffStateLabel", () => {
  it("says when a scheduled playoff begins", () => {
    // Not "week 1 of 4" — nobody is in it, and no week is being played.
    expect(playoffStateLabel(SCHEDULED)).toBe("Starts week 15");
  });

  it("counts the weeks of one in progress", () => {
    expect(playoffStateLabel(RUNNING)).toBe("Week 3 of 4");
  });

  it("names the winner once there is one", () => {
    expect(playoffStateLabel(FINISHED)).toBe("Won by anna");
  });

  it("says finished even if the winner went missing", () => {
    expect(playoffStateLabel({ ...FINISHED, winner: null })).toBe("Finished");
  });

  it("falls back to running rather than to nothing", () => {
    expect(playoffStateLabel({ status: "running" })).toBe("Running");
  });

  it("is empty for nothing at all", () => {
    expect(playoffStateLabel(null)).toBe("");
  });
});

describe("playoffFieldLabel", () => {
  it("talks in the future tense before it starts", () => {
    expect(playoffFieldLabel(SCHEDULED)).toBe("12 will qualify");
  });

  it("says how many are left once teams are out", () => {
    expect(playoffFieldLabel(RUNNING)).toBe("4 of 12 left");
  });

  it("does not say '12 of 12 left' in the opening week", () => {
    expect(playoffFieldLabel({ ...RUNNING, alive: 12 })).toBe("12 teams");
  });

  it("stops counting survivors once it is over", () => {
    expect(playoffFieldLabel(FINISHED)).toBe("12 teams");
  });

  it("is empty when there is no field to speak of", () => {
    expect(playoffFieldLabel({ ...SCHEDULED, participants: 0, field_size: 0 })).toBe("");
    expect(playoffFieldLabel(null)).toBe("");
  });
});

describe("playoffLadderLabel", () => {
  it("reads as the ladder", () => {
    expect(playoffLadderLabel(SCHEDULED)).toBe("12 → 8 → 4 → 2");
  });

  it("is empty without cuts to show", () => {
    expect(playoffLadderLabel({ ...SCHEDULED, advance_counts: [] })).toBe("");
  });
});

describe("playoffLooksAbandoned", () => {
  it("flags a playoff whose start week has gone by unsettled", () => {
    expect(playoffLooksAbandoned(SCHEDULED, 16)).toBe(true);
  });

  it("leaves one that is merely waiting alone", () => {
    expect(playoffLooksAbandoned(SCHEDULED, 12)).toBe(false);
    expect(playoffLooksAbandoned(SCHEDULED, 15)).toBe(false);
  });

  it("never flags one that is running or done", () => {
    expect(playoffLooksAbandoned(RUNNING, 18)).toBe(false);
    expect(playoffLooksAbandoned(FINISHED, 19)).toBe(false);
  });
});

// ── The results page's view of a played playoff ─────────────────────────────

function participant(playerid, playername, seed, eliminated_week = null) {
  return {
    playerid,
    playername,
    seed,
    eliminated_week,
    league: "L1",
    league_name: "Alpha",
    leagie_position: String(seed),
    qualifying_points: 1500 - seed,
  };
}

function weekRow(playerid, playername, points, rank, advanced) {
  return { playerid, playername, points, rank, advanced, league: "L1",
           league_name: "Alpha", seed: 1 };
}

const PLAYED = {
  type: "playoff",
  status: "running",
  start_week: 15,
  num_weeks: 3,
  advance_counts: [3, 2],
  week: 17,
  participants: [
    participant("a1", "anna", 1),
    participant("a2", "bjorn", 2),
    participant("a3", "carl", 3, 16),
    participant("a4", "dina", 4, 15),
  ],
  results: {
    15: [
      weekRow("a1", "anna", 140.0, 1, true),
      weekRow("a2", "bjorn", 130.0, 2, true),
      weekRow("a3", "carl", 120.0, 3, true),
      weekRow("a4", "dina", 90.0, 4, false),
    ],
    16: [
      weekRow("a2", "bjorn", 125.0, 1, true),
      weekRow("a1", "anna", 100.0, 2, true),
      weekRow("a3", "carl", 95.0, 3, false),
    ],
  },
};

describe("weeksPlayed", () => {
  it("is newest first, which is how the page reads", () => {
    expect(weeksPlayed(PLAYED)).toEqual([16, 15]);
  });

  it("is empty for a playoff that has played nothing", () => {
    expect(weeksPlayed(SCHEDULED)).toEqual([]);
    expect(weeksPlayed(null)).toEqual([]);
  });
});

describe("participantKey", () => {
  it("is the league and the owner, not the owner alone", () => {
    expect(participantKey({ league: "L1", playerid: "a1" })).toBe("L1:a1");
  });

  it("keeps two teams of one owner apart", () => {
    // The production bug: one person owning a team in two of the chosen
    // leagues had both teams treated as one.
    expect(participantKey({ league: "L1", playerid: "o1" })).not.toBe(
      participantKey({ league: "L2", playerid: "o1" })
    );
  });

  it("uses a stored key when there is one", () => {
    expect(participantKey({ key: "given", league: "L1", playerid: "a1" })).toBe(
      "given"
    );
  });

  it("is nothing for nothing", () => {
    expect(participantKey(null)).toBeNull();
  });
});

describe("runFor", () => {
  it("collects the weeks a team played, oldest first", () => {
    const run = runFor(PLAYED, "L1:a1");
    expect(run.rows.map((r) => r.week)).toEqual([15, 16]);
    expect(run.total).toBe(240);
  });

  it("stops at the week a team went out", () => {
    const run = runFor(PLAYED, "L1:a4");
    expect(run.rows.map((r) => r.week)).toEqual([15]);
    expect(run.total).toBe(90);
  });

  it("is empty for a team that never appears", () => {
    expect(runFor(PLAYED, "L1:nobody")).toEqual({ rows: [], total: 0 });
  });

  it("does not mix up two teams of the same owner", () => {
    // Both are owner o1; only the league tells them apart. Keyed on the owner,
    // whichever row came first in each week was attributed to both.
    const twoTeams = {
      ...PLAYED,
      participants: [
        { ...participant("o1", "carnade", 1), league: "L1", league_name: "Alpha" },
        { ...participant("o1", "carnade", 2), league: "L2", league_name: "Beta" },
      ],
      results: {
        15: [
          { ...weekRow("o1", "carnade", 150.0, 1, true), league: "L1" },
          { ...weekRow("o1", "carnade", 60.0, 2, false), league: "L2" },
        ],
      },
    };

    expect(runFor(twoTeams, "L1:o1").total).toBe(150);
    expect(runFor(twoTeams, "L2:o1").total).toBe(60);
  });
});

describe("standingsTable", () => {
  it("has a column per week played", () => {
    expect(standingsTable(PLAYED).weeks).toEqual([15, 16]);
  });

  it("puts the teams still in it at the top", () => {
    const { rows } = standingsTable(PLAYED);
    expect(rows.slice(0, 2).map((r) => r.playername).sort()).toEqual([
      "anna",
      "bjorn",
    ]);
    expect(rows.every((r) => r.out === null) ).toBe(false);
  });

  it("orders the eliminated by how far they got", () => {
    const { rows } = standingsTable(PLAYED);
    const out = rows.filter((r) => r.out !== null);
    // carl went out in 16, dina in 15, so carl lasted longer and comes first.
    expect(out.map((r) => r.playername)).toEqual(["carl", "dina"]);
  });

  it("separates the two survivors by their total", () => {
    // Totals sort nothing in the competition — each week stands alone — but
    // something has to order two teams that are both still in it, and the
    // bigger aggregate is the least arbitrary choice. bjorn scored 130 + 125
    // against anna's 140 + 100, so he leads on aggregate while having won only
    // the second week.
    const { rows } = standingsTable(PLAYED);
    expect(rows[0].playername).toBe("bjorn");
    expect(rows[0].total).toBe(255);
    expect(rows[1].playername).toBe("anna");
    expect(rows[1].total).toBe(240);
  });

  it("keys each team's weeks so a cell can be looked up", () => {
    const { rows } = standingsTable(PLAYED);
    const anna = rows.find((r) => r.playername === "anna");
    expect(anna.byWeek[15].points).toBe(140);
    expect(anna.byWeek[16].points).toBe(100);
    expect(anna.byWeek[17]).toBeUndefined();
  });

  it("counts how many weeks each team played", () => {
    const { rows } = standingsTable(PLAYED);
    expect(rows.find((r) => r.playername === "dina").weeksPlayed).toBe(1);
    expect(rows.find((r) => r.playername === "anna").weeksPlayed).toBe(2);
  });

  it("handles a playoff whose field is settled but unplayed", () => {
    const { weeks, rows } = standingsTable({
      ...PLAYED,
      results: {},
    });
    expect(weeks).toEqual([]);
    expect(rows).toHaveLength(4);
    expect(rows.every((r) => r.total === 0)).toBe(true);
  });

  it("is empty for a scheduled playoff with no field", () => {
    expect(standingsTable(SCHEDULED)).toEqual({ weeks: [], rows: [] });
  });

  it("keeps both of an owner's teams as separate rows", () => {
    const twoTeams = {
      ...PLAYED,
      participants: [
        { ...participant("o1", "carnade", 1), league: "L1", league_name: "Alpha" },
        { ...participant("o1", "carnade", 2, 15), league: "L2", league_name: "Beta" },
      ],
      results: {
        15: [
          { ...weekRow("o1", "carnade", 150.0, 1, true), league: "L1" },
          { ...weekRow("o1", "carnade", 60.0, 2, false), league: "L2" },
        ],
      },
    };

    const { rows } = standingsTable(twoTeams);
    expect(rows).toHaveLength(2);
    // The surviving team first, each with its own score rather than a shared one.
    expect(rows[0].league).toBe("L1");
    expect(rows[0].total).toBe(150);
    expect(rows[1].league).toBe("L2");
    expect(rows[1].total).toBe(60);
    expect(rows[1].out).toBe(15);
  });
});

// ── The provisional field ──────────────────────────────────────────────────
//
// A playoff set up in week 12 for week 15 correctly has nobody in it, which is
// unhelpful for three weeks. The backend works out who is in line and refreshes
// it weekly, stored apart from the real field so the two cannot be confused.

const WAITING = {
  ...SCHEDULED,
  start_week: 15,
  provisional: {
    as_of_week: 12,
    computed_at: "2026-12-02T07:00:11+00:00",
    teams: [
      { ...participant("a1", "anna", 1), league: "L1", league_name: "Alpha",
        qualifying_points: 1500 },
      { ...participant("b1", "frida", 2), league: "L2", league_name: "Beta",
        qualifying_points: 1450 },
    ],
  },
};

describe("provisionalTeams", () => {
  it("returns the stored selection", () => {
    expect(provisionalTeams(WAITING).map((t) => t.playername)).toEqual([
      "anna",
      "frida",
    ]);
  });

  it("is empty when there is none", () => {
    expect(provisionalTeams(SCHEDULED)).toEqual([]);
    expect(provisionalTeams({ provisional: {} })).toEqual([]);
    expect(provisionalTeams(null)).toEqual([]);
  });

  it("is empty rather than throwing on a malformed value", () => {
    expect(provisionalTeams({ provisional: { teams: "nope" } })).toEqual([]);
  });
});

describe("provisionalNote", () => {
  it("names the week it is for and the week it is from", () => {
    // Both matter: a selection for week 15 based on week 12 is a very
    // different claim from one based on week 14.
    expect(provisionalNote(WAITING)).toBe(
      "Current selection for week 15, as things stand after week 12"
    );
  });

  it("still says what it is for when the as-of week is unknown", () => {
    const noWeek = {
      ...WAITING,
      provisional: { ...WAITING.provisional, as_of_week: null },
    };
    expect(provisionalNote(noWeek)).toBe("Current selection for week 15");
  });

  it("is empty when there is nothing to caption", () => {
    expect(provisionalNote(SCHEDULED)).toBe("");
    expect(provisionalNote(null)).toBe("");
  });

  it("never claims a selection for a playoff already running", () => {
    // The backend clears it on resolving, so this is belt and braces.
    expect(provisionalNote({ ...RUNNING, provisional: undefined })).toBe("");
  });
});

describe("bubbleTeams", () => {
  const withBubble = {
    ...WAITING,
    provisional: {
      ...WAITING.provisional,
      bubble: [
        { league: "L2", playerid: "b5", playername: "johan",
          league_name: "Beta", leagie_position: "5",
          qualifying_points: 1050, behind: 1.58, nearest: true },
        { league: "L1", playerid: "a5", playername: "erik",
          league_name: "Alpha", leagie_position: "5",
          qualifying_points: 1100, behind: 40, nearest: true },
        { league: "L1", playerid: "a6", playername: "frank",
          league_name: "Alpha", leagie_position: "6",
          qualifying_points: 1060, behind: 55, nearest: false },
      ],
    },
  };

  it("returns everyone still chasing, not just the nearest misses", () => {
    expect(bubbleTeams(withBubble).map((t) => t.playername)).toEqual([
      "johan",
      "erik",
      "frank",
    ]);
  });

  it("keeps the order the backend chose, closest first", () => {
    // Sorted there rather than here, so the page cannot disagree with the API.
    expect(bubbleTeams(withBubble).map((t) => t.behind)).toEqual([1.58, 40, 55]);
  });

  it("marks which rows are their league's next in line", () => {
    // Two leagues, three rows: Alpha contributes its next in line and one
    // more behind them.
    const rows = bubbleTeams(withBubble);
    expect(rows.filter((t) => t.nearest).map((t) => t.playername)).toEqual([
      "johan",
      "erik",
    ]);
    expect(rows.filter((t) => !t.nearest).map((t) => t.playername)).toEqual([
      "frank",
    ]);
  });

  it("is empty when there is none", () => {
    expect(bubbleTeams(WAITING)).toEqual([]);
    expect(bubbleTeams(SCHEDULED)).toEqual([]);
    expect(bubbleTeams(null)).toEqual([]);
  });

  it("is empty rather than throwing on a malformed value", () => {
    expect(bubbleTeams({ provisional: { bubble: "nope" } })).toEqual([]);
  });
});

describe("fieldMovement", () => {
  const moved = {
    ...WAITING,
    provisional: {
      ...WAITING.provisional,
      changes: {
        since_week: 12,
        in: [{ league: "L1", playerid: "a5", playername: "erik",
               league_name: "Alpha", qualifying_points: 1250 }],
        out: [{ league: "L1", playerid: "a4", playername: "dina",
                league_name: "Alpha", qualifying_points: 1200 }],
      },
    },
  };

  it("reports who came in and who fell out, and since when", () => {
    const movement = fieldMovement(moved);
    expect(movement.sinceWeek).toBe(12);
    expect(movement.in.map((t) => t.playername)).toEqual(["erik"]);
    expect(movement.out.map((t) => t.playername)).toEqual(["dina"]);
  });

  it("is null on a first reckoning, not an empty diff", () => {
    // The backend sends null there, and the difference matters: null means
    // there was nothing to compare, empty means nothing moved.
    expect(fieldMovement(WAITING)).toBeNull();
    expect(fieldMovement({ provisional: { changes: null } })).toBeNull();
    expect(fieldMovement(null)).toBeNull();
  });

  it("distinguishes compared-and-unchanged from never-compared", () => {
    const unchanged = {
      ...WAITING,
      provisional: {
        ...WAITING.provisional,
        changes: { since_week: 12, in: [], out: [] },
      },
    };
    expect(fieldMovement(unchanged)).not.toBeNull();
    expect(hasMovement(unchanged)).toBe(false);
    expect(hasMovement(moved)).toBe(true);
    expect(hasMovement(WAITING)).toBe(false);
  });

  it("copes with malformed lists", () => {
    const broken = {
      provisional: { changes: { since_week: 12, in: "nope", out: null } },
    };
    expect(fieldMovement(broken)).toEqual({ sinceWeek: 12, in: [], out: [] });
  });
});

// ── A week read but not settled ────────────────────────────────────────────
//
// Tuesday reads the finished week and marks who would go through; Wednesday
// makes it so. The gap exists because the cut cannot be undone while the NFL
// is still correcting stats, and the boundary runs a point or two.

const READ_NOT_SETTLED = {
  ...RUNNING,
  week: 16,
  preliminary: {
    week: 16,
    advancing: 4,
    is_final_week: false,
    computed_at: "2026-12-08T08:30:02+00:00",
    rows: [
      { ...weekRow("a1", "anna", 142.6, 1, true), league: "L1",
        would_advance: true },
      { ...weekRow("a2", "bjorn", 120.1, 2, true), league: "L1",
        would_advance: true },
      { ...weekRow("b1", "frida", 118.9, 3, true), league: "L2",
        would_advance: true },
      { ...weekRow("b2", "gustav", 110.4, 4, true), league: "L2",
        would_advance: true },
      { ...weekRow("a3", "carl", 109.2, 5, false), league: "L1",
        would_advance: false },
    ],
  },
};

describe("preliminaryWeek", () => {
  it("reports the week, the rows and where the cut would fall", () => {
    const read = preliminaryWeek(READ_NOT_SETTLED);
    expect(read.week).toBe(16);
    expect(read.advancing).toBe(4);
    expect(read.rows).toHaveLength(5);
    expect(read.isFinalWeek).toBe(false);
  });

  it("carries who would go through and who would not", () => {
    const read = preliminaryWeek(READ_NOT_SETTLED);
    expect(read.rows.filter((r) => r.would_advance)).toHaveLength(4);
    expect(read.rows.filter((r) => !r.would_advance).map((r) => r.playername))
      .toEqual(["carl"]);
  });

  it("marks a final week, which cuts nobody", () => {
    const final = {
      ...READ_NOT_SETTLED,
      preliminary: {
        ...READ_NOT_SETTLED.preliminary,
        advancing: null,
        is_final_week: true,
      },
    };
    const read = preliminaryWeek(final);
    expect(read.advancing).toBeNull();
    expect(read.isFinalWeek).toBe(true);
  });

  it("is null once the week has been settled", () => {
    // The backend clears it on scoring, so the page never shows one week
    // twice — once settled and once not.
    expect(preliminaryWeek(RUNNING)).toBeNull();
    expect(preliminaryWeek(FINISHED)).toBeNull();
  });

  it("is null rather than throwing on a malformed value", () => {
    expect(preliminaryWeek({ preliminary: "nonsense" })).toBeNull();
    expect(preliminaryWeek({ preliminary: { rows: "nope" } })).toBeNull();
    expect(preliminaryWeek(null)).toBeNull();
  });

  it("does not disturb the settled standings", () => {
    // A read week is a view; the standings are built from results only.
    const { weeks } = standingsTable(READ_NOT_SETTLED);
    expect(weeks).toEqual([]);
  });
});
