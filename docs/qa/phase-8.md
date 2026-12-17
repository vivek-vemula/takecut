# Phase 8 evidence log

## 8A first development checkpoint: reversible display review

- Verified branch checkpoint: 143/143 automated tests and macOS archive creation/integrity on Linux. This is a development checkpoint, not a Premiere-verified release.
- Original words, timing and manual breaks remain canonical. Approvals are attached to source identity and saved as separate versioned project metadata. Current safe output is Roman SRT file-only with explicit opt-in; native exports stay unchanged. Spoken English strings, punctuation and currencies remain present.
- Actual evidence: file-level JSON save/reopen and native vs Roman SRT outputs with matching timing/line breaks; test-generated mixed Telugu, Hindi, Tamil, English and unsupported text. These are not native Premiere UI clicks or live font-shaping evidence.
- Later verified checkpoint: a project-scoped exact-match glossary and checked-only batch approval do not apply suggestions by themselves. One stale choice blocks the batch.
- Remaining 8A: approved spellings through editable rendered MOV, same-slot MOGRT and Properties reconciliation, native host font/shaping and true side-by-side export/reopen. A plain Roman output text must never be reinterpreted as new words in a canonical timed caption.
- Remaining 8B–D exit criteria: integrated client suggestions and word styling, optional local diarization and face detector input with uncertainty, per-speaker styles and safe zones, portable kit UI and isolated approved cue track/WAV. Pure module tests are not product verification.

## Independent Phase 8 tool foundations

Second isolated checkpoint: 185/185 automated tests passed; macOS ZIP built and passed integrity checks on Linux. No live Premiere claim.

- 8B: Pure local client glossary spelling and emphasis candidates, with reasons and original ranges. Quantity-changing suggestions, stale anchors, and protected manual words fail safely. No automatic edits.
- 8C: Pure speaker-turn editing reports overlaps and ambiguity; pure face-safe layout uses supplied bounding boxes, shot resets, safe masks and manual locks. Neither ships a detector yet.
- 8D: Brand kit serialization validates rights declarations and reports missing fonts/assets without reading or fetching them. Approved generated cues export a separate 48 kHz PCM WAV without replacing dialogue. FFprobe verified the output. No live track placement performed.

## Review integration checkpoint

- 210/210 automated tests passed from the isolated Stage 8 snapshot. Client vocabulary and rejections persist across project save/reopen, approval checks current selection and provenance, and one approved batch is undoable. No effect is applied without an explicit action.
- The brand kit/SFX panes are tested components, not mounted in Studio in this checkpoint. The same-slot MOGRT timing prototype neutralizes animation on unsafe readback and does not activate any shipped template.

## Styled Roman MOV checkpoint

- Only explicit Roman Rendered MOV uses the approved spelling layer. Native transcript JSON and primary SRT remain canonical; the separate display SRT matches the MOV projection. Stale approvals and native-to-Roman in-place switches fail instead of silently producing a native or unrelated result. Real sidecar write/read and codec regression tests pass; Roman render/host calls were simulated.
- The speaker panel is independently tested but not mounted in this snapshot. [Face-box trial](phase8-face-detection.md) and [diarization trial](phase8-speaker-diarization.md) used only generated or cleared material locally. They do not include live Premiere, user media or a redistribution commitment.
- All 242 tests passed in the isolated snapshot; the Mac package passed integrity checks on Linux. Native picker adapter refuses overwrites and linked-media or symlink paths. Studio brand-kit and SFX mounting remains separate from this checkpoint.

## Local brand kit and sound checkpoint

258 automated tests passed in the checked source snapshot, and the Mac ZIP passed archive integrity checks on Linux.

- TakeCut now mounts review-only brand kit import/export. Approved style apply preserves caption words, grouping and cut alignment. Missing fonts and asset references are reported; fonts/logos are not installed or fetched.
- A cue is bound to the exact approved word text/interval. Audio previews are synthesized locally and approved cues export to a distinct non-overwriting WAV. Actual file write, leading silence, duration, cancellation and source audio refusal are covered. No native Premiere audio track was changed.
- Speaker JSON intake accepts bounded explicit clip-relative records, preserves cross-speaker overlap and begins pending with unknown confidence. An equal clip duration is not proof of audio identity.

## Roman MOV editor and local face adapter

- The standalone MOV editor shows original words beside approved display text, previews the projection and stages approvals/reverts until Apply. Reverting the last approval stays in the same Roman MOV mode and keeps the original file and timings. Host interaction was simulated, not checked in Premiere.
- Face analysis is opt-in for a specifically approved local clip/range and trusted runtime; there is no identity recognition, no automatic media lookup, and no returned imagery. Local fixture proof ran on Linux; do not promise detection or placement on missed tiny or rotated faces.
- Isolated suite: 267 pass, zero fail, one optional real fixture test skipped by the normal suite. The optional fixture was run separately in a verified local environment. Package ZIP integrity passed on Linux.

## Mounted local speaker review

- Explicit, bounded local JSON import is bound to a verified active sequence/range, staged and separately activated. Editor can review anonymous labels and overlaps without retiming captions, and undo restores the prior review. Save/reopen retains only sanitized neutral review state, not the selected file or a runtime grant.
- Real disposable JSON reads used the production picker adapter with a simulated native dialog. Host project/range checks were simulated; the picker and panel remain unverified live. The emphasis style review component is tested and not yet mounted in this checkpoint.
- Isolated suite: 280 pass, zero failures, one optional fixture skipped. Mac ZIP verified on Linux.

