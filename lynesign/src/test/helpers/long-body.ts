/**
 * A request body of 1 MB sent a kilobyte at a time with no length declared, and
 * how much of it has been asked for.
 */
export function longBody(): { body: ReadableStream<Uint8Array>; kilobytesRead: () => number } {
  let pulled = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (pulled === 1024) return controller.close();
      pulled += 1;
      controller.enqueue(new Uint8Array(1024).fill(0x61));
    },
  });
  return { body, kilobytesRead: () => pulled };
}
