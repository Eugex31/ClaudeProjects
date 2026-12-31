import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ALL_DAY, type Week } from "@/lib/hours/week";
import { HoursFields } from "./hours-fields";

const OFFICE: Week = [null, [540, 1020], [540, 1020], [540, 1020], [540, 1020], [540, 1020], null];

function open(props: Partial<React.ComponentProps<typeof HoursFields>> = {}) {
  const view = render(<HoursFields name="hours" defaultValue={null} {...props} />);
  const sent = () => (view.container.querySelector('input[name="hours"]') as HTMLInputElement).value;
  const week = () => JSON.parse(sent()) as Week;
  const choose = (label: string) => {
    const select = view.getByLabelText("Working hours") as HTMLSelectElement;
    const option = [...select.options].find((o) => o.text === label)!;
    fireEvent.change(select, { target: { value: option.value } });
  };
  return { view, sent, week, choose };
}

describe("HoursFields", () => {
  it("sends nothing for a location open all the time", () => {
    const { view, sent } = open();
    expect(sent()).toBe("");
    expect(view.queryByLabelText("Monday opens")).toBeNull();
  });

  it("starts set hours at weekdays from 9 to 5", () => {
    const { week, choose } = open();
    choose("Set hours for each day");
    expect(week()).toEqual(OFFICE);
  });

  it("sends the times and closed days as changed", () => {
    const { view, week, choose } = open();
    choose("Set hours for each day");
    fireEvent.change(view.getByLabelText("Monday opens"), { target: { value: "10:00" } });
    fireEvent.change(view.getByLabelText("Monday closes"), { target: { value: "18:30" } });
    fireEvent.click(view.getByLabelText("Saturday closed"));
    fireEvent.click(view.getByLabelText("Tuesday closed"));

    expect(week()[1]).toEqual([600, 1110]);
    expect(week()[2]).toBeNull();
    expect(week()[6]).toEqual([540, 1020]);
  });

  it("shows the hours there are", () => {
    const { view, week } = open({ defaultValue: [null, [600, 90], null, null, null, null, null] });
    expect((view.getByLabelText("Monday closes") as HTMLInputElement).value).toBe("01:30");
    expect((view.getByLabelText("Sunday closed") as HTMLInputElement).checked).toBe(true);
    expect(week()[1]).toEqual([600, 90]);
  });

  it("lets a screen follow its location, run all day or have its own", () => {
    const { sent, week, choose } = open({ ofScreen: true, defaultValue: ALL_DAY });
    expect(week()).toEqual(ALL_DAY);

    choose("Same as its location");
    expect(sent()).toBe("");
    choose("Its own hours");
    expect(week()).toEqual(OFFICE);
    choose("All day");
    expect(week()).toEqual(ALL_DAY);
  });
});
