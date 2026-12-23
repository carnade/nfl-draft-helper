import {
  playoffRound,
  inBracket,
  placementName,
  bracketStatus,
  gamedaySections,
  roundLabel,
  placementTag,
  stillPlayingFor,
} from "./playoffBracket";

// The real brackets, read from Sleeper on 2026-12-19.
//
// Swedish Dynasty Super League: twelve teams, six in the playoffs, and all
// twelve bracketed — six in the championship and six in the consolation. The
// playoffs start in week 15, so week 15 is round 1.
//
// carnade is roster 7 and is named in round 2 of the championship, which is a
// first-round bye. Rosters 1 and 7 hold the championship byes; 4 and 11 the
// consolation ones. That is the whole of the four unpaired rosters the matchups
// endpoint showed that week — nobody was eliminated.

const WINNERS = [
  { m: 1, r: 1, l: null, w: null, t1: 3, t2: 10 },
  { m: 2, r: 1, l: null, w: null, t1: 9, t2: 12 },
  { m: 3, r: 2, l: null, w: null, t1: 7, t2: null, t2_from: { w: 1 } },
  { m: 4, r: 2, l: null, w: null, t1: 1, t2: null, t2_from: { w: 2 } },
  { p: 5, m: 5, r: 2, l: null, w: null, t1: null, t2: null, t1_from: { l: 1 }, t2_from: { l: 2 } },
  { p: 1, m: 6, r: 3, l: null, w: null, t1: null, t2: null, t1_from: { w: 3 }, t2_from: { w: 4 } },
  { p: 3, m: 7, r: 3, l: null, w: null, t1: null, t2: null, t1_from: { l: 3 }, t2_from: { l: 4 } },
];

const LOSERS = [
  { m: 1, r: 1, l: null, w: null, t1: 2, t2: 5 },
  { m: 2, r: 1, l: null, w: null, t1: 8, t2: 6 },
  { m: 3, r: 2, l: null, w: null, t1: 4, t2: null, t2_from: { w: 1 } },
  { m: 4, r: 2, l: null, w: null, t1: 11, t2: null, t2_from: { w: 2 } },
  { p: 5, m: 5, r: 2, l: null, w: null, t1: null, t2: null, t1_from: { l: 1 }, t2_from: { l: 2 } },
  { p: 1, m: 6, r: 3, l: null, w: null, t1: null, t2: null, t1_from: { w: 3 }, t2_from: { w: 4 } },
  { p: 3, m: 7, r: 3, l: null, w: null, t1: null, t2: null, t1_from: { l: 3 }, t2_from: { l: 4 } },
];

const at = (rosterId, week = 15) =>
  bracketStatus({
    winners: WINNERS,
    losers: LOSERS,
    rosterId,
    week,
    playoffWeekStart: 15,
  });

describe("playoffRound", () => {
  it("counts from the week the playoffs start", () => {
    expect(playoffRound(15, 15)).toBe(1);
    expect(playoffRound(16, 15)).toBe(2);
    expect(playoffRound(17, 15)).toBe(3);
  });

  it("is null before the playoffs and where there are none", () => {
    expect(playoffRound(14, 15)).toBeNull();
    // playoff_week_start is 0 in a league with no playoffs — BB72 is one.
    expect(playoffRound(15, 0)).toBeNull();
    expect(playoffRound(15, null)).toBeNull();
    expect(playoffRound(null, 15)).toBeNull();
  });
});

