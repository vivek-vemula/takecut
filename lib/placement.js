'use strict'
const path = require('path')

function insertMovies(id, files, starts, target) {
  var project = app.project;
  var seq = project.activeSequence;
  var changed = 'ERROR|The active sequence changed. Open the original sequence.';
  if (!seq || String(seq.sequenceID) !== id) return changed;
  var step = Number(seq.timebase);
  if (!(step > 0)) return 'ERROR|Cannot read the timeline frame rate.';
  var i, track, priorEnd = 0;
  for (i = 0; i < starts.length; i++) {
    starts[i] = Math.round(starts[i] * 254016000000 / step) * step;
    if (i && starts[i] <= starts[i-1]) return 'ERROR|Two captions start on the same frame.';
  }
  var empty = function (t) {
    return t && !t.clips.numItems && !(t.transitions && t.transitions.numItems) && !t.isLocked() && !t.isMuted();
  };
  var count = seq.videoTracks.numTracks;
  var index = -1;
  var blocked = 'ERROR|Choose an empty, unlocked, visible video track.';
  if (target === 'auto') {
    for (i = count-1; i >= 0; i--) {
      track = seq.videoTracks[i];
      if (track.clips.numItems || (track.transitions && track.transitions.numItems)) break;
      if (empty(track)) index = i;
    }
  } else if (target !== 'new') {
    index = Number(target.substring(1))-1;
    if (index >= count || !empty(seq.videoTracks[index])) return blocked;
  }
  var root = project.rootItem;
  if (!project.importFiles(files, true, root, false)) return 'ERROR|Premiere could not import the caption movies.';
  var items = {};
  for (i = root.children.numItems-1; i >= 0; i--) {
    var item = root.children[i];
    if (item.getMediaPath) items[item.getMediaPath()] = item;
  }
  for (i = 0; i < files.length; i++) {
    if (!items[files[i]]) return 'ERROR|Cannot find the imported caption movie ' + files[i];
  }
  var current = function () {
    return project.activeSequence && String(project.activeSequence.sequenceID) === id;
  };
  if (!current()) return changed;
  if (index < 0) {
    var manual = 'ERROR|Premiere could not add a track. Add an empty video track above your video and choose it as the target.';
    try {
      app.enableQE();
      var active = qe.project.getActiveSequence();
      if (!active || active.name !== seq.name || active.numVideoTracks !== count) return manual;
      active.addTracks(1,count,0);
    } catch (e) { return manual; }
    if (seq.videoTracks.numTracks !== count+1) return manual;
    index = count;
  }
  track = seq.videoTracks[index];
  if (!empty(track)) return blocked;
  var label = 'V' + (index+1);
  var placed = [];
  try {
    for (i = 0; i < files.length; i++) {
      if (!current() || track.clips.numItems !== i || track.isLocked() || track.isMuted())
        throw new Error('The target changed.');
      if (starts[i] < priorEnd) throw new Error('Caption movies overlap.');
      track.overwriteClip(items[files[i]], String(starts[i]));
      var clip = track.clips[i];
      if (!clip || !clip.projectItem || clip.projectItem.getMediaPath() !== files[i])
        throw new Error('Premiere did not place caption ' + (i+1) + '.');
      placed.push(clip);
      priorEnd = Number(clip.end.ticks);
      if (Number(clip.start.ticks) !== starts[i] || !(priorEnd > starts[i]) || track.clips.numItems !== i+1)
        throw new Error('Caption timing could not be verified.');
    }
  } catch (error) {
    for (i = placed.length-1; i >= 0; i--) {
      try { placed[i].remove(false,false); } catch (ignored) {}
    }
    return 'ERROR|' + error + ' Check ' + label + ' before trying again.';
  }
  return 'OK|' + label;
}

async function place(call, id, clips, target='auto') {
  if (!/^(auto|new|V[1-9]\d*)$/.test(target)) throw new Error('Choose a valid target track.')
  if (!clips.length || clips.some(({file,start},i) => !path.isAbsolute(file) || !/\.mov$/i.test(file) ||
      !Number.isFinite(start) || start < 0 || (i && start <= clips[i-1].start)))
    throw new Error('Caption movies need absolute paths and increasing start times.')
  const args = [String(id), clips.map(c=>c.file), clips.map(c=>c.start), target]
    .map(x=>JSON.stringify(x).replace(/[^\x20-\x7e]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0')))
  return call('('+insertMovies.toString()+')('+args.join(',')+')')
}

module.exports = {place}
