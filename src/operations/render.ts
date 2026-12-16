// Render queue operations.

import { registerOp, jsxFail, jsxVal, jsxCompPreamble } from "../registry.js";

registerOp({
  name: "render.add_to_queue",
  category: "render",
  description: "Add a composition to the render queue. Optionally set output path.",
  params: [
    { name: "comp", type: "any", description: "Comp name or id", required: true },
    {
      name: "outputPath",
      type: "string",
      description: "Output file path (optional, sets on the first output module)",
      required: false,
    },
  ],
  toJsx(args) {
    const outputPathJsx = args.outputPath
      ? `
                try {
                    _rqi.outputModules[1].file = AE.ensureParentDir(${jsxVal(args.outputPath)});
                    _result.outputPath = ${jsxVal(args.outputPath)};
                } catch(e) { _result.outputWarning = "could not set output path: " + AE.errText(e); }
            `
      : "";
    return `
            ${jsxCompPreamble(args)}
            var _rqi = app.project.renderQueue.items.add(_comp);
            var _result = { ok: true, queueIndex: app.project.renderQueue.numItems, compName: _comp.name };
            ${outputPathJsx}
            return _result;
        `;
  },
});

registerOp({
  name: "render.start",
  category: "render",
  description:
    "Start rendering the render queue. Blocks until complete. Missing output directories are created first (AE itself fails with 'Directory does not exist'). The render runs outside the call's undo group, so inside a batch.run the steps before and after it are separate undo steps.",
  params: [],
  toJsx() {
    return `
            var rq = app.project.renderQueue;
            if (rq.numItems === 0) return { ok: false, error: "render queue is empty" };
            // AE does not create output folders — rq.render() dies with
            // "Directory does not exist" — so create them for every item that
            // is going to render. ae_render_frame already behaved this way.
            for (var _ri = 1; _ri <= rq.numItems; _ri++) {
                try {
                    var _it = rq.item(_ri);
                    if (!_it.render) continue;
                    for (var _oi = 1; _oi <= _it.numOutputModules; _oi++) {
                        var _f = _it.outputModule(_oi).file;
                        if (_f) AE.ensureParentDir(_f);
                    }
                } catch (eDir) { /* creation failures surface from render() itself */ }
            }
            // Not rq.render(): the render must run outside the undo group.
            AE.renderQueue();
            return { ok: true, rendered: rq.numItems };
        `;
  },
});

registerOp({
  name: "render.clear_queue",
  category: "render",
  description: "Remove all items from the render queue.",
  params: [],
  toJsx() {
    return `
            var rq = app.project.renderQueue;
            var removed = 0;
            while (rq.numItems > 0) {
                rq.item(1).remove();
                removed++;
            }
            return { ok: true, removed: removed };
        `;
  },
});

/** Resolve `_rqi` from an optional queueIndex arg (default: last item). */
function jsxRqItemPreamble(args: Record<string, unknown>): string {
  return `
        var rq = app.project.renderQueue;
        if (rq.numItems === 0) return { ok: false, error: "render queue is empty" };
        var _qi = ${jsxVal(args.queueIndex ?? null)};
        if (_qi === null) _qi = rq.numItems;
        if (_qi < 1 || _qi > rq.numItems) return { ok: false, error: "queue index out of range (1-" + rq.numItems + ")" };
        var _rqi = rq.item(_qi);
    `;
}

