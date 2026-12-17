# Phase 9 • Reference captions (6.4.0 review candidate)

## Workflow

In TakeCut's Styled workspace, expand **Match a reference caption style** after opening or transcribing a caption project. Pick a constant-frame-rate, square-pixel local MOV, MP4 or M4V. Select up to 12 seconds with several real caption changes. Use the four frame-percentage inputs to restrict the search to the captions and exclude prominent logos, faces and signs. Analyze, inspect several sampled frames, and compare the draft against unrelated test dialogue. The yellow rectangle shows the investigated area, not a detected title outline. For a font comparison, enter one exact line only on the indicated representative frame. TakeCut checks local rasterized shapes; a high score does not identify the original font or verify that a license permits reuse. If you do not know the line, skip it and refine visually.

The panel displays only measured confidence and separately lists unresolved attributes. **Refine the draft**, scrub the test dialogue, **Reset to estimated values**, apply to the Styled preview (undoable), or **Save to My Presets**. Saved presets are ordinary editable settings; the organizer supports renaming, duplicating and reuse. Use Rendered MOV for the closest Canvas appearance. Native MOGRT and text-only output do not promise visual equivalence. No action in this panel automatically publishes, installs assets or contacts a service.

## Local measurements

Two generated clips used different renderers. The independent reference is an FFmpeg/Freetype fixture, not from the user's footage.

| Case | Known inputs and comparison | Aligned source-frame evidence |
| --- | --- | --- |
| TakeCut 360 × 640, 12 fps | Center 49% × 73% recovered from 49% × 74%. Foreground `#EAF3FD` vs `#EAF4FF`. Lexend shape similarity 0.902; size 101 vs 102. Exact configured weight 700 not recovered (closest approximate variant 400). Two words, one line. | Four hard cue starts at source frames 6, 18, 30 and 42; 0-frame error on these starts. Three of four known highlight changes detected. |
| Independent 640 × 360, 12 fps | Center 54% × 72% recovered exactly. Foreground `#AAEDD2` vs `#ABEFD4`. Boogaloo shape similarity 0.894; size 116 vs 120. Weight unresolved. Two words, one line. | Same four hard cue starts, all 0 frames off in this fixture. |
| Logo-only clip with a scene cut | No editable style emitted. A stationary logo inside the measured region was not promoted to a changing caption. | No fabricated caption cue. |
| Reuse with different dialogue | Saved settings round-tripped via JSON and rendered through the real Canvas pipeline using different canonical words. Position and cue starts retained; pixels changed; text/timing stayed intact. | Three of four visual highlights remained observable. |

Each changing clip sampled 56 frames. Observed Linux runs took about 0.35–0.73 seconds to decode, 2.3–6.1 seconds to detect regions, and 0.15–0.27 seconds for the supplied exact-text font comparison. These are specific fixture wall times; not Mac performance or bounds for noisy footage. A sample stride above one makes timings approximate to a sampling interval. Motion, casing, stroke thickness, composited shadow/glow, orientation, and weight remain unresolved unless supported by evidence. Optional exact text is not retained in a preset.

## Test boundaries

- Native Adobe file dialog, panel layout inside Premiere, appearance in editable Properties, save/reopen in the host, actual Premiere playback and macOS production performance: **UNTESTED**. Nothing installed. This candidate does not replace the existing panel.
- No authorized unrelated user reference was available for this test. The independent fixture reduces circular validation but does not replace that check.
- No OCR or face detector was added to the reference panel. The detector uses changing visual regions, repeated support and optional supplied evidence. Persistent logos and no-caption fixtures were rejected; arbitrary moving text, faces, overlaps, compression, faint captions, similar fonts and stylized effects remain failure cases. Tighten the region manually. No claim of exact reproduction.
- Tests cover RGBA, const-rate decode, no caption, text paths/copy safety, repeat/cancel, renderer output and style persistence; native host and wider quality coverage remain open. See the [control matrix](phase-9.csv).

## Candidate retest

- Linux, Node 24: `node --test tests/phase9*.test.js` **28 passed, zero skipped** with local Canvas, FFmpeg and FFprobe. The full repository suite passed **406 of 407** with no failures; only the optional external YuNet fixture was skipped. A focused repeat under concurrent load took 0.53–1.36 s to decode a changing clip, 2.41–6.95 s to analyze and 0.20–0.25 s to compare four candidate families. These timings vary with CPU load. The preset stores no reference frame times.
- **Chromium 138 component smoke**, not Adobe: used the shipped HTML/CSS and actual review, preset, Canvas and organizer modules with in-memory storage callbacks, simulated media selection/analysis and isolated fonts. At both 280 and 900 px, Enter opened the section, Choose → Analyze displayed both canvases, Text size 73 → 160 changed the drawn pixels, and Save → Apply → Duplicate → Rename → Select retained size 160 without changing the source word. Clear hid the result. A default range-slider margin exceeded its grid column by two pixels; removing that margin passed the repeat with no horizontal scroll within the section. This does not check CEP startup, disk persistence or the native picker.
- **Open native checklist:** In a scratch Premiere project, load this candidate and open Styled captions with a protected manual break. Pick a rights-cleared third-party reference, compare several changes against known source frames, and record errors and elapsed time at its actual frame rate. Recheck the region against a face and a moving sign. Refine, save, duplicate and rename; restart and apply to other dialogue. Confirm Undo/Redo, manual breaks, media links and source audio. Export a MOV and inspect text and animation against the preview. Confirm native compatibility warnings, Properties and playback with After Effects closed. These are pending, not passes.
