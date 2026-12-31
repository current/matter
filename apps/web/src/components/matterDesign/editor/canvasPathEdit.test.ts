import type { DesignFrame, DesignLayer } from "@t3tools/contracts/matterDesign/designCanvas";
import { describe, expect, it } from "vite-plus/test";
import { pathEditOperations, svgPathIds } from "./canvasPathEdit";
import { parsePathData } from "./canvasPenTool";

const element = (
  id: string,
  tag: string,
  attributes: Record<string, string>,
  children: string[] = [],
): DesignLayer => ({ id, type: "element", tag, attributes, children });

const frameOf = (nodes: DesignLayer[], roots = ["svg"]): DesignFrame => ({
  id: "f1",
  title: "Frame",
  x: 0,
  y: 0,
  width: 400,
  height: 300,
  revision: 1,
  layers: { roots, nodes },
});

// As the pen tool draws one: 1:1, its viewBox at 0,0 the size of the path.
const drawn = () =>
  frameOf([
    element(
      "svg",
      "svg",
      {
        viewBox: "0 0 100 50",
        style: "position:absolute;left:40px;top:30px;width:100px;height:50px;overflow:visible",
      },
      ["path"],
    ),
    element("path", "path", { d: "M0 0 L100 0 L100 50", fill: "none", stroke: "#000000" }),
  ]);

describe("saving an edited path", () => {
  it("refits a drawn path's SVG so the path stays where it is on the canvas", () => {
    // The first anchor dragged up and left by 10 (in the SVG's own units).
    const operations = pathEditOperations(
      drawn(),
      { layerId: "svg", pathId: "path" },
      parsePathData("M-10 -10 L100 0 L100 50"),
    );
    expect(operations).toEqual([
      { type: "set_attributes", nodeId: "path", attributes: { d: "M0 0 L110 10 L110 60" } },
      { type: "set_attributes", nodeId: "svg", attributes: { viewBox: "0 0 110 60" } },
      {
        type: "set_styles",
        nodeId: "svg",
        styles: { left: "30px", top: "20px", width: "110px", height: "60px" },
      },
    ]);
  });

  it("keeps the size attributes in step when the SVG has them", () => {
    const frame = drawn();
    const svg = frame.layers.nodes[0] as Extract<DesignLayer, { type: "element" }>;
    const sized: DesignFrame = {
      ...frame,
      layers: {
        ...frame.layers,
        nodes: [
          { ...svg, attributes: { ...svg.attributes, width: "100", height: "50" } },
          frame.layers.nodes[1]!,
        ],
      },
    };
    const operations = pathEditOperations(
      sized,
      { layerId: "svg", pathId: "path" },
      parsePathData("M0 0 L120 0 L120 50"),
    );
    expect(operations[1]).toEqual({
      type: "set_attributes",
      nodeId: "svg",
      attributes: { viewBox: "0 0 120 50", width: "120", height: "50" },
    });
  });

  it("only rewrites the data of a scaled icon or an SVG with several shapes", () => {
    const icon = frameOf([
      element("svg", "svg", { viewBox: "0 0 24 24", style: "width:48px;height:48px" }, [
        "path",
        "dot",
      ]),
      element("path", "path", { d: "M2 2 L22 22" }),
      element("dot", "path", { d: "M12 12 L12.01 12" }),
    ]);
    expect(svgPathIds(icon, "svg")).toEqual(["path", "dot"]);
    expect(
      pathEditOperations(
        icon,
        { layerId: "svg", pathId: "path" },
        parsePathData("M2.123 2 L30 22"),
      ),
    ).toEqual([{ type: "set_attributes", nodeId: "path", attributes: { d: "M2.12 2 L30 22" } }]);
  });
});
