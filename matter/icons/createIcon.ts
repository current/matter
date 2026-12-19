// The generated module supplies createElement because React resolves from apps/web.
export function createIcon(
  createElement: (type: string, props: Record<string, unknown>) => unknown,
  name: string,
  body: string,
) {
  const baseClassName = `lucide lucide-${name
    .replace(/Icon$/, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase()}`;
  const markup = { __html: body };

  function MatterIcon({
    size = 24,
    color = "currentColor",
    className,
    children: _children,
    strokeWidth: _strokeWidth,
    absoluteStrokeWidth: _absoluteStrokeWidth,
    fill: _fill,
    ...rest
  }: Record<string, unknown>) {
    return createElement("svg", {
      xmlns: "http://www.w3.org/2000/svg",
      "aria-hidden": rest["aria-label"] === undefined ? "true" : undefined,
      ...rest,
      width: size,
      height: size,
      viewBox: "0 0 24 24",
      color,
      className: typeof className === "string" ? `${baseClassName} ${className}` : baseClassName,
      dangerouslySetInnerHTML: markup,
    });
  }
  MatterIcon.displayName = name;
  return MatterIcon;
}
