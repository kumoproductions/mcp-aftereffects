// Offline coverage for the fixes that came out of user reports against 0.3.2.
// The generated JSX is plain ES3, so each operation runs here under a stub
// `AE`; the helpers are extracted from the real sources and run the same way.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { getOp } from "../src/registry.js";
import "../src/operations/index.js";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const HELPERS = read("../jsx/helpers.jsx");
const SERVE = read("../jsx/serve.jsx");
const AGENT = read("../jsx/agent.jsx");

/** Source text of the statement introduced by `header`, up to its closing brace. */
function extractFunction(src: string, header: string): string {
  const start = src.indexOf(header);
  if (start === -1) throw new Error(`not found in source: ${header}`);
  let depth = 0;
  for (let i = start; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`unterminated: ${header}`);
}

// ---------------------------------------------------------------------------
// Operations that work on several layers: ok only when every layer is.
// ---------------------------------------------------------------------------

type PerLayer = {
  ok: boolean;
  error: string | null;
  layers: Array<{ name: string; ok: boolean }>;
};

class ShapeLayer {
  constructor(public name: string) {}
  index = 1;
  property() {
    return {};
  }
}

function runOp(operation: string, args: Record<string, unknown>, ae: Record<string, unknown>) {
  const jsx = getOp(operation)!.toJsx(args);
  const AE = {
    findCompByNameOrId: () => ({}),
    errText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
    ...ae,
  };
  return new Function("AE", "ShapeLayer", jsx)(AE, ShapeLayer) as PerLayer;
}

describe("per-layer operations report a failed layer as a failed call", () => {
  it("property.set", () => {
    // Every path segment resolves; the write is what fails.
    const layer = (name: string) => {
      const node: { name: string; owner: string; property: () => unknown } = {
        name,
        owner: name,
        property: () => node,
      };
      return node;
    };
    const AE = {
      resolveLayers: () => [layer("A"), layer("B")],
      writeValue: (node: { owner: string }) => {
        if (node.owner === "B") throw new Error("value out of range");
        return { separated: false };
      },
    };
    const res = runOp(
      "property.set",
      { comp: "Main", layer: "all", property: ["Effects", "Stroke", "Brush Hardness"], value: 5 },
      AE,
    );
    expect(res.ok).toBe(false);
    expect(res.error).toBe("1 of 2 layers failed");
    expect(res.layers.map((l) => l.ok)).toEqual([true, false]);

    const good = runOp(
      "property.set",
      { comp: "Main", layer: "A", property: ["Transform", "Opacity"], value: 50 },
      { ...AE, resolveLayers: () => [layer("A")] },
    );
    expect(good).toMatchObject({ ok: true, error: null, count: 1 });
  });

  it("transform.set", () => {
    const layer = (name: string, fails: boolean) => ({
      name,
      transform: {
        opacity: {
          setValue: () => {
            if (fails) throw new Error("no opacity on a camera");
          },
        },
      },
    });
    const res = runOp(
      "transform.set",
      { comp: "Main", layer: "all", opacity: 50 },
      { resolveLayers: () => [layer("Solid", false), layer("Camera", true)] },
    );
    expect(res.ok).toBe(false);
    expect(res.error).toBe("1 of 2 layers failed");
    expect(res.layers).toEqual([
      { name: "Solid", ok: true, warnings: [] },
      { name: "Camera", ok: false, warnings: ["opacity: no opacity on a camera"] },
    ]);
  });

  it("layer.set_props", () => {
    const locked = { name: "Locked" };
    Object.defineProperty(locked, "label", {
      set() {
        throw new Error("layer is locked");
      },
    });
    const res = runOp(
      "layer.set_props",
      { comp: "Main", layer: "all", props: { label: 5 } },
      {
        resolveLayers: () => [{ name: "Free" }, locked],
        coerceLayerPropValue: (_k: string, v: unknown) => v,
      },
    );
    expect(res.ok).toBe(false);
    expect(res.layers.map((l) => l.ok)).toEqual([true, false]);
  });

  it("shape operations skip layers that are not shape layers, and fail only when none is", () => {
    const AE = { recolorContents: () => ({ changed: 2, visited: 3 }) };
    const mixed = runOp(
      "shape.recolor",
      { comp: "Main", layer: "all", color: [1, 0, 0] },
      { ...AE, resolveLayers: () => [new ShapeLayer("Logo"), { name: "Solid", index: 2 }] },
    );
    expect(mixed).toMatchObject({ ok: true, changed: 2, skipped: 1 });
    // No `ok: false` on the skipped entry: batch.run would count it as a failure.
    expect(mixed.layers[1]).toEqual({ index: 2, name: "Solid", skipped: "not a shape layer" });

    const none = runOp(
      "shape.recolor",
      { comp: "Main", layer: "Solid", color: [1, 0, 0] },
      { ...AE, resolveLayers: () => [{ name: "Solid", index: 2 }] },
    );
    expect(none.ok).toBe(false);
    expect(none.error).toBe("none of the 1 matched layers is a shape layer");
  });
});

// ---------------------------------------------------------------------------
// shape.add_repeater
// ---------------------------------------------------------------------------