registerOp({
  name: "render.set_output",
  category: "render",
  description:
    "Configure a render-queue item: render/output templates, output path, time span, render flag, skipFrames, logType, postRenderAction. Discover template names with render.list_templates; raw settings via render.get_settings / render.set_settings.",
  params: [
    {
      name: "queueIndex",
      type: "number",
      description: "1-based queue item index (default: last item)",
      required: false,
    },
    {
      name: "renderTemplate",
      type: "string",
      description: 'Render settings template name (e.g. "Best Settings", "Draft Settings")',
      required: false,
    },
    {
      name: "outputTemplate",
      type: "string",
      description: 'Output module template name (e.g. "Lossless", "High Quality")',
      required: false,
    },
    { name: "outputPath", type: "string", description: "Output file path", required: false },
    {
      name: "timeSpanStart",
      type: "number",
      description: "Render span start in seconds (comp time)",
      required: false,
    },
    {
      name: "timeSpanDuration",
      type: "number",
      description: "Render span duration in seconds",
      required: false,
    },
    {
      name: "outputModuleIndex",
      type: "number",
      description: "1-based output module index (default 1)",
      required: false,
      default: 1,
    },
    {
      name: "render",
      type: "boolean",
      description: "Whether this item renders when the queue starts (the Render checkbox)",
      required: false,
    },
    {
      name: "skipFrames",
      type: "number",
      description: "Render every Nth frame (0 = every frame)",
      required: false,
    },
    {
      name: "logType",
      type: "string",
      description: "errorsOnly|errorsAndSettings|errorsAndPerFrameInfo",
      required: false,
    },
    {
      name: "postRenderAction",
      type: "string",
      description: "none|import|importAndReplaceUsage|setProxy (on the output module)",
      required: false,
    },
    {
      name: "includeSourceXMP",
      type: "boolean",
      description: "Embed source-footage XMP metadata in the output",
      required: false,
    },
    {
      name: "queueItemNotify",
      type: "boolean",
      description: "Per-item Notify checkbox (AE 22.0+)",
      required: false,
    },
    {
      name: "queueNotify",
      type: "boolean",
      description: "QUEUE-WIDE Notify checkbox (RenderQueue.queueNotify, AE 22.0+)",
      required: false,
    },
  ],
  toJsx(args) {
    const rqiSets: string[] = [];
    if (args.queueNotify !== undefined)
      rqiSets.push(
        `try { rq.queueNotify = ${jsxVal(args.queueNotify)}; } catch (eQq) { _w.push("queueNotify (AE 22.0+): " + AE.errText(eQq)); }`,
      );
    if (args.renderTemplate !== undefined)
      rqiSets.push(`_applyTpl(_rqi, ${jsxVal(args.renderTemplate)}, "renderTemplate");`);
    if (args.timeSpanStart !== undefined)
      rqiSets.push(
        `try { _rqi.timeSpanStart = ${jsxVal(args.timeSpanStart)}; } catch (eTs) { _w.push("timeSpanStart: " + AE.errText(eTs)); }`,
      );
    if (args.timeSpanDuration !== undefined)
      rqiSets.push(
        `try { _rqi.timeSpanDuration = ${jsxVal(args.timeSpanDuration)}; } catch (eTd) { _w.push("timeSpanDuration: " + AE.errText(eTd)); }`,
      );
    if (args.render !== undefined)
      rqiSets.push(
        `try { _rqi.render = ${jsxVal(args.render)}; } catch (eRf) { _w.push("render: " + AE.errText(eRf)); }`,
      );
    if (args.skipFrames !== undefined)
      rqiSets.push(
        `try { _rqi.skipFrames = ${jsxVal(args.skipFrames)}; } catch (eSk) { _w.push("skipFrames: " + AE.errText(eSk)); }`,
      );
    if (args.logType !== undefined)
      rqiSets.push(`
                try {
                    var _ltMap = { "errorsOnly": LogType.ERRORS_ONLY, "errorsAndSettings": LogType.ERRORS_AND_SETTINGS, "errorsAndPerFrameInfo": LogType.ERRORS_AND_PER_FRAME_INFO };
                    if (_ltMap.hasOwnProperty(${jsxVal(args.logType)})) {
                        _rqi.logType = _ltMap[${jsxVal(args.logType)}];
                    } else { _w.push("logType: unknown value " + ${jsxVal(args.logType)}); }
                } catch (eLt) { _w.push("logType: " + AE.errText(eLt)); }
            `);
    if (args.queueItemNotify !== undefined)
      rqiSets.push(
        `try { _rqi.queueItemNotify = ${jsxVal(args.queueItemNotify)}; } catch (eQn) { _w.push("queueItemNotify (AE 22.0+): " + AE.errText(eQn)); }`,
      );
    const omSets: string[] = [];
    if (args.outputTemplate !== undefined)
      omSets.push(`_applyTpl(_om, ${jsxVal(args.outputTemplate)}, "outputTemplate");`);
    if (args.outputPath !== undefined)
      omSets.push(
        `try { _om.file = AE.ensureParentDir(${jsxVal(args.outputPath)}); } catch (eOp) { _w.push("outputPath: " + AE.errText(eOp)); }`,
      );
    if (args.postRenderAction !== undefined)
      omSets.push(`
                try {
                    var _praMap = { "none": PostRenderAction.NONE, "import": PostRenderAction.IMPORT, "importAndReplaceUsage": PostRenderAction.IMPORT_AND_REPLACE_USAGE, "setProxy": PostRenderAction.SET_PROXY };
                    if (_praMap.hasOwnProperty(${jsxVal(args.postRenderAction)})) {
                        _om.postRenderAction = _praMap[${jsxVal(args.postRenderAction)}];
                    } else { _w.push("postRenderAction: unknown value " + ${jsxVal(args.postRenderAction)}); }
                } catch (ePa) { _w.push("postRenderAction: " + AE.errText(ePa)); }
            `);
    if (args.includeSourceXMP !== undefined)
      omSets.push(
        `try { _om.includeSourceXMP = ${jsxVal(args.includeSourceXMP)}; } catch (eXm) { _w.push("includeSourceXMP: " + AE.errText(eXm)); }`,
      );
    return `
            ${jsxRqItemPreamble(args)}
            var _w = [];
            // Template names are LOCALIZED ("Lossless" does not exist on a
            // Japanese AE). Exact name first, then a case-insensitive scan of
            // the target's own template list; when nothing matches, the
            // warning carries that list so the caller can self-correct
            // without a separate render.list_templates round trip.
            function _applyTpl(target, name, label) {
                try { target.applyTemplate(name); return; } catch (eT1) {}
                var _avail = [];
                try { _avail = target.templates; } catch (eT2) {}
                var _want = String(name).toLowerCase();
                for (var _ti = 0; _ti < _avail.length; _ti++) {
                    if (String(_avail[_ti]).toLowerCase() === _want) {
                        try { target.applyTemplate(_avail[_ti]); return; } catch (eT3) {}
                    }
                }
                _w.push(label + ": no template named '" + name + "' — available: " + _avail.join(" | "));
            }
            ${rqiSets.join("\n")}
            var _om = null;
            try { _om = _rqi.outputModule(${jsxVal(args.outputModuleIndex ?? 1)}); } catch (eOm) {}
            if (!_om) return { ok: false, error: "no output module at index " + ${jsxVal(args.outputModuleIndex ?? 1)} };
            ${omSets.join("\n")}
            return {
                ok: true,
                queueIndex: _qi,
                comp: _rqi.comp.name,
                timeSpanStart: _rqi.timeSpanStart,
                timeSpanDuration: _rqi.timeSpanDuration,
                outputPath: _om.file ? _om.file.fsName.replace(/\\\\/g, "/") : null,
                warnings: _w
            };
        `;
  },
});

