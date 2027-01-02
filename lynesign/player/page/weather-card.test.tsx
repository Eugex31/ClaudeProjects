import { fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { WeatherIcon, WeatherView } from "../../src/lib/weather/types";
import type { Banner } from "./card-stage";
import { WeatherCard } from "./weather-card";

afterEach(() => {
  vi.unstubAllGlobals();
});

const day = (label: string, high: number | null, low: number | null = 60) => ({
  label,
  high,
  low,
  icon: "partly" as WeatherIcon,
  condition: "Partly Cloudy",
});

const WEATHER: WeatherView = {
  unit: "F",
  days: [
    day("Thu", 74),
    day("Fri", 76, 62),
    day("Sat", 76, 65),
    { ...day("Sun", 75, 54), icon: "storm", condition: "Chance Of Storms" },
  ],
};

const PICTURE: Banner = { url: "/media/banner1", video: false };
const VIDEO: Banner = { url: "/media/banner2", video: true };

function mount(weather: WeatherView = WEATHER, banner: Banner | null = PICTURE) {
  const onBannerDrawn = vi.fn();
  const view = render(
    <WeatherCard weather={weather} banner={banner} onBannerDrawn={onBannerDrawn} />,
  );
  return {
    ...view,
    onBannerDrawn,
    card: () => view.getByTestId("weather-card"),
    stage: () => view.getByTestId("weather-stage"),
    days: () => view.queryAllByRole("listitem").map((item) => item.textContent),
    img: () => view.container.querySelector("img"),
    video: () => view.container.querySelector("video"),
    space: () => view.queryByTestId("banner"),
  };
}

const screen = (width: number, height: number) => {
  vi.stubGlobal("innerWidth", width);
  vi.stubGlobal("innerHeight", height);
};

describe("WeatherCard", () => {
  it("shows the heading and a card for each day", () => {
    const view = mount();

    expect(view.getByRole("img", { name: "Your local forecast" })).toBeDefined();
    expect(view.days()).toEqual([
      "Thu74°F / 60°FPartly Cloudy",
      "Fri76°F / 62°FPartly Cloudy",
      "Sat76°F / 65°FPartly Cloudy",
      "Sun75°F / 54°FChance Of Storms",
    ]);
  });

  it("says which unit the temperature is in", () => {
    expect(mount({ ...WEATHER, unit: "C" }).days()[0]).toContain("74°C / 60°C");
  });

  it.each([
    ["no high", day("Thu", null, 47), "Thu47°FPartly Cloudy"],
    ["no low", day("Thu", 62, null), "Thu62°FPartly Cloudy"],
    ["neither", day("Thu", null, null), "ThuPartly Cloudy"],
  ])("draws a day cleanly with %s", (_, one, shown) => {
    expect(mount({ ...WEATHER, days: [one] }).days()).toEqual([shown]);
  });

  it("draws its own icon for every kind of weather, and for one it does not know", () => {
    const icons = ["sun", "moon", "partly", "cloud", "rain", "storm", "snow", "fog", "hail"];
    const drawn = icons.map((icon) => {
      const view = mount({ ...WEATHER, days: [{ ...day("Thu", 70), icon: icon as WeatherIcon }] });
      const svg = view.container.querySelector("svg[data-icon]")!.innerHTML;
      view.unmount();
      return svg;
    });

    expect(drawn.every((svg) => svg !== "")).toBe(true);
    expect(new Set(drawn.slice(0, 8)).size).toBe(8);
  });

  it("shows a still banner whole, in its space", () => {
    const view = mount();

    expect(view.img()!.getAttribute("src")).toBe("/media/banner1");
    expect(view.img()!.style.objectFit).toBe("contain");
    expect(view.space()!.style.width).toBe("1620px");
    expect(view.space()!.style.height).toBe("300px");
    expect(view.video()).toBeNull();
  });

  it("plays a video banner muted, over and over", () => {
    const video = mount(WEATHER, VIDEO).video()!;

    expect(video.getAttribute("src")).toBe("/media/banner2");
    expect(video.muted).toBe(true);
    expect(video.loop).toBe(true);
    expect(video.autoplay).toBe(true);
    expect(video.style.objectFit).toBe("contain");
  });

  it("says who it is sponsored by, between the forecast and the banner", () => {
    const view = mount();
    const label = view.getByText("Sponsored By");
    const px = (value: string) => Number.parseInt(value, 10);

    expect(px(label.style.top) + px(label.style.height)).toBeLessThanOrEqual(
      px(view.space()!.style.top),
    );
    const days = view.getByRole("list").style;
    expect(px(days.top) + px(days.height)).toBeLessThanOrEqual(px(label.style.top));
  });

  it("claims no sponsor without one, or when the banner cannot be shown", () => {
    const none = mount(WEATHER, null);
    expect(none.queryByText("Sponsored By")).toBeNull();
    none.unmount();

    const broken = mount();
    fireEvent.error(broken.img()!);
    expect(broken.queryByText("Sponsored By")).toBeNull();
  });

  it("has no banner without a sponsor", () => {
    const view = mount(WEATHER, null);

    expect(view.space()).toBeNull();
    expect(view.img()).toBeNull();
    expect(view.video()).toBeNull();
  });

  it("says when a picture has been drawn", () => {
    const view = mount();
    expect(view.onBannerDrawn).not.toHaveBeenCalled();

    fireEvent.load(view.img()!);

    expect(view.onBannerDrawn).toHaveBeenCalled();
  });

  it("says when a video is playing", () => {
    const view = mount(WEATHER, VIDEO);
    expect(view.onBannerDrawn).not.toHaveBeenCalled();

    fireEvent.playing(view.video()!);

    expect(view.onBannerDrawn).toHaveBeenCalled();
  });

  it.each([
    ["picture", PICTURE, "img"],
    ["video", VIDEO, "video"],
  ])("takes away a %s that cannot be shown, and keeps the forecast", (_, banner, tag) => {
    const view = mount(WEATHER, banner);

    fireEvent.error(view.container.querySelector(tag)!);

    expect(view.space()).toBeNull();
    expect(view.onBannerDrawn).not.toHaveBeenCalled();
    expect(view.days()).toHaveLength(4);
  });

  it.each([
    ["a TV", 1920, 1080, "landscape", "1", 4],
    ["a smaller 16:9 screen", 1280, 720, "landscape", String(2 / 3), 4],
    // Fitted to the width, with sky above and below.
    ["a 4:3 screen", 1440, 1080, "landscape", "0.75", 4],
    ["an upright TV", 1080, 1920, "portrait", "1", 2],
  ])("fits %s", (_, width, height, layout, scale, columns) => {
    screen(width, height);

    const view = mount();

    expect(view.card().getAttribute("data-layout")).toBe(layout);
    expect(view.stage().style.transform).toContain(`scale(${scale})`);
    expect(view.getByRole("list").style.gridTemplateColumns).toBe(`repeat(${columns}, 1fr)`);
  });
});
