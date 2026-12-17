'use strict'

// Sent to ExtendScript with the requested host operation; do not use Node globals here.
function applyMediaPathChanges(project, documentId, sequenceId, entries, successValue) {
  function sameTarget() {
    var current = app.project;
    if (!current || (documentId ? current.documentID !== documentId : current !== project)) return false;
    var active = current.activeSequence;
    return active && String(active.sequenceID) === sequenceId;
  }
  function checkTarget() {
    if (!sameTarget()) throw new Error('The active project or sequence changed. Reopen the original sequence.');
  }
  var attempted = [];
  try {
    for (var i = 0; i < entries.length; i++) {
      var entry = entries[i];
      checkTarget();
      if (entry.track.isLocked()) throw new Error('Unlock the caption track before updating clips.');
      if (entry.item.getMediaPath() !== entry.oldPath) throw new Error('The original caption movie changed: ' + entry.oldPath);
      if (!new File(entry.newPath).exists) throw new Error('Replacement movie is missing: ' + entry.newPath);
      checkTarget();
      // Premiere can update the item before an exception or failed readback.
      attempted.push(entry);
      entry.item.changeMediaPath(entry.newPath, true);
      checkTarget();
      if (entry.item.getMediaPath() !== entry.newPath) throw new Error('Premiere did not relink ' + entry.newPath);
    }
    for (var v = 0; v < entries.length; v++) {
      if (entries[v].item.getMediaPath() !== entries[v].newPath) {
        throw new Error('Could not verify relink for ' + entries[v].newPath);
      }
    }
    checkTarget();
    return 'OK|' + successValue;
  } catch (error) {
    if (!attempted.length) return 'ERROR|' + error;
    for (var r = attempted.length - 1; r >= 0; r--) {
      var previous = attempted[r];
      try {
        // Leave external edits and unverifiable hosts alone, even during recovery.
        if (sameTarget() && !previous.track.isLocked() &&
            previous.item.getMediaPath() === previous.newPath && sameTarget()) {
          previous.item.changeMediaPath(previous.oldPath, true);
        }
      } catch (ignored) {}
    }
    var unverified = [];
    for (var j = 0; j < entries.length; j++) {
      var verified = false;
      try {
        verified = sameTarget() && entries[j].item.getMediaPath() === entries[j].oldPath && sameTarget();
      } catch (ignoredReadback) {}
      if (!verified) unverified.push(entries[j].oldPath);
    }
    if (unverified.length) {
      return 'ERROR|' + error + ' Rollback incomplete. Reopen the original sequence and verify these caption movies: ' + unverified.join(', ');
    }
    return 'ERROR|' + error + ' Rollback verified: all original caption paths restored.';
  }
}

function editOverlay(id, oldPath, newPath, applyChanges) {
  try {
    var project = app.project;
    var documentId = project && project.documentID;
    var active = project && project.activeSequence;
    if (!active) return 'ERROR|Open a sequence with animated TakeCut captions first.';
    if (id !== null && String(active.sequenceID) !== id) return 'ERROR|Reopen the sequence you were editing.';
    var scan = function (sequence, path) {
      var matches = [];
      var tracks = sequence.videoTracks;
      for (var t = 0; t < tracks.numTracks; t++) {
        var track = tracks[t];
        var clips = track.clips;
        for (var i = 0; i < clips.numItems; i++) {
          var clip = clips[i];
          var item = clip.projectItem;
          if (!item || !item.getMediaPath) continue;
          var file = item.getMediaPath();
          if (!file || !/\/TakeCut-[^\/]+\.mov$/i.test(file)) continue;
          if (path && path !== file) continue;
          matches.push({item:item, path:file, track:track, selected:clip.isSelected()});
        }
      }
      return matches;
    };
    var hits = scan(active, oldPath);
    if (id === null) {
      if (!hits.length) return 'ERROR|No animated TakeCut clip found on this timeline.';
      var chosen = null;
      var prompt = 'ERROR|Select one animated TakeCut clip on the timeline.';
      for (var i = 0; i < hits.length; i++) {
        if (hits[i].selected) {
          if (chosen) return prompt;
          chosen = hits[i];
        }
      }
      if (!chosen && hits.length > 1) return prompt;
      return 'OK|' + active.sequenceID + '|' + (chosen || hits[0]).path;
    }
    if (!hits.length) return 'ERROR|The original clip changed. Reload the words.';
    var shared = 'ERROR|This caption movie is used more than once. Create a separate caption layer before editing.';
    if (hits.length > 1) return shared;
    if (hits[0].track.isLocked()) return 'ERROR|Unlock the caption video track to apply corrections.';
    if (newPath === oldPath || !new File(newPath).exists) return 'ERROR|The new caption movie is missing.';
    var sequences = project.sequences;
    for (var s = 0; s < sequences.numSequences; s++) {
      var other = sequences[s];
      if (String(other.sequenceID) !== id && scan(other, oldPath).length) return shared;
    }
    var source = hits[0].item;
    if (source.canChangeMediaPath && !source.canChangeMediaPath()) return 'ERROR|Premiere cannot relink this clip.';
    return applyChanges(project, documentId, id, [{item:source, track:hits[0].track, oldPath:oldPath, newPath:newPath}], newPath);
  } catch (error) {
    return 'ERROR|' + error;
  }
}

