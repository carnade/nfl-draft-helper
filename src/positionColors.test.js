import fs from "fs";
import path from "path";
import {
  comparePositions,
  positionKey,
  positionClass,
  positionFill,
  positionLabel,
  shortSlotLabel,
  compositeSlot,
  compositeGradient,
  positionsForSlot,
  POSITION_KEYS,
  COMPOSITE_SLOTS,
} from "./positionColors";
import { eligiblePositions, SLOT_ELIGIBILITY } from "./startSitModel";

const CSS_PATH = path.join(__dirname, "positionColors.css");
const css = fs.readFileSync(CSS_PATH, "utf8");

describe("positionKey", () => {
  // Every spelling that actually occurs somewhere in the app or in the data.
  const cases = {
    QB: "qb",
    RB: "rb",
    RB1: "rb",
    RB2: "rb",
    WR: "wr",
    WR1: "wr",
    WR2: "wr",
    WR3: "wr",
    TE: "te",
    K: "k",
    PK: "k",
    P: "k",
    "P/K": "k",
    DST: "dst",
    "D/ST": "dst",
    D_ST: "dst",
    "D-ST": "dst",
    DEF: "dst",
    DEFENSE: "dst",
    D: "dst",
    TEAM: "dst",
    TM: "dst",
    FLX: "flx",
    FLEX: "flx",
    SUPER_FLEX: "flx",
    REC_FLEX: "flx",
    WRRB_FLEX: "flx",
  };

  for (const [raw, key] of Object.entries(cases)) {
    it(`maps ${JSON.stringify(raw)} to ${key}`, () => {
      expect(positionKey(raw)).toBe(key);
    });
  }

  it("does not care about case or surrounding space", () => {
    expect(positionKey("rb")).toBe("rb");
    expect(positionKey(" TE ")).toBe("te");
    expect(positionKey("d/st")).toBe("dst");
  });

  it("calls an unknown position unknown rather than guessing", () => {
    // The results page used to fall back to the flex colour here, so a player
    // whose metadata had not arrived was drawn as though they were a flex.
    expect(positionKey("ZZZ")).toBe("default");
    expect(positionKey("")).toBe("default");
    expect(positionKey("   ")).toBe("default");
    expect(positionKey(null)).toBe("default");
    expect(positionKey(undefined)).toBe("default");
  });

  it("does not know about BN, which is a slot and not a position", () => {
    expect(positionKey("BN")).toBe("default");
  });
});

describe("positionClass", () => {
  it("prefixes the key", () => {
    expect(positionClass("D/ST")).toBe("pos-dst");
    expect(positionClass("RB2")).toBe("pos-rb");
    expect(positionClass("nonsense")).toBe("pos-default");
  });
});

describe("positionFill", () => {
  // Locked as an exact string on purpose. A mistyped custom property makes the
  // declaration invalid at computed-value time: the element simply renders with
  // no background, with nothing logged anywhere. A test on the string is the
  // only cheap way to catch it.
  it("points at the token and carries a fallback", () => {
    expect(positionFill("D/ST", 0.8)).toBe("hsl(var(--pos-dst, var(--pos-default)) / 0.8)");
    expect(positionFill("QB", 0.8)).toBe("hsl(var(--pos-qb, var(--pos-default)) / 0.8)");
  });

  it("defaults to full opacity", () => {
    expect(positionFill("TE")).toBe("hsl(var(--pos-te, var(--pos-default)) / 1)");
  });

  it("does not nest the default inside itself", () => {
    expect(positionFill("ZZZ", 0.8)).toBe("hsl(var(--pos-default, var(--pos-default)) / 0.8)");
  });
});

describe("positionLabel", () => {
  it("drops the depth-chart number", () => {
    expect(positionLabel("RB1")).toBe("RB");
    expect(positionLabel("RB2")).toBe("RB");
    expect(positionLabel("WR3")).toBe("WR");
  });

  it("passes anything else through untouched", () => {
    expect(positionLabel("FLX")).toBe("FLX");
    expect(positionLabel("QB")).toBe("QB");
    expect(positionLabel("")).toBe("");
    expect(positionLabel(null)).toBe("");
  });
});

