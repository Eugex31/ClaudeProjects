/**
 * The shapes of the network campaigns a screen is sent. Types only: the Raspberry
 * Pi player is built from this file too.
 */

export type NetworkAd = {
  id: string;
  kind: "IMAGE" | "VIDEO";
  /** The last day it may show, yyyy-mm-dd where the screen is. */
  lastDay: string;
  /** At most this often on the screen. */
  everySeconds: number;
  media: { mediaId: string; url: string };
};

export type NetworkPlan = {
  /** The zone the days are counted in. */
  timeZone: string;
  /**
   * As for a break: from one to the next, and how long a picture stays. Older
   * players go by these for the ads too, which is why both are still sent.
   */
  everySeconds: number;
  seconds: number;
  /** In the order to show those that are equally due. */
  ads: NetworkAd[];
};
