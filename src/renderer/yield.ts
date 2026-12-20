/**
 * Hand control back to the browser between chunks of a long render, so it can
 * paint progress and take input. This posts a message instead of using
 * setTimeout: timers in a background tab are throttled to about one a second,
 * which would stretch a video export from seconds to many minutes.
 */
export function yieldToLoop(): Promise<void> {
  if (typeof MessageChannel === 'undefined') return new Promise((resolve) => setTimeout(resolve, 0));
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
}
