# Phase 7.2 · disposable Premiere checks

**Recipe, not a live pass.** Use only a separately authorized test build, user-approved desktop access and an isolated scratch environment with no production projects or sessions open. Never replace the installed panel, change security preferences, enable debugging, or use a production timeline for these checks. Stop if authority, active project path or sequence ID cannot be verified. No automatic host calls: the helper prints a read-only expression, not a Premiere command launcher.

## Build the fixture

From the checkout on the test machine, with Node 22+ and existing FFmpeg (libx264) and FFprobe on PATH:

```sh
QA=scripts/phase72-host-qa.js
node "$QA" fixture 1080x1920 30
```

Use the printed absolute `root` as `ROOT`. This creates a fresh temporary folder, not a release asset. Do not move it between machines. Repeat with 1920x1080, 1080x1080, 3840x2160 or 2160x3840, and 24000/1001, 24, 25, 30000/1001, 30, 50, 60000/1001 or 60. Each result has ~10 seconds of clean color, no burned-in text, 48 kHz stereo tones (440/880 Hz), a separate 220 Hz mono witness and an empty `TakeCut తెలుగు QA` folder. These tones do **not** test speech recognition.

1. Create and save a new disposable .prproj directly in ROOT. Set `PROJECT` to its actual filename, not a full path. Create a sequence from clean.mov, starting at zero (one intact V1 clip plus A1). Place witness.wav at zero on A2. Leave A1 unlocked, lock A2, leave V2 empty/unlocked. Add a sequence marker and a selected neighbor on V3. Record UI state including targeting, track visibility, locks, in/out, markers, transitions and selections. Duplicate the sequence for each case. Never identify a sequence by name.
2. Obtain the first readback for that duplicate:

```sh
node "$QA" readback "$ROOT" "$PROJECT"
```

Run the printed expression only in an existing authorized Premiere ExtendScript runner. Save its **raw return string**, not the expression or a JSON wrapper, as `$ROOT/before.txt` (new name per case). A valid string begins `TC72|`; any ERROR or unavailable runner blocks this step. The expression checks the project path before reading tracks, V1 source and length, audio sources, size and timebase. Confirm the ID belongs to the intended duplicate. Bind a new local transcript, then set `ID` to the returned sequenceId:

```sh
node "$QA" bind "$ROOT" "$ROOT/before.txt"
node "$QA" readback "$ROOT" "$PROJECT" "$ID"
```

3. Evaluate the ID-pinned expression immediately before **each** mutation and again after. An old capture is not a safety guard. Stop on a mismatch. Open the generated .takecut.json through TakeCut's **Open project…**. Expect five manual groups, 19 words, starting at 0.4 s and ending at 8 s (rounded to frames). This is deterministic, not transcribed. Save the new return string as after.txt; run only the applicable comparison:

```sh
# Cancel, failure or export-only: all captured tracks must match.
node "$QA" compare "$ROOT" "$ROOT/before.txt" "$ROOT/after.txt" unchanged
# Intentional overlay: all audio tracks and V1 must match.
node "$QA" compare "$ROOT" "$ROOT/before.txt" "$ROOT/after.txt" protected
```

Compare all other tracks manually, especially V3. Readback includes clip project-item IDs, clip start/end and source in/out ticks, selection, transition names/times, track locks and mutes. It cannot prove intermediate lock state, pixel/audio equality, marker preservation, Properties values or absence of orphan project items. Check these separately.

## Test cases

- **Destination.** Record original folder contents. Use the native **Choose location…** sheet to select the generated Unicode folder, then reopen the sheet and cancel. Verify the prior selection and actual output path, including after saving/reopening the TakeCut project. Test the project default separately. Select a different empty test folder and rename it before export; also try an already read-only test location. No permission changes. Require an explicit error, no unexpected output, no silent fallback or recreation and unchanged timeline.
- **Exports.** Use fresh, unedited fixture sessions. Text-only with cue size 7 and **Export SRT only** should produce five groups; also test native subtitle import with export-only off. Choose **Rendered MOV → Single clip** separately with QuickTime RLE default, RLE fast raw pipe, then ProRes 4444. Use actual absolute filenames from the chosen folder:

```sh
node "$QA" verify "$ROOT" "$SRT"
node "$QA" verify "$ROOT" "$RLE_MOV" qtrle
node "$QA" verify "$ROOT" "$PRORES_MOV" prores
```

  SRT checks group text and millisecond timing. MOV checks 19-word SRT and JSON sidecars, codec, dimensions, rate, frame count and decoded alpha contrast at 1 s. Inspect first/last visible frames, alignment, playback and reopen separately. For individual clips verify every sidecar and timeline boundary, cached reuse, parallel render, optional SFX WAV and save/reload. Modify one group; replacement must keep codec, timing and neighbors. Changed group count or timing must refuse in-place replacement. Cancel during render, check for stray placements and incomplete files.
- **Editable graphics.** MOGRT is timeline import, not a movie export. With AE closed compare individual and nested results, including actual Properties exposed for each template and kinetic top/hero/bottom. Replace VIDEO with CREATIVE in “I LOVE VIDEO EDITING” in Properties; check highlight on frames [180,192) at 30 fps, adjacent clips unchanged. Test insertion/deletion fallback, resync and preservation of Premiere edits. Inspect the nest itself and reopen the saved project.
- **Safety.** Compare original stereo and mono audio independently before/after, including timing and decoded samples from identical lossless renders. Verify no nested audio overwrote an occupied track, all locks restored, original sequence active and no stray clips after failure. Repeat with muted, locked, occupied and unavailable targets. Use `node --test tests/phase72-nesting.test.js` for simulated lock failure and pre-overwrite assertions; do not induce unsafe writes on a live host. A successful final snapshot does not prove a lock was held during placement.
- **Editor.** Test wide text at X 15% and 88%, matching pill/text colors, 0% background opacity, accent vs emphasis, three-plus-word rows, manual splits/merges, $25,000, 3.14 and 99.9%, one drag/one undo, cached session and save/reopen. For missing WAV use a **copy** of the saved TakeCut JSON without its copied companion audio, never remove the sequence's witness. Verify silent recovery and refresh on the right sequence. Compare preview with actual rendered frames.

## Evidence per case

Record build revision and working changes, host and OS versions, fixture format and ID, operation, expected vs actual, state differences, evidence location and result (PASS / FAIL / BLOCKED / UNTESTED). Distinguish **offline or VM**, **live CEP/native UI**, **live Premiere API readback**, **decoded file/pixel/audio** and **saved project reopened with AE closed**. One tier cannot substitute for another. Keep local paths, raw logs and scratch media outside Git. Record only sanitized findings in the [phase report](phase-7.2.md).