registerOp({
  name: "render.get_settings",
  category: "render",
  readOnly: true,
  description:
    "Read the raw render settings of a queue item and the settings of each of its output modules (getSettings, AE 13.0+). format 'settable' returns only keys accepted by render.set_settings / render.set_om_settings.",
  params: [
    {
      name: "queueIndex",
      type: "number",
      description: "1-based queue item index (default: last item)",
      required: false,
    },
    {
      name: "format",
      type: "string",
      description: "settable|all (default settable)",
      required: false,
      default: "settable",
    },
  ],
  toJsx(args) {
    return `
            ${jsxRqItemPreamble(args)}
            if (typeof _rqi.getSettings !== "function") return { ok: false, error: "getSettings needs AE 13.0+" };
            var _fmt = ${jsxVal(args.format ?? "settable")} === "all" ? GetSettingsFormat.STRING : GetSettingsFormat.STRING_SETTABLE;
            var _rs = null;
            try { _rs = _rqi.getSettings(_fmt); } catch (eRs) { return { ok: false, error: "getSettings failed: " + AE.errText(eRs) }; }
            var _oms = [];
            for (var _o = 1; _o <= _rqi.numOutputModules; _o++) {
                var _om = _rqi.outputModule(_o);
                var _os = null;
                try { _os = _om.getSettings(_fmt); } catch (eOs) {}
                _oms.push({ index: _o, name: AE.safeGet(function () { return _om.name; }, null), settings: _os });
            }
            return { ok: true, queueIndex: _qi, comp: _rqi.comp ? _rqi.comp.name : null, renderSettings: _rs, outputModules: _oms };
        `;
  },
});

