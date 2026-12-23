import { formatCompactRelativeTime } from "@t3tools/client-runtime/relative-time";
import { type M, mSource } from "gt-react-native";

/** An age as rows show it ("now", "5m", "3h"), in the source language unless given a resolver. */
export const relativeTime = (isoDate: string, nowMs: number = Date.now(), resolve: M = mSource) =>
  formatCompactRelativeTime(isoDate, resolve, nowMs);

/** Whether `relativeTime` says "now", which never takes "ago". */
export const isJustNow = (isoDate: string, nowMs: number = Date.now()) =>
  nowMs - Date.parse(isoDate) < 60_000;