describe("the real week-15 brackets", () => {
  it("knows a first-round bye in the championship", () => {
    // The case that started this: it looked identical to being out of it.
    const status = at(7);
    expect(status.bracket).toBe("championship");
    expect(status.state).toBe("bye");
    expect(status.round).toBe(1);
    expect(status.finalRound).toBe(false);
  });

  it("knows a bye in the consolation bracket from one in the championship", () => {
    // Rosters 4 and 11 are also sitting the round out, and it means the
    // opposite thing.
    [4, 11].forEach((rosterId) => {
      const status = at(rosterId);
      expect(status.bracket).toBe("consolation");
      expect(status.state).toBe("bye");
    });
  });

  it("accounts for every unpaired roster the matchups endpoint showed", () => {
    // 1, 4, 7 and 11 had no matchup_id in week 15. All four are byes, two per
    // bracket, and none of them is eliminated.
    const unpaired = [1, 4, 7, 11].map((id) => at(id));
    expect(unpaired.map((s) => s.state)).toEqual(["bye", "bye", "bye", "bye"]);
    expect(unpaired.filter((s) => s.bracket === "championship")).toHaveLength(2);
    expect(unpaired.filter((s) => s.bracket === "consolation")).toHaveLength(2);
  });

  it("knows who is playing, and against whom", () => {
    const status = at(3);
    expect(status.state).toBe("playing");
    expect(status.bracket).toBe("championship");
    expect(status.opponentRosterId).toBe(10);
    expect(status.awaitingOpponent).toBe(false);
  });

  it("says a team is waiting on an opponent not yet decided", () => {
    // Week 16: carnade plays the winner of match 1, who is not known yet.
    const status = at(7, 16);
    expect(status.state).toBe("playing");
    expect(status.round).toBe(2);
    expect(status.opponentRosterId).toBeNull();
    expect(status.awaitingOpponent).toBe(true);
  });

  it("names what a placement match is for", () => {
    // Week 17 is round 3: the final and the third-place game. Nobody is seeded
    // into them yet, so no roster matches — and the honest answer is that it is
    // not decided, not that the team is knocked out.
    expect(at(7, 17).state).toBe("pending");
    expect(at(7, 17).finalRound).toBe(true);
    expect(placementName(1)).toBe("final");
    expect(placementName(3)).toBe("3rd place");
    expect(placementName(5)).toBe("5th place");
    expect(placementName(0)).toBeNull();
    expect(placementName(null)).toBeNull();
  });

});

describe("Skarin BB60-1, where the same manager is playing", () => {
  // Six of twelve make the playoffs here too, but carnade is roster 4 and is
  // named in round 1 — playing, not on a bye. The page has to tell the two
  // leagues apart on the same screen.
  const SK_WINNERS = [
    { m: 1, r: 1, t1: 5, t2: 1, t2_original: 9 },
    { m: 2, r: 1, t1: 4, t2: 12, t1_original: 6 },
    { m: 3, r: 2, t1: 9, t2: null, t2_from: { w: 1 }, t1_original: 1 },
    { m: 4, r: 2, t1: 6, t2: null, t2_from: { w: 2 }, t1_original: 4 },
  ];
  const SK_LOSERS = [
    { m: 1, r: 1, t1: 2, t2: 7 },
    { m: 2, r: 1, t1: 3, t2: 8 },
    { m: 3, r: 2, t1: 11, t2: null, t2_from: { w: 1 } },
    { m: 4, r: 2, t1: 10, t2: null, t2_from: { w: 2 } },
  ];

  const sk = (rosterId, week = 15) =>
    bracketStatus({
      winners: SK_WINNERS,
      losers: SK_LOSERS,
      rosterId,
      week,
      playoffWeekStart: 15,
    });

  it("has carnade playing round 1 of the championship", () => {
    const status = sk(4);
    expect(status.bracket).toBe("championship");
    expect(status.state).toBe("playing");
    expect(status.opponentRosterId).toBe(12);
  });

  it("puts the byes where this league's bracket puts them", () => {
    expect(sk(9).state).toBe("bye");
    expect(sk(6).state).toBe("bye");
    expect(sk(9).bracket).toBe("championship");
    expect(sk(10).bracket).toBe("consolation");
  });
});

describe("when there is nothing to say", () => {
  it("is null for a league with no playoffs", () => {
    // Sleeper answers `null` rather than [] for these — BB72 and the Giljotin
    // leagues all have playoff_week_start 0.
    expect(
      bracketStatus({ winners: null, losers: null, rosterId: 7, week: 15, playoffWeekStart: 0 })
    ).toBeNull();
  });

  it("is null before the playoffs begin", () => {
    expect(at(7, 14)).toBeNull();
  });

  it("is null for a roster in neither bracket", () => {
    // A ten-team bracket in a twelve-team league leaves two teams out of both.
    expect(at(99)).toBeNull();
  });

  it("is null without a roster", () => {
    expect(at(null)).toBeNull();
    expect(at(undefined)).toBeNull();
  });
});