registerOp({
  name: "render.set_settings",
  category: "render",
  description:
    'Set raw render settings on a queue item (RenderQueueItem.setSettings, AE 13.0+), e.g. { "Quality": "Best", "Resolution": "Half" }. Discover valid keys/values with render.get_settings.',
  params: [
    {
      name: "queueIndex",
      type: "number",
      description: "1-based queue item index (default: last item)",
      required: false,
    },
    {
      name: "settings",
      type: "object",
      description: "Key/value map from render.get_settings format 'settable'",
      required: true,
    },
  ],
  toJsx(args) {
    return `
            ${jsxRqItemPreamble(args)}
            if (typeof _rqi.setSettings !== "function") return { ok: false, error: "setSettings needs AE 13.0+" };
            try { _rqi.setSettings(${jsxVal(args.settings)}); } catch (eSs) { return { ok: false, error: "setSettings failed: " + AE.errText(eSs) }; }
            var _after = null;
            try { _after = _rqi.getSettings(GetSettingsFormat.STRING_SETTABLE); } catch (eAf) {}
            return { ok: true, queueIndex: _qi, renderSettings: _after };
        `;
  },
});

registerOp({
  name: "render.set_om_settings",
  category: "render",
  description:
    'Set raw output-module settings on a queue item (OutputModule.setSettings, AE 13.0+), e.g. { "Format": "QuickTime", "Channels": "RGB + Alpha" }. Discover valid keys/values with render.get_settings.',
  params: [
    {
      name: "queueIndex",
      type: "number",
      description: "1-based queue item index (default: last item)",
      required: false,
    },
    {
      name: "outputModuleIndex",
      type: "number",
      description: "1-based output module index (default 1)",
      required: false,
      default: 1,
    },
    {
      name: "settings",
      type: "object",
      description: "Key/value map from render.get_settings format 'settable'",
      required: true,
    },
  ],
  toJsx(args) {
    return `
            ${jsxRqItemPreamble(args)}
            var _om = null;
            try { _om = _rqi.outputModule(${jsxVal(args.outputModuleIndex ?? 1)}); } catch (eOm) {}
            if (!_om) return { ok: false, error: "no output module at index " + ${jsxVal(args.outputModuleIndex ?? 1)} };
            if (typeof _om.setSettings !== "function") return { ok: false, error: "setSettings needs AE 13.0+" };
            try { _om.setSettings(${jsxVal(args.settings)}); } catch (eSs) { return { ok: false, error: "setSettings failed: " + AE.errText(eSs) }; }
            var _after = null;
            try { _after = _om.getSettings(GetSettingsFormat.STRING_SETTABLE); } catch (eAf) {}
            return { ok: true, queueIndex: _qi, outputModuleIndex: ${jsxVal(args.outputModuleIndex ?? 1)}, settings: _after };
        `;
  },
});

registerOp({
  name: "render.remove_item",
  category: "render",
  description:
    "Remove ONE item from the render queue by its 1-based index (render.clear_queue removes all).",
  params: [
    {
      name: "queueIndex",
      type: "number",
      description: "1-based queue item index (explicit — no default for a destructive op)",
      required: true,
    },
  ],
  toJsx(args) {
    return `
            ${jsxRqItemPreamble(args)}
            var _compName = _rqi.comp ? _rqi.comp.name : null;
            try { _rqi.remove(); } catch (eRm) { return { ok: false, error: "remove failed: " + AE.errText(eRm) }; }
            return { ok: true, removed: _compName, remaining: rq.numItems };
        `;
  },
});

registerOp({
  name: "render.duplicate_item",
  category: "render",
  description:
    "Duplicate a render-queue item (RenderQueueItem.duplicate) — e.g. to render the same comp with a second settings/output combination.",
  params: [
    {
      name: "queueIndex",
      type: "number",
      description: "1-based queue item index (default: last item)",
      required: false,
    },
  ],
  toJsx(args) {
    return `
            ${jsxRqItemPreamble(args)}
            var _dup = null;
            try { _dup = _rqi.duplicate(); } catch (eDp) { return { ok: false, error: "duplicate failed: " + AE.errText(eDp) }; }
            return { ok: true, comp: _dup.comp ? _dup.comp.name : null, numItems: rq.numItems };
        `;
  },
});

