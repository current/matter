import type { SystemPermission } from "@t3tools/contracts/ipc";
import { msg } from "gt-i18n";

import { m } from "../i18n/messages.ts";

// The numbers and names matter/permission-guide/permission_guide.m reads.
const PERMISSION_NUMBERS: Record<SystemPermission, number> = {
  accessibility: 1,
  microphone: 2,
  "screen-recording": 3,
  "full-disk-access": 4,
  "input-monitoring": 5,
};

// The guide fills in {app}, the name System Settings lists the app under, and {list}.
const WORDS = {
  drag: msg`↑  Drag ${{ app: "{app}" }} into the ${{ list: "{list}" }} list above`,
  switchOn: msg`↑  Switch on ${{ app: "{app}" }} in the ${{ list: "{list}" }} list above`,
  tile: msg`${{ app: "{app}" }}. Drag to System Settings, or press to show in Finder`,
  close: msg("Close"),
  accessibility: msg("Accessibility"),
  deviceControl: msg("Device Control and Data Access"),
  microphone: msg("Microphone"),
  screenRecording: msg("Screen & System Audio Recording"),
  fullDiskAccess: msg("Full Disk Access"),
  inputMonitoring: msg("Input Monitoring"),
};

/** The native guide, one per app. Main thread only. */
export interface MacPermissionGuide {
  readonly isGranted: (permission: SystemPermission) => boolean;
  /** Opens System Settings at the first missing permission; false when none is missing. */
  readonly show: (
    permissions: ReadonlyArray<SystemPermission>,
    from?: { readonly x: number; readonly y: number },
  ) => boolean;
  /** The permission shown now, or null once the guide is closed. */
  readonly active: () => SystemPermission | null;
  /** Moves on from a permission the app saw granted. */
  readonly granted: (permission: SystemPermission) => void;
  readonly close: () => void;
}

export async function loadMacPermissionGuide(path: string): Promise<MacPermissionGuide> {
  const { DataType, load, open } = await import("ffi-rs");
  const library = "matter-permission-guide";
  open({ library, path });
  const number = (funcName: string, ...args: ReadonlyArray<number>): number =>
    load({
      library,
      funcName,
      retType: DataType.I32,
      paramsType: args.map(() => DataType.I32),
      paramsValue: [...args],
    });
  return {
    isGranted: (permission) =>
      number("matter_permission_granted", PERMISSION_NUMBERS[permission]) !== 0,
    show: (permissions, from) =>
      load({
        library,
        funcName: "matter_permission_guide_show",
        retType: DataType.I32,
        paramsType: [DataType.String],
        paramsValue: [
          JSON.stringify({
            permissions: permissions.map((permission) => PERMISSION_NUMBERS[permission]),
            words: Object.fromEntries(Object.entries(WORDS).map(([key, word]) => [key, m(word)])),
            from,
          }),
        ],
      }) !== 0,
    active: () => {
      const active = number("matter_permission_guide_active");
      const names = Object.keys(PERMISSION_NUMBERS) as SystemPermission[];
      return names.find((name) => PERMISSION_NUMBERS[name] === active) ?? null;
    },
    granted: (permission) =>
      load({
        library,
        funcName: "matter_permission_guide_granted",
        retType: DataType.Void,
        paramsType: [DataType.I32],
        paramsValue: [PERMISSION_NUMBERS[permission]],
      }),
    close: () =>
      load({
        library,
        funcName: "matter_permission_guide_close",
        retType: DataType.Void,
        paramsType: [],
        paramsValue: [],
      }),
  };
}
