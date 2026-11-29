import {
  START_WEEKS,
  DEFAULT_START_WEEK,
  LAST_PLAYABLE_WEEK,
  MIN_FINALISTS,
  maxWeeksFrom,
  weekOptionsFrom,
  fieldSize,
  defaultAdvanceCounts,
  resizeAdvanceCounts,
  validateSetup,
  describeLadder,
  ladderRows,
  buildPayload,
} from "./playoffSetup";

// The setup form's rules. They mirror the backend's, which is the authority —
// what these are for is letting the form say what is wrong before anyone
// presses the button, and the ladder is the part that is easy to get wrong.

const VALID = {
  name: "Big Playoff",
  leagues: ["L1", "L2", "L3"],
  mode: "per_league",
  count: 4,
  startWeek: 15,
  numWeeks: 4,
  advanceCounts: [8, 4, 2],
};

describe("the offered weeks", () => {
  it("starts in the middle of the season and defaults to 15", () => {
    expect(START_WEEKS).toEqual([12, 13, 14, 15, 16, 17]);
    expect(DEFAULT_START_WEEK).toBe(15);
    expect(START_WEEKS).toContain(DEFAULT_START_WEEK);
  });

  it("never runs past the last week of the regular season", () => {
    START_WEEKS.forEach((start) => {
      expect(start + maxWeeksFrom(start) - 1).toBe(LAST_PLAYABLE_WEEK);
    });
  });

  it("offers two weeks at the latest start and seven at the earliest", () => {
    expect(maxWeeksFrom(17)).toBe(2);
    expect(maxWeeksFrom(12)).toBe(7);
  });

  it("offers every length from two upwards", () => {
    expect(weekOptionsFrom(15)).toEqual([2, 3, 4]);
    expect(weekOptionsFrom(17)).toEqual([2]);
  });

  it("has nothing to offer for a nonsense week", () => {
    expect(weekOptionsFrom(undefined)).toEqual([]);
    expect(maxWeeksFrom("soon")).toBe(0);
  });
});

describe("fieldSize", () => {
  it("multiplies by the leagues when each sends its best", () => {
    expect(fieldSize("per_league", 4, 3)).toBe(12);
  });

  it("is the count itself when the leagues are pooled", () => {
    // Not 30. This is the distinction the two modes exist for.
    expect(fieldSize("overall", 10, 3)).toBe(10);
  });

  it("is zero rather than NaN with nothing chosen", () => {
    expect(fieldSize("per_league", "", 0)).toBe(0);
    expect(fieldSize("overall", undefined, 3)).toBe(0);
  });
});

describe("defaultAdvanceCounts", () => {
  it("halves the field each week", () => {
    expect(defaultAdvanceCounts(16, 4)).toEqual([8, 4, 2]);
  });

  it.each([
    [12, 4],
    [12, 2],
    [8, 3],
    [16, 5],
    [6, 3],
    [4, 2],
    [24, 4],
    [10, 4],
    [12, 7],
  ])("suggests a descending ladder for %i over %i weeks", (size, weeks) => {
    const counts = defaultAdvanceCounts(size, weeks);
    expect(counts).toHaveLength(weeks - 1);
    expect(counts[counts.length - 1]).toBeGreaterThanOrEqual(MIN_FINALISTS);
    counts.forEach((keep, i) => {
      if (i > 0) expect(keep).toBeLessThan(counts[i - 1]);
    });
  });

  it("never suggests a flat step, even when halving bottoms out", () => {
    // 6 over 4 weeks halves to 3, 2, 2 — and that last repeat is a week where
    // nothing happens, which the backend refuses.
    const counts = defaultAdvanceCounts(6, 4);
    expect(new Set(counts).size).toBe(counts.length);
  });

  it("produces something the validator accepts", () => {
    [
      [12, 4],
      [8, 3],
      [16, 5],
      [6, 3],
    ].forEach(([size, weeks]) => {
      const advanceCounts = defaultAdvanceCounts(size, weeks);
      expect(
        validateSetup({
          ...VALID,
          count: size,
          mode: "overall",
          numWeeks: weeks,
          startWeek: 12,
          advanceCounts,
        })
      ).toBeNull();
    });
  });
});

describe("resizeAdvanceCounts", () => {
  it("keeps what the organiser already set when a week is added", () => {
    // Going from four weeks to five must not throw away 8/4/2.
    expect(resizeAdvanceCounts([8, 4, 2], 12, 5).slice(0, 3)).toEqual([8, 4, 2]);
  });

  it("trims from the end when a week is removed", () => {
    expect(resizeAdvanceCounts([8, 4, 2], 12, 3)).toEqual([8, 4]);
  });

  it("fills in from the suggestion when there is nothing to keep", () => {
    expect(resizeAdvanceCounts([], 16, 4)).toEqual([8, 4, 2]);
  });

  it("is empty for a playoff with no weeks", () => {
    expect(resizeAdvanceCounts([8, 4], 12, 1)).toEqual([]);
  });
});