registerOp({
  name: "render.list_templates",
  category: "render",
  readOnly: true,
  description:
    "List available render-settings templates and output-module templates. The render queue must have at least one item (templates are read from a queue item).",
  params: [],
  toJsx() {
    return `
            var rq = app.project.renderQueue;
            if (rq.numItems === 0) return { ok: false, error: "add a comp to the render queue first (render.add_to_queue) — templates are read from a queue item" };
            var _rqi = rq.item(1);
            var _render = [];
            var _output = [];
            try { _render = _rqi.templates; } catch (eR) {}
            try { _output = _rqi.outputModule(1).templates; } catch (eO) {}
            return { ok: true, renderTemplates: _render, outputTemplates: _output };
        `;
  },
});

registerOp({
  name: "render.status",
  category: "render",
  readOnly: true,
  description: "Report the render queue state: per-item status, time spans, and output paths.",
  params: [],
  toJsx() {
    return `
            var rq = app.project.renderQueue;
            var _statusNames = {};
            try {
                _statusNames[RQItemStatus.WILL_CONTINUE] = "WILL_CONTINUE";
                _statusNames[RQItemStatus.NEEDS_OUTPUT] = "NEEDS_OUTPUT";
                _statusNames[RQItemStatus.UNQUEUED] = "UNQUEUED";
                _statusNames[RQItemStatus.QUEUED] = "QUEUED";
                _statusNames[RQItemStatus.RENDERING] = "RENDERING";
                _statusNames[RQItemStatus.USER_STOPPED] = "USER_STOPPED";
                _statusNames[RQItemStatus.ERR_STOPPED] = "ERR_STOPPED";
                _statusNames[RQItemStatus.DONE] = "DONE";
            } catch (eSn) {}
            var _items = [];
            for (var _i = 1; _i <= rq.numItems; _i++) {
                var _rqi = rq.item(_i);
                var _outputs = [];
                try {
                    for (var _o = 1; _o <= _rqi.numOutputModules; _o++) {
                        var _f = _rqi.outputModule(_o).file;
                        _outputs.push(_f ? _f.fsName.replace(/\\\\/g, "/") : null);
                    }
                } catch (eOut) {}
                _items.push({
                    index: _i,
                    comp: _rqi.comp ? _rqi.comp.name : null,
                    status: _statusNames[_rqi.status] || String(_rqi.status),
                    render: _rqi.render,
                    timeSpanStart: _rqi.timeSpanStart,
                    timeSpanDuration: _rqi.timeSpanDuration,
                    elapsedSeconds: AE.safeGet(function () { return _rqi.elapsedSeconds; }, null),
                    outputs: _outputs
                });
            }
            return { ok: true, rendering: rq.rendering, numItems: rq.numItems, canQueueInAME: AE.safeGet(function () { return rq.canQueueInAME; }, false), items: _items };
        `;
  },
});

registerOp({
  name: "render.queue_in_ame",
  category: "render",
  description:
    "Send the render queue to Adobe Media Encoder (for H.264/HEVC etc.). Requires AME installed. renderImmediately=true starts the AME queue.",
  params: [
    {
      name: "renderImmediately",
      type: "boolean",
      description: "Start rendering in AME right away (default false)",
      required: false,
      default: false,
    },
  ],
  toJsx(args) {
    return `
            var rq = app.project.renderQueue;
            if (rq.numItems === 0) return { ok: false, error: "render queue is empty" };
            if (typeof rq.queueInAME !== "function") return { ok: false, error: "queueInAME not available (needs AE 14.0 / CC 2017+)" };
            var _can = false;
            try { _can = rq.canQueueInAME; } catch (eC) {}
            if (!_can) return { ok: false, error: "cannot queue in AME — is Adobe Media Encoder installed and at least one item queued?" };
            rq.queueInAME(${jsxVal(!!args.renderImmediately)});
            return { ok: true, sent: rq.numItems, renderImmediately: ${jsxVal(!!args.renderImmediately)} };
        `;
  },
});

