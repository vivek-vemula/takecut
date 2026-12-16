# TakeCut v6.1 — Complete Control Inventory (Phase 7 Preparation)

This inventory catalogs every visible and conditional UI control across `index.html`, `lib/controls.js`, `lib/organizer.js`, `lib/studio.js`, and `lib/editor.js`.
Status labels strictly follow verification rules: **Passed (Automated)** = verified by `node --test` suites; **Passed (Live Premiere)** = verified in Premiere Pro 2027 scratch project; **Needs Phase 7 Live QA** = implemented/wired, not yet individually asserted in live Premiere UI.

---

## 1. Header & Project I/O Controls
| Control (`id`) | Location | Expected Behavior | Output Modes | Verification Status & Method |
|---|---|---|---|---|
| `#back` | Header | Returns from caption workspace to setup screen | All | Passed (Automated: JSDOM setup/workspace navigation) |
| `#versionTag` | Header | Displays `v6.1` panel version | All | Passed (Automated: `phase5-mogrt.test.js`) |
| `#mogrtStatusBadge` | Header | Displays `Native MOGRT Ready` if `TakeCutCaption.mogrt` exists, else actionable error | All | Passed (Automated: `phase5-mogrt.test.js`) |
| `#saveProject` | Header | Saves full `.takecut.json` project (transcript, styles, group IDs) | All | Passed (Automated: `phase1`, `ux` JSDOM tests) |
| `#resume` | Header | Returns to active caption workspace after navigating back | All | Needs Phase 7 Live QA |
| `#openProject`, `#openProjectWs` | Setup / Workspace | Loads saved `.takecut.json` project even after temp WAV deletion | All | Passed (Automated: `phase1` project reopen tests) |
| `#destination` | Workspace · Save location | Selects custom output folder for MOV/SRT/project | MOV, SRT | Needs Phase 7 Live QA |
| `#project` | Workspace · Save location | Saves outputs beside active `.prproj` | All | Passed (Automated: `publish`/`revisions` tests) |

## 2. Setup / Transcription Controls
| Control (`id`) | Location | Expected Behavior | Output Modes | Verification Status & Method |
|---|---|---|---|---|
| Scope radios (`#range`) | Setup · Scope | Chooses Full sequence vs In/Out points | All | Needs Phase 7 Live QA (In/Out branch) |
| `#language` | Setup · Audio language | Selects Whisper language code (`auto` or 28 languages) | All | Needs Phase 7 Live QA |
| `#hints`, `#saveHint`, `#prompt` | Setup · Guidance prompt | Saves and applies custom vocabulary/names for Whisper | All | Needs Phase 7 Live QA |
| `#translate` | Setup | Translates transcribed audio to English | All | Needs Phase 7 Live QA |
| `#vad` | Setup | Enables VAD non-speech filtering | All | Passed (Automated: `words.test.js` silence handling) |
| `#videoPreview` | Setup | Controls whether sequence frame capture appears behind preview canvas | Styled | Needs Phase 7 Live QA |
| `#start` | Setup | Starts local audio extraction & Whisper transcription | All | Passed (Automated: `words` / `setup` tests) |
| `#editWords` | Setup | Opens standalone timeline clip word editor | MOV, MOGRT | Needs Phase 7 Live QA (UI click flow; core `sync`/`revisions` automated) |

## 3. Workspace Top Mode & Output Selector
| Control (`id`) | Location | Expected Behavior | Output Modes | Verification Status & Method |
|---|---|---|---|---|
| `#motion`, `#plain` | Workspace top tabs | Switches between `STYLED` and `TEXT-ONLY` modes | All | Passed (Automated: `phase5-mogrt.test.js`) |
| `#track` | Output · Top bar | Targets `Auto` (first empty video track), `Add new track`, or `V1..V16` | MOGRT, MOV | Passed (Automated: `placement.test.js`, `publish.test.js`, `phase5-mogrt.test.js`) |
| `#outMogrt` | Output cards | Selects native editable `.mogrt` workflow & updates `#auto` label | MOGRT | Passed (Automated + Live Premiere MOGRT tests) |
| `#outMov` | Output cards | Selects rendered transparent MOV workflow & shows `#movOutputWrap` | MOV | Passed (Automated: `phase5-mogrt.test.js`, `publish.test.js`) |
| `#outSrt` | Output cards | Selects native text subtitle workflow & updates `#auto` label | SRT | Passed (Automated: `phase5-mogrt.test.js`, `ux` tests) |
| `#mogrtCompatNotice` | Output · Below cards | Shows preset compatibility note / refusal if preset unsupported in MOGRT | MOGRT | Passed (Automated: `phase5-mogrt.test.js`, `phase6-kinetic.test.js`) |
| `#mogrtIndividual`, `#mogrtNested` | `#mogrtOrgWrap` (MOGRT only) | Chooses timeline clips directly vs dedicated nested caption sequence | MOGRT | Passed (Automated: `phase5-mogrt.test.js` VM test; Live Premiere individual verified) |
| `#unified`, `#separate` | `#movOutputWrap` (MOV only) | Single movie vs per-caption individual MOV clips | MOV | Passed (Automated: `phase4`, `ux` tests) |
| `#parallel` | `#movOutputWrap` (`#separate` only) | Enables parallel multi-worker rendering for individual clips | MOV | Needs Phase 7 Live QA |
| `#updateInPlace` | `#movOutputWrap` (`#separate` on existing timeline) | Rerenders/replaces only modified individual timeline MOV clips | MOV | Passed (Automated: `revisions.test.js`, `publish.test.js`) |
| `#renderMode` | `#movOutputWrap` (MOV only) | Selects `qtrle`, `qtrle-raw`, or `prores` (4444 Alpha) | MOV | Passed (Automated: `phase4` benchmarks & FFmpeg alpha verification) |
| `#cueSize`, `#exportOnly` | `#plainInfo` (TEXT-ONLY / `#outSrt`) | Sets words per subtitle and SRT-only file export | SRT | Passed (Automated: `ux` plain SRT grouping test) |