describe("inBracket", () => {
  it("finds a roster on either side of a match", () => {
    expect(inBracket(WINNERS, 3)).toBe(true);
    expect(inBracket(WINNERS, 10)).toBe(true);
    expect(inBracket(WINNERS, 2)).toBe(false);
  });

  it("copes with nothing", () => {
    expect(inBracket(null, 3)).toBe(false);
    expect(inBracket([], 3)).toBe(false);
  });
});

describe("gamedaySections", () => {
  // Four headings during the playoffs rather than a filter: nothing is hidden,
  // and the leagues with something at stake are where the eye already is.
  const league = (leagueName, leagueType, bracket, state = "playing", round = 1,
                  placement = null) => ({
    leagueName,
    leagueType,
    playoff: bracket ? { bracket, state, round, placement } : null,
  });

  // The heading is read as one line; these are its two coloured halves.
  const heading = (section) =>
    [section.title, section.detail].filter(Boolean).join(" · ");

  it("orders championship before consolation, dynasty before redraft", () => {
    const sections = gamedaySections([
      league("Fantasy Fools", "Redraft", "consolation"),
      league("Swedish Dynasty", "Dynasty", "championship"),
      league("Trötta Farsor", "Dynasty", "consolation"),
      league("Money Mills", "Redraft", "championship"),
    ]);
    expect(sections.map(heading)).toEqual([
      "Dynasty · Playoffs · round 1",
      "Redraft · Playoffs · round 1",
      "Dynasty · Out of the playoffs",
      "Redraft · Out of the playoffs",
    ]);
    // Split in two so the second half can be coloured on its own.
    expect(sections[0].title).toBe("Dynasty");
    expect(sections[0].detail).toBe("Playoffs · round 1");
    expect(sections[0].group).toBe("in");
    // No round against a team that is out: the number says nothing it wants.
    expect(sections[2].detail).toBe("Out of the playoffs");
  });

  it("puts what is still being played above what is not", () => {
    // Within a section: playing, then a bye, then a round the bracket has not
    // resolved. A card with less to decide does not want the top of the list.
    const sections = gamedaySections([
      league("Pending", "Dynasty", "championship", "pending"),
      league("Bye", "Dynasty", "championship", "bye"),
      league("Playing", "Dynasty", "championship", "playing"),
    ]);
    expect(sections[0].items.map((l) => l.leagueName)).toEqual([
      "Playing",
      "Bye",
      "Pending",
    ]);
  });

  it("puts a knocked-out team under the other heading entirely", () => {
    const sections = gamedaySections([
      league("Out", "Dynasty", "championship", "out"),
      league("Playing", "Dynasty", "championship", "playing"),
    ]);
    expect(sections.map((x) => [x.detail, x.items.map((l) => l.leagueName)])).toEqual([
      ["Playoffs · round 1", ["Playing"]],
      ["Out of the playoffs", ["Out"]],
    ]);
  });

  it("leaves a league with no bracket under its plain heading, last", () => {
    // Neither in a championship nor out of one. Inventing a bracket for it
    // would be a worse answer than leaving it where it has always been.
    const sections = gamedaySections([
      league("No playoffs here", "Redraft", null),
      league("In it", "Dynasty", "championship"),
    ]);
    expect(sections.map(heading)).toEqual(["Dynasty · Playoffs · round 1", "Redraft"]);
    expect(sections[1].detail).toBeNull();
    expect(sections[1].group).toBeNull();
  });

  it("is the two it has always been outside the playoffs", () => {
    const sections = gamedaySections([
      league("A", "Dynasty", null),
      league("B", "Redraft", null),
    ]);
    expect(sections.map((s) => s.title)).toEqual(["Dynasty", "Redraft"]);
  });

  it("draws no empty headings", () => {
    const sections = gamedaySections([league("Only one", "Dynasty", "championship")]);
    expect(sections).toHaveLength(1);
    expect(sections[0].items).toHaveLength(1);
  });

  it("gives every section a key of its own", () => {
    const sections = gamedaySections([
      league("A", "Dynasty", "championship"),
      league("B", "Dynasty", "consolation"),
      league("C", "Dynasty", null),
    ]);
    expect(new Set(sections.map((s) => s.key)).size).toBe(sections.length);
  });

  it("is empty for nothing", () => {
    expect(gamedaySections()).toEqual([]);
    expect(gamedaySections([])).toEqual([]);
  });
});


