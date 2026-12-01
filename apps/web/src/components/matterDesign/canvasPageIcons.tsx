import { CANVAS_PAGE_ICONS, type CanvasPageIcon } from "@t3tools/contracts";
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
    pen: gt("Sketch", { $context: "page icon" }),
    bezier: gt("Paths", { $context: "page icon" }),
    image: gt("Pictures", { $context: "page icon" }),
    table: gt("Data", { $context: "page icon" }),
    slides: gt("Slides", { $context: "page icon" }),
    plan: gt("Plan", { $context: "page icon" }),
    swatch: gt("Colors", { $context: "page icon" }),
    "bar-chart": gt("Bar chart", { $context: "page icon" }),
    "line-chart": gt("Line chart", { $context: "page icon" }),
    "pie-chart": gt("Pie chart", { $context: "page icon" }),
    phone: gt("Mobile", { $context: "page icon" }),
    dashboard: gt("Dashboard", { $context: "page icon" }),
    components: gt("Components", { $context: "page icon" }),
    sparkle: gt("Ideas", { $context: "page icon" }),
    archive: gt("Parked", { $context: "page icon" }),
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
