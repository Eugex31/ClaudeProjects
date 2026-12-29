import { describe, it, expect } from "vitest";
import { viewOf } from "@/lib/weather/view";
import type { WeatherCard } from "@/lib/weather/types";

const at = (time: string) => new Date(`2026-12-28T${time}:00-05:00`);

const card: WeatherCard = {
  place: "Winter Haven",
  unit: "F",
  fetchedAt: at("13:00").toISOString(),
  hours: ["1 PM", "2 PM", "3 PM", "4 PM", "5 PM", "6 PM", "7 PM", "8 PM"].map((label, i) => ({
    at: `2026-12-28T${13 + i}:00:00-05:00`,
    date: "2026-12-28",
    label,
    temperature: 57 + i,
    condition: i === 2 ? "Sunny" : "Mostly Cloudy",
    icon: i === 2 ? ("sun" as const) : ("cloud" as const),
  })),
  days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((label, i) => ({
    date: new Date(Date.UTC(2026, 11, 28 + i)).toISOString().slice(0, 10),
    label,
    high: 62 + i,
    low: 47 + i,
    icon: "partly" as const,
  })),
};

describe("viewOf", () => {
  it("shows the next 5 hours after the current one", () => {
    expect(viewOf(card, at("13:30"))!.hours.map((h) => h.label)).toEqual([
      "2 PM",
      "3 PM",
      "4 PM",
      "5 PM",
      "6 PM",
    ]);
    expect(viewOf(card, at("13:30"))!.hours[0]).toEqual({ label: "2 PM", temperature: 58 });
  });

  it("takes now from the current hour", () => {
    expect(viewOf(card, at("15:10"))!.now).toEqual({
      temperature: card.hours[2].temperature,
      condition: "Sunny",
      icon: "sun",
    });
    expect(viewOf(card, at("15:00"))!.now.temperature).toBe(card.hours[2].temperature);
  });

  it("splits today from the next 5 days", () => {
    const view = viewOf(card, at("13:30"))!;
    expect(view).toMatchObject({ place: "Winter Haven", unit: "F" });
    expect(view.today).toEqual({ high: 62, low: 47 });
    expect(view.days.map((d) => d.label)).toEqual(["Tue", "Wed", "Thu", "Fri", "Sat"]);
    expect(view.days[0]).toEqual({ label: "Tue", high: 63, low: 48, icon: "partly" });
  });

  it("has no high or low when the forecast has no today", () => {
    const view = viewOf({ ...card, days: card.days.slice(1) }, at("13:30"))!;
    expect(view.today).toEqual({ high: null, low: null });
    expect(view.days[0].label).toBe("Tue");
  });

  it("is null once more than 3 hours old", () => {
    expect(viewOf(card, at("16:00"))).not.toBeNull();
    expect(viewOf(card, at("16:01"))).toBeNull();
  });

  it("is null when no hour of the forecast is left", () => {
    expect(viewOf({ ...card, hours: card.hours.slice(0, 1) }, at("14:00"))).toBeNull();
    expect(viewOf({ ...card, hours: [] }, at("13:30"))).toBeNull();
  });
});