describe("validateSetup", () => {
  it("passes a good setup", () => {
    expect(validateSetup(VALID)).toBeNull();
  });

  it("wants a name", () => {
    expect(validateSetup({ ...VALID, name: "   " })).toMatch(/name/i);
  });

  it("wants at least one league", () => {
    expect(validateSetup({ ...VALID, leagues: [] })).toMatch(/league/i);
  });

  it("catches the same league twice", () => {
    expect(validateSetup({ ...VALID, leagues: ["L1", "L1"] })).toMatch(/twice/i);
  });

  it("ignores blanks in the league list", () => {
    // The form holds a row per league and an unchosen one is "".
    expect(
      validateSetup({ ...VALID, leagues: ["L1", "", "L2", "", "L3"] })
    ).toBeNull();
    // And they really are ignored rather than counted: three leagues plus two
    // blanks is a field of 12, not of 20.
    expect(describeLadder({ ...VALID, leagues: ["L1", "", "L2", "", "L3"] })).toBe(
      "12 qualify → 8 → 4 → 2 → winner"
    );
  });

  it("refuses a start week outside the window", () => {
    expect(validateSetup({ ...VALID, startWeek: 11 })).toMatch(/weeks 12 and 17/);
    expect(validateSetup({ ...VALID, startWeek: 18 })).toMatch(/weeks 12 and 17/);
  });

  it("refuses a playoff that would run into the postseason", () => {
    const error = validateSetup({
      ...VALID,
      startWeek: 17,
      numWeeks: 3,
      advanceCounts: [8, 4],
    });
    expect(error).toMatch(/week 18 is the last one played/);
  });

  it("allows one that ends exactly on week 18", () => {
    expect(
      validateSetup({ ...VALID, startWeek: 17, numWeeks: 2, advanceCounts: [4] })
    ).toBeNull();
  });

  it("wants one cut per week bar the last", () => {
    expect(validateSetup({ ...VALID, advanceCounts: [8, 4] })).toMatch(/3 cuts/);
  });

  it("refuses a week that knocks nobody out", () => {
    expect(validateSetup({ ...VALID, advanceCounts: [12, 4, 2] })).toMatch(
      /knocks nobody out of the field/
    );
    expect(validateSetup({ ...VALID, advanceCounts: [8, 8, 2] })).toMatch(
      /knocks nobody out of week 1/
    );
  });

  it("refuses a final of one", () => {
    expect(validateSetup({ ...VALID, advanceCounts: [8, 4, 1] })).toMatch(
      /final of one is not a final/
    );
  });

  it("names the week whose cut is blank", () => {
    // Clearing an input leaves "", and the message has to say which one.
    expect(validateSetup({ ...VALID, advanceCounts: [8, "", 2] })).toMatch(
      /Week 2/
    );
  });

  it("refuses a field too small to be a competition", () => {
    expect(
      validateSetup({
        ...VALID,
        mode: "overall",
        count: 1,
        numWeeks: 2,
        advanceCounts: [1],
      })
    ).toMatch(/at least 2/);
  });
});

describe("describeLadder", () => {
  it("reads as the ladder it is", () => {
    expect(describeLadder(VALID)).toBe("12 qualify → 8 → 4 → 2 → winner");
  });

  it("is empty before a field can be worked out", () => {
    expect(describeLadder({ ...VALID, leagues: [] })).toBe("");
  });

  it("leaves out a cut that has been cleared", () => {
    expect(describeLadder({ ...VALID, advanceCounts: [8, "", 2] })).toBe(
      "12 qualify → 8 → 2 → winner"
    );
  });
});

describe("ladderRows", () => {
  it("maps each playoff week onto its NFL week", () => {
    const rows = ladderRows(VALID);
    expect(rows.map((r) => r.nflWeek)).toEqual([15, 16, 17, 18]);
    expect(rows.map((r) => r.playoffWeek)).toEqual([1, 2, 3, 4]);
  });

  it("says how many play each week and how many go through", () => {
    expect(ladderRows(VALID).map((r) => [r.playing, r.advancing])).toEqual([
      [12, 8],
      [8, 4],
      [4, 2],
      [2, null],
    ]);
  });

  it("marks the final, which advances nobody", () => {
    const rows = ladderRows(VALID);
    expect(rows[rows.length - 1].isFinal).toBe(true);
    expect(rows[rows.length - 1].advancing).toBeNull();
    expect(rows.filter((r) => r.isFinal)).toHaveLength(1);
  });
});

describe("buildPayload", () => {
  it("sends what the backend asks for", () => {
    expect(
      buildPayload({
        ...VALID,
        name: "  Big Playoff  ",
        leagueNames: { L1: "Alpha", L2: "Beta" },
      })
    ).toEqual({
      name: "Big Playoff",
      type: "playoff",
      leagues: [
        { league_id: "L1", name: "Alpha" },
        { league_id: "L2", name: "Beta" },
        { league_id: "L3", name: "League L3" },
      ],
      qualify: { mode: "per_league", count: 4 },
      start_week: 15,
      num_weeks: 4,
      advance_counts: [8, 4, 2],
    });
  });

  it("sends numbers, not the strings the inputs hold", () => {
    const payload = buildPayload({
      ...VALID,
      count: "4",
      startWeek: "15",
      numWeeks: "4",
      advanceCounts: ["8", "4", "2"],
    });
    expect(payload.qualify.count).toBe(4);
    expect(payload.start_week).toBe(15);
    expect(payload.advance_counts).toEqual([8, 4, 2]);
  });

  it("drops league rows nobody chose", () => {
    const payload = buildPayload({ ...VALID, leagues: ["L1", "", "L2"] });
    expect(payload.leagues.map((l) => l.league_id)).toEqual(["L1", "L2"]);
  });
});