describe("the round in the heading", () => {
  const league = (leagueType, bracket, round) => ({
    leagueType,
    playoff: { bracket, state: "playing", round, placement: null },
  });

  it("names the one round the whole section is in", () => {
    const [section] = gamedaySections([
      league("Dynasty", "championship", 1),
      league("Dynasty", "championship", 1),
    ]);
    expect(section.detail).toBe("Playoffs · round 1");
  });

  it("says the span when a league is further along than the rest", () => {
    // A league whose playoffs started a week earlier is in round 2 while the
    // others are in round 1. Picking one of them would be wrong about the other.
    const [section] = gamedaySections([
      league("Dynasty", "championship", 1),
      league("Dynasty", "championship", 2),
    ]);
    expect(section.detail).toBe("Playoffs · rounds 1–2");
  });

  it("leaves the round out when there is none to give", () => {
    const [section] = gamedaySections([
      { leagueType: "Dynasty", playoff: { bracket: "championship", state: "pending" } },
    ]);
    expect(section.detail).toBe("Playoffs");
  });
});

describe("roundLabel", () => {
  const r = (round, finalRound = false) => ({ round, finalRound });

  it("is singular for one round and a span for several", () => {
    expect(roundLabel([r(1)])).toBe("round 1");
    expect(roundLabel([r(2), r(2), r(2)])).toBe("round 2");
    expect(roundLabel([r(1), r(2)])).toBe("rounds 1–2");
    expect(roundLabel([r(3), r(1), r(2)])).toBe("rounds 1–3");
  });

  it("names the last round rather than numbering it", () => {
    // Every league here runs weeks 15 to 17, so this is what week 17 says.
    expect(roundLabel([r(3, true), r(3, true)])).toBe("finals");
  });

  it("only says finals when they are all in theirs", () => {
    // A league with four playoff weeks is in its semi-final in the same week
    // another plays its final. "Finals" would be a claim about the wrong ones.
    expect(roundLabel([r(3, true), r(3, false)])).toBe("round 3");
  });

  it("is null when nothing usable came in", () => {
    expect(roundLabel([])).toBeNull();
    expect(roundLabel([undefined, null])).toBeNull();
    expect(roundLabel()).toBeNull();
  });
});

describe("placementTag", () => {
  it("is the one thing a heading cannot say", () => {
    // In the last round one league plays its final while another plays for
    // third, and both sit under the same heading.
    expect(placementTag({ placementName: "final" })).toBe("final");
    expect(placementTag({ placementName: "3rd place" })).toBe("3rd place");
  });

  it("is null for an ordinary round", () => {
    expect(placementTag({ placementName: null })).toBeNull();
    expect(placementTag(null)).toBeNull();
    expect(placementTag(undefined)).toBeNull();
  });
});

describe("an undecided bracket is not an elimination", () => {
  // Found by running week 17 against the bracket as it stands today: round 2 has
  // not been played, so nobody is seeded into round 3 and every team read
  // "knocked out". A team is out when Sleeper says it lost — `l` on a decided
  // match — and undecided when the bracket has simply not advanced.
  const PLAYED = [
    { m: 1, r: 1, t1: 3, t2: 10, w: 3, l: 10 },
    { m: 2, r: 1, t1: 9, t2: 12, w: 9, l: 12 },
    { m: 3, r: 2, t1: 7, t2: 3 },
    { m: 4, r: 2, t1: 1, t2: 9 },
  ];

  const after = (rosterId, week) =>
    bracketStatus({ winners: PLAYED, losers: [], rosterId, week, playoffWeekStart: 15 });

  it("calls a team that lost a decided match out", () => {
    expect(after(10, 16).state).toBe("out");
  });

  it("calls a round nobody has been seeded into undecided", () => {
    // Roster 3 won round 1 and plays round 2; round 3 has no names yet.
    expect(after(3, 16).state).toBe("playing");
    expect(after(3, 17).state).toBe("pending");
  });

  it("keeps an undecided card with the teams still in it", () => {
    // And a knocked-out one with the teams that are not: the bracket lagging is
    // not a result, and the two belong under different headings.
    const sections = gamedaySections([
      { leagueType: "Dynasty", playoff: { bracket: "championship", state: "out", round: 2 } },
      { leagueType: "Dynasty", playoff: { bracket: "championship", state: "pending", round: 2 } },
      { leagueType: "Dynasty", playoff: { bracket: "championship", state: "bye", round: 2 } },
    ]);
    expect(sections[0].items.map((i) => i.playoff.state)).toEqual(["bye", "pending"]);
    expect(sections[1].items.map((i) => i.playoff.state)).toEqual(["out"]);
  });
});

