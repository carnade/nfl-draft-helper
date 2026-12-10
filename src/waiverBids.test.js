import {
  claimsByAddedPlayer,
  leagueBidsMoney,
  bidOutcome,
  describeBidOutcome,
  waiverLegsToFetch,
} from "./waiverBids";

// The Leagues page showed your own bid and nothing about whether it was close.
// These are the rules for the comparison: a direction and an amount, never a
// name — who outbid you matters less than by how much.
//
// The shape is Sleeper's real one, taken from the Swedish Dynasty league's
// week 13, where one player drew four claims at $55, $35, $21 and $12.

function claim(id, bid, status, player = "13670", creator = "me") {
  return {
    transaction_id: id,
    type: "waiver",
    status,
    creator,
    adds: { [player]: 1 },
    settings: { waiver_bid: bid },
  };
}

describe("claimsByAddedPlayer", () => {
  it("groups every claim for a player together", () => {
    const txns = [claim("a", 55, "complete"), claim("b", 35, "failed"),
                  claim("c", 10, "failed", "999")];
    const byPlayer = claimsByAddedPlayer(txns);
    expect(byPlayer["13670"].map((t) => t.transaction_id)).toEqual(["a", "b"]);
    expect(byPlayer["999"]).toHaveLength(1);
  });

  it("ignores anything that is not a waiver", () => {
    const free = { ...claim("x", null, "complete"), type: "free_agent" };
    expect(claimsByAddedPlayer([free])).toEqual({});
  });

  it("indexes a claim under every player it adds", () => {
    const two = { ...claim("a", 20, "complete"), adds: { "1": 1, "2": 1 } };
    const byPlayer = claimsByAddedPlayer([two]);
    expect(Object.keys(byPlayer).sort()).toEqual(["1", "2"]);
  });

  it("is empty for nothing", () => {
    expect(claimsByAddedPlayer(null)).toEqual({});
  });
});

describe("leagueBidsMoney", () => {
  it("is true when anyone bid anything", () => {
    expect(leagueBidsMoney([claim("a", 0, "failed"), claim("b", 41, "complete")]))
      .toBe(true);
  });

  it("is false in a priority league where every bid is zero", () => {
    // Fantasy Fools reports every bid as 0. "It went for $0" would be noise
    // dressed up as information.
    expect(leagueBidsMoney([claim("a", 0, "complete"), claim("b", 0, "failed")]))
      .toBe(false);
  });

  it("is false for nothing at all", () => {
    expect(leagueBidsMoney([])).toBe(false);
    expect(leagueBidsMoney(null)).toBe(false);
  });
});

describe("bidOutcome", () => {
  const winner = claim("w", 55, "complete", "13670", "broderh");
  const second = claim("s", 35, "failed", "13670", "timbervalley");
  const mineLost = claim("m", 21, "failed", "13670", "me");
  const field = [winner, second, mineLost, claim("l", 12, "failed", "13670", "nicklase")];

  it("points up from a loss, at the winning bid", () => {
    // The real case: your $21 lost to $55.
    expect(bidOutcome(mineLost, field)).toEqual({ direction: "up", amount: 55 });
  });

  it("points down from a win, at the best rival bid", () => {
    // How much you overpaid by, which is the interesting half of winning.
    const mineWon = claim("m", 88, "complete", "13670", "me");
    expect(bidOutcome(mineWon, [mineWon, second, winner]))
      .toEqual({ direction: "down", amount: 55 });
  });

  it("counts a rival's failed bid as the one to beat", () => {
    // A losing bid is exactly what says how close the auction was.
    const mineWon = claim("m", 40, "complete");
    expect(bidOutcome(mineWon, [mineWon, claim("r", 39, "failed", "13670", "them")]))
      .toEqual({ direction: "down", amount: 39 });
  });

  it("calls a tie level rather than a direction", () => {
    // Equal bids are settled on waiver priority, so no arrow would be honest.
    const mineWon = claim("m", 30, "complete");
    expect(bidOutcome(mineWon, [mineWon, claim("r", 30, "failed", "13670", "them")]))
      .toEqual({ direction: "level", amount: 30 });

    const lostOnTie = claim("m", 30, "failed");
    expect(bidOutcome(lostOnTie, [lostOnTie, claim("r", 30, "complete", "13670", "them")]))
      .toEqual({ direction: "level", amount: 30 });
  });

  it("says nothing about an uncontested win", () => {
    const only = claim("m", 5, "complete");
    expect(bidOutcome(only, [only])).toBeNull();
  });

  it("says nothing when a loss had no winner", () => {
    // A claim can fail for reasons that are not a bid — a full roster, no
    // budget left — and then no completed claim exists to compare with.
    expect(bidOutcome(mineLost, [mineLost, claim("r", 50, "failed", "13670", "them")])).toBeNull();
  });

  it("says nothing about a claim still waiting", () => {
    const pending = claim("m", 21, "pending");
    expect(bidOutcome(pending, [pending, winner])).toBeNull();
    const proposed = claim("m", 21, "proposed");
    expect(bidOutcome(proposed, [proposed, winner])).toBeNull();
  });

  it("says nothing when there is no bid to compare", () => {
    const noBid = { ...claim("m", null, "failed"), settings: {} };
    expect(bidOutcome(noBid, [noBid, winner])).toBeNull();
  });

  it("ignores my own other claims on the same player", () => {
    const first = claim("m1", 21, "failed", "13670", "me");
    const alsoMine = claim("m2", 19, "failed", "13670", "me");
    expect(bidOutcome(first, [first])).toBeNull();
    expect(bidOutcome(first, [first, alsoMine])).toBeNull();
    // A real rival is still found past them.
    expect(bidOutcome(first, [first, alsoMine, winner]))
      .toEqual({ direction: "up", amount: 55 });
  });

  it("copes with a rival carrying no bid at all", () => {
    const mineWon = claim("m", 10, "complete");
    const odd = { ...claim("r", null, "failed", "13670", "them"), settings: {} };
    expect(bidOutcome(mineWon, [mineWon, odd])).toBeNull();
  });
});

