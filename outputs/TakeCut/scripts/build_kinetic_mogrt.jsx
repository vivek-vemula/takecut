/*
 * TakeCut Phase 6: Multi-Layer Editable Kinetic Typography MOGRT Authoring Script
 *
 * Builds TakeCutKinetic.mogrt with 3 independently editable AE Text layers:
 *   1. Supporting Top Text
 *   2. Hero Text (oversized + accented color + glow + pop scale)
 *   3. Supporting Bottom Text
 * All three layers automatically recompute dynamic vertical stack spacing via
 * sourceRectAtTime() so editing any word in Premiere Properties keeps layout balanced
 * without overlap or re-rendering.
 */
(function () {
  var OUT_DIR = "/Users/vivekvemula/Documents/Codex/2026-12-16/i-want-you-to-install-this/outputs/TakeCut/assets";
  var OUT_FILE = OUT_DIR + "/TakeCutKinetic.mogrt";
  var LOG_FILE = "/Users/vivekvemula/Documents/Codex/2026-12-16/i-want-you-to-install-this/work/kinetic-mogrt-build.log";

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
    app.beginUndoGroup("Build TakeCut Kinetic MOGRT");
    var proj = app.project || app.newProject();
    if (proj.numItems > 0 && proj.dirty) {
      throw new Error("Please save or close your active After Effects project first.");
    }
    var startedEmpty = (proj.numItems === 0);

    var comp = proj.items.addComp("TakeCut Kinetic", 1920, 1920, 1.0, 10.0, 30);
    comp.motionGraphicsTemplateName = "TakeCutKinetic";

    var ctrl = comp.layers.addNull();
    ctrl.name = "Kinetic Controls";
    ctrl.enabled = false;
    var fx = ctrl.property("ADBE Effect Parade");

    addSlider(fx, comp, "Target Width", "Target Width (x40px)", 27);
    addSlider(fx, comp, "Target Height", "Target Height (x40px)", 48);
    addSlider(fx, comp, "Vertical Position", "Vertical Position (%)", 62);
    addSlider(fx, comp, "Support Size", "Support Size (x2px)", 26);
    addSlider(fx, comp, "Hero Size", "Hero Size (x2px)", 60);
    addSlider(fx, comp, "Tier Gap", "Tier Gap", 18);
    addSlider(fx, comp, "Glow Intensity", "Glow Intensity", 60);
    addSlider(fx, comp, "Hero Delay", "Hero Delay (x10ms)", 25);
    addSlider(fx, comp, "Bottom Delay", "Bottom Delay (x10ms)", 65);
    addColor(fx, comp, "Support Color", "Support Color", [1, 1, 1, 1]);
    addColor(fx, comp, "Hero Color", "Hero Color", [1, 0.82, 0.36, 1]);

    function setupLayer(name, textStr, fontName, fontSize, uiLabel, yExpr, scaleSlider, delayExpr, colorExpr) {
      var lyr = comp.layers.addText(textStr);
      lyr.name = name;
      var prop = lyr.property("ADBE Text Properties").property("ADBE Text Document");
      var td = prop.value;
      try { td.font = fontName; } catch (fe) { td.font = "HelveticaNeue-Bold"; }
      td.fontSize = fontSize;
      td.fillColor = [1, 1, 1];
      td.justification = ParagraphJustification.CENTER_JUSTIFY;
      prop.setValue(td);
      prop.addToMotionGraphicsTemplateAs(comp, uiLabel);

      var tr = lyr.property("ADBE Transform Group");
      tr.property("ADBE Anchor Point").expression =
        'var r = thisLayer.sourceRectAtTime(time, false);\n[r.left + r.width / 2, r.top + r.height / 2];';
      tr.property("ADBE Position").expression = yExpr;
      tr.property("ADBE Scale").expression =
        'var c = thisComp.layer("Kinetic Controls");\n' +
        'var tw = Math.max(120, Math.min(thisComp.width, c.effect("Target Width")("Slider") * 40));\n' +
        'var basePx = Math.max(12, c.effect("' + scaleSlider + '")("Slider") * 2);\n' +
        'var baseScale = (basePx / ' + fontSize + ') * 100;\n' +
        'var r = thisLayer.sourceRectAtTime(time, false);\n' +
        'var fit = (r.width * baseScale / 100) > tw * 0.86 ? (tw * 0.86) / Math.max(1, r.width * baseScale / 100) : 1;\n' +
        'var t = Math.max(0, time - (' + delayExpr + '));\n' +
        'var pop = t < 0.18 ? 0.78 + 0.22 * (1 - Math.pow(1 - t / 0.18, 3)) : 1;\n' +
        '[baseScale * fit * pop, baseScale * fit * pop];';
      tr.property("ADBE Opacity").expression =
        'var t = time - (' + delayExpr + ');\nt < 0 ? 0 : Math.min(100, (t / 0.12) * 100);';

      var anim = lyr.property("ADBE Text Properties").property("ADBE Text Animators").addProperty("ADBE Text Animator");
      anim.property("ADBE Text Animator Properties").addProperty("ADBE Text Fill Color").expression = colorExpr;
      var shd = lyr.property("ADBE Effect Parade").addProperty("ADBE Drop Shadow");
      if (shd) {
        try {
          shd.property("ADBE Drop Shadow-0001").setValue([0, 0, 0, 1]);
          shd.property("ADBE Drop Shadow-0002").setValue(204);
          shd.property("ADBE Drop Shadow-0004").setValue(6);
          shd.property("ADBE Drop Shadow-0005").setValue(18);
        } catch (se) {}
      }
      var glo = lyr.property("ADBE Effect Parade").addProperty("ADBE Glo2");
      if (glo) {
        try {
          glo.property("ADBE Glo2-0002").setValue(50);
          glo.property("ADBE Glo2-0003").expression = 'thisComp.layer("Kinetic Controls").effect("Glow Intensity")("Slider") * 0.55';
          glo.property("ADBE Glo2-0004").expression = 'Math.max(0.2, thisComp.layer("Kinetic Controls").effect("Glow Intensity")("Slider") / 55)';
        } catch (ge) {}
      }
      return lyr;
    }

    var heroPosExpr =
      'var c = thisComp.layer("Kinetic Controls");\n' +
      'var th = Math.max(120, Math.min(thisComp.height, c.effect("Target Height")("Slider") * 40));\n' +
      'var vy = clamp(c.effect("Vertical Position")("Slider"), 0, 100) / 100;\n' +
      '[thisComp.width / 2, thisComp.height / 2 + (vy - 0.5) * th];';

    var topPosExpr =
      'var c = thisComp.layer("Kinetic Controls");\n' +
      'var hero = thisComp.layer("Hero Text");\n' +
      'var hr = hero.sourceRectAtTime(time, false);\n' +
      'var tr = thisLayer.sourceRectAtTime(time, false);\n' +
      'var hs = hero.transform.scale[1] / 100;\n' +
      'var ts = transform.scale[1] / 100;\n' +
      'var gap = c.effect("Tier Gap")("Slider");\n' +
      '[hero.transform.position[0], hero.transform.position[1] - (hr.height * hs) / 2 - (tr.height * ts) / 2 - gap];';

    var botPosExpr =
      'var c = thisComp.layer("Kinetic Controls");\n' +
      'var hero = thisComp.layer("Hero Text");\n' +
      'var hr = hero.sourceRectAtTime(time, false);\n' +
      'var br = thisLayer.sourceRectAtTime(time, false);\n' +
      'var hs = hero.transform.scale[1] / 100;\n' +
      'var bs = transform.scale[1] / 100;\n' +
      'var gap = c.effect("Tier Gap")("Slider");\n' +
      '[hero.transform.position[0], hero.transform.position[1] + (hr.height * hs) / 2 + (br.height * bs) / 2 + gap];';

    setupLayer("Supporting Top Text", "build your", "Montserrat-Medium", 52, "Supporting Top Text", topPosExpr, "Support Size", "0", 'thisComp.layer("Kinetic Controls").effect("Support Color")("Color")');
    setupLayer("Hero Text", "$25,000", "DMSerifDisplay-Regular", 120, "Hero Text", heroPosExpr, "Hero Size", 'c.effect("Hero Delay")("Slider") * 0.01', 'thisComp.layer("Kinetic Controls").effect("Hero Color")("Color")');
    setupLayer("Supporting Bottom Text", "empire", "Montserrat-Medium", 52, "Supporting Bottom Text", botPosExpr, "Support Size", 'c.effect("Bottom Delay")("Slider") * 0.01', 'thisComp.layer("Kinetic Controls").effect("Support Color")("Color")');

    var stageFolder = new Folder(OUT_DIR + "/.staging_kinetic");
    if (!stageFolder.exists) stageFolder.create();
    var stageFile = new File(stageFolder.fsName + "/TakeCutKinetic.mogrt");
    if (stageFile.exists) stageFile.remove();
    var tmpAep = new File(stageFolder.fsName + "/TakeCutKineticBuild.aep");
    proj.save(tmpAep);
    var ok = comp.exportAsMotionGraphicsTemplate(true, stageFolder.fsName);
    log.push("exported=" + ok);
    if (ok && stageFile.exists && stageFile.length > 10000) {
      var outFile = new File(OUT_FILE);
      if (outFile.exists) outFile.remove();
      stageFile.copy(outFile.fsName);
      log.push("exists=" + outFile.exists + " size=" + outFile.length);
    }
    try { if (stageFile.exists) stageFile.remove(); } catch (e1) {}
    try { if (tmpAep.exists) tmpAep.remove(); } catch (e2) {}
    try { if (stageFolder.exists) stageFolder.remove(); } catch (e3) {}
    if (startedEmpty) {
      try { comp.remove(); } catch (e4) {}
    }
  } catch (err) {
    log.push("ERR=" + err.toString() + " line=" + err.line);
  } finally {
    try { app.endUndoGroup(); } catch (i1) {}
    try { app.endSuppressDialogs(false); } catch (i2) {}
    var f = new File(LOG_FILE);
    f.open("w");
    f.write(log.join("\n"));
    f.close();
  }
})();
