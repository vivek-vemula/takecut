/*
 * TakeCut Phase 5: Parametric Editable Animated Caption MOGRT Authoring Script
 *
 * Builds an editable Motion Graphics Template (TakeCutCaption.mogrt) in Adobe After Effects:
 * - Single editable Source Text ("Caption Text") per caption group with EGP font/size controls
 * - Independent "Word Timings JSON" layer + automatic fallback when word count changes
 * - Word-by-word expression selector supporting Highlight, Pop, Bounce, Reveal, Fade, and Box Follow
 * - Responsive background box driven by sourceRectAtTime() so box resizes automatically on text edits
 * - Auto-fit width scaling so longer replacement words stay inside frame margins
 * - Works in Premiere Pro with After Effects closed once exported
 */
(function () {
  var OUT_DIR = "/Users/vivekvemula/Documents/Codex/2026-12-16/i-want-you-to-install-this/outputs/TakeCut/assets";
  var OUT_FILE = OUT_DIR + "/TakeCutCaption.mogrt";
  var LOG_FILE = "/Users/vivekvemula/Documents/Codex/2026-12-16/i-want-you-to-install-this/work/mogrt-build.log";

  function writeLog(lines) {
    var f = new File(LOG_FILE);
    f.open("w");
    f.write(lines.join("\n"));
    f.close();
  }

  function addSlider(fx, comp, name, uiName, val) {
    var eff = fx.addProperty("ADBE Slider Control");
    eff.name = name;
    var p = eff.property("ADBE Slider Control-0001");
    p.setValue(val);
    p.addToMotionGraphicsTemplateAs(comp, uiName || name);
    return eff;
  }

  function addColor(fx, comp, name, uiName, rgba) {
    var eff = fx.addProperty("ADBE Color Control");
    eff.name = name;
    var p = eff.property("ADBE Color Control-0001");
    p.setValue(rgba);
    p.addToMotionGraphicsTemplateAs(comp, uiName || name);
    return eff;
  }

  var log = [];
  try {
    app.beginSuppressDialogs();
    var outFolder = new Folder(OUT_DIR);
    if (!outFolder.exists) outFolder.create();

    app.beginUndoGroup("Build TakeCut Caption MOGRT");
    var proj = app.project || app.newProject();
    if (proj.numItems > 0 && proj.dirty) {
      throw new Error("Please save or close your current After Effects project before running the TakeCut MOGRT builder.");
    }
    var startedEmpty = (proj.numItems === 0);
    // 1920x1920 master container fits landscape (1920x1080), portrait (1080x1920), and square (1080x1080) without edge clipping
    var comp = proj.items.addComp("TakeCut Caption", 1920, 1920, 1.0, 10.0, 30);
    comp.motionGraphicsTemplateName = "TakeCutCaption";

    // 1. Master Controls null
    var ctrl = comp.layers.addNull();
    ctrl.name = "TakeCut Controls";
    ctrl.enabled = false;
    var fx = ctrl.property("ADBE Effect Parade");

    addSlider(fx, comp, "Target Width", "Target Width (x40px)", 27);
    addSlider(fx, comp, "Target Height", "Target Height (x40px)", 48);

    addColor(fx, comp, "Text Color", "Text Color", [1, 1, 1, 1]);
    addColor(fx, comp, "Active Word Color", "Active Word Color", [0.204, 0.792, 0.255, 1]); // #34CA41
    addColor(fx, comp, "Stroke Color", "Stroke Color", [0, 0, 0, 1]);
    addSlider(fx, comp, "Stroke Width", "Stroke Width", 6);
    addSlider(fx, comp, "Shadow Opacity", "Shadow Opacity", 80);

    addColor(fx, comp, "Background Color", "Background Color", [0.06, 0.06, 0.08, 1]);
    addSlider(fx, comp, "Background Opacity", "Background Opacity", 0);
    addSlider(fx, comp, "Background Padding X", "Background Padding X", 28);
    addSlider(fx, comp, "Background Padding Y", "Background Padding Y", 18);
    addSlider(fx, comp, "Background Corner Radius", "Background Corner Radius", 24);

    addSlider(fx, comp, "Horizontal Position", "Horizontal Position (%)", 50);
    addSlider(fx, comp, "Vertical Position", "Vertical Position (%)", 66);
    addSlider(fx, comp, "Font Size", "Font Size (x2px)", 48);

    // 0=None, 1=Highlight, 2=Pop, 3=Reveal, 4=Bounce, 5=BoxFollow, 6=Fade, 7=ScaleEmphasis, 8=Outline
    addSlider(fx, comp, "Animation Mode", "Animation Mode", 2);
    addSlider(fx, comp, "Animation Speed", "Animation Speed (x10ms)", 16);
    addSlider(fx, comp, "Animation Intensity", "Animation Intensity (x2%)", 50);
    addSlider(fx, comp, "Highlight Scale", "Highlight Scale (+%)", 18);
    addSlider(fx, comp, "Active Word Fallback", "Active Word (Fallback)", 1);

    // 2. Hidden Word Timings JSON layer
    var timingsLayer = comp.layers.addText('[{"s":0.0,"e":0.4},{"s":0.4,"e":0.8},{"s":0.8,"e":1.3},{"s":1.3,"e":2.0}]');
    timingsLayer.name = "Timings Data";
    timingsLayer.enabled = false;
    timingsLayer.property("ADBE Text Properties").property("ADBE Text Document").addToMotionGraphicsTemplateAs(comp, "Word Timings JSON");

    // 3. Main Editable Caption Text layer
    var textLayer = comp.layers.addText("I LOVE VIDEO EDITING");
    textLayer.name = "Caption Text";
    var textDocProp = textLayer.property("ADBE Text Properties").property("ADBE Text Document");
    var td = textDocProp.value;
    try { td.font = "Montserrat-ExtraBold"; } catch (f1) {
      try { td.font = "HelveticaNeue-Bold"; } catch (f2) { td.font = "Arial-BoldMT"; }
    }
    td.fontSize = 96;
    td.fillColor = [1, 1, 1];
    td.justification = ParagraphJustification.CENTER_JUSTIFY;
    td.applyStroke = true;
    td.strokeColor = [0, 0, 0];
    td.strokeWidth = 6;
    td.strokeOverFill = false;
    textDocProp.setValue(td);
    textDocProp.addToMotionGraphicsTemplateAs(comp, "Caption Text");

    // Dynamic centering & edge-safe X/Y clamping using actual rendered sourceRectAtTime bounds
    var tr = textLayer.property("ADBE Transform Group");
    tr.property("ADBE Anchor Point").expression =
      'var r = thisLayer.sourceRectAtTime(time, false);\n' +
      '[r.left + r.width / 2, r.top + r.height / 2];';
    // Responsive Auto-Fit Scale: honors center width (86%) and shrinks cleanly near horizontal edges so long words never clip
    tr.property("ADBE Scale").expression =
      'var c = thisComp.layer("TakeCut Controls");\n' +
      'var tw = Math.max(120, Math.min(thisComp.width, c.effect("Target Width")("Slider") * 40));\n' +
      'var hx = clamp(c.effect("Horizontal Position")("Slider"), 5, 95) / 100;\n' +
      'var fs = Math.max(12, c.effect("Font Size")("Slider") * 2);\n' +
      'var baseScale = (fs / 96) * 100;\n' +
      'var r = thisLayer.sourceRectAtTime(time, false);\n' +
      'var bgOp = c.effect("Background Opacity")("Slider");\n' +
      'var padX = bgOp > 0 ? Math.max(0, c.effect("Background Padding X")("Slider")) : 0;\n' +
      'var edgeMargin = Math.max(tw * 0.03, padX + tw * 0.025);\n' +
      'var roomAtHx = (Math.min(hx, 1 - hx) * 2 * tw) - edgeMargin * 2;\n' +
      'var maxW = Math.max(tw * 0.34, Math.min(tw * 0.88, roomAtHx));\n' +
      'var projectedW = Math.max(1, r.width) * (baseScale / 100);\n' +
      'var fit = projectedW > maxW ? (maxW / projectedW) : 1;\n' +
      '[baseScale * fit, baseScale * fit];';
    tr.property("ADBE Position").expression =
      'var c = thisComp.layer("TakeCut Controls");\n' +
      'var tw = Math.max(120, Math.min(thisComp.width, c.effect("Target Width")("Slider") * 40));\n' +
      'var th = Math.max(120, Math.min(thisComp.height, c.effect("Target Height")("Slider") * 40));\n' +
      'var hx = clamp(c.effect("Horizontal Position")("Slider"), 0, 100) / 100;\n' +
      'var vy = clamp(c.effect("Vertical Position")("Slider"), 0, 100) / 100;\n' +
      'var r2 = thisLayer.sourceRectAtTime(time, false);\n' +
      'var sc = thisLayer.transform.scale[0] / 100;\n' +
      'var bgOp = c.effect("Background Opacity")("Slider");\n' +
      'var padX = bgOp > 0 ? Math.max(0, c.effect("Background Padding X")("Slider")) : 0;\n' +
      'var padY = bgOp > 0 ? Math.max(0, c.effect("Background Padding Y")("Slider")) : 0;\n' +
      'var halfW = (r2.width * sc) / 2 + padX + tw * 0.025;\n' +
      'var halfH = (r2.height * sc) / 2 + padY + th * 0.025;\n' +
      'var cx0 = thisComp.width / 2;\n' +
      'var cy0 = thisComp.height / 2;\n' +
      'var rawX = cx0 + (hx - 0.5) * tw;\n' +
      'var rawY = cy0 + (vy - 0.5) * th;\n' +
      'var loX = cx0 - tw / 2 + halfW;\n' +
      'var hiX = cx0 + tw / 2 - halfW;\n' +
      'var loY = cy0 - th / 2 + halfH;\n' +
      'var hiY = cy0 + th / 2 - halfH;\n' +
      '[loX <= hiX ? clamp(rawX, loX, hiX) : cx0, loY <= hiY ? clamp(rawY, loY, hiY) : cy0];';

    // Text styling sync animators (Base Color + Stroke)
    var animators = textLayer.property("ADBE Text Properties").property("ADBE Text Animators");
    var baseStyleAnim = animators.addProperty("ADBE Text Animator");
    baseStyleAnim.name = "Base Styling";
    var baseProps = baseStyleAnim.property("ADBE Text Animator Properties");
    baseProps.addProperty("ADBE Text Fill Color").expression = 'thisComp.layer("TakeCut Controls").effect("Text Color")("Color")';
    baseProps.addProperty("ADBE Text Stroke Color").expression = 'thisComp.layer("TakeCut Controls").effect("Stroke Color")("Color")';
    baseProps.addProperty("ADBE Text Stroke Width").expression = 'Math.max(0, thisComp.layer("TakeCut Controls").effect("Stroke Width")("Slider"))';

    // Word Timing Helper expression snippet shared by animators
    var timingHelper =
      'var c = thisComp.layer("TakeCut Controls");\n' +
      'var mode = Math.round(c.effect("Animation Mode")("Slider"));\n' +
      'var dur = Math.max(0.02, c.effect("Animation Speed")("Slider") * 0.01);\n' +
      'var inten = Math.max(0, c.effect("Animation Intensity")("Slider") * 2) / 100;\n' +
      'var raw = "";\n' +
      'try { raw = thisComp.layer("Timings Data").text.sourceText.value; } catch (e) {}\n' +
      'var nWords = Math.max(1, textTotal);\n' +
      'var active = Math.round(c.effect("Active Word Fallback")("Slider"));\n' +
      'var age = 1;\n' +
      'if (raw && raw.charAt(0) === "[") {\n' +
      '  try {\n' +
      '    var arr = JSON.parse(raw);\n' +
      '    if (arr.length > 0) {\n' +
      '      var t0 = arr[0].s;\n' +
      '      var t1 = arr[arr.length - 1].e;\n' +
      '      if (nWords === arr.length) {\n' +
      '        active = 1;\n' +
      '        for (var i = 0; i < arr.length; i++) {\n' +
      '          if (time >= arr[i].s) { active = i + 1; age = time - arr[i].s; }\n' +
      '        }\n' +
      '      } else if (nWords < arr.length) {\n' +
      '        active = 1;\n' +
      '        for (var i = 0; i < nWords; i++) {\n' +
      '          if (time >= arr[i].s) { active = i + 1; age = time - arr[i].s; }\n' +
      '        }\n' +
      '      } else {\n' +
      '        var span = Math.max(0.1, t1 - t0);\n' +
      '        var rel = Math.max(0, Math.min(0.9999, (time - t0) / span));\n' +
      '        active = Math.floor(rel * nWords) + 1;\n' +
      '        age = time - (t0 + ((active - 1) / nWords) * span);\n' +
      '      }\n' +
      '    }\n' +
      '  } catch (err) {}\n' +
      '}\n' +
      'var p = Math.max(0, Math.min(1, age / dur));\n';

    // Active-word Color Animator (exact 0 or 100 fill blend, no overshoot)
    var colorAnim = animators.addProperty("ADBE Text Animator");
    colorAnim.name = "Active Word Color";
    var colorProps = colorAnim.property("ADBE Text Animator Properties");
    colorProps.addProperty("ADBE Text Fill Color").expression = 'thisComp.layer("TakeCut Controls").effect("Active Word Color")("Color")';
    var colorSel = colorAnim.property("ADBE Text Selectors").addProperty("ADBE Text Expressible Selector");
    colorSel.property("ADBE Text Range Type2").setValue(3); // Words
    colorSel.property("ADBE Text Expressible Amount").expression =
      timingHelper +
      'if (mode === 0) { 0; }\n' +
      'else if (textIndex === active) { 100; }\n' +
      'else if (mode === 8 && textIndex > active) { 0; }\n' +
      'else { 0; }';

    // Active-word Motion Animator (Pop, Bounce, ScaleEmphasis, BoxFollow)
    var motionAnim = animators.addProperty("ADBE Text Animator");
    motionAnim.name = "Active Word Motion";
    var motionProps = motionAnim.property("ADBE Text Animator Properties");
    motionProps.addProperty("ADBE Text Scale 3D").expression =
      'var c = thisComp.layer("TakeCut Controls");\n' +
      'var mode = Math.round(c.effect("Animation Mode")("Slider"));\n' +
      'var hs = 100 + Math.max(0, c.effect("Highlight Scale")("Slider"));\n' +
      'var inten = Math.max(0, c.effect("Animation Intensity")("Slider") * 2) / 100;\n' +
      'var target = (mode === 2 || mode === 4 || mode === 5 || mode === 7) ? 100 + (hs - 100) * inten : 100;\n' +
      '[target, target, 100];';
    motionProps.addProperty("ADBE Text Position 3D").expression =
      'var c = thisComp.layer("TakeCut Controls");\n' +
      'var mode = Math.round(c.effect("Animation Mode")("Slider"));\n' +
      'var inten = Math.max(0, c.effect("Animation Intensity")("Slider") * 2) / 100;\n' +
      'mode === 4 ? [0, -18 * inten, 0] : [0, 0, 0];';

    var motionSel = motionAnim.property("ADBE Text Selectors").addProperty("ADBE Text Expressible Selector");
    motionSel.property("ADBE Text Range Type2").setValue(3); // Words
    motionSel.property("ADBE Text Expressible Amount").expression =
      timingHelper +
      'if (mode === 0) { 0; }\n' +
      'else if (textIndex === active) {\n' +
      '  if (mode === 2 || mode === 4) { Math.sin(p * Math.PI) * 45 * inten + 100 * (1 - Math.pow(1 - p, 2)); }\n' +
      '  else if (mode === 5 || mode === 7) { 100 * (1 - Math.pow(1 - p, 2)); }\n' +
      '  else { 0; }\n' +
      '} else { 0; }';

    // Future-word Reveal / Fade Animator (Modes 3 = Reveal, 6 = Fade)
    var futureAnim = animators.addProperty("ADBE Text Animator");
    futureAnim.name = "Reveal & Fade";
    var futureProps = futureAnim.property("ADBE Text Animator Properties");
    futureProps.addProperty("ADBE Text Opacity").setValue(0);
    var futureSel = futureAnim.property("ADBE Text Selectors").addProperty("ADBE Text Expressible Selector");
    futureSel.property("ADBE Text Range Type2").setValue(3); // Words
    futureSel.property("ADBE Text Expressible Amount").expression =
      timingHelper +
      'if (mode !== 3 && mode !== 6) { 0; }\n' +
      'else if (textIndex > active) { mode === 3 ? 100 : 85; }\n' +
      'else if (textIndex === active) { (1 - p) * (mode === 3 ? 100 : 85); }\n' +
      'else { 0; }';

    // Drop Shadow effect on Caption Text
    var shadowFx = textLayer.property("ADBE Effect Parade").addProperty("ADBE Drop Shadow");
    shadowFx.property("ADBE Drop Shadow-0001").expression = 'thisComp.layer("TakeCut Controls").effect("Stroke Color")("Color")';
    shadowFx.property("ADBE Drop Shadow-0002").expression = 'Math.max(0, Math.min(100, thisComp.layer("TakeCut Controls").effect("Shadow Opacity")("Slider"))) * 2.55';
    shadowFx.property("ADBE Drop Shadow-0004").setValue(8);
    shadowFx.property("ADBE Drop Shadow-0005").setValue(18);

    // 4. Responsive Background Box behind Caption Text
    var boxLayer = comp.layers.addShape();
    boxLayer.name = "Caption Box";
    boxLayer.moveAfter(textLayer);
    var grp = boxLayer.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
    grp.name = "Box Group";
    var rect = grp.property("ADBE Vectors Group").addProperty("ADBE Vector Shape - Rect");
    rect.property("ADBE Vector Rect Size").expression =
      'var t = thisComp.layer("Caption Text");\n' +
      'var c = thisComp.layer("TakeCut Controls");\n' +
      'var r = t.sourceRectAtTime(time, false);\n' +
      'var sc = t.transform.scale / 100;\n' +
      'var px = Math.max(0, c.effect("Background Padding X")("Slider"));\n' +
      'var py = Math.max(0, c.effect("Background Padding Y")("Slider"));\n' +
      '[Math.max(10, r.width * sc[0] + px * 2), Math.max(10, r.height * sc[1] + py * 2)];';
    rect.property("ADBE Vector Rect Roundness").expression =
      'Math.max(0, thisComp.layer("TakeCut Controls").effect("Background Corner Radius")("Slider"));';
    var fill = grp.property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Fill");
    fill.property("ADBE Vector Fill Color").expression = 'thisComp.layer("TakeCut Controls").effect("Background Color")("Color")';

    var boxTr = boxLayer.property("ADBE Transform Group");
    boxTr.property("ADBE Position").expression = 'thisComp.layer("Caption Text").transform.position';
    boxTr.property("ADBE Opacity").expression = 'Math.max(0, Math.min(100, thisComp.layer("TakeCut Controls").effect("Background Opacity")("Slider")))';

    var outFile = new File(OUT_FILE);
    var stageFolder = new Folder(OUT_DIR + "/.staging");
    if (!stageFolder.exists) stageFolder.create();
    var stageFile = new File(stageFolder.fsName + "/TakeCutCaption.mogrt");
    if (stageFile.exists) stageFile.remove();
    var tmpAep = new File(stageFolder.fsName + "/TakeCutCaptionBuild.aep");
    proj.save(tmpAep);
    log.push("beforeExport=" + stageFolder.fsName);
    writeLog(log);
    var ok = comp.exportAsMotionGraphicsTemplate(true, stageFolder.fsName);
    log.push("exported=" + ok);
    log.push("stageExists=" + stageFile.exists);
    log.push("stageSize=" + (stageFile.exists ? stageFile.length : 0));
    if (ok && stageFile.exists && stageFile.length > 10000) {
      if (outFile.exists) outFile.remove();
      stageFile.copy(outFile.fsName);
      log.push("exists=" + outFile.exists);
      log.push("size=" + (outFile.exists ? outFile.length : 0));
    } else {
      throw new Error("MOGRT staging export failed validation; previous TakeCutCaption.mogrt preserved.");
    }
    try { if (stageFile.exists) stageFile.remove(); } catch (rm1) {}
    try { if (tmpAep.exists) tmpAep.remove(); } catch (rm2) {}
    try { if (stageFolder.exists) stageFolder.remove(); } catch (rm3) {}
    if (startedEmpty) {
      try { comp.remove(); } catch (rmC) {}
    }
  } catch (e) {
    log.push("ERR=" + e.toString() + " line=" + e.line);
  } finally {
    try { app.endUndoGroup(); } catch (ig) {}
    try { app.endSuppressDialogs(false); } catch (ig2) {}
    writeLog(log);
  }
})();