## Explicit per-word style and separate English subtitle review

- Per-word style review is mounted with active preset and output compatibility, provenance, and protected-word checks. Styles and separately approved cue metadata share one undo/redo step. Review never starts rendering or creates a cue without approval.
- The English cue planner, isolated review panel, and checked local picker/export adapter are available for integration. They keep native captions untouched, require exact source/range and explicit per-cue approval, and export only a separate English SRT. No new automatic translation provider is enabled.
- Isolated suite: 301 pass, zero failures, one optional fixture skipped. macOS ZIP integrity verified on Linux. No native Premiere/After Effects verification in this checkpoint.

## Mounted English cue comparison and separate SRT

- Local English cue manifests are explicitly selected and authorized in Studio. Compare native and English side by side, approve timed cues individually and export only those cues in a new SRT. Existing native captions, project files and dialogue are not overwritten. Changed transcript or sequence invalidates an outstanding draft.
- Actual disposable JSON and SRT file reads/writes were verified behind mocked native dialogs. No automatic translator/provider was added. Face layout review is tested standalone; it does not yet establish a live Premiere path.
- Isolated suite: 314 passes, zero failures, one optional fixture skipped. macOS ZIP integrity was checked on Linux.

## 6.3.0 review candidate

**Linux, Node 24.24.0:** 256 focused passes; 378 total passes, including all 122 prior checks. Zero failures. One additional, opt-in YuNet test skipped in each invocation: this machine did not have the prepared fixture and approved model directory for a fresh rerun. Build via `bash install.sh --package`; installer hash check, two original MOGRT archives and macOS ZIP integrity passed. None of this was a live Premiere or AE check.

### Reproducible evidence

- `node --test tests/phase8-mixed-exit.test.js tests/phase8-kinetic-lines.test.js tests/phase8-speaker-render-e2e.test.js`: generated mixed Telugu, Hindi, Tamil and English text, a corrected brand spelling, amount, two confirmed labels, protected manual line and page boundaries. Both SRT variants survived project reopen with identical cue timing. The 48 kHz WAV retained offsets 12,000 and 84,000 samples. Before/after Canvas hashes matched for both speaker pages; native/Roman pixels differed. The line-break regression checked transparent frames and matching schedules in 29 presets. Separate real QTRLE encode/decode verified both speakers' colors and unaffected words. Native Kinetic fixed tiers reject internal manual lines instead of silently reflowing them.
- `node --test tests/phase8-studio-display-undo.test.js tests/phase8-publish-word-typography.test.js tests/phase8-mogrt-template-gate.test.js`: deleting and undoing an exact source slot can restore its display approval; separate explicit reverts on unaffected slots stay reverted. Incompatible outputs and missing or wrong template families stop before host dispatch.
- `node --test tests/phase8-turn-detection.test.js tests/phase8-speaker-studio.test.js tests/phase8-studio-style-overlay.test.js`: local review starts from a fresh mono 16 kHz transcription, not a path in a project. Quiet/unvoiced material has no vote. Up to ten minutes of pitch and pause changes yield pending anonymous labels, not identities or calibrated confidence. Independent local FFmpeg Flite probe with four alternating slt/awb/slt/awb utterances, each separated by 0.5 seconds, returned pending s1/s2/s1/s2 on the generated 15.01 s mix. This is not real-world diarization accuracy. Music, delivery changes, similar voices, overlaps and missed pauses can all mislead. For overlapping candidates use reviewed local JSON. The separate Sherpa experiment is not bundled. Confirmed colors and permitted typography require an explicit preview and Kinetic MOV opt-in. Manual/approved words, ambiguous coverage and overlap stay protected. Save labels explicitly; re-approve the render after reopening.
- `node --test tests/phase8-face*.test.js tests/phase8-local-face*.test.js`: require fresh host geometry on Apply and before releasing staged output. No mass face detection or identification. Static Classic, up to 30 seconds and 16 groups per selected range. Separate native-script MOV stores a reviewed center in each relevant clip style. Changing the source selection discards its approval. The publish integration used real sidecars with a mocked encoder and host; no live placement claim. The earlier [YuNet fixture](phase8-face-detection.md) missed small and sideways faces. Sampled boxes and metadata cannot prove clip identity, all transforms, accurate fonts or full-frame clearance.
- `node --test tests/phase8-brand*.test.js tests/phase8-local-caption-tools-studio.test.js`: reuse reviewed visual settings without inheriting the previous animation; opt in to a client safe-zone guide with exact imported margins. Session-only guide selection is separately removable and constrains face placement. Kits store licensed-asset references only, not files. Sound approval v2 requires the original ID plus unchanged source text and interval. Reapprove old v1 cues. WAV remains separate from dialogue.

### Outstanding Adobe verification

On an authorized scratch installation, open a copy of the sequence, verify **6.3.0**, use a writable Unicode folder, transcribe a mixed conversation and compare edited native/Roman files at two word boundaries. Check visual line vs timed page breaks, actual fallback fonts, color, transparent MOV placement, SFX alignment, folder cancel and project reopen. Change a source clip during a pending positioning review and verify no stale placement. Confirm native Properties sync with AE closed using the original templates and a populated, locked audio track. Native Roman V2 authoring is separate and disabled pending a separately built and verified template. Mac accuracy, nested placement, UI dimensions, speed and playback remain UNTESTED. Use [the manual matrix](phase-7.2-host.md) alongside this log.