describe("stillPlayingFor", () => {
  // Grouping by what is at stake, not by which bracket Sleeper filed a team
  // under. In a six-team bracket a round-one loser stays in the *winners*
  // bracket playing off for fifth, which decides nothing — Trötta Farsor's own
  // bracket on 23 December: {"m":2,"r":1,"l":9,"w":6} then
  // {"p":5,"m":5,"r":2,"t1":3,"t2":9}.
  const at = (over) => ({
    bracket: "championship", state: "playing", round: 2, placement: null, ...over,
  });

  it("is the road to the final", () => {
    expect(stillPlayingFor(at({ round: 1 }))).toBe(true);
    expect(stillPlayingFor(at({ round: 2 }))).toBe(true);
  });

  it("is the final and the third-place game", () => {
    expect(stillPlayingFor(at({ round: 3, placement: 1 }))).toBe(true);
    expect(stillPlayingFor(at({ round: 3, placement: 3 }))).toBe(true);
  });

  it("is not the fifth-place game, bracket or no bracket", () => {
    // The case that prompted this: in the winners bracket and worth nothing.
    expect(stillPlayingFor(at({ placement: 5 }))).toBe(false);
    expect(stillPlayingFor(at({ placement: 7 }))).toBe(false);
  });

  it("is not the consolation bracket at all", () => {
    expect(stillPlayingFor(at({ bracket: "consolation" }))).toBe(false);
    // Not even its own final.
    expect(stillPlayingFor(at({ bracket: "consolation", placement: 1 }))).toBe(false);
  });

  it("is not a team that has been knocked out", () => {
    expect(stillPlayingFor(at({ state: "out" }))).toBe(false);
  });

  it("counts a bye, which is a place in the next round already earned", () => {
    expect(stillPlayingFor(at({ state: "bye" }))).toBe(true);
  });

  it("gives an unresolved bracket the benefit of the doubt", () => {
    // The same event that records a loss writes the winner into the next round,
    // so "pending" is the bracket lagging rather than a result. Burying a team
    // that has in fact won is the worse mistake.
    expect(stillPlayingFor(at({ state: "pending" }))).toBe(true);
  });

  it("is false for no bracket at all", () => {
    expect(stillPlayingFor(null)).toBe(false);
    expect(stillPlayingFor(undefined)).toBe(false);
  });
});

describe("a fifth-place game is grouped with the teams that are out", () => {
  it("sits under the same heading as the consolation bracket", () => {
    const sections = gamedaySections([
      { leagueName: "Semi", leagueType: "Dynasty",
        playoff: { bracket: "championship", state: "playing", round: 2, placement: null } },
      { leagueName: "Fifth", leagueType: "Dynasty",
        playoff: { bracket: "championship", state: "playing", round: 2, placement: 5 } },
      { leagueName: "Consol", leagueType: "Dynasty",
        playoff: { bracket: "consolation", state: "playing", round: 2, placement: null } },
    ]);

    expect(sections).toHaveLength(2);
    expect(sections[0].detail).toBe("Playoffs · round 2");
    expect(sections[0].items.map((i) => i.leagueName)).toEqual(["Semi"]);
    expect(sections[1].detail).toBe("Out of the playoffs");
    expect(sections[1].items.map((i) => i.leagueName)).toEqual(["Fifth", "Consol"]);
  });

  it("keeps the final and the third-place game together at the top", () => {
    const sections = gamedaySections([
      { leagueName: "Third", leagueType: "Dynasty",
        playoff: { bracket: "championship", state: "playing", round: 3, placement: 3,
                   finalRound: true } },
      { leagueName: "Final", leagueType: "Dynasty",
        playoff: { bracket: "championship", state: "playing", round: 3, placement: 1,
                   finalRound: true } },
    ]);
    expect(sections).toHaveLength(1);
    expect(sections[0].detail).toBe("Playoffs · finals");
    expect(sections[0].items).toHaveLength(2);
  });
});
