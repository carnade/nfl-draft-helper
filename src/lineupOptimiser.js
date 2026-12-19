// The best lineup a roster can actually field, and the moves to get there.
//
// Why this exists beside evaluateLineup: that one asks each slot, on its own,
// whether the bench holds somebody better. A starter is never a candidate for a
// different slot, so any improvement that needs one to move is invisible to it.
//
// Trötta Farsor Dynasty, week 15, is the case that named this. WR Adonai
// Mitchell 8.87, FLEX KC Concepcion 11.33, FLEX CeeDee Lamb 19.63, with Travis
// Etienne 11.04 on the bench. Every slot read "start, ahead" and the page had
// nothing to say: the only wide receiver on the bench was worse than Mitchell,
// and Etienne was 0.29 behind Concepcion. But moving a WR-eligible starter out
// of a FLEX to cover the weak WR slot lets Etienne in, and the lineup gains
// 2.17 — Mitchell out, Etienne in, one player changing slot.
//
// The solver is bestLineupSlots, which already exists for Gameday's "max" and
// reproduces Sleeper's own ppts to the cent. All this adds is running it against
// projections rather than actuals, respecting what cannot be moved, and turning
// the answer into the fewest moves that reach it.

import { bestLineupSlots } from "./bestLineup";
import {
  buildSlots,
  isEligible,
  eligiblePositions,
  hardFlag,
  SWAP_THRESHOLD,
} from "./startSitModel";

const EMPTY_SLOT_IDS = new Set(["0", "", "null", "undefined"]);

const isEmptySlot = (id) => id == null || EMPTY_SLOT_IDS.has(String(id));

/**
 * What a player is worth to the optimiser.
 *
 * A hard flag is zero, whatever the projection says. Sleeper leaves a stale
 * number on a player who has since been ruled out, and without this the
 * optimiser would keep them in the lineup on the strength of it. Zero rather
 * than excluded, so a slot with nothing else eligible keeps its occupant
 * instead of being emptied.
 */
function worth(player) {
  if (!player) return 0;
  if (hardFlag(player)) return 0;
  const proj = Number(player.proj);
  return Number.isFinite(proj) ? proj : 0;
}

/** The sum of what is currently started, with an empty slot worth nothing. */
function currentTotal(starters, playerById) {
  return starters.reduce(
    (sum, id) => sum + (isEmptySlot(id) ? 0 : worth(playerById[id])),
    0
  );
}

/**
 * Swap two slots' occupants wherever that puts more players back where they
 * already are, without changing the total.
 *
 * The same lineup can be written many ways: in the week-15 case above, five
 * players fill three WR slots and two FLEXes, and every arrangement of them
 * scores the same 164.61. The solver fills most-restrictive-first and so picked
 * one arbitrarily, which can read as four players being shuffled when one swap
 * would do.
 *
 * A local search over pairs rather than a cleverer canonical form, because it
 * starts from a valid assignment and every step keeps it valid: the two players
 * are checked against each other's slot before they trade, and the set of
 * players and the set of slots never change. The move count strictly falls, so
 * it terminates.
 */
function settleIntoPlace(assignments, currentBySlot, playerById) {
  const placed = assignments.map((a) => ({ ...a }));
  const athome = (entry) => String(currentBySlot.get(entry.slotIndex) ?? "") === String(entry.playerId);

  let improved = true;
  while (improved) {
    improved = false;
    for (let i = 0; i < placed.length && !improved; i += 1) {
      for (let j = i + 1; j < placed.length; j += 1) {
        const left = placed[i];
        const right = placed[j];
        const before = (athome(left) ? 1 : 0) + (athome(right) ? 1 : 0);
        if (before === 2) continue;

        const leftPlayer = playerById[left.playerId];
        const rightPlayer = playerById[right.playerId];
        if (!isEligible(left.slot, rightPlayer)) continue;
        if (!isEligible(right.slot, leftPlayer)) continue;

        const swapped = [
          { ...left, playerId: right.playerId },
          { ...right, playerId: left.playerId },
        ];
        const after = (athome(swapped[0]) ? 1 : 0) + (athome(swapped[1]) ? 1 : 0);
        if (after > before) {
          placed[i] = swapped[0];
          placed[j] = swapped[1];
          improved = true;
          break;
        }
      }
    }
  }
  return placed;
}

/**
 * The best lineup available, as a set of moves, or null when there is nothing
 * worth doing.
 *
 * Null rather than a zero-gain answer: a reshuffle that gains nothing is noise,
 * and one that gains less than SWAP_THRESHOLD sits inside the projection's own
 * error — the same bar a single-row suggestion has to clear.
 *
 * What cannot move does not move. A locked slot keeps its occupant and is taken
 * out of the problem entirely, so a Sunday afternoon reshuffle rearranges only
 * what is still to kick off; a locked bench player is not offered.
 *
 * Returns { total, current, gain, starters, moves: { in, out, moved } } where
 * `starters` is the whole slot-ordered array, ready to submit.
 */
