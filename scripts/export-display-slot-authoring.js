'use strict'

const fs = require('node:fs')
const path = require('node:path')
const {createHash} = require('node:crypto')
const {
  DISPLAY_SLOT_SCHEMA, DISPLAY_SLOT_VERSION, buildDisplaySlotTiming, buildDisplaySlotSelector
} = require('../lib/display-slot-timing')

const STEM = 'TakeCutDisplaySlotsV2-Prototype'
const SCRIPT = STEM+'.jsx'
const MANIFEST = 'display-slot-v2-authoring.json'
const AUTHORED_DIR = 'scratch-authoring-output'
const CAPABILITY = 'TakeCut Display Slot Timing Version'
const TIMINGS = 'Display Slot Timings V2 JSON'

// This function is serialized into an isolated Adobe ExtendScript authoring
// file. Node never runs it or builds an asset. Keep this function ES3-style.
function authorInAfterEffects(cfg) {
  var script = new File($.fileName);
  if (script.name !== cfg.scriptFilename) throw new Error('Run the prototype JSX from its generated scratch bundle.');
  var proj = app.project;
  if (!proj || proj.file !== null || proj.numItems !== 0 || proj.dirty) {
    throw new Error('Open a new, empty, unsaved After Effects project first.');
  }
  var dst = new Folder(script.parent.fsName + '/' + cfg.outputDirectory);
  if (dst.exists) throw new Error('Scratch authoring output already exists. Generate a fresh bundle; nothing was overwritten.');
  if (typeof proj.expressionEngine !== 'string') throw new Error('An After Effects JavaScript expression engine is required.');
  if (!dst.create()) throw new Error('Could not create separate scratch authoring output.');
  app.beginUndoGroup('Build TakeCut V2 prototype in scratch project');
  try {
    proj.expressionEngine = 'javascript-1.0';
    if (proj.expressionEngine !== 'javascript-1.0') throw new Error('Could not select the JavaScript expression engine.');

    var comp = proj.items.addComp(cfg.templateName,1920,1080,1,2,30);
    comp.motionGraphicsTemplateName = cfg.templateName;
    var ctrl = comp.layers.addNull();
    ctrl.name = 'TakeCut Controls';
    ctrl.enabled = false;
    var effects = ctrl.property('ADBE Effect Parade');

    function expose(prop,name) {
      if (prop.addToMotionGraphicsTemplateAs(comp,name) !== true) {
        throw new Error('Could not expose prototype property: '+name);
      }
    }
    function control(kind,value,name) {
      var effect = effects.addProperty(kind);
      effect.name = name;
      var prop = effect.property(kind+'-0001');
      prop.setValue(value);
      expose(prop,name);
    }
    control('ADBE Slider Control',cfg.version,cfg.capabilityProperty);
    control('ADBE Slider Control',2,'Animation Mode');
    control('ADBE Slider Control',16,'Animation Speed');
    control('ADBE Slider Control',50,'Animation Intensity');
    control('ADBE Color Control',[0.204,0.792,0.255,1],'Active Word Color');

    function textProperty(layer) {
      return layer.property('ADBE Text Properties').property('ADBE Text Document');
    }
    var raw = comp.layers.addText(cfg.timingsJson);
    raw.name = 'Timings Data';
    raw.enabled = false;
    expose(textProperty(raw),cfg.timingProperty);
    var caption = comp.layers.addText(cfg.captionText.replace(/\n/g,'\r'));
    caption.name = 'Caption Text';
    var text = textProperty(caption);
    var td = text.value;
    td.fontSize = 76;
    td.fillColor = [1,1,1];
    td.applyStroke = true;
    td.strokeColor = [0,0,0];
    td.strokeWidth = 3;
    td.strokeOverFill = false;
    td.justification = ParagraphJustification.CENTER_JUSTIFY;
    text.setValue(td);
    expose(text,'Caption Text');
    caption.property('ADBE Transform Group').property('ADBE Position').setValue([960,690]);

    var animators = caption.property('ADBE Text Properties').property('ADBE Text Animators');
    function animator(name,kind,value,propertyExpression,selectorExpression) {
      var anim = animators.addProperty('ADBE Text Animator');
      anim.name = name;
      var prop = anim.property('ADBE Text Animator Properties').addProperty(kind);
      if (propertyExpression) prop.expression = propertyExpression;
      else prop.setValue(value);
      var selector = anim.property('ADBE Text Selectors').addProperty('ADBE Text Expressible Selector');
      selector.property('ADBE Text Range Type2').setValue(3); // Based On: Words
      selector.property('ADBE Text Expressible Amount').expression = selectorExpression;
    }
    animator('Slot Color','ADBE Text Fill Color',null,
      'thisComp.layer("TakeCut Controls").effect("Active Word Color")("Color")',cfg.selectors.color);
    animator('Slot Motion','ADBE Text Scale 3D',[124,124,100],null,cfg.selectors.motion);
    animator('Slot Reveal','ADBE Text Opacity',0,null,cfg.selectors.future);

    var aep = new File(dst.fsName + '/' + cfg.projectFilename);
    var mogrt = new File(dst.fsName + '/' + cfg.templateFilename);
    if (aep.exists || mogrt.exists) throw new Error('Prototype output names are already in use.');
    proj.save(aep);
    if (!comp.exportAsMotionGraphicsTemplate(false,dst.fsName) || !mogrt.exists) {
      throw new Error('Prototype export did not complete. Keep the scratch evidence and do not enable it.');
    }
  } finally {
    app.endUndoGroup();
  }
}