registerOp({
  name: "render.variants",
  category: "render",
  description:
    "Render the same comp several times with different property values — a slider that switches a state, a text that changes per version — in ONE call. Each variant sets its values (static properties only; keyed ones are refused), renders through a temporary queue item to outputPath with {name}/{index} substituted, then the original values are restored. Other queue items are not rendered. Blocks until done: raise timeoutMs. Do not undo right after it: the values are already back, and each render splits the call into separate undo steps, so an undo would re-apply the last variant.",
  params: [
    { name: "comp", type: "any", description: "Comp name or id", required: true },
    {
      name: "variants",
      type: "array",
      description:
        '[{ name, sets: [{ layer, property, value }, …] }, …] — e.g. [{ name: "A", sets: [{ layer: "Ctrl", property: ["Effects","Slider Control","Slider"], value: 1 }] }]',
      required: true,
    },
    {
      name: "outputPath",
      type: "string",
      description: "Output file path template; {name} and {index} are replaced per variant",
      required: true,
    },
    {
      name: "renderTemplate",
      type: "string",
      description: "Render settings template name",
      required: false,
    },
    {
      name: "outputTemplate",
      type: "string",
      description: "Output module template name",
      required: false,
    },
    {
      name: "timeSpanStart",
      type: "number",
      description: "Render span start in seconds",
      required: false,
    },
    {
      name: "timeSpanDuration",
      type: "number",
      description: "Render span duration in seconds",
      required: false,
    },
  ],
  toJsx(args) {
    const variants = Array.isArray(args.variants) ? (args.variants as unknown[]) : [];
    if (variants.length === 0) {
      return jsxFail("variants must be a non-empty array");
    }
    for (const [i, v] of variants.entries()) {
      const variant = v as { name?: unknown; sets?: unknown };
      if (!variant || typeof variant !== "object" || typeof variant.name !== "string") {
        return jsxFail(`variants[${i}] needs a string name`);
      }
      if (!Array.isArray(variant.sets)) {
        return jsxFail(`variants[${i}].sets must be an array of { layer, property, value }`);
      }
      for (const [j, s] of (variant.sets as unknown[]).entries()) {
        const set = s as { layer?: unknown; property?: unknown; value?: unknown };
        if (
          !set ||
          typeof set !== "object" ||
          set.layer === undefined ||
          !Array.isArray(set.property) ||
          set.value === undefined
        ) {
          return jsxFail(`variants[${i}].sets[${j}] must be { layer, property: [path], value }`);
        }
      }
    }
    const template = String(args.outputPath);
    if (variants.length > 1 && !template.includes("{name}") && !template.includes("{index}")) {
      return jsxFail(
        "outputPath must contain {name} or {index} when rendering more than one variant, or every render overwrites the last",
      );
    }
    return `
            ${jsxCompPreamble(args)}
            var _variants = ${jsxVal(variants)};
            var _tpl = ${jsxVal(template)};
            var rq = app.project.renderQueue;
            // Only the temporary item may render: park every existing item.
            var _parked = [];
            for (var _pi = 1; _pi <= rq.numItems; _pi++) {
                var _ex = rq.item(_pi);
                var _was = false;
                try { _was = _ex.render; } catch (eR) {}
                _parked.push(_was);
                if (_was) { try { _ex.render = false; } catch (eP) {} }
            }
            var _results = [];
            var _failed = 0;
            try {
                for (var _vi = 0; _vi < _variants.length; _vi++) {
                    var _v = _variants[_vi];
                    var _entry = { name: _v.name, ok: true, warnings: [] };
                    var _restore = [];
                    var _rqi = null;
                    try {
                        for (var _si = 0; _si < _v.sets.length; _si++) {
                            var _s = _v.sets[_si];
                            var _layer = AE.findLayerInComp(_comp, _s.layer);
                            if (!_layer) throw new Error("no layer matching " + String(_s.layer));
                            var _prop = AE.propertyAtPath(_layer, _s.property);
                            if (!_prop || _prop.propertyType !== PropertyType.PROPERTY) throw new Error("property " + _s.property.join("/") + " not found on '" + _layer.name + "'");
                            if (AE.hasKeys(_prop)) throw new Error("property " + _s.property.join("/") + " on '" + _layer.name + "' has keyframes — variants switch static values only");
                            _restore.push({ prop: _prop, value: AE.readValue(_prop) });
                            AE.writeValue(_prop, _s.value);
                        }
                        var _safe = String(_v.name).replace(/[\\\\\\/:*?"<>|]/g, "_");
                        var _path = _tpl.replace(/\\{name\\}/g, _safe).replace(/\\{index\\}/g, String(_vi));
                        _rqi = rq.items.add(_comp);
                        ${args.renderTemplate !== undefined ? `var _wr = AE.applyTemplate(_rqi, ${jsxVal(args.renderTemplate)}, "renderTemplate"); if (_wr) _entry.warnings.push(_wr);` : ""}
                        var _om = _rqi.outputModule(1);
                        ${args.outputTemplate !== undefined ? `var _wo = AE.applyTemplate(_om, ${jsxVal(args.outputTemplate)}, "outputTemplate"); if (_wo) _entry.warnings.push(_wo);` : ""}
                        _om.file = AE.ensureParentDir(_path);
                        ${args.timeSpanStart !== undefined ? `_rqi.timeSpanStart = ${jsxVal(args.timeSpanStart)};` : ""}
                        ${args.timeSpanDuration !== undefined ? `_rqi.timeSpanDuration = ${jsxVal(args.timeSpanDuration)};` : ""}
                        AE.renderQueue();
                        _entry.status = String(_rqi.status);
                        _entry.outputPath = _om.file ? _om.file.fsName.replace(/\\\\/g, "/") : _path;
                        if (_rqi.status === RQItemStatus.ERR_STOPPED || _rqi.status === RQItemStatus.USER_STOPPED) { _entry.ok = false; _entry.error = "render stopped (" + _entry.status + ")"; }
                    } catch (eV) {
                        _entry.ok = false;
                        _entry.error = AE.errText(eV);
                    } finally {
                        if (_rqi) { try { _rqi.remove(); } catch (eRm) {} }
                        for (var _ri = _restore.length - 1; _ri >= 0; _ri--) {
                            try { AE.writeValue(_restore[_ri].prop, _restore[_ri].value); } catch (eRs) { _entry.warnings.push("restore failed: " + AE.errText(eRs)); }
                        }
                    }
                    if (!_entry.ok) _failed++;
                    _results.push(_entry);
                }
            } finally {
                for (var _ui = 0; _ui < _parked.length && _ui < rq.numItems; _ui++) {
                    if (_parked[_ui]) { try { rq.item(_ui + 1).render = true; } catch (eU) {} }
                }
            }
            return { ok: _failed === 0, error: _failed === 0 ? null : (_failed + " of " + _results.length + " variants failed"), rendered: _results.length - _failed, variants: _results };
        `;
  },
});

