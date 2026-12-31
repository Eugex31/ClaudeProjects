import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, describe, it, expect, vi } from "vitest";

import { removeLocation } from "@/app/(app)/locations/actions";
import { LocationsTable, type LocationRow } from "@/components/app/locations-table";
import { PageOrganizationProvider } from "@/components/app/page-organization";

vi.mock("@/app/(app)/locations/actions", () => ({
  createLocation: vi.fn(),
  updateLocation: vi.fn(),
  removeLocation: vi.fn(async () => ({})),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(cleanup);

function show(over: Partial<LocationRow>) {
  const row: LocationRow = {
    id: "l1",
    name: "Old shop",
    address: "No address",
    warning: null,
    timeZone: "UTC",
    hours: "All day",
    screens: 0,
    online: 0,
    offline: 0,
    unpaired: 0,
    ...over,
  };
  return render(
    <PageOrganizationProvider organizationId="o1">
      <LocationsTable rows={[row]} />
    </PageOrganizationProvider>,
  );
}

function ask(view: ReturnType<typeof show>) {
  fireEvent.click(view.getByRole("button", { name: "Remove Old shop" }));
  return within(view.baseElement.querySelector("[role=dialog]") as HTMLElement);
}

describe("LocationsTable Remove", () => {
  it("is not there for someone who cannot remove", () => {
    expect(show({}).queryByRole("button", { name: /Remove/ })).toBeNull();
  });

  it("removes a location with no screens after asking", async () => {
    const dialog = ask(show({ canRemove: true }));
    await act(async () => {
      fireEvent.click(dialog.getByRole("button", { name: "Remove" }));
    });

    expect(removeLocation).toHaveBeenCalledWith("o1", "l1");
  });

  it("says to move the screens first", () => {
    const dialog = ask(show({ canRemove: true, screens: 2 }));

    expect(dialog.getByText("Move or remove its 2 screens first.")).toBeTruthy();
    expect(dialog.queryByRole("button", { name: "Remove" })).toBeNull();
  });
});
