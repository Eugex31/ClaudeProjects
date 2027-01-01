/**
 * The shapes of the network campaigns a screen is sent. Types only: the Raspberry
 * Pi player is built from this file too.
 */

export type NetworkAd = {
  id: string;
  kind: "IMAGE" | "VIDEO";
  /** The last day it may show, yyyy-mm-dd where the screen is. */
  lastDay: string;
  media: { mediaId: string; url: string };
};

export type NetworkPlan = {
  /** The zone the days are counted in. */
  timeZone: string;
  /** As for a break: from one to the next, and how long a picture stays. */
  everySeconds: number;
  seconds: number;
  /** In the order they take turns. */
  ads: NetworkAd[];
};
