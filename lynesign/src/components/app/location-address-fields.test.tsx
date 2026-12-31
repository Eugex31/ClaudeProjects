import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { zipTimeZone } from "@/app/(app)/locations/actions";
import { LocationAddressFields } from "@/components/app/location-address-fields";

vi.mock("@/app/(app)/locations/actions", () => ({ zipTimeZone: vi.fn() }));

afterEach(cleanup);
beforeEach(() => {
  vi.mocked(zipTimeZone)
    .mockReset()
    .mockImplementation(async (zip) => (zip === "77036" ? "America/Chicago" : null));
});

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const timeZoneList = () => screen.queryByRole("combobox", { name: "Time zone" });

describe("LocationAddressFields", () => {
  it("shows the time zone the ZIP code sets, with nothing to edit", async () => {
    render(<LocationAddressFields />);
    type("State", "TX");
    type("ZIP code", "77036");

    expect(await screen.findByText("America/Chicago (set from the ZIP code)")).toBeTruthy();
    expect(timeZoneList()).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Time zone" })).toBeNull();
  });

  it("asks nothing of the list until the ZIP code is whole", () => {
    render(<LocationAddressFields />);
    type("ZIP code", "7703");

    expect(zipTimeZone).not.toHaveBeenCalled();
  });

  it("offers a list of time zones for a ZIP code it does not have", async () => {
    render(<LocationAddressFields />);
    type("ZIP code", "00000");

    expect(await screen.findByRole("combobox", { name: "Time zone" })).toBeTruthy();
  });

  it("offers a list of time zones outside the US", () => {
    render(<LocationAddressFields />);
    type("State", "outside");

    expect(timeZoneList()).toBeTruthy();
    expect(screen.getByLabelText("Postal code")).toBeTruthy();
  });

  it.each([
    ["an unfinished location", { region: null, countryCode: null, timeZone: "UTC" }, ""],
    ["one saved outside the US", { region: null, countryCode: null, timeZone: "Europe/London" }, "outside"],
    ["an imported Canadian one", { region: "ON", countryCode: "CA", timeZone: "UTC" }, "outside"],
    ["a US one", { region: "tx", countryCode: "US", timeZone: "America/Chicago" }, "TX"],
  ])("starts the state of %s", (_name, saved, state) => {
    const location = {
      id: "l1",
      name: "Store",
      parentId: null,
      addressLine1: null,
      postalCode: null,
      city: null,
      locale: "en-US",
      hours: null,
      ...saved,
    };
    render(<LocationAddressFields location={location} />);

    expect((screen.getByLabelText("State") as HTMLSelectElement).value).toBe(state);
  });
});
