import { render } from "@testing-library/react";
import { describe, it, expect } from "vitest";

import { ProofOfPlayTable } from "@/components/app/analytics/proof-of-play-table";

const rows = [
  {
    id: "x1",
    name: "Lobby",
    airings: 3,
    playSeconds: 90,
    screensReached: 1,
    locationsReached: 1,
    firstAiredAt: "2026-09-01T08:00:00.000Z",
    lastAiredAt: "2026-09-02T08:00:00.000Z",
  },
];

function headers(kind: "campaign" | "canvas"): Array<string | null> {
  const { container } = render(
    <ProofOfPlayTable title="Report" kind={kind} rows={rows} />,
  );
  return Array.from(container.querySelectorAll("th"), (th) => th.textContent);
}

describe("ProofOfPlayTable", () => {
  it("labels canvas counts as frame plays and frame time", () => {
    expect(headers("canvas")).toEqual([
      "Name",
      "Frame plays",
      "Frame time",
      "Screens",
      "Locations",
      "First aired",
      "Last aired",
    ]);
  });

  it("keeps the airings and duration headers for campaigns", () => {
    expect(headers("campaign")).toEqual([
      "Name",
      "Airings",
      "Duration",
      "Screens",
      "Locations",
      "First aired",
      "Last aired",
    ]);
  });
});