describe("shortSlotLabel", () => {
  // The Quick fix list has 44px for this, where SUPER_FLEX needed about twice
  // that and ran into the name beside it.
  it("shortens the flex slots to the names the pills already use", () => {
    expect(shortSlotLabel("SUPER_FLEX")).toBe("SFLX");
    expect(shortSlotLabel("FLEX")).toBe("FLX");
    expect(shortSlotLabel("REC_FLEX")).toBe("RFX");
    expect(shortSlotLabel("WRRB_FLEX")).toBe("WRB");
  });

  it("takes the same answer whichever name the slot arrived under", () => {
    // Sleeper writes SUPER_FLEX, the DFS roster writes SF, and both are the
    // same slot. Without the alias table this would read "SF" in one league
    // and "SFLX" in the next.
    expect(shortSlotLabel("SF")).toBe("SFLX");
    expect(shortSlotLabel("SUPERFLEX")).toBe("SFLX");
    expect(shortSlotLabel("FLX")).toBe("FLX");
    expect(shortSlotLabel("super_flex")).toBe("SFLX");
  });

  it("leaves a plain slot to positionLabel", () => {
    expect(shortSlotLabel("QB")).toBe("QB");
    expect(shortSlotLabel("RB1")).toBe("RB");
    expect(shortSlotLabel("WR3")).toBe("WR");
    expect(shortSlotLabel("DEF")).toBe("DEF");
  });

  it("invents no second spelling for a composite", () => {
    // Whatever COMPOSITE_SLOTS says is what this says, so the pill and the
    // text can never disagree about what a slot is called.
    Object.entries(COMPOSITE_SLOTS).forEach(([slot, { label }]) => {
      expect(shortSlotLabel(slot)).toBe(label);
    });
  });

  it("is empty for nothing", () => {
    expect(shortSlotLabel(null)).toBe("");
    expect(shortSlotLabel("")).toBe("");
  });
});

describe("the stylesheet backs every key", () => {
  const root = css.slice(css.indexOf(":root"), css.indexOf("body.dark"));
  const dark = css.slice(css.indexOf("body.dark"));

  for (const key of POSITION_KEYS) {
    it(`declares all three ramps for ${key}`, () => {
      expect(root).toContain(`--pos-${key}:`);
      expect(root).toContain(`--pos-${key}-edge:`);
      expect(root).toContain(`--pos-${key}-ink:`);
    });
  }

  it("declares a tone class for every key", () => {
    for (const key of POSITION_KEYS) {
      expect(css).toContain(`.pos-${key} {`);
    }
  });

  it("overrides edge and ink for dark, since those are the ramps that move", () => {
    // Fill is deliberately absent here: every chip in the app already used one
    // background for both themes, and only the border and the text changed.
    for (const key of POSITION_KEYS) {
      if (key === "default") continue;
      expect(dark).toContain(`--pos-${key}-edge:`);
      expect(dark).toContain(`--pos-${key}-ink:`);
    }
  });
});

describe("no position colour is written anywhere else", () => {
  // The guard that matters. Eleven copies of the palette drifted into three
  // versions once already; this is what makes a twelfth copy fail out loud.
  const OLD_LITERALS = [
    "339 44%", "155 43%", "155 30%", "201 54%", "30 61%",
    "280 81%", "280 60%", "12 86%",
    "239, 116", "143, 242", "86, 201", "254, 174", "235, 88", "239, 91",
    "#61afef", "#98c379", "#e5c07b", "#c678dd",
  ];
  // #6c757d is deliberately absent. TournamentResults uses it for the bench
  // badge, but it is also the generic muted grey in half a dozen unrelated
  // stylesheets, so banning it would drag files into this change that have
  // nothing to do with positions.

  // Two uses of a position-adjacent hue that are not positions at all.
  const ALLOWED = {
    "positionColors.css": "the palette itself",
    "DFSResults.css": "hsl(30 61% 50%) is the bronze third-place rank badge",
    "TradeAnalyzer.css": "hsl(280 60% 60%) is the KTC value colour",
    "positionColors.test.js": "this file lists the literals it is banning",
  };

  const files = fs
    .readdirSync(__dirname)
    .filter((f) => /\.(css|js)$/.test(f) && !ALLOWED[f]);

  it("checks a plausible number of files", () => {
    expect(files.length).toBeGreaterThan(30);
  });

  for (const file of files) {
    it(`${file} has no hardcoded position colour`, () => {
      const body = fs.readFileSync(path.join(__dirname, file), "utf8");
      const found = OLD_LITERALS.filter((lit) => body.includes(lit));
      expect(found).toEqual([]);
    });
  }
});

