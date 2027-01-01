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
    condition: "Partly Cloudy",
  })),
};

const labels = (of: WeatherCard, time = "13:30") =>
  viewOf(of, at(time))!.days.map((d) => d.label);

describe("viewOf", () => {
  it("shows four days from today", () => {
    const view = viewOf(card, at("13:30"))!;

    expect(view.unit).toBe("F");
    expect(view.days.map((d) => d.label)).toEqual(["Mon", "Tue", "Wed", "Thu"]);
    expect(view.days[0]).toEqual({
      label: "Mon",
      high: 62,
      low: 47,
      icon: "partly",
      condition: "Partly Cloudy",
    });
  });

  it("starts tomorrow once today has no high left", () => {
    const days = card.days.map((day, i) => (i === 0 ? { ...day, high: null } : day));

    expect(labels({ ...card, days })).toEqual(["Tue", "Wed", "Thu", "Fri"]);
  });

  it("starts at the next day there is when the forecast has no today", () => {
    expect(labels({ ...card, days: card.days.slice(1) })).toEqual(["Tue", "Wed", "Thu", "Fri"]);
  });

  it("leaves the condition empty for a forecast saved before it was kept", () => {
    const days = card.days.map((day) => ({ ...day, condition: undefined as unknown as string }));

    expect(viewOf({ ...card, days }, at("13:30"))!.days[0].condition).toBe("");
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
