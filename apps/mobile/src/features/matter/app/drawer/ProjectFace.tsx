import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import {
  getProjectFaviconCacheKey,
  isProjectFaviconFallbackUrl,
} from "@t3tools/shared/projectFavicon";
import { resolveProjectFaviconColorScheme } from "@t3tools/shared/projectFaviconColorScheme";
import { Atom } from "effect/reactivity";
import { Image } from "expo-image";
import type { SFSymbol } from "expo-symbols";
import { useState } from "react";
import { StyleSheet, useColorScheme, View } from "react-native";

import { ProjectIconGlyphView } from "../../../../components/ProjectFavicon";
import { resolveProjectIconGlyph } from "../../../../lib/projectIcon";
import { projectFaviconUrlAtom } from "../../../../state/assets";
import { MSymbol } from "../ui/MSymbol";
import { MatterColors } from "../ui/tokens";
import { iconSharpness, isSharpIconSize } from "./projectIconSource";
import { projectTileSymbol, projectTileTint } from "./projectTile";

/** The one shape of the column. */
const SHAPE: "circle" | "tile" = "circle";

export function projectFaceRadius(size: number): number {
  return SHAPE === "circle" ? size / 2 : size * 0.225;
}

const NO_FAVICON = Atom.make<string | null>(null);
// What each icon measured once decoded, so a row that mounts again draws it at once.
const measured = new Map<string, boolean>();

/**
 * A project as a conversation's face (Home's rows, the messenger sidebar, a chat's title capsule):
 * its own icon filling the slot edge to edge, or, where it has none large enough to stay sharp, its
 * symbol on its colour.
 */
export function ProjectFace(props: {
  readonly project: EnvironmentProject | undefined;
  readonly size: number;
}) {
  const { project, size } = props;
  const dark = useColorScheme() === "dark";
  const icon = project?.projectIcon ?? null;
  const cwd = project?.workspaceRoot ?? null;
  const favicon = useAtomValue(
    project === undefined || cwd === null || icon !== null
      ? NO_FAVICON
      : projectFaviconUrlAtom({
          environmentId: project.environmentId,
          cwd,
          faviconPath: project.faviconPath,
        }),
  );
  const url = isProjectFaviconFallbackUrl(favicon) ? null : favicon;
  const key =
    project === undefined || cwd === null || url === null
      ? null
      : url.startsWith("data:")
        ? url
        : getProjectFaviconCacheKey(project.environmentId, cwd, url);
  const [, setLoaded] = useState<string | null>(null);
  const sharp =
    key === null || url === null ? false : (measured.get(key) ?? iconSharpness(url) ?? null);
  const curve = SHAPE === "circle" ? ("circular" as const) : ("continuous" as const);
  const shape = [
    styles.face,
    {
      width: size,
      height: size,
      borderRadius: projectFaceRadius(size),
      borderCurve: curve,
    },
  ];

  const glyph = project ? resolveProjectIconGlyph(icon, project.title) : null;
  if (glyph !== null) {
    return (
      <View style={[shape, { backgroundColor: MatterColors.fill }]}>
        {/* An emoji keeps clear of the edge; a monogram's own ground fills the slot. */}
        <ProjectIconGlyphView
          glyph={glyph}
          size={glyph.kind === "emoji" ? Math.round(size * 0.72) : size}
        />
      </View>
    );
  }

  const tone = TONES[project ? projectTileTint(project) : "systemGray"] ?? TONES.systemGray!;
  const name = (project ? projectTileSymbol(project) : "bubble.left.fill") as SFSymbol;
  return (
    <View
      style={[
        shape,
        // A favicon is drawn for a light page, so a see-through one stands on a light ground in both
        // schemes, off white where the page itself is white.
        {
          backgroundColor: sharp
            ? dark
              ? "#FFFFFF"
              : "#EFEFF4"
            : dark
              ? tone.dark[0]
              : tone.light[0],
        },
      ]}
    >
      {sharp ? null : (
        <MSymbol
          name={name}
          size={Math.round(size * 0.46)}
          weight="medium"
          tintColor={dark ? tone.dark[1] : tone.light[1]}
        />
      )}
      {url === null || key === null || sharp === false ? null : (
        <Image
          source={
            url.startsWith("data:")
              ? { uri: resolveProjectFaviconColorScheme(url, "light") }
              : { uri: url, cacheKey: key }
          }
          cachePolicy={url.startsWith("data:") ? "memory" : "memory-disk"}
          recyclingKey={key}
          contentFit="cover"
          accessible={false}
          onLoad={({ source }) => {
            if (measured.has(key)) return;
            measured.set(key, iconSharpness(url) ?? isSharpIconSize(source.width, source.height));
            setLoaded(key);
          }}
          onError={() => {
            measured.set(key, false);
            setLoaded(key);
          }}
          style={[StyleSheet.absoluteFill, sharp === null ? styles.measuring : null]}
        />
      )}
      {sharp ? (
        // Holds the shape of an icon as white as the page.
        <View
          style={[
            StyleSheet.absoluteFill,
            styles.edge,
            { borderRadius: projectFaceRadius(size), borderCurve: curve },
          ]}
        />
      ) : null}
    </View>
  );
}