describe("describeBidOutcome", () => {
  it("gives an up arrow and says what it means", () => {
    const d = describeBidOutcome({ direction: "up", amount: 55 }, 21);
    expect(d.arrow).toBe("↑");
    expect(d.amount).toBe(55);
    expect(d.title).toBe("Won for $55, above your $21");
  });

  it("gives a down arrow for a win", () => {
    const d = describeBidOutcome({ direction: "down", amount: 35 }, 55);
    expect(d.arrow).toBe("↓");
    expect(d.title).toBe("Next best bid was $35, below your $55");
  });

  it("explains a tie as priority rather than money", () => {
    const d = describeBidOutcome({ direction: "level", amount: 30 }, 30);
    expect(d.arrow).toBe("=");
    expect(d.title).toMatch(/waiver priority, not money/);
  });

  it("is null for nothing to describe", () => {
    expect(describeBidOutcome(null, 21)).toBeNull();
  });
});


describe("claims that were not decided on money", () => {
  // From Fantasy Fools week 13. Two claims of carnade's on the same player:
  // the $0 won and the $1 then failed, because the first had already taken
  // him. Nothing about that was a bidding contest, and an arrow would have
  // pointed the wrong way — "it went for $0" against a $1 bid.
  const myWinAtZero = claim("w", 0, "complete", "13200", "carnade");
  const myLossAtOne = claim("l", 1, "failed", "13200", "carnade");

  it("says nothing about either of two claims of my own", () => {
    const field = [myWinAtZero, myLossAtOne];
    expect(bidOutcome(myLossAtOne, field)).toBeNull();
    expect(bidOutcome(myWinAtZero, field)).toBeNull();
  });

  it("says nothing when a win was beaten on money and still won", () => {
    // Someone bid more and lost anyway — processing order, roster space, an
    // empty budget. Not a money decision, so there is no honest direction.
    const mineWon = claim("m", 10, "complete", "p", "me");
    const richerLoser = claim("r", 40, "failed", "p", "them");
    expect(bidOutcome(mineWon, [mineWon, richerLoser])).toBeNull();
  });

  it("says nothing when a loss was to a smaller bid", () => {
    const mineLost = claim("m", 20, "failed", "p", "me");
    const cheaperWinner = claim("r", 5, "complete", "p", "them");
    expect(bidOutcome(mineLost, [mineLost, cheaperWinner])).toBeNull();
  });

  it("still reports the ordinary cases", () => {
    // The third of carnade's rows: $41 won, and nobody else bid anything.
    const mineWon = claim("m", 41, "complete", "11648", "carnade");
    const rivals = [claim("a", 0, "failed", "11648", "x"),
                    claim("b", 0, "failed", "11648", "y")];
    expect(bidOutcome(mineWon, [mineWon, ...rivals]))
      .toEqual({ direction: "down", amount: 0 });
  });
});