## 4. Preview & Safe Zones
| Control (`id`) | Location | Expected Behavior | Output Modes | Verification Status & Method |
|---|---|---|---|---|
| `#preview` canvas drag | Preview stage | Drags caption X/Y center interactively | Styled (MOV, MOGRT) | Needs Phase 7 Live QA |
| `#frame`, `#clearFrame` | Preview toolbar | Captures active Premiere frame / hides background still | Styled | Needs Phase 7 Live QA |
| `#resetX`, `#resetY`, `#fill` | Preview toolbar | Resets X=50%, Y=66%, or resets canvas zoom/fit | Styled | Needs Phase 7 Live QA |
| `#safeToggle`, `#safeEnabled`, `#safePlatforms` | Preview toolbar | Multi-select overlay boxes for TikTok, IG/FB Reels/Feed, YT Shorts | Styled | Passed (Automated: Phase 2 safe zone tests) |
| `#pause`, `#seek`, `#clock` | Playback bar | Plays/pauses preview audio + highlights active word + scrubs timeline | Styled | Needs Phase 7 Live QA (seek/play tested via state helpers) |
| `#refreshAudio` | Playback bar (hidden until needed) | Re-exports preview WAV from Premiere sequence after temp deletion | Styled | Passed (Automated: `Fix 4` test in `phase4.test.js`) |

## 5. Expandable Transcript Editor & Per-Word Inspector
| Control (`id`) | Location | Expected Behavior | Output Modes | Verification Status & Method |
|---|---|---|---|---|
| `#expand` | Edit transcript header | Collapses/expands `#txEditorBody` | All | Passed (Automated: `ux` transcript editor test) |
| `#txEmphasizeToggle` | Transcript meta row | Syncs auto-keyword emphasis toggle with style controls | Styled | Passed (Automated: `phase4` JSDOM test) |
| `#txTimestampsToggle` | Transcript meta row | Shows/hides per-row start timestamps | All | Passed (Automated: `ux` test) |
| `#txFontMinus`, `#txFontPlus` | Transcript meta row | Scales editor row font size (`75%..160%`) | All | Needs Phase 7 Live QA |
| `#txResetEdits` | Transcript toolbar | Restores original Whisper transcript words & grouping | All | Needs Phase 7 Live QA |
| `#txUndo`, `#txRedo` | Transcript toolbar | 100-step undo/redo stack for word text/timings/breaks/styles | All | Passed (Automated: `phase3`, `ux` tests) |
| `#txFindToggle`, `#txFindInput`, `#txReplaceInput`, `#txMatchCase`, `#txFindPrev/Next`, `#txReplaceOne/All` | Transcript find bar | Case-sensitive/insensitive word search, navigation, single/bulk replace | All | Passed (Automated: `phase3` tests) |
| `#txDetectEmojis` | Transcript toolbar | Populates relevant emojis across words locally | Styled | Needs Phase 7 Live QA |
| `#txSyncPremiere` | Transcript toolbar | Pulls Properties text edits from Premiere MOGRT clips into TakeCut | MOGRT | Passed (Automated: `phase5-mogrt.test.js` sync test; Live MOGRT readback verified) |
| Word inputs, `/ ` slash toggles, `Enter`, `Backspace` | `#transcript` rows | Inline word spelling edit, boundary split/merge, click-to-seek | All | Passed (Automated: `ux` regression suite) |
| `#txInsertBefore`, `#txInsertAfter`, `#txSplit`, `#txMerge`, `#txDelete` | `#txInspector` (when word selected) | Structural word editing while validating no overlapping timings | All | Passed (Automated: `phase3` tests) |
| `#txMovePrevRow`, `#txMoveNextRow`, `#txMoveBoundary` | `#txInspector` | Moves words/boundaries across adjacent rows without shifting downstream captions | All | Passed (Automated: `ux` boundary invariance test) |
| `#txLineBreak`, `#txPageBreak` | `#txInspector` | Toggles intra-caption visual line break vs next caption page boundary | All | Passed (Automated: `ux` test) |
| `#txStartInput`, `#txStartMinus/Plus`, `#txEndInput`, `#txEndMinus/Plus` | `#txInspector` | Nudges/edits individual word timestamps with overlap validation | All | Passed (Automated: `phase3` validation tests) |
| `#txEmphWord`, `#txEmojiPick` | `#txInspector` | Toggles single-word emphasis / assigns custom emoji | Styled | Passed (Automated: `phase4` UI test) |
| `#txWordFont`, `#txWordSize`, `#txWordColorSlot` (custom picker), `#txWordIcon`, `#txWordAnim`, `#txWordReset` | `#txInspector` (per-word kinetic) | Overrides font, % scale, HEX color, contextual icon, or animation on single word | Kinetic MOV | Passed (Automated: `phase6-kinetic.test.js`, `phase61.test.js`) |

