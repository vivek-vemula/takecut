# Native V2 display-slot authoring handoff

**Status: source-only offline prototype.** No .mogrt was built, copied, installed or host-verified here. The working native/kinetic templates and distribution remain unchanged. Phase 8 approved spellings can use the existing Roman SRT/MOV routes; do not enable native V2 publish or canonical sync from this prototype.

## Repeat the offline check

From the TakeCut checkout, run:

```sh
node --test tests/phase8-display-slot-timing.test.js tests/phase8-display-slot-authoring.test.js
node scripts/export-display-slot-authoring.js /tmp/takecut-display-slots-v2-qa-new
```

Choose a new, nonexistent absolute directory for the second command. It creates only **TakeCutDisplaySlotsV2-Prototype.jsx** and **display-slot-v2-authoring.json**. The manifest lists the exact source hash, capability control, V2 fixture and expected frame samples. Its artifactStatus stays not-built-or-host-verified; the source hash is not a template hash. The tests run the same emitted selector expressions in a simulated Adobe environment and verify the authoring safety gates, not rendered graphics.

## Real-host gate, when separately authorized

1. In an authorized **empty, unsaved, disposable** After Effects project, use **File → Scripts → Run Script File** on the generated JSX. It checks that the current project is empty and unsaved, requires the JavaScript expression engine, and refuses an existing output folder. It saves a new prototype .aep and attempts a non-overwriting export to the bundle's **scratch-authoring-output** subfolder, not the Adobe Templates folder. After a failure, keep the scratch output as evidence and generate into a fresh bundle if retrying. Do not run a live client's project or replace an existing template. [Adobe scripting guide](https://helpx.adobe.com/after-effects/desktop/automate-in-after-effects/automate-animation/scripts.html).
2. In AE, verify there are no expression errors and all three animators use **Based On: Words**. Inspect the exact numeric capability control **TakeCut Display Slot Timing Version** = 2, **Display Slot Timings V2 JSON** and **Caption Text**. The fixture is “Before own the next turn” plus a manual line break and “Stop”. Six visible word ordinals map to three original source slots: 1, 2–5, 6. [Adobe selector documentation](https://helpx.adobe.com/after-effects/desktop/animating-text/text-animation/animating-text.html).
3. In a separately approved disposable 30 fps Premiere project, place a fresh prototype graphic non-destructively above a witness clip. Keep After Effects closed for a replay. Read back the three properties by their exact names and verify that the animation follows the graphic's clip-local time. With animation mode 2, capture interior frames: **0.10 s** highlights only Before; **0.25 s** none; **0.40 s and 0.70 s** all four middle words simultaneously; **0.85 s** none; **0.95 s** only Stop; **1.25 s** none. In mode 3/6 the four words reveal/fade together and do not expose Stop early. Save/reopen and repeat. Record the AE and Premiere versions, scratch host FPS, screenshot/render evidence, property readback and actual artifact SHA-256.
4. Edit a word in Properties without changing the visible count. The output must remain visible but word-selective effects go neutral. Change the count, remove/alter the timing object or version, and confirm the same neutral behavior, never a redistribution. The readback path must classify these as review/blocked and never turn Roman graphics into canonical transcript changes. Keep all original media/timing unchanged.

## Release boundary

Without an actual prototype built and rendered by the host, do not create a fake template hash, reuse the existing filename or enable native V2 output. Later integration must verify the exact new asset hash and the distinct V2 capability/timing properties **before** writing the envelope, keep the native V1 array route separate, and keep V2 out of reconcileWordsWithTimings and legacy Project Properties sync. Use inspectDisplaySlotReadback to distinguish untouched text from display-only review; that helper deliberately never allows canonical sync.

The prototype accepts only plain ASCII alphanumeric words separated by spaces or the manual newline. It does not establish AE's word breaking for Indic scripts or punctuation, exact visual parity of current animated styles, per-word type/kinetic tier support, font/shaping, or behavior for trim, nesting, non-30 FPS, speed changes or time remapping. Those are additional promotion checks, not capabilities implied by a successful authoring run.
