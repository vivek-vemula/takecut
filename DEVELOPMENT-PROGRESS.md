# TakeCut development progress

## Phase 7.2: 6.2.2 test candidate (native host gates open)

- Baseline: main at `372b8c72787ca135a4c4131c4bea3cda5568ac2a`, CEP 6.2.1, clean fresh checkout from the owner's GitHub on December 17, 2026. Existing working installation not touched. The owner later authorized committing and pushing checked source only; no merge, release, installation, or security changes authorized. Local feature branch: `takecut/phase-7.2-stabilization`.
- Host of this work block: Linux x86-64, Node 24.24.0, Python 3.12.16, FFmpeg/FFprobe 7.1.6. The bundled Whisper executable is Mach-O arm64; Linux cannot validate it or the Premiere panel live.
- Baseline suite: 29 of 30 passed. The SRT probe test failed because it hardcoded a Mac-specific binary path. The test now uses FFprobe on PATH or `TAKECUT_TEST_FFPROBE`; shipped runtime paths are unchanged.
- Implemented destination validation on choose and publish. Cancellation keeps the previous folder; an invalid custom folder fails instead of being silently recreated. The built-in project destination may still be created. Unicode SRT export verified with real file readback.
- Silence preflight now inspects the WAV sample chunk. Nonzero metadata alone cannot trigger Whisper; a nonzero sample at the start is no longer skipped. Bundled model, decoder options, text, and timing behavior otherwise unchanged.
- Added local Phase 7.2 speech comparison script and tests for native-script distance and repetitions, including genuine repetitions in the reference. This is measurement tooling, **not** a Telugu decoder accuracy fix.
- Corrected group ID collisions and legacy page splits, and preserved same-count edits and manual caption boundaries with a downstream timing check.
- Fixed lost per-word typography on project/autosave reopen and protected user export selection across session switches. Timeline-only MOGRT placement no longer demands a filesystem destination.
- Fixed signed, decimal and ranged numeric text in punctuation-off rendering, including Unicode decimal digits. Verified formatter inputs used by 29 simulated canvas paths and 24 MOGRT payloads, not live graphics.
- Nested MOGRT placement now requires verified host audio locks before overwrite, does not remove host audio, and attempts restoration on all exits. Simulated Premiere rejection cases, including lock refusal and host focus changes, are tested. Host refusal to restore a lock is explicitly reported; a staged subsequence or new empty video track can remain on failure and is not silently deleted.
- The actual Whisper LFS model was materialized and matches the installer hash; both MOGRT archives and the Mac package passed ZIP integrity checks in Linux. The materialized model is not a source modification; explicitly exclude it from any source-only patch.
- Same-count spelling changes from Premiere Properties preserve per-word styling and manual emphasis without modifying adjacent groups (generated MOGRT metadata plus simulated readback).
- Latest integrated snapshot: 70/70 local tests pass. See [Phase 7.2 QA](docs/qa/phase-7.2.md) and [control evidence CSV](docs/qa/phase-7.2.csv).

## Speech checkpoint

