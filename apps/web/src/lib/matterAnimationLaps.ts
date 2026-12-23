/**
 * React listens at its roots for every event it knows, and once a page has had one listener for
 * `animationiteration`, Chrome wakes it at each lap of each loop: with a few chats running, dozens
 * of times a second for nothing. So no listener for it is ever added; time laps with a timer.
 */
export function silenceAnimationLaps() {
  const listen = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (this: EventTarget, type, ...rest) {
    if (type !== "animationiteration") listen.call(this, type, ...rest);
  };
}
