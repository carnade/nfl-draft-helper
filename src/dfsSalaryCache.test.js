import {
  loadWeekSalaries,
  pruneSalaryCaches,
  SALARY_CACHE_TTL_MS,
} from "./DFSResults";

// The session cache for a week's DFS salary rows.
//
// A week is about 350 KB, so a few weeks fill the quota and setItem throws
// QuotaExceededError. That throw used to come from inside the same try as the
// fetch, so it abandoned the fantasy points that had already arrived and the
// page reported "No fantasy points data available for Week 12" — a full cache
// breaking the thing the cache exists to speed up. Caching is an optimisation
// and these tests hold it to that: the rows come back whatever storage does.

const ROWS = { "10210_W12_D2026-11-29": { sleeper_id: "10210", week: 12 } };

function fetchReturning(payload) {
  return jest.fn(() => Promise.resolve({ json: () => Promise.resolve(payload) }));
}

beforeEach(() => {
  sessionStorage.clear();
  jest.restoreAllMocks();
  jest.spyOn(console, "warn").mockImplementation(() => {});
});

describe("loadWeekSalaries", () => {
  it("fetches and caches when there is nothing stored", async () => {
    const fetchImpl = fetchReturning(ROWS);

    expect(await loadWeekSalaries(12, fetchImpl)).toEqual(ROWS);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(JSON.parse(sessionStorage.getItem("dfs_salaries_week_12"))).toEqual(ROWS);
  });

  it("uses a fresh cache instead of fetching again", async () => {
    sessionStorage.setItem("dfs_salaries_week_12", JSON.stringify(ROWS));
    sessionStorage.setItem("dfs_salaries_week_12_timestamp", String(Date.now()));
    const fetchImpl = fetchReturning({ different: true });

    expect(await loadWeekSalaries(12, fetchImpl)).toEqual(ROWS);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refetches once the cache is stale", async () => {
    sessionStorage.setItem("dfs_salaries_week_12", JSON.stringify({ old: true }));
    sessionStorage.setItem(
      "dfs_salaries_week_12_timestamp",
      String(Date.now() - SALARY_CACHE_TTL_MS - 1000)
    );
    const fetchImpl = fetchReturning(ROWS);

    expect(await loadWeekSalaries(12, fetchImpl)).toEqual(ROWS);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("still returns the rows when the store is full", async () => {
    // The reported bug, exactly: QuotaExceededError out of setItem.
    jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("exceeded the quota", "QuotaExceededError");
    });
    const fetchImpl = fetchReturning(ROWS);

    await expect(loadWeekSalaries(12, fetchImpl)).resolves.toEqual(ROWS);
  });

  it("clears the other weeks to win back room, and keeps this one", async () => {
    sessionStorage.setItem("dfs_salaries_week_9", "{}");
    sessionStorage.setItem("dfs_salaries_week_10", "{}");
    sessionStorage.setItem("unrelated_key", "keep me");

    let attempts = 0;
    const realSetItem = Storage.prototype.setItem;
    jest.spyOn(Storage.prototype, "setItem").mockImplementation(function (k, v) {
      attempts += 1;
      // Full on the first attempt; the retry after pruning succeeds.
      if (attempts === 1) {
        throw new DOMException("exceeded the quota", "QuotaExceededError");
      }
      return realSetItem.call(this, k, v);
    });

    expect(await loadWeekSalaries(12, fetchReturning(ROWS))).toEqual(ROWS);
    expect(sessionStorage.getItem("dfs_salaries_week_9")).toBeNull();
    expect(sessionStorage.getItem("dfs_salaries_week_10")).toBeNull();
    // Only the salary caches are its business.
    expect(sessionStorage.getItem("unrelated_key")).toBe("keep me");
    expect(JSON.parse(sessionStorage.getItem("dfs_salaries_week_12"))).toEqual(ROWS);
  });

  it("refetches rather than giving up on a corrupt entry", async () => {
    sessionStorage.setItem("dfs_salaries_week_12", "{not json");
    sessionStorage.setItem("dfs_salaries_week_12_timestamp", String(Date.now()));
    const fetchImpl = fetchReturning(ROWS);

    expect(await loadWeekSalaries(12, fetchImpl)).toEqual(ROWS);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("works where storage cannot be read at all", async () => {
    // Private browsing, or site data blocked.
    jest.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });
    const fetchImpl = fetchReturning(ROWS);

    await expect(loadWeekSalaries(12, fetchImpl)).resolves.toEqual(ROWS);
  });

  it("lets a failed fetch through, because that is a real failure", async () => {
    // The caller shows an error for this. Only the caching is best-effort.
    const fetchImpl = jest.fn(() => Promise.reject(new Error("offline")));
    await expect(loadWeekSalaries(12, fetchImpl)).rejects.toThrow("offline");
  });

  it("keys the cache by week, so two weeks do not collide", async () => {
    await loadWeekSalaries(11, fetchReturning({ week: 11 }));
    await loadWeekSalaries(12, fetchReturning({ week: 12 }));

    expect(JSON.parse(sessionStorage.getItem("dfs_salaries_week_11"))).toEqual({ week: 11 });
    expect(JSON.parse(sessionStorage.getItem("dfs_salaries_week_12"))).toEqual({ week: 12 });
  });
});

describe("pruneSalaryCaches", () => {
  it("removes other weeks and leaves everything else alone", () => {
    sessionStorage.setItem("dfs_salaries_week_11", "{}");
    sessionStorage.setItem("dfs_salaries_week_11_timestamp", "1");
    sessionStorage.setItem("dfs_salaries_week_12", "{}");
    sessionStorage.setItem("some_other_cache", "{}");

    pruneSalaryCaches("dfs_salaries_week_12");

    expect(sessionStorage.getItem("dfs_salaries_week_11")).toBeNull();
    expect(sessionStorage.getItem("dfs_salaries_week_11_timestamp")).toBeNull();
    expect(sessionStorage.getItem("dfs_salaries_week_12")).toBe("{}");
    expect(sessionStorage.getItem("some_other_cache")).toBe("{}");
  });

  it("does not throw when there is nothing to prune", () => {
    expect(() => pruneSalaryCaches("dfs_salaries_week_12")).not.toThrow();
  });
});