On a CC-BY-4.0 [Google FLEURS](https://huggingface.co/datasets/google/fleurs) Telugu dev utterance (3.84 seconds, 7 reference words), upstream Whisper.cpp 1.8.2 on Linux with TakeCut's verified small q5_1 weights and equivalent flags yielded five Devanagari words: 100% WER and 90.7% CER with forced Telugu and VAD off. This reproduces a wrong-script failure in a Linux reference build, not in the bundled macOS binary. The bundled model and settings remain unchanged. Generated PCM silence was correctly skipped. Do not label native Telugu fixed.

## Second work block (December 17)

- Recovered cached preview audio using a fresh timeline range check, positive decoded media duration, project/sequence identity before host export, and cancel cleanup. Verified with real synthetic WAVs and a mocked host.
- Hardened transparent MOV caption revision: probe original codec, stage files before publishing, reject collisions and clean private outputs on errors or pre-dispatch cancellation. After an ambiguous Premiere relink, retain both complete versions, not an unsafe deletion. Real FFmpeg QTRLE and ProRes 4444 round trips checked original bytes, codecs, alpha and frame count.
- Added real FFmpeg encoder tests for 30000/1001, RGBA, Unicode paths, output collisions and cancellation. Added actual Studio control-path simulations for single-step drag undo/redo and zero opacity. If active follow-pill fill and glyph match exactly, the renderer now picks contrasting black or white without altering other words.
- Second-block release checkpoint: 104/104 tests from the isolated staged source. The earlier 70-test checkpoint is published at `7404662` on the feature branch. Mac has Premiere 2027 and TakeCut 6.2.1 installed, but a separately testable scratch extension surface was not established; the new build has not been installed there.
- Follow-up Whisper comparison on the same FLEURS utterance (v1.9.6 on Linux): forced Telugu small VAD on/off and medium VAD off all had 100% WER with Devanagari output. Peak RSS was about 596,000 KiB small vs 1,308,000 KiB medium (recorded more precisely in the speech report). Medium is not a justified replacement. An IndicConformer Telugu INT8 test produced native Telugu at 1/7 and 2/13 WER on two plain FLEURS utterances; mixed-language performance was materially worse. [Comparison](docs/qa/phase-7.2-local-asr.md). Optional integration subsequently passed Linux pipeline, UI simulation and automated tests; follow the section below.

## Third work block (December 17)

- Added one-run opt-in local IndicConformer for native Telugu in the 6.2.2 test candidate. Requires a user-selected trusted local runtime and exact pinned weights/tokenizer. No additional executable/model is bundled, no uploads, no implicit fallback, and Whisper defaults are unchanged.
- Actual local Linux pipeline: 7 Telugu words, WER 1/7, CER 1/43 on the same 3.84-second FLEURS utterance; no overlap or out-of-range intervals. Approximate start/end were 0.640/3.080 s, not verified against hand-timed speech. Generated 3-second silence skipped the decoder. Two plain Telugu tests used the alternate successfully, but Telugu/English mixing remains weak. See [setup and limitations](docs/qa/phase-7.2-indic-setup.md).
- 122 automated tests pass at this snapshot and package builds on Linux. 6.2.2 is a test candidate, not a production release. Actual Premiere folder dialog, live Properties edits, Mac runtime timing, long and mixed-language speech, and AE-closed playback remain unverified. These live-only checks are carried forward rather than treated as passes.

## Phase 8A first development slice (in progress)

- Pure local suggestions for Telugu, Hindi and Tamil with editable spellings, source identity, exact original intervals and unsupported glyph preservation. Approve, reject, or revert individual changes; accepted spellings are a separate project layer and canonical corrections protect that slot. Legacy projects remain readable.
- Verified integration through saved project reopen and explicit Roman SRT file export, with 143/143 automated tests in the isolated snapshot and package integrity verified. Native SRT and all existing styled caption paths remain unchanged. Selected Roman display does not alter the transcript or directly enter Premiere Properties.
- Project glossary controls and checked-only atomic batch approval are in the next snapshot. Roman Rendered MOV has an explicit, session-only opt-in: its JSON and primary SRT preserve native source while a separate display SRT records projected wording. Mixed-script batch updates and native/MOGRT defaults never silently switch. Remaining: standalone Editor readback polish, native host playback, MOGRT template round trips and script shaping. Phase 8 also has separately tested foundations for client spelling/emphasis suggestions, neutral speaker-turn review, caption-safe face layouts, portable brand kits and generated cue WAVs. These are not yet mounted as complete Premiere workflows. Phase 8 is **not complete**.
- The separate client vocabulary now mounts a review panel with exact before/after text, reasons, checked-only apply, dismissals and one transcript undo per applied batch. Settings and dismissals are project-scoped. It excludes protected edits and valid approved Roman overlays. 210/210 automated tests passed in the isolated third Phase 8 snapshot.
- Brand kit and generated cue review are mounted: reviewed kit styles apply without changing caption grouping or dialogue, and approved word cues can preview or export a standalone WAV. Premiere track placement was not changed. A V2 same-slot native title timing prototype passed generated-expression simulations, but is deliberately not wired to the existing template. Do not replace shipped .mogrt assets without AE/Premiere verification.
- Publish Phase 8 development snapshots on `takecut/phase-8-multilingual` from the verified 6.2.2 test checkpoint; leave the stabilization branch and main untouched.

## Phase 8 • 6.3.0 review candidate

- Integrated source-preserving native/Roman caption review, standalone English cues, opt-in Kinetic speaker styles, local pitch-and-pause proposals, optional reviewed static face positioning for separate original-script MOVs, reusable brand-safe guides and independent source-bound cue WAVs. Removed silent style/template downgrades, stale placements and lost display approvals after undo.
- The mixed-language two-speaker fixture preserved timing, labels, graphics, manual breaks and separate audio after reopening. **378 passed, zero failed, one optional external YuNet fixture skipped.** See [candidate evidence and open host checks](docs/qa/phase-8.md#630-review-candidate) and [control matrix](docs/qa/phase-8.csv). The unchanged installed 6.2.1 panel is not evidence for this candidate. No live Adobe or production certification.
- Authorization was extended to checked phase-specific GitHub publication through Phase 10, not replacing the installed panel, merging main or changing security settings.

## Phase 9 • 6.4.0 reference-style review candidate

- Added a bounded local reference video picker, range and caption-region review, side-by-side sampled frames and live neutral dialogue, uncertain-attribute reporting, local font shape comparison from the exact representative frame, and reusable allowlisted presets. Reference bytes and sample text are not retained in saved styles, and the existing preset manager handles reuse, duplication and renaming.
- Verified on generated TakeCut vertical and independent Freetype landscape fixtures, a no-caption/logo clip, and a different-dialogue render after round trip. See the [measurements, remaining checks](docs/qa/phase-9.md), and [control matrix](docs/qa/phase-9.csv). Native Adobe and an unrelated user-supplied clip remain untested; no exact-match or broad detection claim.
- Final Linux regression gate: 406 passed, zero failed, one optional external fixture skipped. Mac archive build and archive integrity verified on Linux, not installed. The reference module mount remains compatible with the existing caption, project switch and drag/undo controls.

## Phase 10 • 6.5.0 Smart Cuts review candidate

- Verified Phase 9 publication at `8d3ded514f9beb362fa1f269ddfce9f6f093bab3`. Phase 10 continues from exactly that source. Main unchanged.
- Reviewed-only editing uses one frame map across linked media and timed text, with source checks before analysis and publication, optional native import into a new sequence, and XML/SRT/edit-map recovery files. Native Premiere and AE remain untested at this checkpoint.
- Integrated Linux gate: 456 passed, zero failed, one optional external YuNet fixture skipped. Verified exact frame and audio readback with generated mono/stereo fixtures and checked the 6.5.0 Mac package against the tested runtime. No installation or native Adobe certification. See the [Phase 10 QA report](docs/qa/phase-10.md) and [control matrix](docs/qa/phase-10.csv).

## Next executable task

Hold for the owner’s Phase 10 review. When asked to continue, address reported regressions first, then start Phase 11. Keep native Adobe checks open and use only an authorized scratch setup.

## Phase queue

7.2 stabilization and 8 multilingual review candidates → 9 reference video to preset → 10 safe text edits → 11 motion, beats and multicam → 12 contextual graphics → 13 B-roll → 14 repurposing → 15 audio, delivery and integrated Auto Edit.
