import { createContext, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import {
  AccessibilityInfo,
  findNodeHandle,
  Keyboard,
  useWindowDimensions,
  type ScrollView,
  type TextInput,
  type View,
} from "react-native";

import { useBarInset } from "../../../../components/ui/useBarInset";
import { errorOffset } from "./errorOffset";

/** Where a refused save shows on the form: an error line, or the field it is about. */
export interface FormErrorPlace {
  /** The line or row to bring into view. */
  readonly view: ComponentRef<typeof View>;
  /** A field's own control, where VoiceOver lands. An error line has none. */
  readonly control?: ComponentRef<typeof TextInput>;
  /** The field prints its error itself, so no footer line belongs to it. */
  readonly ownsError?: boolean;
}

/**
 * A form's failed saves: `attempt` counts them, and every field and footer showing an error
 * then hands itself to `found`, so the form can bring the first one into view.
 */
export const FormErrorReveal = createContext<{
  readonly attempt: number;
  readonly found: (place: FormErrorPlace) => void;
  /** Counts a failed save, in the same update that sets its errors. */
  readonly failed: () => void;
  /** Rests the page at its start, for a form that has just made room above its fields. */
  readonly toStart: () => void;
} | null>(null);

/**
 * Brings a failed save's first error into view, above the keyboard, and moves VoiceOver to it. The
 * button that saves sits in the bar, and the error may be a screen below it. `scroll` goes on the
 * page's list and `form` on one view around everything in it.
 */
export function useFormErrorReveal() {
  const [failedSaves, setFailedSaves] = useState(0);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const form = useRef<ComponentRef<typeof View>>(null);
  const [errorPlaces] = useState(() => new Set<FormErrorPlace>());
  // The keyboard's top on the screen. `Keyboard.metrics` keeps the frame it rose with, so a phone
  // turned while typing would place the error by the keyboard of the other way up.
  const keysTop = useRef(Keyboard.metrics()?.screenY ?? Infinity);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the system keyboard
  useEffect(() => {
    const moving = Keyboard.addListener("keyboardWillChangeFrame", ({ endCoordinates }) => {
      keysTop.current = endCoordinates.screenY;
    });
    return () => moving.remove();
  }, []);
  const viewportHeight = useWindowDimensions().height;
  const barInset = useBarInset();
  const reveal = useMemo(
    () => ({
      attempt: failedSaves,
      found: (place: FormErrorPlace) => void errorPlaces.add(place),
      failed: () => setFailedSaves((count) => count + 1),
      // The first row rests below the bar, at an offset above the list's start.
      toStart: () => scroll.current?.scrollTo({ y: -barInset, animated: true }),
    }),
    [failedSaves, errorPlaces, barInset],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the native list to the first error after a failed save
  useEffect(() => {
    const places = [...errorPlaces];
    errorPlaces.clear();
    const content = form.current;
    if (failedSaves === 0 || content === null || places.length === 0) return;
    const spots: Array<{ place: FormErrorPlace; top: number; bottom: number }> = [];
    for (const place of places)
      place.view.measureLayout(content, (_x, y, _width, height) => {
        spots.push({ place, top: y, bottom: y + height });
        if (spots.length < places.length) return;
        spots.sort((a, b) => a.top - b.top);
        const line = spots.find((spot) => spot.place.control === undefined);
        const field = spots.find((spot) => spot.place.control !== undefined);
        // What to fix first: a field, unless an error about no one field stands above it.
        const first = field && (!line || field.top < line.top) ? field : line;
        if (!first) return;
        // Its error: printed in the field's own row, or the first line below it.
        const last = first === field && !field.place.ownsError && line ? line : first;
        const list = scroll.current;
        // Both from the screen as it stands: a sheet starts lower than the window it is in.
        list?.measureInWindow((_x, listTop, _width, height) =>
          content.measure((_fx, _fy, _fw, formHeight) => {
            const offset = errorOffset({
              errorFoot: last.bottom,
              firstTop: first.top,
              formHeight,
              windowHeight: viewportHeight,
              barFoot: barInset,
              keysTop: Math.min(height, keysTop.current - listTop),
            });
            list.scrollTo({ y: offset ?? -barInset, animated: true });
          }),
        );
        const node = findNodeHandle(first.place.control ?? first.place.view);
        if (node != null) AccessibilityInfo.setAccessibilityFocus(node);
      });
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- once per failed save
  }, [failedSaves]);
  return { reveal, scroll, form };
}
