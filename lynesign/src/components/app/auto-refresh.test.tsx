import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AutoRefresh } from "@/components/app/auto-refresh";

const refresh = vi.fn();
const router = { refresh };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const seen = (state: "visible" | "hidden") => {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
};
const pass = (seconds: number) => act(() => vi.advanceTimersByTime(seconds * 1000));

beforeEach(() => {
  vi.useFakeTimers();
  refresh.mockClear();
  seen("visible");
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("AutoRefresh", () => {
  it("loads the page's data again every 15 seconds, until the page is left", () => {
    const { unmount } = render(<AutoRefresh />);
    pass(14);
    expect(refresh).not.toHaveBeenCalled();
    pass(16);
    expect(refresh).toHaveBeenCalledTimes(2);

    unmount();
    pass(60);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("can be asked to load less often", () => {
    render(<AutoRefresh everyMs={60_000} />);
    pass(59);
    expect(refresh).not.toHaveBeenCalled();
    pass(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("asks nothing while the tab is out of sight, and at once when it is back", () => {
    seen("hidden");
    render(<AutoRefresh />);
    pass(60);
    expect(refresh).not.toHaveBeenCalled();

    seen("visible");
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
