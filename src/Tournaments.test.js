import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

import Tournaments from "./Tournaments";

// Advancing a playoff writes: it scores a finished week and makes the cut that
// goes with it, and an elimination cannot be undone. The button sat next to
// Results, which is clicked every visit, and fired on the first click — which
// is how "PeterPants - BB72 ATN Memorial" came to be advanced by accident.
//
// It was harmless that time, because _week_has_been_played said the week was
// not over, but "harmless this time" is not a design.

jest.mock("react-router-dom", () => ({
  useNavigate: () => jest.fn(),
}));

jest.mock("./auth", () => ({
  useIsPrivilegedUser: () => true,
  loadSleeperAuth: () => ({ token: "t0ken" }),
}));

const PLAYOFF = {
  id: "T1",
  name: "PeterPants - BB72 ATN Memorial",
  type: "playoff",
  status: "running",
  week: 16,
  start_week: 15,
  end_week: 17,
  alive: 10,
  field_size: 24,
};

function respondWith(tournaments) {
  global.fetch = jest.fn((url, options) => {
    if (String(url).includes("/tournament/list")) {
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ tournaments }) });
    }
    if (String(url).includes("api.sleeper.app")) {
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ week: 16 }) });
    }
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ did: ["scored"] }) });
  });
  return global.fetch;
}

const advanceCalls = (fetchMock) =>
  fetchMock.mock.calls.filter(([url]) => String(url).includes("/advance"));

beforeEach(() => {
  jest.restoreAllMocks();
  jest.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  delete global.fetch;
});

async function showTournaments(tournaments = [PLAYOFF]) {
  const fetchMock = respondWith(tournaments);
  const view = render(<Tournaments />);
  await screen.findByText(tournaments[0].name);
  return Object.assign(fetchMock, { container: view.container });
}

describe("advancing a playoff", () => {
  it("asks before it writes", async () => {
    const fetchMock = await showTournaments();
    const confirm = jest.spyOn(window, "confirm").mockReturnValue(true);

    fireEvent.click(screen.getByRole("button", { name: /advance/i }));

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0][0]).toContain(PLAYOFF.name);
    await waitFor(() => expect(advanceCalls(fetchMock)).toHaveLength(1));
  });

  it("writes nothing when the question is declined", async () => {
    // The whole point. A mis-click costs one dismissed dialog.
    const fetchMock = await showTournaments();
    jest.spyOn(window, "confirm").mockReturnValue(false);

    fireEvent.click(screen.getByRole("button", { name: /advance/i }));

    expect(advanceCalls(fetchMock)).toHaveLength(0);
  });

  it("says what it is about to do, including that it cannot be undone", async () => {
    await showTournaments();
    const confirm = jest.spyOn(window, "confirm").mockReturnValue(false);

    fireEvent.click(screen.getByRole("button", { name: /advance/i }));

    const asked = confirm.mock.calls[0][0];
    expect(asked).toMatch(/cannot be brought back/i);
    // And that the common answer is "nothing", so a declined click is cheap.
    expect(asked).toMatch(/nothing happens/i);
  });
});

describe("the buttons that write are set apart", () => {
  it("keeps Advance and Delete out of the run Results is in", async () => {
    const { container } = await showTournaments();

    const group = container.querySelector(".tournaments-admin-group");
    expect(group).not.toBeNull();
    expect(group.querySelector(".tournaments-results-btn")).toBeNull();
    expect(group.textContent).toMatch(/advance/i);
    expect(group.textContent).toMatch(/delete/i);
  });

  it("still asks before deleting, as it always did", async () => {
    const fetchMock = await showTournaments();
    const confirm = jest.spyOn(window, "confirm").mockReturnValue(false);

    fireEvent.click(screen.getByRole("button", { name: /delete/i }));

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(
      fetchMock.mock.calls.filter(([, opts]) => opts?.method === "DELETE")
    ).toHaveLength(0);
  });
});

describe("a finished playoff", () => {
  it("offers no Advance at all", async () => {
    await showTournaments([{ ...PLAYOFF, status: "finished" }]);

    expect(screen.queryByRole("button", { name: /advance/i })).toBeNull();
    // Delete is still there: an old tournament is the thing it is for.
    expect(screen.getByRole("button", { name: /delete/i })).toBeInTheDocument();
  });
});