function cueFixture() {
  const source = [
    {text:'Before',start:0,end:.2,displaySourceId:'fixture-left',groupId:'fixture'},
    {text:'Turn',start:.35,end:.8,displaySourceId:'fixture-middle',groupId:'fixture',breakAfter:'line'},
    {text:'Stop',start:.9,end:1.2,displaySourceId:'fixture-right',groupId:'fixture'}
  ]
  const projected = source.map((w,i)=>i===1?{...w,text:'own the next turn'}:{...w})
  return buildDisplaySlotTiming(source,projected,{clipStart:0,clipEnd:2,groupId:'fixture',revision:1})
}

function createAuthoringBundle() {
  const fixture = cueFixture()
  const authoring = {
    scriptFilename:SCRIPT,version:DISPLAY_SLOT_VERSION,templateName:STEM,
    outputDirectory:AUTHORED_DIR,capabilityProperty:CAPABILITY,timingProperty:TIMINGS,
    projectFilename:STEM+'.aep',templateFilename:STEM+'.mogrt',...fixture,
    selectors:Object.fromEntries(['color','motion','future'].map(kind=>[kind,buildDisplaySlotSelector(kind)]))
  }
  const script = '// TakeCut V2 timing prototype. Scratch project only. Not an installed template.\n' +
    '('+authorInAfterEffects.toString()+')('+JSON.stringify(authoring,null,2)+');\n'
  const manifest = {
    version:1,
    status:'prototype-authoring-source-only',
    nativePublishEnabled:false,
    authoringScript:SCRIPT,
    authoringScriptSha256:createHash('sha256').update(script,'utf8').digest('hex'),
    requiredEngine:'javascript-1.0',
    requestedArtifact:path.posix.join(AUTHORED_DIR,authoring.templateFilename),
    artifactStatus:'not-built-or-host-verified',
    properties:{capability:CAPABILITY,version:DISPLAY_SLOT_VERSION,timings:TIMINGS,caption:'Caption Text'},
    schema:DISPLAY_SLOT_SCHEMA,
    fixture,
    checks:[
      {at:0.1,active:[1]},
      {at:0.25,active:[]},
      {at:0.4,active:[2,3,4,5]},
      {at:0.7,active:[2,3,4,5]},
      {at:0.85,active:[]},
      {at:0.95,active:[6]},
      {at:1.25,active:[]}
    ]
  }
  return {script,manifest}
}

function writeAuthoringBundle(directory) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory) || /[\u0000-\u001f]/.test(directory)) {
    throw new Error('Choose an absolute path for a new scratch authoring bundle.')
  }
  const target = path.resolve(directory)
  // Deliberately create new, not recursive; does not open files in an existing
  // bundle or replace a symlink, artwork, installed plug-in or shipped assets.
  fs.mkdirSync(target,{mode:0o700})
  const {script,manifest} = createAuthoringBundle()
  fs.writeFileSync(path.join(target,SCRIPT),script,{encoding:'utf8',flag:'wx'})
  fs.writeFileSync(path.join(target,MANIFEST),JSON.stringify(manifest,null,2)+'\n',{encoding:'utf8',flag:'wx'})
  return {script:path.join(target,SCRIPT),manifest:path.join(target,MANIFEST)}
}

if (require.main===module) {
  try {
    if (process.argv.length!==3) throw new Error('Usage: node scripts/export-display-slot-authoring.js /absolute/new/scratch-bundle')
    const files = writeAuthoringBundle(process.argv[2])
    console.log('Authoring source only (no MOGRT generated): '+files.script+'\nManifest: '+files.manifest)
  } catch (error) {
    console.error(error.message)
    process.exitCode=1
  }
}

module.exports = {createAuthoringBundle,writeAuthoringBundle}
