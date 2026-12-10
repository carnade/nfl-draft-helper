// waiverBids.js — what the other bids on a claim were.
//
// The Leagues page shows your own bid on a waiver claim, which tells you what
// you offered and nothing about whether it was close. Sleeper's transaction
// list is public and carries every manager's bid, winners included, and the
// page already fetches the whole list before narrowing it to yours — so the
// comparison costs no extra request.
//
// What is shown is a direction and an amount, never a name: who outbid you is
// less interesting than by how much.

/** Claims indexed by the player they add, so rivals for one player are together. */
export function claimsByAddedPlayer(transactions) {
  const byPlayer = {};
  (transactions || []).forEach((txn) => {
    if (txn?.type !== "waiver") return;
    Object.keys(txn.adds || {}).forEach((playerId) => {
      (byPlayer[playerId] = byPlayer[playerId] || []).push(txn);
    });
  });
  return byPlayer;
}

/**
 * Which `leg`s to ask Sleeper's REST transaction list for, given my own claims.
 *
 * Sleeper files a claim under the leg it was *entered* in, and REST serves one
 * leg per request. The page picks the claims to show by date rather than by leg
 * (the flip is not synchronised across leagues), so early in the week the rows
 * on screen sit under the *previous* leg — and asking only for the state week
 * came back with nothing at all, for every league. An empty answer makes every
 * claim look uncontested, which is how the comparison stayed invisible even
 * after the cache was cleared.
 *
 * So: ask for the legs my claims actually carry. With nothing to read them from
 * — no token, or no claims — cover the current leg and the one before it, which
 * is the span a Tuesday-to-Monday waiver period can straddle.
 */
export function waiverLegsToFetch(myClaims, currentWeek) {
  const legs = new Set(
    (myClaims || [])
      .map((txn) => txn?.leg)
      .filter((leg) => Number.isInteger(leg) && leg > 0)
  );
  if (legs.size === 0) {
    // Preseason reports week 0, while the claims are stored under leg 1.
    const week = Number.isInteger(currentWeek) && currentWeek > 0 ? currentWeek : 1;
    legs.add(week);
    if (week > 1) legs.add(week - 1);
  }
  return [...legs];
}

const bidOf = (txn) => {
  const bid = txn?.settings?.waiver_bid;
  return typeof bid === "number" ? bid : null;
};

/**
 * Whether this league bids money at all.
 *
 * A priority-based league reports every bid as 0, so "lost, and it went for
 * $0" would be noise dressed up as information. One non-zero bid anywhere in
 * the week is enough to say the league uses FAAB.
 */
export function leagueBidsMoney(transactions) {
  return (transactions || []).some((txn) => (bidOf(txn) || 0) > 0);
}

/**
 * How your bid compared with the rest, as {direction, amount}, or null.
 *
 * The direction points to where the other figure sits relative to yours, which
 * is the whole of what is worth knowing without a name attached:
 *
 *   lost  -> "up",   and the amount is the winning bid: it went for more
 *   won   -> "down", and the amount is the best rival bid: your nearest
 *            challenger was below you, by this much less
 *   level -> the two were equal and waiver priority decided it, not money
 *
 * Null when there is nothing to compare: an uncontested win, a claim that
 * failed for some reason other than being outbid — a full roster, no budget —
 * so no completed claim exists, or a claim still pending.
 */
export function bidOutcome(mine, claimsForPlayer) {
  const myBid = bidOf(mine);
  if (myBid === null) return null;

  // Other managers only. Two claims of your own on the same player compare
  // against nothing useful — and in a real case they read as nonsense: a $0
  // claim of yours won a player and a $1 claim of yours then failed, because
  // the first had already taken him. Comparing the two said "it went for $0"
  // against a $1 bid.
  const others = (claimsForPlayer || []).filter(
    (txn) =>
      txn &&
      txn.transaction_id !== mine.transaction_id &&
      !(mine.creator && txn.creator && txn.creator === mine.creator) &&
      // Two legs' claims on the same player never competed. Both legs get
      // fetched when a waiver period straddles them, so without this a bid
      // from last week could be reported as this week's nearest challenger.
      !(mine.leg && txn.leg && txn.leg !== mine.leg)
  );
  if (others.length === 0) return null;

  if (mine.status === "complete") {
    // The best anyone else offered. Any status: a rival's failed bid is
    // exactly the thing that says how close the auction was.
    const best = others.reduce(
      (most, txn) => Math.max(most, bidOf(txn) ?? -Infinity),
      -Infinity
    );
    if (!Number.isFinite(best)) return null;
    if (best === myBid) return { direction: "level", amount: best };
    // A rival above you who still lost means the claim was not settled on
    // money — processing order, roster space, budget. Saying nothing beats
    // drawing an arrow that points the wrong way.
    if (best > myBid) return null;
    return { direction: "down", amount: best };
  }

  if (mine.status === "failed") {
    const winner = others.find((txn) => txn.status === "complete");
    const winningBid = bidOf(winner);
    if (winningBid === null) return null;
    if (winningBid === myBid) return { direction: "level", amount: winningBid };
    // Won for less than you offered: again not a decision about money, so
    // there is no honest direction to point.
    if (winningBid < myBid) return null;
    return { direction: "up", amount: winningBid };
  }

  // Pending or proposed: nothing has been decided yet.
  return null;
}

const ARROW = { up: "↑", down: "↓", level: "=" };

/** The arrow, the amount, and a sentence for anyone who cannot see the arrow. */
export function describeBidOutcome(outcome, myBid) {
  if (!outcome) return null;
  const { direction, amount } = outcome;
  const mine = typeof myBid === "number" ? `$${myBid}` : "your bid";
  const title =
    direction === "up"
      ? `Won for $${amount}, above your ${mine}`
      : direction === "down"
      ? `Next best bid was $${amount}, below your ${mine}`
      : `Tied at $${amount} — decided on waiver priority, not money`;
  return { arrow: ARROW[direction], amount, title, direction };
}
