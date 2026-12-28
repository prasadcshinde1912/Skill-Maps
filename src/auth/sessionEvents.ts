// A single channel per tab prevents a local login from dismissing its own dialog.
export const sessionEvent = "skillmap-session";
let channel: BroadcastChannel | undefined;
export function listenForSessionChanges(onChange: () => void) {
  if (typeof BroadcastChannel === "undefined") return;
  channel = new BroadcastChannel(sessionEvent);
  channel.onmessage = () => {
    onChange();
    window.dispatchEvent(new Event(sessionEvent));
  };
  return () => {
    channel?.close();
    channel = undefined;
  };
}
export function sessionChanged() {
  window.dispatchEvent(new Event(sessionEvent));
  channel?.postMessage("changed");
}
