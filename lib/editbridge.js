'use strict'

function editOverlay(id, oldPath, newPath) {
  try {
    var project = app.project;
    var active = project.activeSequence;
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
    source.changeMediaPath(newPath, true);
    if (source.getMediaPath() !== newPath) return 'ERROR|Premiere did not relink the corrected movie. Reload the words.';
    return 'OK|' + newPath;
  } catch (error) {
    return 'ERROR|' + error;
  }
}

function editOverlaysBatch(id, pairs) {
  try {
    var project = app.project;
    var active = project.activeSequence;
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
      resolved.push({ item: source, oldPath: pair.oldPath, newPath: pair.newPath });
    }

    var applied = [];
    try {
      for (var k = 0; k < resolved.length; k++) {
        var entry = resolved[k];
        entry.item.changeMediaPath(entry.newPath, true);
        if (entry.item.getMediaPath() !== entry.newPath) {
          throw new Error('Premiere refused relink for ' + entry.newPath);
        }
        applied.push(entry);
      }
    } catch (err) {
      for (var r = applied.length - 1; r >= 0; r--) {
        try { applied[r].item.changeMediaPath(applied[r].oldPath, true); } catch (ignored) {}
      }
      return 'ERROR|' + err + ' Rolled back all clip updates.';
    }

    return 'OK|' + applied.length;
  } catch (error) {
    return 'ERROR|' + error;
  }
}

function expression(...args) {
  const literals = args.map(value => JSON.stringify(value).replace(/[^\x20-\x7e]/g,
    ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0')))
  return '(' + editOverlay.toString() + ')(' + literals.join(',') + ')'
}

function batchExpression(id, pairs) {
  const literals = [String(id), pairs].map(value => JSON.stringify(value).replace(/[^\x20-\x7e]/g,
    ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0')))
  return '(' + editOverlaysBatch.toString() + ')(' + literals.join(',') + ')'
}

module.exports = {
  findOverlay: () => expression(null, null, null),
  replaceOverlay: (id, oldPath, newPath) => expression(String(id), oldPath, newPath),
  replaceOverlaysBatch: (id, pairs) => batchExpression(id, pairs)
}