registerOp({
  name: "render.save_template",
  category: "render",
  appConfig: true,
  description:
    "Save a queue item's current render settings, or an output module's current settings, as a named template (saveAsTemplate) for reuse via render.set_output.",
  params: [
    {
      name: "type",
      type: "string",
      description: "render (RenderQueueItem settings) | output (OutputModule settings)",
      required: true,
    },
    { name: "name", type: "string", description: "Template name to save under", required: true },
    {
      name: "queueIndex",
      type: "number",
      description: "1-based queue item index (default: last item)",
      required: false,
    },
    {
      name: "outputModuleIndex",
      type: "number",
      description: "1-based output module index (type=output only, default 1)",
      required: false,
      default: 1,
    },
  ],
  toJsx(args) {
    return `
            ${jsxRqItemPreamble(args)}
            var _type = ${jsxVal(args.type)};
            if (_type === "render") {
                try { _rqi.saveAsTemplate(${jsxVal(args.name)}); } catch (eSt) { return { ok: false, error: "saveAsTemplate failed: " + AE.errText(eSt) }; }
                return { ok: true, type: "render", name: ${jsxVal(args.name)} };
            }
            if (_type === "output") {
                var _om = null;
                try { _om = _rqi.outputModule(${jsxVal(args.outputModuleIndex ?? 1)}); } catch (eOm) {}
                if (!_om) return { ok: false, error: "no output module at index " + ${jsxVal(args.outputModuleIndex ?? 1)} };
                try { _om.saveAsTemplate(${jsxVal(args.name)}); } catch (eSo) { return { ok: false, error: "saveAsTemplate failed: " + AE.errText(eSo) }; }
                return { ok: true, type: "output", name: ${jsxVal(args.name)} };
            }
            return { ok: false, error: "type must be render|output" };
        `;
  },
});
