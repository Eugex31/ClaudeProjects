import { render } from "@testing-library/react";
import { describe, it, expect } from "vitest";

import { RecentActivity } from "@/components/app/recent-activity";

const draw = (bySupport: boolean) =>
  render(
    <RecentActivity
      items={[
        {
          id: "a1",
          action: "location.create",
          targetType: "Location",
          targetId: "l1",
          actorId: "u1",
          bySupport,
          createdAt: new Date(),
        },
      ]}
    />,
  );

describe("RecentActivity", () => {
  it("says when LyneSign support did it", () => {
    const view = draw(true);

    expect(view.getByText("location.create Location by LyneSign support")).toBeDefined();
  });

  it("says nothing about anyone else", () => {
    const view = draw(false);

    expect(view.getByText("location.create Location")).toBeDefined();
    expect(view.queryByText(/LyneSign support/)).toBeNull();
  });
});