## 6. Presets, Organizer & Studio Style Controls
| Control (`key` / `id`) | Location | Expected Behavior | Output Modes | Verification Status & Method |
|---|---|---|---|---|
| `#styleUndo`, `#styleRedo` | Presets header | 60-step undo/redo for styling changes | Styled | Passed (Automated: `phase4` UI test) |
| `#random`, `#saveStyle`, `#reset` | Presets header | Randomize style / save custom preset / reset to active preset defaults | Styled | `#saveStyle`/`#reset`: Passed (Automated); `#random`: Needs Phase 7 Live QA |
| `#presetCats`, `#presetList`, `#more` | Presets section | Filters presets (`All`, `Classic`, `Social`, `Kinetic Typography`, `My Presets`) with animated canvas thumbnails | Styled | Passed (Automated: `phase6-kinetic.test.js`) |
| `#organizer` (`Manage presets`) | Below presets | Search, select, duplicate, rename, delete custom presets (`outputs/TakeCut/lib/organizer.js`) | Styled | Passed (Automated: 12 tests in `work/antigravity/organizer.test.js`) |
| **Font** (`font`, searchable dropdown + `.tc-font-variant`) | Studio · Font (Open) | Searches all system + bundled fonts, arrow/Enter/Esc navigation, weight variants | Styled (`font` applies MOV + MOGRT) | Passed (Automated: `ux` font dropdown tests) |
| **Font** (`size`, `weight`, `align`, `color` [custom picker], `italic`, `upper`, `punctuation`, `letterSpacing`, `wordSpacing`, `lineSpacing`) | Studio · Font | Typographic sizing, color, alignment, casing, numeric-safe punctuation toggle | MOV, MOGRT (`size`, `weight`, `align`, `color`, `italic`, `upper`, `punctuation`) | Partially Passed (`size`, `color`, `upper`, `punctuation` tested in Automated/Live; remaining sliders need Live QA) |
| **Layout** (`words`, `lines`, `scale`, `x`, `position`) | Studio · Layout | Wrapping limits, overall scale, X/Y % frame coordinates | MOV, MOGRT (`scale`, `x`, `position`, `lines`) | Partially Passed (`x`, `position`, `scale`, `lines` in `phase5-mogrt.test.js`; `words` in paint tests) |
| **Emphasize words** (`useKeywords`, `emphasis`, `emphasisColor` [picker], `emphasisScale`, `emphasisBold`, `emphasisItalic`, `useEmphasisBox`, `emphasisBox` [picker]) | Studio · Emphasize words (Conditional) | Highlights/scales/boxes specified keywords independently of active highlight | MOV; partial MOGRT (`emphasisColor`) | Partially Passed (`mogrt.js` `emphasisColor` + `phase4`/`phase61` tests) |
| **Outline** (`useOutline`, `outline`, `stroke` [picker]) | Studio · Outline (Conditional) | Text stroke width & color | MOV, MOGRT | Passed (Automated: `phase5-mogrt.test.js`) |
| **Box** (`useBox`, `padding`, `paddingY`, `boxOffset`, `radius`, `boxOpacity`, `box` [picker], `fitLines`) | Studio · Box (Conditional) | Background pill box geometry, opacity (`0..100%` synced with picker), per-line fit | MOV, MOGRT (`boxOpacity`, `box`, `padding`, `radius`) | Passed (Automated: `phase61.test.js` `boxOpacity=0` & picker sync) |
| **Shadow** (`useShadow`, `shadow`, `offset`, `blur`, `shadowColor` [picker], `direction`) | Studio · Shadow (Conditional) | Drop shadow opacity, distance, blur, color & angle | MOV; `shadow` opacity in MOGRT | Needs Phase 7 Live QA (live angles/blur) |
| **Emojis** (`emojis`, `emojiSize`, `emojiPosition`, `emojiAnim`, `emojiOffset`) | Studio · Emojis (Conditional) | Keyword emoji detection, placement (`above/below/left/right`), and animations (`pop/bounce/spin/float`) | MOV | Passed (Automated: `phase4.test.js` canvas render tests) |
| **Effects** (`wiggle`, `wiggleAmp`, `wiggleFreq`, `tilt`, `censor`) | Studio · Effects (Conditional) | Per-frame wiggle rotation/frequency, tilt angle, profanity masking | MOV (partial MOGRT notice) | Partially Passed (`wiggleAmp/Freq`, `censor` in `phase4` / `kinetic` tests; `tilt` needs Live QA) |
| **Animation** (`mode`, `accent` [picker], `animDuration`, `animEasing`, `animPop`/`popAmp`, `animBounce`/`bounceAmp`, `animGrow`/`growAmp`, `animReveal`, `animFade`, `animBlur`, `animBold`, `animHighlight`, `animFollowBox`/`slideBox`, `opacity`, `beforeOutline`, `fade`, `enterEffect`/`enterDuration`, `exitEffect`/`exitDuration`) | Studio · Animation | Simultaneous animation compositor, spring/bounce easing, sliding box, independent entrances/exits | MOV; primary `mode`+`accent`+`animDuration` in MOGRT | Partially Passed (`phase4.test.js`, `phase5-mogrt.test.js`, `phase61.test.js` `accent`) |
| **Adjust timing** (`extendWord`, `extendCaption`, `alignCuts`) | Studio · Adjust timing | Bridges short gaps between words/pages or splits pages at sequence cuts | MOGRT, MOV | Partially Passed (`alignCuts` in `studio.js` fix test; `extendWord`/`extendCaption` in `mogrt.js`) |
| **Kinetic Typography** (`kinetic`, `secondaryFont`, `secondaryColor` [picker], `heroScale`, `glow`, `motionBlur`, `animIntensity`, `kineticLayout`, `iconMode`, `iconSize`, `iconOpacity`, `iconOffset`, `autoNumbers`, `sfx`, `sfxType`) | Studio · Kinetic Typography (Conditional) | Multi-tier hero/support typography, icon placement (`none/above/below/behind/left/right`) & opacity/offset, number detection, optional audio SFX WAV | MOV (full); Kinetic MOGRT (`Cinematic/Gold/Silver/Mix/Luxe` 3-tier editable subset) | Passed (Automated: `phase6-kinetic.test.js`, `phase61.test.js`); `sfx` Premiere placement needs Phase 7 Live QA |