describe("composite slots", () => {
  it("leads a superflex with the quarterback", () => {
    // The band a plain flex does not have goes first, so the two icons read as
    // the same thing with one added rather than reshuffled.
    expect(positionsForSlot("FLEX")).toEqual(["WR", "RB", "TE"]);
    expect(positionsForSlot("SUPER_FLEX")).toEqual(["QB", "WR", "RB", "TE"]);
  });

  it("spells one character per band for the two slots that occur", () => {
    expect(COMPOSITE_SLOTS.FLEX.label).toHaveLength(COMPOSITE_SLOTS.FLEX.bands.length);
    expect(COMPOSITE_SLOTS.SUPER_FLEX.label).toHaveLength(
      COMPOSITE_SLOTS.SUPER_FLEX.bands.length
    );
  });

  it("leaves a plain slot alone", () => {
    expect(compositeSlot("QB")).toBeNull();
    expect(compositeSlot("RB")).toBeNull();
    expect(positionsForSlot("TE")).toBeNull();
    expect(compositeSlot(null)).toBeNull();
  });

  // The pill module deliberately does not import the lineup model — drawing a
  // chip has no business knowing about eligibility rules. This is what stops
  // the two descriptions of the same fact drifting apart anyway.
  it("agrees with the lineup model about what fits each slot", () => {
    for (const slot of Object.keys(COMPOSITE_SLOTS)) {
      const drawn = [...positionsForSlot(slot)].sort();
      const eligible = [...eligiblePositions(slot)].sort();
      expect(drawn).toEqual(eligible);
    }
  });

  it("covers every multi-position slot the model knows about", () => {
    for (const [slot, positions] of Object.entries(SLOT_ELIGIBILITY)) {
      if (positions.length > 1) {
        expect(COMPOSITE_SLOTS[slot]).toBeDefined();
      }
    }
  });
});

describe("compositeGradient", () => {
  it("knows the DFS roster's name for a flex", () => {
    // The DFS scrape calls it FLX; Sleeper calls it FLEX.
    expect(positionsForSlot("FLX")).toEqual(["WR", "RB", "TE"]);
    expect(compositeSlot("SF")).toBe(compositeSlot("SUPER_FLEX"));
  });

  it("butts the bands together with hard stops and no fade", () => {
    expect(compositeGradient("FLX", 0.8)).toBe(
      "linear-gradient(to right, " +
        "hsl(var(--pos-wr, var(--pos-default)) / 0.8) 0.000% 33.333%, " +
        "hsl(var(--pos-rb, var(--pos-default)) / 0.8) 33.333% 66.667%, " +
        "hsl(var(--pos-te, var(--pos-default)) / 0.8) 66.667% 100.000%)"
    );
  });

  it("gives four equal bands for a superflex", () => {
    const g = compositeGradient("SUPER_FLEX", 0.8);
    expect(g).toContain("--pos-qb");
    expect(g.match(/hsl\(/g)).toHaveLength(4); // one per band
    expect(g).toContain("25.000%");
    expect(g).toContain("75.000%");
  });

  it("is null for a plain position, so the caller uses a flat fill", () => {
    expect(compositeGradient("QB")).toBeNull();
    expect(compositeGradient("DST")).toBeNull();
    expect(compositeGradient(null)).toBeNull();
  });
});

describe("comparePositions", () => {
  it("puts a roster in the order one is usually listed", () => {
    const shuffled = ["DEF", "WR", "QB", "TE", "K", "RB"];
    expect([...shuffled].sort(comparePositions)).toEqual([
      "QB", "RB", "WR", "TE", "K", "DEF",
    ]);
  });

  it("lands every spelling of a defence in the same place", () => {
    expect(comparePositions("DEF", "D/ST")).toBe(0);
    expect(comparePositions("DST", "QB")).toBeGreaterThan(0);
  });

  it("sorts something it has never met to the end, not the front", () => {
    expect([...["LB", "QB"]].sort(comparePositions)).toEqual(["QB", "LB"]);
    expect([...["LB", "DEF"]].sort(comparePositions)).toEqual(["DEF", "LB"]);
  });

  it("is stable for two of the same position", () => {
    expect(comparePositions("WR", "WR")).toBe(0);
  });
});
