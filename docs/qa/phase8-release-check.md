# Phase 8 independent release check

**6.3.0 outcome: candidate for review, not production certification.** Three reproduced pre-release failures below were fixed and retested before the candidate. See the [current evidence and remaining host gates](phase-8.md#630-review-candidate). The initial matrix and reproduction details below describe the earlier source, not the candidate.

| Finding | Corrective test |
|---|---|
| B1: accepted effects lost on output switch | `tests/phase8-publish-word-typography.test.js` and `tests/phase8-mogrt-template-gate.test.js`: reject unsupported overrides, missing/wrong native template and unverified Kinetic names before host dispatch. |
| B2: approved SFX replayed on a replacement slot | `tests/phase8-local-caption-tools-studio.test.js`: v2 approvals require exactly one unchanged source ID, text and interval. Legacy v1 needs fresh approval. |
| B3: missing measured page and stale host state | `tests/phase8-face-render.test.js` and `tests/phase8-face-studio.test.js`: real grouping and renderer contract, confirmed live-state callback, file change invalidation, separate MOV sidecar and abort on simulated drift. |

## Original pre-release audit

## Scope and measured evidence

- Read-only independent audit of the Linux shared checkout during the Phase 8 English-cue and face-review checkpoints. Full suite: **325 passed, 1 optional real YuNet smoke skipped, 0 failed**. Phase 8 subset at the earlier face-review snapshot: **196 passed, 1 optional skip, 0 failed**. These are moving development snapshots, not a packaged binary certification. Run both again on the exact candidate revision.
- Linux file IO, caption planners, generated JSX/selector VM tests, stub Premiere responses and shaped Canvas operations are distinct from actual Premiere panel dialogs, timeline placement, renderer pixels and Apple-silicon inference. Neither Adobe app was opened for this audit.
- Reproduce automated checks from the repo: **node --test tests/phase8-*.test.js**, then **node --test tests/*.test.js**. The optional YuNet fixture requires already authorized local scratch dependencies/model; do not fetch or infer from a real client clip as part of the default tests.

## Workflow matrix

| Phase / path | Implemented and independently evidenced | Gap or remaining host gate |
|---|---|---|
| 8A native captions | Original transcript remains canonical. Native/SRT story and existing native graphics route are unchanged on the ordinary default. Local Telugu/Devanagari/Tamil Roman suggestions preserve exact intervals, literal unsupported spans, names, punctuation and amounts. Saved display approvals round-trip as a separate layer. | Apple-silicon bundled ASR/script accuracy, mixed-language shaping/fonts, live project/save/reopen and actual Properties/package verification are still host-only gates. |
| 8A approved Roman display | Explicit Roman file-only SRT and Roman MOV; no fallback to original on an empty active approval set. MOV keeps canonical primary JSON/SRT plus a separate projected display SRT. Standalone MOV review can apply/revert display spellings without changing native slots. Legacy native V1 cannot accidentally receive V2 display timing. | Current native MOGRT does not consume approved Roman display. Offline V2 JSX/manifest and ordinal/timing simulation are authoring artifacts only; V2 needs a distinct built artifact, exact hash/capability, separate display readback, and host render/open/reopen. No native same-slot V2 ship claim. |
| 8A English | Mounted separate cue review for explicitly confirmed, bounded *supplied local JSON*, guarded source anchor/timing, quantity and protected-name checks, one explicit approval per output cue. Automated real SRT write/readback leaves the source untouched. | No new automatic translation provider or transparent English renderer/sync. Checks are structural/literal, not a translation accuracy or semantic guarantee; English remains separate from legacy transcription translation. |
| 8B client glossary and emphasis | Mounted suggestions with protected source/quantity checks and undo; selected per-word styles preview and commit atomically, with alternate audio approval. Kinetic layout and cue onset verified in tests. | **B1 below:** a later output/preset switch can degrade accepted effects without disclosing it at export. Current MOGRT does not reproduce full Kinetic word font/icon/animation. Existing approval-time check is not enough. |
| 8C speaker review | Strict local timecoded JSON can be staged separately and checked against the active saved project/range/audio-edit metadata. Anonymous candidates expose uncertainty, gaps and overlap; reviewed labels and safe merges/splits leave captions/media alone. Only sanitized ledger state is saved on explicit project save; no runtime/source grant. | No in-panel diarization runtime shipped. Equal external file duration is not audio identity. Separate synthetic Linux diarization proof does not establish Mac feasibility, real speakers/overlap accuracy, or exact redistributable embedding provenance. Speaker styles currently annotate review; cross-renderer per-speaker styling is not yet a shipped behavior. |
| 8C face-safe | Bounded offline YuNet fixture and opt-in runner, timed geometry and review planner, cancellation/manual locks, conflict reporting and plain review component tested. Tiny/sideways faces missed; “no boxes” is explicitly not “no face.” | A static-preview mount appeared during this audit but is still under active integration. See B3 for its staged interface and verification issues; do not call it a passed Studio gate. Preview-only is narrower than frame-by-frame rendered MOV/MOGRT placement. Consider approval source geometry, safe masks, transforms/crops, shot resets and host pixel verification separately. No face recognition, asset installation or project upload. |
| 8D portable brand kit and cue WAV | Validated local visual kit import/export, literal IDs and rights declarations, named style apply, missing-font/asset warnings, no fetching or auto-loading. Separate approved cue WAV has real output/readback and protected inputs. | Safe zone/asset entries are manifest/review data; do not claim automatic imported asset placement or application of every safe-zone field. **B2 below:** recording is content-bound, not stable-source-bound. Audio track placement is intentionally untouched, and the separate SFX stem is not a final mixed timeline. |

## Reproduced execution-time problems

### B1. Changing output after review silently drops accepted typography

1. On one original timed word, approve Lexend, magenta, 180% size, rocket icon and fade with the emphasis plan under a supported Kinetic MOV preset.
2. Switch to a supported basic native MOGRT preset (e.g. Hormozi). Call the real publish function with a stub host that records the ExtendScript and replies `OK|V2|1`.
3. Publish original and styled words separately. **Both report success; the emitted scripts are byte-identical.** The approval existed and no host pixel output is needed to reproduce this omission.

Relevant paths: `lib/studio.js` selects words and publishes after the preset/output switch; `lib/mogrt.js` checks the preset but not the approved per-word overrides. The same class of issue exists when a non-Kinetic path ignores the Kinetic typography shape. At execution time require a compatible preset/output, or a fresh explicit choice to omit effects. Do not silently change the route, erase the word styling, or claim native effects support before a new template is verified. Preserve the prior manual caption workflow and ordinary unstyled native output when adding the gate.

### B2. An approved SFX can reappear on a different source slot with identical text and interval

1. Use `changeCaptionCue` to approve a click on a stable timed word and obtain `captionSfxDraft`.
2. Replace that word record with a different `displaySourceId` but identical text/start/end. Read the draft again.
3. **The approved cue still appears with the same event ID and onset.** The old cue is treated as approved for a newly occupying slot, rather than requiring approval again.

`sfxWordKey` in `lib/studio.js` hashes only text, start and end; the draft reconstructs approval from that hash. Bind new approvals to exactly one stable source identity *and* unchanged timing/text, and fail closed for duplicate, removed or replaced anchors. Legacy v1 records without identity need explicit review or a documented safe migration, not automatic rebinding. No audio file was generated in this reproduction.

### B3. Static face review must pass the real painter contract and recheck the live host when applying

This is an in-progress branch observation, not a shipped regression. The default Studio context calls paint.faceCueIntervals and sends its result directly to measureStaticFaceCues. The former returns only id/start/end while the latter dereferences entry.page.length before drawing. Calling the production functions with one minimal static caption reproduced this exact exception. Provide the real grouped page for measurement without guessing IDs or altering cue intervals. Do not test only a mocked measure that accepts the incomplete object.

The staged Studio mount also supplies an asynchronous confirmCurrent callback, but the controller version reviewed did not consume it on Apply. A stale Premiere sequence/place-time can therefore differ from the still-open Studio session after analysis. Require a fresh host-layout readback before the synchronous placement CAS; this is a code/contract gap, not a live-only test. Continue showing the feature as static preview only, with manual lock, stale geometry and no-sample gates, even after these fixes.

## Before promotion

1. Add regressions proving the two execution-time problems above close before any publish/host call or unintended cue output, with existing caption controls/undo still passing.
2. Re-run on a committed isolated candidate after the active face/geometry work and per-speaker styling decision. Record which paths actually apply versus which preview or annotate only.
3. Keep the current native V1 binary and installed plugin intact. Run the separately authorized V2 scratch matrix only when available. [Offline V2 authoring handoff](phase8-display-slot-authoring.md); [face fixture and limits](phase8-face-detection.md); [speaker fixture and limits](phase8-speaker-diarization.md).