function editOverlaysBatch(id, pairs, applyChanges) {
  try {
    var project = app.project;
    var documentId = project && project.documentID;
    var active = project && project.activeSequence;
    if (!active || String(active.sequenceID) !== id) {
      return 'ERROR|The active sequence changed. Reopen the original sequence.';
    }
    if (!pairs || !pairs.length) return 'OK|0';

    var scan = function (sequence, targetPath) {
      var matches = [];
      var tracks = sequence.videoTracks;
      for (var t = 0; t < tracks.numTracks; t++) {
        var track = tracks[t];
        var clips = track.clips;
        for (var i = 0; i < clips.numItems; i++) {
          var clip = clips[i];
          var item = clip.projectItem;
          if (!item || !item.getMediaPath) continue;
          var file = item.getMediaPath();
          if (file === targetPath) {
            matches.push({ item: item, track: track, clip: clip });
          }
        }
      }
      return matches;
    };

    var seenOld = {};
    var resolved = [];
    var sequences = project.sequences;
    for (var p = 0; p < pairs.length; p++) {
      var pair = pairs[p];
      if (!pair || !pair.oldPath || !pair.newPath || pair.oldPath === pair.newPath) {
        return 'ERROR|Invalid replacement clip pair at index ' + p + '.';
      }
      if (seenOld[pair.oldPath]) {
        return 'ERROR|Duplicate replacement source ' + pair.oldPath + '.';
      }
      seenOld[pair.oldPath] = true;
      if (!new File(pair.newPath).exists) {
        return 'ERROR|Replacement movie is missing: ' + pair.newPath;
      }
      var hits = scan(active, pair.oldPath);
      if (hits.length !== 1) {
        return 'ERROR|Expected one timeline instance of ' + pair.oldPath + ' (found ' + hits.length + ').';
      }
      if (hits[0].track.isLocked()) {
        return 'ERROR|Unlock the caption track before updating clips.';
      }
      for (var s = 0; s < sequences.numSequences; s++) {
        var other = sequences[s];
        if (String(other.sequenceID) !== id && scan(other, pair.oldPath).length) {
          return 'ERROR|Clip ' + pair.oldPath + ' is shared across sequences and cannot be updated in place.';
        }
      }
      var source = hits[0].item;
      if (source.canChangeMediaPath && !source.canChangeMediaPath()) {
        return 'ERROR|Premiere cannot relink ' + pair.oldPath + '.';
      }
      resolved.push({ item: source, track: hits[0].track, oldPath: pair.oldPath, newPath: pair.newPath });
    }

    return applyChanges(project, documentId, id, resolved, resolved.length);
  } catch (error) {
    return 'ERROR|' + error;
  }
}

function expression(operation, ...args) {
  const literals = args.map(value => JSON.stringify(value).replace(/[^\x20-\x7e]/g,
    ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0')))
  return '(' + operation.toString() + ')(' + literals.join(',') + ',(' + applyMediaPathChanges.toString() + '))'
}

module.exports = {
  findOverlay: () => expression(editOverlay, null, null, null),
  replaceOverlay: (id, oldPath, newPath) => expression(editOverlay, String(id), oldPath, newPath),
  replaceOverlaysBatch: (id, pairs) => expression(editOverlaysBatch, String(id), pairs)
}