export function optimalLineup({
  rosterPositions = [],
  starters = [],
  bench = [],
  playerById = {},
} = {}) {
  const slots = buildSlots(rosterPositions);
  if (slots.length === 0) return null;

  const count = Math.min(slots.length, starters.length);
  const currentIds = starters.slice(0, count).map((id) => (isEmptySlot(id) ? null : String(id)));

  // A slot whose game has started is settled: its player cannot leave and
  // nobody can join them.
  const movable = [];
  for (let i = 0; i < count; i += 1) {
    const player = currentIds[i] ? playerById[currentIds[i]] : null;
    if (player?.locked) continue;
    movable.push({ slot: slots[i], slotIndex: i });
  }
  if (movable.length === 0) return null;

  const pool = [
    ...movable.map((m) => currentIds[m.slotIndex]).filter(Boolean),
    ...bench
      .map(String)
      .filter((id) => {
        const player = playerById[id];
        // A hard flag is scored at zero rather than dropped — see worth() — but
        // a locked bench player genuinely cannot be started.
        return player && !player.locked;
      }),
  ];

  const playerPoints = {};
  for (const id of pool) playerPoints[id] = worth(playerById[id]);

  const picked = bestLineupSlots({
    rosterPositions: movable.map((m) => m.slot),
    players: pool,
    playerPoints,
    positionsOf: (id) => playerById[id]?.fantasyPositions || [],
  });
  if (!picked) return null;

  // bestLineupSlots indexes against the list it was given, which is only the
  // movable slots; put the real slot indices back.
  const currentBySlot = new Map(
    movable.map((m) => [m.slotIndex, currentIds[m.slotIndex]])
  );
  const assignments = settleIntoPlace(
    picked.assignments.map((a) => ({
      slot: a.slot,
      slotIndex: movable[a.slotIndex].slotIndex,
      playerId: String(a.playerId),
    })),
    currentBySlot,
    playerById
  );

  const nextStarters = [...starters];
  for (const a of assignments) nextStarters[a.slotIndex] = a.playerId;

  const total = assignments.reduce((sum, a) => sum + worth(playerById[a.playerId]), 0)
    // The locked slots are in both totals and cancel, but leaving them out of
    // one of them would make the gain wrong rather than merely incomplete.
    + currentIds.reduce(
      (sum, id, i) => (currentBySlot.has(i) ? sum : sum + (id ? worth(playerById[id]) : 0)),
      0
    );
  const current = currentTotal(currentIds, playerById);
  const gain = Math.round((total - current) * 100) / 100;
  if (gain < SWAP_THRESHOLD) return null;

  const startingNow = new Set(currentIds.filter(Boolean));
  // From the lineup that will be submitted, not from the assignments — those
  // cover only the movable slots, so a locked starter was absent from them and
  // came out as "dropped" while sitting untouched in the lineup itself.
  const startingNext = new Set(
    nextStarters.slice(0, count).filter((id) => !isEmptySlot(id)).map(String)
  );

  const moves = { in: [], out: [], moved: [] };
  for (const a of assignments) {
    const was = currentBySlot.get(a.slotIndex);
    if (String(was ?? "") === a.playerId) continue;
    if (startingNow.has(a.playerId)) {
      const from = currentIds.findIndex((id) => id === a.playerId);
      moves.moved.push({
        player: playerById[a.playerId],
        from: slots[from],
        fromIndex: from,
        to: a.slot,
        toIndex: a.slotIndex,
      });
    } else {
      moves.in.push({ player: playerById[a.playerId], to: a.slot, toIndex: a.slotIndex });
    }
  }
  for (const id of startingNow) {
    if (startingNext.has(id)) continue;
    const from = currentIds.findIndex((who) => who === id);
    moves.out.push({ player: playerById[id], from: slots[from], fromIndex: from });
  }

  // Read in the order a lineup is read.
  moves.in.sort((a, b) => a.toIndex - b.toIndex);
  moves.out.sort((a, b) => a.fromIndex - b.fromIndex);
  moves.moved.sort((a, b) => a.toIndex - b.toIndex);

  return {
    total: Math.round(total * 100) / 100,
    current: Math.round(current * 100) / 100,
    gain,
    starters: nextStarters,
    assignments,
    moves,
  };
}

/** How many separate changes a reshuffle is, for a one-line summary. */
export function moveCount(optimal) {
  if (!optimal) return 0;
  const { in: came, out: went, moved } = optimal.moves;
  return came.length + went.length + moved.length;
}

/**
 * Whether the reshuffle is worth offering over the row-by-row advice.
 *
 * It is only interesting when it finds something the per-slot pass could not —
 * a starter changing slot. Where the whole of it is bench-for-starter swaps,
 * the rows already say so one at a time, with the reasoning attached, and two
 * controls for one change is worse than one.
 */
export function reshuffleBeatsRows(optimal) {
  return !!optimal && optimal.moves.moved.length > 0;
}

// Kept so a caller can describe a slot without importing two modules.
export { eligiblePositions };