describe("waiverLegsToFetch", () => {
  const atLeg = (leg) => ({ ...claim("x", 5, "failed"), leg });

  it("asks for the legs my own claims are filed under", () => {
    // The bug, exactly. On Thursday of week 14 every claim on screen was
    // entered on the Tuesday and Sleeper had filed it under leg 13, so asking
    // for leg 14 returned an empty list for all 41 leagues — and an empty
    // league looks uncontested rather than unfetched.
    expect(waiverLegsToFetch([atLeg(13)], 14)).toEqual([13]);
  });

  it("covers both when a waiver period straddles two legs", () => {
    // A pending claim entered after the week turned over, beside the processed
    // ones from before it.
    expect(waiverLegsToFetch([atLeg(13), atLeg(14), atLeg(13)], 14).sort())
      .toEqual([13, 14]);
  });

  it("falls back to this leg and the one before it", () => {
    // No token, so there are no claims of mine to read a leg from.
    expect(waiverLegsToFetch(null, 14).sort()).toEqual([13, 14]);
    expect(waiverLegsToFetch([], 14).sort()).toEqual([13, 14]);
  });

  it("does not ask for leg 0", () => {
    expect(waiverLegsToFetch(null, 1)).toEqual([1]);
    // Preseason reports week 0 while the claims sit at leg 1.
    expect(waiverLegsToFetch(null, 0)).toEqual([1]);
    expect(waiverLegsToFetch(null, null)).toEqual([1]);
  });

  it("ignores a leg that is not a usable number", () => {
    expect(waiverLegsToFetch([atLeg(null), atLeg("13")], 14).sort()).toEqual([13, 14]);
  });
});

describe("only the same leg competed", () => {
  // Both legs get fetched when a period straddles them, and the same player is
  // often claimed in consecutive weeks. Last week's bid is not this week's
  // nearest challenger.
  const thisLeg = { ...claim("m", 20, "complete", "11648", "carnade"), leg: 13 };
  const lastLeg = { ...claim("r", 18, "failed", "11648", "rival"), leg: 12 };
  const sameLeg = { ...claim("r2", 9, "failed", "11648", "rival"), leg: 13 };

  it("ignores a rival from another leg", () => {
    expect(bidOutcome(thisLeg, [thisLeg, lastLeg])).toBeNull();
  });

  it("reports the best rival within my own leg", () => {
    expect(bidOutcome(thisLeg, [thisLeg, lastLeg, sameLeg]))
      .toEqual({ direction: "down", amount: 9 });
  });

  it("compares anyway when a leg is missing from either side", () => {
    const noLeg = claim("r3", 9, "failed", "11648", "rival");
    expect(bidOutcome(thisLeg, [thisLeg, noLeg]))
      .toEqual({ direction: "down", amount: 9 });
  });
});

describe("the real week 14 rows", () => {
  // Pulled from Sleeper on 2026-12-10 — leg 13 of leagues 1311993051345854464
  // (Fantasy Fools) and 1312439200569622528 (Dårarnas Kamp 9), the claims the
  // page was showing blank.
  const ME = "872150198389014528";

  it("reports the Kedon Slovis win in Fantasy Fools", () => {
    const myWin = { ...claim("ff1", 41, "complete", "11648", ME), leg: 13 };
    const field = [
      myWin,
      { ...claim("ff2", 0, "failed", "11648", "rivalA"), leg: 13 },
      { ...claim("ff3", 0, "failed", "11648", "rivalB"), leg: 13 },
    ];
    expect(bidOutcome(myWin, field)).toEqual({ direction: "down", amount: 0 });
  });

  it("reports the Kedon Slovis loss in Dårarnas Kamp", () => {
    const myLoss = { ...claim("dk1", 33, "failed", "11648", ME), leg: 13 };
    const field = [
      myLoss,
      { ...claim("dk2", 37, "complete", "11648", "rivalA"), leg: 13 },
      { ...claim("dk3", 8, "failed", "11648", "rivalB"), leg: 13 },
    ];
    expect(bidOutcome(myLoss, field)).toEqual({ direction: "up", amount: 37 });
  });
});
