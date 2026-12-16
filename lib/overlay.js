'use strict';

function hostOperation(id, file) {
  try {
    var project = app.project;
    var sequence = project.activeSequence;
    var changed = 'ERROR|The active sequence changed. Open the original sequence.';
    if (!sequence || String(sequence.sequenceID) !== id) return changed;
    if (file.toLowerCase().slice(-4) !== '.mov') return 'ERROR|Choose a rendered MOV overlay.';
    var root = project.rootItem;
    if (!project.importFiles([file], true, root, false)) return 'ERROR|Premiere could not import the caption movie.';
    var items = root.children;
    var item = null;
    var i;
    for (i = items.numItems - 1; i >= 0; i--) {
      if (items[i].getMediaPath && items[i].getMediaPath() === file) {
        item = items[i];
        break;
      }
    }
    if (!item) return 'ERROR|Cannot locate the imported movie. Drag it from the Project panel to an empty video track.';
    if (!project.activeSequence || String(project.activeSequence.sequenceID) !== id) return changed;

    var freeTrack = function () {
      var tracks = sequence.videoTracks;
      var candidate = -1;
      for (var n = tracks.numTracks - 1; n >= 0; n--) {
        var track = tracks[n];
        if (track.clips.numItems || (track.transitions && track.transitions.numItems)) { break; }
        if (!track.isLocked() && !track.isMuted()) { candidate = n; }
      }
      return candidate;
    };

    var index = freeTrack();
    var manual = 'ERROR|The caption movie is in the Project panel. Drag it to the start of a new video track above your clips.';
    if (index < 0) {
      var count = sequence.videoTracks.numTracks;
      try {
        app.enableQE();
        var active = qe.project.getActiveSequence();
        if (!active || active.name !== sequence.name || active.numVideoTracks !== count) return manual;
        active.addTracks(1, count, 0);
      } catch (ignored) { return manual; }
      if (sequence.videoTracks.numTracks !== count + 1) return manual;
      index = freeTrack();
    }
    if (index < 0) return manual;
    var target = sequence.videoTracks[index];
    target.overwriteClip(item, '0');
    var clip = target.clips[0];
    if (!clip || !clip.projectItem || clip.projectItem.getMediaPath() !== file || Number(clip.start.ticks) !== 0) {
      return 'ERROR|Could not confirm caption placement. Check V' + (index + 1) + ' before placing the imported movie manually.';
    }
    return 'OK|V' + (index + 1);
  } catch (error) {
    return 'ERROR|' + error;
  }
}

function dimensions(id) {
  try {
    var sequence = app.project.activeSequence;
    if (!sequence || String(sequence.sequenceID) !== id) return 'ERROR|The active sequence changed.';
      var width = Number(sequence.frameSizeHorizontal);
      var height = Number(sequence.frameSizeVertical);
      var fps = 254016000000 / Number(sequence.timebase);
      if (!(width > 0 && height > 0 && fps > 0 && isFinite(fps))) return 'ERROR|Cannot read the sequence dimensions or frame rate.';
      return 'OK|' + width + '|' + height + '|' + fps;
  } catch (error) {
    return 'ERROR|' + error;
  }
}

function expression(id, file) {
  const args = [String(id), file].map(value => JSON.stringify(value).replace(/[^\x20-\x7e]/g,
    ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0')))
  return '(' + (file ? hostOperation : dimensions).toString() + ')(' + args.join(',') + ')'
}

module.exports = {
  sequenceInfo: id => expression(id, null),
  attachOverlay: (file, id) => expression(id, file)
}
