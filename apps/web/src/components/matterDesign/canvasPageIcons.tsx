import {
  CANVAS_PAGE_ICONS,
  type CanvasPageIcon,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import type { useGT } from "gt-react";
import {
  ArchiveIcon,
  ChartColumnIcon,
  ChartLineIcon,
  ChartPieIcon,
  ClipboardListIcon,
  ComponentIcon,
  FileIcon,
  ImageIcon,
  LayoutDashboardIcon,
  LightbulbIcon,
  PenLineIcon,
  PresentationIcon,
  SmartphoneIcon,
  SplineIcon,
  SwatchBookIcon,
  TableIcon,
  type LucideIcon,
  type LucideProps,
} from "lucide-react";
import { createElement } from "react";

/** The stored keys never change; only the glyph each one draws does. */
const GLYPHS: Record<CanvasPageIcon, LucideIcon> = {
  pen: PenLineIcon,
  bezier: SplineIcon,
  image: ImageIcon,
  table: TableIcon,
  slides: PresentationIcon,
  plan: ClipboardListIcon,
  swatch: SwatchBookIcon,
  "bar-chart": ChartColumnIcon,
  "line-chart": ChartLineIcon,
  "pie-chart": ChartPieIcon,
  phone: SmartphoneIcon,
  dashboard: LayoutDashboardIcon,
  components: ComponentIcon,
  sparkle: LightbulbIcon,
  archive: ArchiveIcon,
};

/** A page icon's name in the Page icon menu. */
export function canvasPageIconLabel(icon: CanvasPageIcon, gt: ReturnType<typeof useGT>): string {
  const labels: Record<CanvasPageIcon, string> = {
    pen: gt({ context: "page icon" })`Sketch`,
    bezier: gt({ context: "page icon" })`Paths`,
    image: gt({ context: "page icon" })`Pictures`,
    table: gt({ context: "page icon" })`Data`,
    slides: gt({ context: "page icon" })`Slides`,
    plan: gt({ context: "page icon" })`Plan`,
    swatch: gt({ context: "page icon" })`Colors`,
    "bar-chart": gt({ context: "page icon" })`Bar chart`,
    "line-chart": gt({ context: "page icon" })`Line chart`,
    "pie-chart": gt({ context: "page icon" })`Pie chart`,
    phone: gt({ context: "page icon" })`Mobile`,
    dashboard: gt({ context: "page icon" })`Dashboard`,
    components: gt({ context: "page icon" })`Components`,
    sparkle: gt({ context: "page icon" })`Ideas`,
    archive: gt({ context: "page icon" })`Parked`,
  };
  return labels[icon];
}

/** The icons the Page icon menu offers, in order. */
export const CANVAS_PAGE_ICON_OPTIONS: readonly CanvasPageIcon[] = CANVAS_PAGE_ICONS;

const isPageIcon = (icon: string | undefined): icon is CanvasPageIcon =>
  icon !== undefined && Object.hasOwn(GLYPHS, icon);

/** A page's icon in the page lists; the default page icon when unset or unknown to this client. */
export function CanvasPageGlyph({
  icon,
  className,
}: {
  icon: string | undefined;
  className?: string | undefined;
}) {
  if (!isPageIcon(icon)) return <FileIcon className={className} />;
  const props: LucideProps & { "data-canvas-page-icon": string } = {
    ...(className === undefined ? {} : { className }),
    "data-canvas-page-icon": icon,
  };
  return createElement(GLYPHS[icon], props);
}