## 7. Primary Actions, Timeline Editor & Rough Cut
| Control (`id`) | Location | Expected Behavior | Output Modes | Verification Status & Method |
|---|---|---|---|---|
| `#auto`, `#cancel` | Sticky Footer | Runs MOGRT/MOV/SRT generation & placement; aborts cleanly on cancel | All | Passed (Automated: `publish.test.js`, `phase5-mogrt.test.js`) |
| Standalone Editor (`#reloadWords`, `#findWord`, `#edReplaceInput`, `#edUndo`, `#edRedo`, `#edReplaceAll`, `#edInsertBefore/After`, `#edSplit`, `#edMerge`, `#edLineBreak`, `#edPageBreak`, `#edDelete`, `#edStartInput`, `#edEndInput`, `#discard`, `#applyWords`, `#undoWords`) | `#editor` view | Edits already-placed timeline MOV/caption clips while preserving original codec/settings | MOV | Partially Passed (`revisions.test.js`, `publish.test.js`); standalone UI buttons need Phase 7 Live QA |
| Rough Cut form (`#choose`, `#transcribe`, `#srt`, `#clear`, `#silence`, `#threshold`, `#minimum`, `#padding`, `#zoom`, `#fillers`, `#retakes`, `#chapters`, `#analyze`, `#create`) | Collapsed `<details>` footer | Analyzes standalone video silences/fillers/retakes and exports rough-cut XML | Rough Cut | Partially Passed (`audio.test.js`, `edit.test.js`, `timeline.test.js`) |
