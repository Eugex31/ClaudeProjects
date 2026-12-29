import { fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { WeatherIcon, WeatherView } from "../../src/lib/weather/types";
import { WeatherCard } from "./weather-card";

afterEach(() => {
  vi.unstubAllGlobals();
});

const hour = (label: string, temperature: number) => ({ label, temperature });
const day = (label: string, high: number | null, icon: WeatherIcon = "sun") => ({
  label,
  high,
  low: 40,
  icon,
});

const WEATHER: WeatherView = {
  place: "Winter Haven",
  unit: "F",
  now: { temperature: 57, condition: "Mostly Cloudy", icon: "cloud" },
  today: { high: 62, low: 47 },
  hours: [
    hour("1 PM", 58),
    hour("2 PM", 60),
    hour("3 PM", 63),
    hour("4 PM", 64),
    hour("5 PM", 59),
  ],
  days: [day("Tue", 66), day("Wed", 67), day("Thu", 65), day("Fri", 68), day("Sat", 69)],
};

function mount(weather: WeatherView = WEATHER, logoUrl: string | null = "/media/logo1") {
  const onLogoDrawn = vi.fn();
  const view = render(
    <WeatherCard weather={weather} logoUrl={logoUrl} onLogoDrawn={onLogoDrawn} />,
  );
  return {
    ...view,
    onLogoDrawn,
    text: () => view.container.textContent!,
    card: () => view.getByTestId("weather-card"),
    logo: () => view.container.querySelector("img"),
  };
}

describe("WeatherCard", () => {
  it("shows the place, the weather now, today, the hours, the days and the sponsor", () => {
    const view = mount();

    for (const part of ["Winter Haven", "57°F", "Mostly Cloudy", "62° / 47°", "Sponsored by"]) {
      expect(view.text()).toContain(part);
    }
    for (const { label, temperature } of WEATHER.hours) {
      expect(view.text()).toContain(`${label}${temperature}°`);
    }
    for (const { label, high } of WEATHER.days) {
      expect(view.text()).toContain(`${label}${high}°`);
    }
    expect(view.logo()!.getAttribute("src")).toBe("/media/logo1");
  });

  it("draws the hour that comes twice on the night the clocks go back", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    const view = mount({ ...WEATHER, hours: [hour("1 AM", 51), hour("1 AM", 50)] });

    expect(view.text()).toContain("1 AM51°1 AM50°");
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("says which unit the temperature is in", () => {
    expect(mount({ ...WEATHER, unit: "C" }).text()).toContain("57°C");
  });

  it.each([
    ["no high", { high: null, low: 47 }, "Low 47°"],
    ["no low", { high: 62, low: null }, "High 62°"],
  ])("draws cleanly with %s for today", (_, today, shown) => {
    const view = mount({ ...WEATHER, today });

    expect(view.text()).toContain(shown);
    expect(view.text()).not.toMatch(/null|\//);
  });

  it("leaves out what it does not know", () => {
    const view = mount({
      ...WEATHER,
      today: { high: null, low: null },
      hours: [],
      days: [day("Tue", null)],
    });

    expect(view.text()).not.toMatch(/null|High|Low/);
    expect(view.text()).toContain("Tue");
  });

  it("has no sponsor line without a sponsor", () => {
    const view = mount(WEATHER, null);

    expect(view.text()).not.toContain("Sponsored by");
    expect(view.logo()).toBeNull();
  });

  it("says when the logo has been drawn", () => {
    const view = mount();
    expect(view.onLogoDrawn).not.toHaveBeenCalled();

    fireEvent.load(view.logo()!);

    expect(view.onLogoDrawn).toHaveBeenCalled();
  });

  it("leaves out the sponsor line when the logo cannot be drawn", () => {
    const view = mount();

    fireEvent.error(view.logo()!);

    expect(view.text()).not.toContain("Sponsored by");
    expect(view.logo()).toBeNull();
    expect(view.onLogoDrawn).not.toHaveBeenCalled();
    expect(view.text()).toContain("57°F");
  });

  it.each([
    ["landscape", 1920, 1080],
    ["portrait", 1080, 1920],
  ])("lays itself out for a %s window", (layout, width, height) => {
    vi.stubGlobal("innerWidth", width);
    vi.stubGlobal("innerHeight", height);

    expect(mount().card().getAttribute("data-layout")).toBe(layout);
  });

  it("draws its own icon for every kind of weather, and for one it does not know", () => {
    const icons = ["sun", "moon", "partly", "cloud", "rain", "storm", "snow", "fog", "hail"];
    const drawn = icons.map((icon) => {
      const view = mount({
        ...WEATHER,
        now: { ...WEATHER.now, icon: icon as WeatherIcon },
        days: [],
      });
      const svg = view.container.querySelector("svg")!.innerHTML;
      view.unmount();
      return svg;
    });

    expect(drawn.every((svg) => svg !== "")).toBe(true);
    expect(new Set(drawn.slice(0, 8)).size).toBe(8);
  });
});