describe("shape.add_repeater", () => {
  it("addresses the opacities by the match names After Effects uses", () => {
    const jsx = getOp("shape.add_repeater")!.toJsx({
      comp: "Main",
      layer: 1,
      groupIndex: 1,
      copies: 4,
      startOpacity: 100,
      endOpacity: 20,
    });
    // Verified with a property dump on AE 27.0.1: Start/End Opacity are
    // "Opacity 1" / "Opacity 2"; the display-name-shaped match names resolve
    // to null.
    expect(jsx).toContain('"ADBE Vector Repeater Opacity 1").setValue(100)');
    expect(jsx).toContain('"ADBE Vector Repeater Opacity 2").setValue(20)');
    expect(jsx).not.toContain("Repeater Start Opacity");
    expect(jsx).not.toContain("Repeater End Opacity");
  });
});

// ---------------------------------------------------------------------------
// Queue renders run outside the request's undo group
// ---------------------------------------------------------------------------

function loadRenderQueue(app: unknown, aeMcp: unknown): () => void {
  const body = extractFunction(HELPERS, "AE.renderQueue = function () {");
  return new Function("app", "AE_MCP", `var AE = {}; ${body}; return AE.renderQueue;`)(
    app,
    aeMcp,
  ) as () => void;
}

function fakeApp(render: () => void = () => {}) {
  const calls: string[] = [];
  const app = {
    beginUndoGroup: (label: string) => calls.push(`begin:${label}`),
    endUndoGroup: () => calls.push("end"),
    project: {
      renderQueue: {
        render: () => {
          calls.push("render");
          render();
        },
      },
    },
  };
  return { app, calls };
}

describe("AE.renderQueue", () => {
  it("closes the request's undo group for the render and reopens it", () => {
    const { app, calls } = fakeApp();
    loadRenderQueue(app, { undoGroup: { open: true, label: "mcp-aftereffects: render.start" } })();
    expect(calls).toEqual(["end", "render", "begin:mcp-aftereffects: render.start"]);
  });

  it("reopens the group when the render throws, so the caller's endUndoGroup balances", () => {
    const { app, calls } = fakeApp(() => {
      throw new Error("Directory does not exist");
    });
    const renderQueue = loadRenderQueue(app, { undoGroup: { open: true, label: "L" } });
    expect(renderQueue).toThrow("Directory does not exist");
    expect(calls).toEqual(["end", "render", "begin:L"]);
  });

  it("just renders when no group is open (undoGroup: false requests, plain scripts)", () => {
    const { app, calls } = fakeApp();
    loadRenderQueue(app, { undoGroup: null })();
    loadRenderQueue(app, undefined)();
    expect(calls).toEqual(["render", "render"]);
  });

  it("is what the render operations call", () => {
    for (const [name, args] of [
      ["render.start", {}],
      [
        "render.variants",
        { comp: "Main", outputPath: "C:/out/{name}.mov", variants: [{ name: "a", sets: [] }] },
      ],
    ] as const) {
      const jsx = getOp(name)!.toJsx(args as Record<string, unknown>);
      // As a statement; the comments still mention rq.render().
      expect(jsx, name).not.toMatch(/^\s*rq\.render\(\);/m);
      expect(jsx, name).toContain("AE.renderQueue();");
    }
  });

  it("the request wrapper publishes its undo group and withdraws it", () => {
    const open = SERVE.indexOf("AE_MCP.undoGroup = { open: true, label: undoLabel };");
    const begin = SERVE.indexOf("app.beginUndoGroup(undoLabel);");
    const clear = SERVE.indexOf("AE_MCP.undoGroup = null;");
    const end = SERVE.indexOf("try { app.endUndoGroup(); }");
    expect(begin).toBeGreaterThan(-1);
    expect(open).toBeGreaterThan(begin);
    expect(clear).toBeGreaterThan(open);
    expect(end).toBeGreaterThan(clear);
  });
});

// ---------------------------------------------------------------------------
// egp.export_mogrt
// ---------------------------------------------------------------------------

describe("egp.export_mogrt", () => {
  const jsx = getOp("egp.export_mogrt")!.toJsx({ comp: "Main", path: "C:/out" });

  it("reads the template name before exporting (the export invalidates the comp)", () => {
    expect(jsx.indexOf("motionGraphicsTemplateName")).toBeLessThan(
      jsx.indexOf("_comp.exportAsMotionGraphicsTemplate(true"),
    );
  });

  it("returns the raw API value and accepts a file written by this call", () => {
    expect(jsx).toContain("apiReturn: _res");
    expect(jsx).toContain("ok: _res === true || _written");
  });

  it("refuses a template with no controllers instead of returning a bare false", () => {
    expect(jsx).toContain("if (_ctrlCount === 0)");
  });

  it("refuses an unsaved project before After Effects can prompt for it", () => {
    const guard = jsx.indexOf("if (!app.project.file || app.project.dirty)");
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(jsx.indexOf("_comp.exportAsMotionGraphicsTemplate(true"));
  });
});

// ---------------------------------------------------------------------------
// The resident agent stays out of aerender
// ---------------------------------------------------------------------------

describe("agent.jsx", () => {
  it("returns before doing anything when the UI is suppressed (aerender)", () => {
    const entry = AGENT.indexOf("(function agentEntry() {");
    const guard = AGENT.indexOf("if (app.isUISuppressed === true) return;");
    const firstWork = AGENT.indexOf("var AGENT_VERSION");
    expect(entry).toBeGreaterThan(-1);
    expect(guard).toBeGreaterThan(entry);
    expect(guard).toBeLessThan(firstWork);
  });
});