/** Calm grounds with an ink of the same colour, per scheme, for a project without an icon. */
const TONES: Readonly<
  Record<
    string,
    { readonly light: readonly [string, string]; readonly dark: readonly [string, string] }
  >
> = {
  systemBlue: {
    light: ["rgba(0, 122, 255, 0.11)", "#0066D6"],
    dark: ["rgba(10, 132, 255, 0.20)", "#64B5FF"],
  },
  systemTeal: {
    light: ["rgba(48, 176, 199, 0.13)", "#0E7C90"],
    dark: ["rgba(64, 200, 224, 0.20)", "#6ED8EC"],
  },
  systemIndigo: {
    light: ["rgba(88, 86, 214, 0.12)", "#4B48C4"],
    dark: ["rgba(94, 92, 230, 0.22)", "#9390FF"],
  },
  systemPurple: {
    light: ["rgba(175, 82, 222, 0.12)", "#8F38BC"],
    dark: ["rgba(191, 90, 242, 0.21)", "#D183FF"],
  },
  systemGreen: {
    light: ["rgba(52, 199, 89, 0.13)", "#1F8A3B"],
    dark: ["rgba(48, 209, 88, 0.20)", "#62E082"],
  },
  systemMint: {
    light: ["rgba(0, 199, 190, 0.13)", "#0A857E"],
    dark: ["rgba(99, 230, 226, 0.18)", "#7CEBE7"],
  },
  systemCyan: {
    light: ["rgba(50, 173, 230, 0.13)", "#0E78A8"],
    dark: ["rgba(100, 210, 255, 0.19)", "#78D6FF"],
  },
  systemOrange: {
    light: ["rgba(255, 149, 0, 0.13)", "#B86200"],
    dark: ["rgba(255, 159, 10, 0.20)", "#FFB84D"],
  },
  systemYellow: {
    light: ["rgba(235, 180, 0, 0.14)", "#996F00"],
    dark: ["rgba(255, 214, 10, 0.19)", "#FFE066"],
  },
  systemRed: {
    light: ["rgba(255, 59, 48, 0.11)", "#C92A20"],
    dark: ["rgba(255, 69, 58, 0.20)", "#FF7A70"],
  },
  systemPink: {
    light: ["rgba(255, 45, 85, 0.11)", "#C81E46"],
    dark: ["rgba(255, 55, 95, 0.20)", "#FF7A96"],
  },
  systemBrown: {
    light: ["rgba(162, 132, 94, 0.14)", "#7A5B36"],
    dark: ["rgba(172, 142, 104, 0.22)", "#D4B48C"],
  },
  systemGray: {
    light: ["rgba(142, 142, 147, 0.13)", "#636366"],
    dark: ["rgba(142, 142, 147, 0.22)", "#AEAEB2"],
  },
};

const styles = StyleSheet.create({
  face: { overflow: "hidden", alignItems: "center", justifyContent: "center" },
  measuring: { opacity: 0 },
  edge: { borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(0, 0, 0, 0.1)" },
});
