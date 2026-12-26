import { button } from "./ui";

/** One thing plays at a time: the days, a day's prices, or the years. */
let timer = 0;
export const playing = () => timer !== 0;
export function stopPlaying(): void {
  clearInterval(timer);
  timer = 0;
}

/** Calls `tick` until it returns false. */
export function play(tick: () => boolean, every: number): void {
  stopPlaying();
  const step = () => {
    if (!tick()) stopPlaying();
  };
  timer = window.setInterval(step, every);
  step();
}

/** Play, or Pause while something plays. `redraw` shows the new label. */
export function playButton(start: () => void, redraw: () => void, attrs: Record<string, string> = {}): HTMLButtonElement {
  let handled = false; // this press has paused already, so its click must not start again
  const pause = (e: Event) => {
    handled = playing();
    if (!handled) return;
    e.preventDefault();
    stopPlaying();
    redraw();
  };
  const b = button(playing() ? "Pause" : "Play", () => {
    if (!playing() && !handled) start();
    handled = false;
  }, { class: "chip", "data-keep": "play", ...attrs }) as HTMLButtonElement;
  // The panel is renewed while it plays, so a pause can't wait for the button to be released.
  b.addEventListener("pointerdown", pause);
  b.addEventListener("keydown", (e) => (e.key === " " || e.key === "Enter") && pause(e));
  return b;
}
