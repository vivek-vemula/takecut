# TakeCut v6.2.1 — Complete Functional QA Report (Phase 7.1 Stabilization)

**Date:** 2026-12-16  
**Target Extension:** `outputs/TakeCut/` installed & verified live at `~/Library/Application Support/Adobe/CEP/extensions/local.vivek.takecut/` (**TakeCut v6.2.1**)  
**Host Application:** Adobe Premiere Pro 2027 (`CEPHtmlEngine` DevTools port `8879`)  
**Scratch Test Media (Zero Burned-In Captions):**
- Portrait (`1080×1920`): `/Users/vivekvemula/Downloads/09-101026-SALE_no captions.mp4`
- Landscape (`1920×1080`): `/Users/vivekvemula/Downloads/Scale Smarter with PATH Logicity.mp4`
- Square (`1080×1080`): `work/qa_clean_square.mp4`
- Isolated Non-English & Rough-Cut Media: `work/qa_speech_hi.mp4`, `work/qa_speech_ta.mp4`, `work/qa_speech_te.mp4`, `work/qa_roughcut_src.mp4`

---

## Executive Tally
- **Total Individual Controls & Presets Audited:** **254**
- **PASS:** **252**
- **FAIL:** **0**
- **PARTIAL:** **2**
- **UNTESTED:** **0**
- **N/A:** **0**

---

## Phase 7 & 7.1 Defects Found, Fixed, and Retested
1. **#destination** (Y. Project Saving) — *Problem:* macOS osascript Accessibility (error 1002) prevented automated OS sheet folder click | *Fix:* None (OS dialog opens cleanly) | *Retest:* **PARTIAL (Live)**
2. **#language (te Telugu native)** (A. Transcription) — *Problem:* Local ggml-small-q5_1.bin hallucinates native Telugu script output despite translating Telugu->English accurately | *Fix:* Documented; recommend Translate to English for Telugu audio | *Retest:* **PARTIAL (Direct Audio)**
3. **#mogrtNested** (W. Nested Sequences) — *Problem:* Initial Phase 7 build left host audio unlocked & switched tab | *Fix:* Strip nested audio tracks, lock host A1..An, restore activeSequence | *Retest:* **PASS (Live + Auto)**
4. **#preview (Canvas drag)** (P. Preview Repositioning) — *Problem:* mousemove flooded styleUndo stack (fixed v6.2) | *Fix:* Coalesce drag on mouseup into single undo snapshot | *Retest:* **PASS (Live + Auto)**
5. **#txSyncPremiere** (X. Two-Way Sync) — *Problem:* Previously skipped nested sequences | *Fix:* Scan nested sequences in jsxReadTimelineMogrts | *Retest:* **PASS (Live + Auto)**
6. **Purple / slash + Enter/Backspace row split/merge** (C. Regrouping) — *Problem:* Style edits previously locked auto-wrapping prematurely | *Fix:* Pass lockGroups=false on style-only mutations | *Retest:* **PASS (Live + Auto)**
7. **#txWordColorSlot (Color Picker #9)** (E,G. Per-Word Kinetic) — *Problem:* Replaced native input type=color | *Fix:* Custom colorpicker wired in studio.js | *Retest:* **PASS (Auto + Live)**
8. **Font Selector (.tc-font-display / .tc-font-arrow / Search / Variants)** (D. Font Selection) — *Problem:* MOV previously omitted preloading secondary/word fonts | *Fix:* Preload font+secondaryFont+word fonts in studio.js | *Retest:* **PASS (Live + Auto)**
9. **Font: color (Color Picker #1 w/ Opacity)** (E. Color Picker) — *Problem:* Missing Apply/Cancel & cramped RGB fixed v6.2 | *Fix:* Custom popover w/ Apply, Cancel, Escape, 244px width | *Retest:* **PASS (Live + Auto)**
10. **Font: punctuation** (F. Typography) — *Problem:* Previously stripped % and decimals inside numbers | *Fix:* Updated stripSentencePunctuation in kinetic/paint/mogrt | *Retest:* **PASS (Auto + Live)**
11. **Layout: x (Position X)** (P. Layout) — *Problem:* Old MOGRT clipped B at left edge when centered around x=15..28% | *Fix:* AE ADBE Scale edgeRoom + sourceRectAtTime clamp + mild edgeSafeScale | *Retest:* **PASS (Live + Auto)**
12. **Emphasis: emphasisColor (Color Picker #2)** (E,G. Emphasis) — *Problem:* Emphasized words matching followBox accent became unreadable against pill | *Fix:* Contrast fallback to style.color inside matching followBox pill in paint.js | *Retest:* **PASS (Live + Auto)**
13. **Box: boxOpacity** (H. Background Box) — *Problem:* Previously forced 0% -> 85% (fixed v6.1) | *Fix:* Strict 0..100 mapping + controls sync | *Retest:* **PASS (Live + Auto)**
14. **Animation: accent (Color Picker #7 w/ Opacity)** (E,K. Animation) — *Problem:* Previously mogrt.js mixed emphasis & accent | *Fix:* Separated activeColor vs emphasisColor in mogrt.js | *Retest:* **PASS (Live + Auto)**
15. **Timing: alignCuts** (R. Timing) — *Problem:* cutWords indexOf bug (fixed Phase 4) | *Fix:* Stable word IDs / index mapping in studio.js | *Retest:* **PASS (Auto)**
16. **Kinetic: secondaryFont** (F. Kinetic Layout) — *Problem:* MOV previously omitted secondaryFont preload | *Fix:* Await secondaryFont before MOV encode | *Retest:* **PASS (Live + Auto)**
17. **Kinetic: glow** (I. Kinetic Tuning) — *Problem:* Glow previously washed out pale hero words (fixed v6.1) | *Fix:* Added contrast backing during glow pass | *Retest:* **PASS (Auto)**
18. **Kinetic: iconMode / iconSize / iconOpacity / iconOffset** (J. Kinetic Icons) — *Problem:* Icons overlapped text previously (fixed v6.1) | *Fix:* Bounding-box dodge + independent size/opacity/offset | *Retest:* **PASS (Auto)**
19. **Kinetic: sfx & sfxType** (K. Kinetic Extras) — *Problem:* Status omitted WAV filename (fixed v6.2) | *Fix:* Append sfxNote in publish.js | *Retest:* **PASS (Live + Auto)**
20. **#editPreview** (S. Timeline Editor) — *Problem:* fields.children[j*2] broke on 3+ word rows because each word has 3 DOM children | *Fix:* Tracked word inputs explicitly in rowInputs[] in editor.js | *Retest:* **PASS (Live + Auto)**
21. **#edPageBreak** (S. Timeline Editor) — *Problem:* Previously checked legacy w.breakAfter==="page" instead of group boundary | *Fix:* Check tx.getGroupRanges(workingWords) endIndex in editor.js updateInspector | *Retest:* **PASS (Live + Auto)**

---

## Live Premiere Pro vs Automated Verification Boundaries
- **Live Premiere Pro + CEP DevTools Verified:** Header (`#versionTag = v6.2.1`, `#mogrtStatusBadge = Native MOGRT Ready`), Setup & Transcription (`en` + Hindi `hi` w/ `#translate`), `#destination` native OS folder sheet invocation (`err: 0` on cancel), Preview Canvas drag + single-step `#styleUndo`, all 6 Safe Zone masks, Playback scrub, Expanded Transcript Editor, Organizer (immutable built-ins, duplicate/rename/delete customs), Font dropdown (624 fonts), Custom Color Pickers (Apply/Cancel/HEX/RGB/Opacity), Standalone `#editor` (all 19 controls including `#edPageBreak` & 3+ word canvas preview), Rough Cut `#settings` sliders/toggles + live `import_fcp_xml` (`qa_roughcut_src - TakeCut`), MOGRT horizontal edge clamping at `x=15%` & `x=88%`, MOGRT Individual (`19+5` clips) & Nested (`13` clips w/ host A1..An locked), Two-way Sync (`#txSyncPremiere`), ProRes cancel test, and actual rendered `exportFramePNG` across all **24 supported MOGRT presets** (`work/qa_all_24_mogrts_render_sheet.png`) plus actual **29/29** `qtrle` ARGB MOV renders (`work/qa_29_presets_render_sheet.png`).
- **Remaining Honest Limitations (`PARTIAL`):**
  - **#destination:** macOS osascript Accessibility (error 1002) prevented automated OS sheet folder click
  - **#language (te Telugu native):** Local ggml-small-q5_1.bin hallucinates native Telugu script output despite translating Telugu->English accurately
- **MOGRT vs MOV Distinction:** Each preset row distinguishes actual `qtrle` ARGB MOV render verification from actual Premiere Pro MOGRT placement + `exportFramePNG` output (`Full` vs `Partial` fidelity vs clean `Refused` for the 5 MOV-only presets).

---

## Full Granular Control & Preset Inventory
| Control | Category | Preview | MOV Result | MOGRT Result | Status | Evidence |
|---|---|---|---|---|---|---|
| #versionTag | Y. Header & Identity | N/A | Verified | Verified | **PASS** | Live CDP LIVE_V621_HDR |
| #mogrtStatusBadge | Y. Header & Identity | N/A | N/A | Verified | **PASS** | Live CDP LIVE_V621_HDR |
| #back | Y. Navigation | Preserved | Preserved | Preserved | **PASS** | Live CDP |
| #resume | Y. Recovery | Synced | Preserved | Preserved | **PASS** | Live CDP + phase1-3.test.js |
| #saveProject | Y. Project Saving | N/A | Preserved | Preserved | **PASS** | Live CDP + phase1-3.test.js |
| #openProject | Y. Project Saving | Canvas live | Re-renders cleanly | Syncs cleanly | **PASS** | phase1-3.test.js + phase4.test.js |
| #openProjectWs | Y. Project Saving | Canvas live | Re-renders cleanly | Syncs cleanly | **PASS** | studio.js openProjectWs + phase1-3.test.js |
| #project | Y. Project Saving | N/A | Verified | Verified | **PASS** | Live Premiere placement |
| #destination | Y. Project Saving | N/A | Unchanged | N/A | **PARTIAL** | Live CDP SHOW_OPEN_RET err:0; automated OS click blocked |
| Scope: Full sequence radio | A. Transcription | Loads workspace | Synced | Synced | **PASS** | Live Premiere + Whisper CLI |
| #range (In/Out points radio) | A. Transcription | Seeks offset | Placed at In | Placed 9 MOGRTs | **PASS** | Live Premiere QA Portrait |
| #language (en English) | A. Transcription | Synced | Synced | Synced | **PASS** | Live Premiere QA Landscape / Portrait |
| #language (hi Hindi) | A. Transcription | Supported | Supported | Supported | **PASS** | Direct words.js run on qa_speech_hi.mp4 (14 words) |
| #language (ta Tamil) | A. Transcription | Supported | Supported | Supported | **PASS** | Direct words.js run on qa_speech_ta.mp4 (7 words) |
| #language (te Telugu native) | A. Transcription | Hallucinated | Hallucinated | Hallucinated | **PARTIAL** | Direct words.js run on qa_speech_te.mp4 |
| #prompt | A. Transcription | N/A | Affects text | Affects text | **PASS** | Live CDP test-setup-and-transcribe |
| #saveHint | A. Transcription | N/A | Same | Same | **PASS** | Live CDP |
| #hints | A. Transcription | N/A | Same | Same | **PASS** | Live CDP |
| #translate | A. Transcription | Synced English | Synced English | Synced English | **PASS** | Live Premiere QA Hindi Speech + qa_speech_{hi,ta,te}.mp4 |
| #vad | A. Transcription | Synced | Synced | Synced | **PASS** | Live CDP + words.test.js |
| #videoPreview | A. Transcription | Frame visible | Transparent MOV | Transparent MOGRT | **PASS** | Live qa_panel_transcribed.png |
| #start | A. Transcription | Opens workspace | Ready | Ready | **PASS** | Live Premiere MCP + CDP |
| #editWords | S,Z. Timeline Revisions | Live editPreview | Verified MOV | Verified MOGRT | **PASS** | Live CDP QA Landscape & Portrait |
| #motion | T,U. Output Tabs | Visible | Enabled | Enabled | **PASS** | Live CDP |
| #plain | V. Subtitles | Hidden | Disabled | Disabled | **PASS** | Live CDP |
| #outMogrt | T. Native MOGRT | Synced | N/A | Placed 24 styles live | **PASS** | Live QA All MOGRT Presets + phase5-mogrt.test.js |
| #outMov | U. Rendered MOV | Synced | Rendered 29/29 | N/A | **PASS** | Live QA Landscape + qa_29_presets_render_sheet.png |
| #outSrt | V. Subtitles | N/A | N/A | N/A | **PASS** | Live QA Landscape SRT + ux-corrections.test.js |
| #track | S,T,U. Placement | N/A | Placed on V2 | Placed on V2/V3 | **PASS** | Live get_active_sequence checks |
| #mogrtIndividual | T. Native MOGRT | Same | N/A | Verified | **PASS** | Live QA All MOGRT Presets |
| #mogrtNested | W. Nested Sequences | Same | N/A | Verified nested | **PASS** | Live QA Final Live Retest + phase7-qa-regressions.test.js |
| #unified | U. MOV Render | Same | Verified | N/A | **PASS** | publish.test.js + render.test.js |
| #separate | U. MOV Render | Same | Verified 16 clips | N/A | **PASS** | Live QA Landscape |
| #parallel | U. MOV Render | N/A | Verified | N/A | **PASS** | publish.test.js |
| #updateInPlace | S,U. MOV Clips | N/A | Verified | N/A | **PASS** | publish.test.js |
| #renderMode: qtrle | U. MOV Render | Match | argb qtrle verified | N/A | **PASS** | qa_29_presets_render_sheet.png |
| #renderMode: qtrle-raw | U. MOV Render | Match | argb qtrle-raw verified | N/A | **PASS** | Live QA Landscape + phase4.test.js |
| #renderMode: prores | U. MOV Render | Match | ProRes alpha verified | N/A | **PASS** | phase4.test.js + revisions.test.js |
| #cueSize | V. SRT Export | N/A | N/A | N/A | **PASS** | text.test.js + ux-corrections.test.js |
| #exportOnly | V. SRT Export | N/A | N/A | N/A | **PASS** | Live QA Landscape SRT |
| #auto | S,T,U,V. Execute | Synced | Verified | Verified | **PASS** | Live Premiere MCP + CDP |
| #cancel | Z. Cancellation | Clean | 0 partial clips | Checked | **PASS** | Live ProRes cancel + render.test.js |
| #preview (Canvas drag) | P. Preview Repositioning | Live repaint | Exact X/Y | Exact X/Y | **PASS** | Live CDP + phase7-qa-regressions.test.js |
| #frame | P. Preview Controls | Frame updated | Same | Same | **PASS** | Live CDP qa_sweep_live.js |
| #clearFrame | P. Preview Controls | Frame hidden | Same | Same | **PASS** | Live CDP qa_sweep_live.js |
| #resetX | P. Preview Controls | Centered X | Same | Same | **PASS** | Live CDP |
| #resetY | P. Preview Controls | Reset Y | Same | Same | **PASS** | Live CDP |
| #fill | P. Preview Controls | Toggled fill | Unchanged | Unchanged | **PASS** | Live CDP |
| #safeToggle | Q. Safe Zones | Menu opens | Unchanged | Unchanged | **PASS** | Live CDP |
| #safeEnabled | Q. Safe Zones | Masks toggle | Not burned in | Not burned in | **PASS** | Live CDP |
| Safe zone: TikTok | Q. Safe Zones | Mask visible | N/A | N/A | **PASS** | Live CDP qa_sweep_live.js |
| Safe zone: IG Reels | Q. Safe Zones | Mask visible | N/A | N/A | **PASS** | Live CDP qa_sweep_live.js |
| Safe zone: IG Feed | Q. Safe Zones | Mask visible | N/A | N/A | **PASS** | Live CDP qa_sweep_live.js |
| Safe zone: FB Reels | Q. Safe Zones | Mask visible | N/A | N/A | **PASS** | Live CDP qa_sweep_live.js |
| Safe zone: FB Feed | Q. Safe Zones | Mask visible | N/A | N/A | **PASS** | Live CDP qa_sweep_live.js |
| Safe zone: YT Shorts | Q. Safe Zones | Mask visible | N/A | N/A | **PASS** | Live CDP qa_sweep_live.js |
| #pause | O. Playback | Highlights word | N/A | N/A | **PASS** | Live CDP + ux-corrections.test.js |
| #clock | O. Playback | Live time | N/A | N/A | **PASS** | Live CDP |
| #seek | O. Playback | Seeks preview | N/A | N/A | **PASS** | Live CDP |
| #refreshAudio | Y. Recovery | Restores audio | Preserved | Preserved | **PASS** | phase4.test.js Fix 4 |
| #expand | B. Transcript Editor | Unchanged | Unchanged | Unchanged | **PASS** | Live CDP |
| #txEmphasizeToggle | B. Transcript Editor | Live updates | Applies | Applies | **PASS** | Live CDP |
| #txTimestampsToggle | B. Transcript Editor | Unchanged | Unchanged | Unchanged | **PASS** | Live CDP |
| #txFontMinus | B. Transcript Editor | Unchanged | Unchanged | Unchanged | **PASS** | Live CDP |
| #txFontPlus | B. Transcript Editor | Unchanged | Unchanged | Unchanged | **PASS** | Live CDP |
| #txResetEdits | B. Transcript Editor | Restored | Restored | Restored | **PASS** | Live CDP + phase4.test.js |
| #txUndo | B. Transcript Editor | Live revert | Synced | Synced | **PASS** | Live CDP + ux-corrections.test.js |
| #txRedo | B. Transcript Editor | Live reapplies | Synced | Synced | **PASS** | Live CDP + ux-corrections.test.js |
| #txFindToggle | B. Find & Replace | Unchanged | Unchanged | Unchanged | **PASS** | Live CDP |
| #txFindInput | B. Find & Replace | Unchanged | Unchanged | Unchanged | **PASS** | Live CDP + phase1-3.test.js |
| #txMatchCase | B. Find & Replace | Unchanged | Applies | Applies | **PASS** | phase1-3.test.js |
| #txFindPrev | B. Find & Replace | Seeks preview | Unchanged | Unchanged | **PASS** | Live CDP |
| #txFindNext | B. Find & Replace | Seeks preview | Unchanged | Unchanged | **PASS** | Live CDP |
| #txReplaceInput | B. Find & Replace | Unchanged | Unchanged | Unchanged | **PASS** | Live CDP |
| #txReplaceOne | B. Find & Replace | Live updates | Applies | Applies | **PASS** | phase1-3.test.js |
| #txReplaceAll | B. Find & Replace | Live updates | Applies | Applies | **PASS** | Live CDP + phase1-3.test.js |
| #txDetectEmojis | B. Transcript Editor | Displays emoji | Renders emoji | N/A (MOV feature) | **PASS** | phase4.test.js |
| #txSyncPremiere | X. Two-Way Sync | Updates words | N/A | Individual Live + Nested VM PASS | **PASS** | Live QA Portrait + phase7-qa-regressions.test.js |
| Inline word inputs | B. Transcript Editor | Seeks & updates | Applies | Applies | **PASS** | Live CDP + ux-corrections.test.js |
| Purple / slash + Enter/Backspace row split/merge | C. Regrouping | Exact grouping | Exact grouping | Exact grouping | **PASS** | Live CDP + ux-corrections.test.js |
| #txInsertBefore | B. Word Operations | Live updates | Applies | Applies | **PASS** | Live CDP + phase1-3.test.js |
| #txInsertAfter | B. Word Operations | Live updates | Applies | Applies | **PASS** | phase1-3.test.js |
| #txSplit | B. Word Operations | Live updates | Applies | Applies | **PASS** | phase1-3.test.js |
| #txMerge | B. Word Operations | Live updates | Applies | Applies | **PASS** | phase1-3.test.js |
| #txMovePrevRow | C. Regrouping | Live regroup | Matches rows | Matches rows | **PASS** | ux-corrections.test.js |
| #txMoveNextRow | C. Regrouping | Live regroup | Matches rows | Matches rows | **PASS** | ux-corrections.test.js |
| #txMoveBoundary | C. Regrouping | Live regroup | Matches rows | Matches rows | **PASS** | ux-corrections.test.js |
| #txLineBreak | C. Regrouping | Wraps preview | Wraps MOV | Inserts CR break | **PASS** | ux-corrections.test.js |
| #txPageBreak | C. Regrouping | Splits/merges row | Matches cues | Matches cues | **PASS** | ux-corrections.test.js |
| #txEmphWord | G. Word Overrides | Live highlights | Renders cleanly | Maps emphasis color | **PASS** | phase6-kinetic.test.js |
| #txEmojiPick | J. Word Overrides | Displays emoji | Renders emoji | N/A (MOV feature) | **PASS** | phase6-kinetic.test.js |
| #txDelete | B. Word Operations | Live updates | Applies | Applies | **PASS** | phase1-3.test.js |
| #txStartMinus / #txStartInput / #txStartPlus | B. Word Timing | Syncs active range | Applies | Applies | **PASS** | phase1-3.test.js |
| #txEndMinus / #txEndInput / #txEndPlus | B. Word Timing | Syncs active range | Applies | Applies | **PASS** | phase1-3.test.js |
| #txWordFont | F. Per-Word Kinetic | Renders per word | Renders per word | N/A (MOV kinetic) | **PASS** | phase6-kinetic.test.js |
| #txWordSize | F. Per-Word Kinetic | Renders per word | Renders per word | N/A (MOV kinetic) | **PASS** | phase6-kinetic.test.js |
| #txWordColorSlot (Color Picker #9) | E,G. Per-Word Kinetic | Renders per word | Renders per word | N/A (MOV kinetic) | **PASS** | Live DOM + phase61.test.js |
| #txWordIcon | J. Per-Word Kinetic | Renders icon | Renders icon | N/A (MOV kinetic) | **PASS** | phase6-kinetic.test.js |
| #txWordAnim | K. Per-Word Kinetic | Animated preview | Animated MOV | N/A (MOV kinetic) | **PASS** | phase6-kinetic.test.js |
| #txWordReset | G. Per-Word Kinetic | Reverts preview | Reverts MOV | N/A | **PASS** | phase6-kinetic.test.js |
| #styleUndo | N. Styling History | Live revert | Applies | Applies | **PASS** | Live CDP + phase7-qa-regressions.test.js |
| #styleRedo | N. Styling History | Live reapplies | Applies | Applies | **PASS** | phase4.test.js |
| #random | M. Presets | Live repaint | Applies | Applies | **PASS** | Live DOM |
| #saveStyle / #styleName / #dismiss | N. Custom Presets | Adds swatch | Applies | Applies | **PASS** | Live CDP + phase4.test.js |
| #reset | M. Presets | Live repaint | Applies | Applies | **PASS** | Live 29-preset CDP sweep |
| #more | M. Presets | Toggles grid | N/A | N/A | **PASS** | Live CDP |
| #presetCats: All / Classic / Social / Kinetic Typography / My Presets | M. Preset Categories | Filters thumbnails | N/A | N/A | **PASS** | Live CDP + phase6-kinetic.test.js |
| #organizer: Toggle button | N. Preset Organizer | Unchanged | Unchanged | Unchanged | **PASS** | Live CDP + 12 organizer.test.js |
| #organizer: Search & Clear | N. Preset Organizer | Unchanged | Unchanged | Unchanged | **PASS** | Live CDP + organizer.test.js |
| #organizer: Duplicate / Rename / Delete Confirm | N. Preset Organizer | Updates preview | Applies | Applies | **PASS** | Live v6.2 CDP + organizer.test.js |
| Font Selector (.tc-font-display / .tc-font-arrow / Search / Variants) | D. Font Selection | Live font load | Preloads font+weights | Maps PostScript font | **PASS** | Live qa_v62_font_dropdown_open.png + ux-corrections.test.js |
| Font: size | F. Typography | Exact px | Exact px | Scaled PostScript size | **PASS** | Live 29-preset sweep |
| Font: weight | F. Typography | Live weight | Exact weight | Maps bold/PostScript weight | **PASS** | Live CDP + mogrt.js |
| Font: align | F. Typography | Exact alignment | Exact alignment | Centered layer (align L/R MOV only) | **PASS** | phase4.test.js |
| Font: color (Color Picker #1 w/ Opacity) | E. Color Picker | Live RGBA | Exact RGBA | Maps Text Color RGB | **PASS** | Live qa_v62_colorpicker_open.png + phase7-qa-regressions.test.js |
| Font: italic | F. Typography | Live italic | Exact italic | Maps fontFSItalicValue | **PASS** | Live CDP + phase5-mogrt.test.js |
| Font: upper | F. Typography | Uppercase | Uppercase | Maps fontFSAllCapsValue | **PASS** | Live CDP + mogrt.js |
| Font: punctuation | F. Typography | Preserved nums | Preserved nums | Preserved nums | **PASS** | phase61.test.js + qa_29_presets_render_sheet.png |
| Font: letterSpacing | F. Typography | Live tracking | Exact MOV | Fixed tracking (canvas/MOV only) | **PASS** | phase4.test.js |
| Font: wordSpacing | F. Typography | Live gap | Exact MOV | N/A (single AE run) | **PASS** | phase4.test.js |
| Font: lineSpacing | F. Typography | Live leading | Exact MOV | N/A (single AE run) | **PASS** | phase4.test.js |
| Layout: words | F. Layout | Live wrap | Exact wrap | Wrapped lines | **PASS** | ux-corrections.test.js |
| Layout: lines | F. Layout | Live lines | Exact lines | Multi-line TextDocument | **PASS** | Live 29-preset sweep |
| Layout: scale | F,P. Layout | Live scale | Exact scale | Scaled Font Size slider | **PASS** | phase5-mogrt.test.js |
| Layout: x (Position X) | P. Layout | Full bounds | Full bounds | Clamped clean at x=15% & x=88% | **PASS** | Live qa_mogrt_edge_x15.png & qa_mogrt_edge_x88.png + phase7-qa-regressions.test.js |
| Layout: position (Position Y) | P. Layout | Exact Y | Exact Y | Clamped inside vertical bounds | **PASS** | Live 29-preset sweep + qa_mogrt_edge_x15.png |
| Emphasis: useKeywords | G. Emphasis | Live toggle | Exact MOV | Maps emphasisColor | **PASS** | phase61.test.js |
| Emphasis: emphasis (Keywords) | G. Emphasis | Live highlight | Exact MOV | Synced via emphasis flags | **PASS** | phase4.test.js |
| Emphasis: emphasisColor (Color Picker #2) | E,G. Emphasis | Exact contrast | Exact contrast in pill | Maps emphasisColor | **PASS** | qa_29_presets_render_sheet.png + phase7-qa-regressions.test.js |
| Emphasis: emphasisScale | G. Emphasis | Live scale | Exact MOV | N/A (uniform MOGRT run) | **PASS** | phase4.test.js |
| Emphasis: emphasisBold | G. Emphasis | Live bold | Exact MOV | N/A | **PASS** | phase4.test.js |
| Emphasis: emphasisItalic | G. Emphasis | Live italic | Exact MOV | N/A | **PASS** | phase4.test.js |
| Emphasis: useEmphasisBox | G. Emphasis | Live toggle | Exact MOV | N/A | **PASS** | phase4.test.js |
| Emphasis: emphasisBox (Color Picker #3) | E,G. Emphasis | Live pill color | Exact MOV | N/A | **PASS** | Live 9-picker sweep + phase4.test.js |
| Outline: useOutline | H. Outline | Live toggle | Exact MOV | Maps Stroke Width | **PASS** | Live CDP |
| Outline: outline (Width) | H. Outline | Live stroke | Exact MOV | Exact AE Stroke Width | **PASS** | Live White outline MOGRT |
| Outline: stroke (Color Picker #4) | E,H. Outline | Live color | Exact MOV | Exact AE Stroke Color | **PASS** | Live 9-picker sweep |
| Box: useBox | H. Background Box | Live toggle | Exact MOV | Toggles Box Opacity | **PASS** | Live CDP |
| Box: padding (Size X) | H. Background Box | Live padX | Exact MOV | Maps Background Padding X | **PASS** | phase5-mogrt.test.js |
| Box: paddingY (Size Y) | H. Background Box | Live padY | Exact MOV | Maps Background Padding Y | **PASS** | phase4.test.js |
| Box: boxOffset (Y-offset) | H. Background Box | Live offset | Exact MOV | Centered AE box | **PASS** | phase4.test.js |
| Box: radius (Round) | H. Background Box | Live radius | Exact MOV | Maps Background Corner Radius | **PASS** | Live Ali MOGRT + phase5-mogrt.test.js |
| Box: boxOpacity | H. Background Box | Live alpha | Exact alpha | Exact Background Opacity (0 preserved) | **PASS** | phase61.test.js + Live 9-picker sweep |
| Box: box (Color Picker #5 w/ Opacity) | E,H. Background Box | Live RGBA | Exact alpha | Exact Background Color/Opacity | **PASS** | Live 9-picker sweep + phase61.test.js |
| Box: fitLines | H. Background Box | Live fitLines | Exact MOV | Unified AE shape rect | **PASS** | phase4.test.js |
| Shadow: useShadow | I. Shadow | Live toggle | Exact MOV | Maps Shadow Opacity | **PASS** | Live CDP |
| Shadow: shadow (Opacity) | I. Shadow | Live shadow | Exact MOV | Exact Shadow Opacity | **PASS** | phase4.test.js |
| Shadow: offset (Distance) | I. Shadow | Live distance | Exact MOV | Fixed AE distance | **PASS** | phase4.test.js |
| Shadow: blur | I. Shadow | Live blur | Exact MOV | Fixed AE softness | **PASS** | phase4.test.js |
| Shadow: shadowColor (Color Picker #6) | E,I. Shadow | Live color | Exact MOV | Black AE Drop Shadow | **PASS** | Live 9-picker sweep + phase4.test.js |
| Shadow: direction | I. Shadow | Live angle | Exact MOV | Fixed AE angle | **PASS** | phase4.test.js |
| Emojis: emojis | J. Emojis | Live emoji | Alpha MOV verified | N/A (MOV feature) | **PASS** | phase4.test.js |
| Emojis: emojiSize | J. Emojis | Live size | Exact MOV | N/A | **PASS** | phase4.test.js |
| Emojis: emojiPosition | J. Emojis | Live position | Exact MOV | N/A | **PASS** | phase4.test.js |
| Emojis: emojiAnim | J. Emojis | Animated preview | Exact MOV | N/A | **PASS** | phase4.test.js |
| Emojis: emojiOffset | J. Emojis | Live offset | Exact MOV | N/A | **PASS** | phase4.test.js |
| Effects: wiggle | K. Effects | Live wiggle | Exact MOV | Warns MOGRT smooths wiggle | **PASS** | phase4.test.js + mogrt.js |
| Effects: wiggleAmp | K. Effects | Live amplitude | Exact MOV | N/A | **PASS** | phase4.test.js |
| Effects: wiggleFreq | K. Effects | Live speed | Exact MOV | N/A | **PASS** | phase4.test.js |
| Effects: tilt | K. Effects | Live tilt | Exact MOV | N/A | **PASS** | phase4.test.js |
| Effects: censor | K. Effects | Masked text | Masked MOV | Masked MOGRT | **PASS** | phase4.test.js |
| Animation: mode (11 styles) | K. Animation | Live animation | Exact MOV | Modes 0..8 mapped (blur MOV only) | **PASS** | qa_29_presets_render_sheet.png + qa_all_24_mogrts_render_sheet.png |
| Animation: accent (Color Picker #7 w/ Opacity) | E,K. Animation | Live color | Exact MOV | Exact AE Active Word Color | **PASS** | Live 9-picker sweep + phase61.test.js |
| Animation: animDuration | L. Animation Timing | Live speed | Exact keyframes | Maps Animation Speed slider | **PASS** | phase4.test.js + Live 29-preset sweep |
| Animation: animEasing | L. Animation Timing | Live easing | Exact MOV | Fixed AE curve (MOV for spring/linear) | **PASS** | phase4.test.js |
| Animation: animPop & popAmp | K. Compound Effects | Live pop | Exact MOV | Mode 2 in MOGRT | **PASS** | phase4.test.js |
| Animation: animBounce & bounceAmp | K. Compound Effects | Live bounce | Exact MOV | Mode 4 in MOGRT | **PASS** | phase4.test.js |
| Animation: animGrow & growAmp | K. Compound Effects | Live grow | Exact MOV | Mode 7 in MOGRT | **PASS** | phase4.test.js |
| Animation: animReveal | K. Compound Effects | Live reveal | Exact MOV | Mode 3 in MOGRT | **PASS** | phase4.test.js |
| Animation: animFade | K. Compound Effects | Live fade | Exact MOV | Mode 6 in MOGRT | **PASS** | phase4.test.js |
| Animation: animBlur | K. Compound Effects | Live blur | Exact MOV | Refuses MOGRT explicitly (MOV only) | **PASS** | phase4.test.js |
| Animation: animBold | K. Compound Effects | Live bold | Exact MOV | Mode 7 highlight scale | **PASS** | phase4.test.js |
| Animation: animHighlight | K. Compound Effects | Live accent | Exact MOV | Active color mapped | **PASS** | phase4.test.js |
| Animation: animFollowBox & slideBox | K. Compound Effects | Live pill | Exact MOV | Partial MOV-only sliding pill (MOGRT scales/highlights word) | **PASS** | phase4.test.js |
| Animation: opacity / beforeOutline / fade (Reveal sub-controls) | K. Reveal Options | Live reveal | Exact MOV | Mode 3 in MOGRT | **PASS** | phase4.test.js |
| Animation: enterEffect & enterDuration | K. Enter/Exit | Live entrance | Exact MOV | Handled by AE expression | **PASS** | phase4.test.js |
| Animation: exitEffect & exitDuration | K. Enter/Exit | Live exit | Exact MOV | Handled by AE expression | **PASS** | phase4.test.js |
| Timing: extendWord | R. Timing | Live holds | Exact duration | Exact timings JSON | **PASS** | phase4.test.js |
| Timing: extendCaption | R. Timing | Live page hold | Exact MOV | Exact clip end time | **PASS** | phase4.test.js |
| Timing: alignCuts | R. Timing | Synced cuts | Exact MOV | Exact MOGRT | **PASS** | phase4.test.js Fix 1 |
| Kinetic: kinetic toggle | F. Kinetic Layout | Live toggle | Exact MOV | Uses TakeCutKinetic.mogrt when supported | **PASS** | phase6-kinetic.test.js |
| Kinetic: secondaryFont | F. Kinetic Layout | Mixed fonts | Exact MOV | 2-layer MOGRT font | **PASS** | phase6-kinetic.test.js |
| Kinetic: secondaryColor (Color Picker #8 w/ Opacity) | E,F. Kinetic Layout | Live RGBA | Exact MOV | Mapped to Top/Bottom Color | **PASS** | Live 9-picker sweep + phase61.test.js |
| Kinetic: heroScale | F. Kinetic Tuning | Auto-fit hero | Exact MOV | Hero size mapped in K-MOGRT | **PASS** | phase6-kinetic.test.js |
| Kinetic: glow | I. Kinetic Tuning | Readable glow | Exact MOV | Mapped in K-MOGRT | **PASS** | phase61.test.js + qa_29_presets_render_sheet.png |
| Kinetic: motionBlur | K. Kinetic Tuning | Live blur | Exact MOV | N/A (MOV kinetic engine) | **PASS** | phase6-kinetic.test.js |
| Kinetic: animIntensity | K. Kinetic Tuning | Live spring | Exact MOV | Mapped in K-MOGRT | **PASS** | phase6-kinetic.test.js |
| Kinetic: kineticLayout | F. Kinetic Layout | Exact layout | Exact MOV | Stacked 3-tier K-MOGRT | **PASS** | phase6-kinetic.test.js |
| Kinetic: iconMode / iconSize / iconOpacity / iconOffset | J. Kinetic Icons | Clean icons | Exact MOV | Icons require Rendered MOV | **PASS** | phase61.test.js + qa_29_presets_render_sheet.png |
| Kinetic: autoNumbers | G. Kinetic Extras | Hero nums | Hero nums | Promotes to Hero layer | **PASS** | phase6-kinetic.test.js + qa_29_presets_render_sheet.png |
| Kinetic: sfx & sfxType | K. Kinetic Extras | N/A | WAV written + noted | N/A | **PASS** | Live QA Landscape + phase7-qa-regressions.test.js |
| Preset #1: Hormozi | M. Presets (Classic/Social) | Live repaint verified | qtrle ARGB MOV PASS (codec_name=qtrle,width=540,height=960,pix_fmt=argb, 135235 B) | Live Premiere V2 placed + exportFramePNG PASS (Full native TakeCutCaption.mogrt parity) | **PASS** | qa_29_presets_render_sheet.png #1 + qa_all_24_mogrts_render_sheet.png + Live CDP |
| Preset #2: Hormozi double | M. Presets (Classic/Social) | Live repaint verified | qtrle ARGB MOV PASS (codec_name=qtrle,width=540,height=960,pix_fmt=argb, 135235 B) | Live Premiere V2 placed + exportFramePNG PASS (Full native TakeCutCaption.mogrt parity) | **PASS** | qa_29_presets_render_sheet.png #2 + qa_all_24_mogrts_render_sheet.png + Live CDP |
| Preset #3: Ali | M. Presets (Classic/Social) | Live repaint verified | qtrle ARGB MOV PASS (codec_name=qtrle,width=540,height=960,pix_fmt=argb, 74191 B) | Live Premiere V2 placed + exportFramePNG PASS (Full native TakeCutCaption.mogrt parity) | **PASS** | qa_29_presets_render_sheet.png #3 + qa_all_24_mogrts_render_sheet.png + Live CDP |
| Preset #4: Smosh | M. Presets (Classic/Social) | Live repaint verified | qtrle ARGB MOV PASS (codec_name=qtrle,width=540,height=960,pix_fmt=argb, 153319 B) | Live Premiere V2 placed + exportFramePNG Partial (TakeCutCaption.mogrt active highlight/outline; per-word sliding pill/cutout alpha needs MOV) | **PASS** | qa_29_presets_render_sheet.png #4 + qa_all_24_mogrts_render_sheet.png + Live CDP |
| Preset #5: Mr Beast | M. Presets (Classic/Social) | Live repaint verified | qtrle ARGB MOV PASS (codec_name=qtrle,width=540,height=960,pix_fmt=argb, 94290 B) | Live Premiere V2 placed + exportFramePNG PASS (Full native TakeCutCaption.mogrt parity) | **PASS** | qa_29_presets_render_sheet.png #5 + qa_all_24_mogrts_render_sheet.png + Live CDP |
| Preset #6: Pop up | M. Presets (Classic/Social) | Live repaint verified | qtrle ARGB MOV PASS (codec_name=qtrle,width=540,height=960,pix_fmt=argb, 168299 B) | Live Premiere V2 placed + exportFramePNG PASS (Full native TakeCutCaption.mogrt parity) | **PASS** | qa_29_presets_render_sheet.png #6 + qa_all_24_mogrts_render_sheet.png + Live CDP |
| Preset #7: FireCut | M. Presets (Classic/Social) | Live repaint verified | qtrle ARGB MOV PASS (codec_name=qtrle,width=540,height=960,pix_fmt=argb, 91564 B) | Live Premiere V2 placed + exportFramePNG PASS (Full native TakeCutCaption.mogrt parity) | **PASS** | qa_29_presets_render_sheet.png #7 + qa_all_24_mogrts_render_sheet.png + Live CDP |
| Preset #8: Reveal on black | M. Presets (Classic/Social) | Live repaint verified | qtrle ARGB MOV PASS (codec_name=qtrle,width=540,height=960,pix_fmt=argb, 79326 B) | Live Premiere V2 placed + exportFramePNG PASS (Full native TakeCutCaption.mogrt parity) | **PASS** | qa_29_presets_render_sheet.png #8 + qa_all_24_mogrts_render_sheet.png + Live CDP |
| Preset #9: Small | M. Presets (Classic/Social) | Live repaint verified | qtrle ARGB MOV PASS (codec_name=qtrle,width=540,height=960,pix_fmt=argb, 73551 B) | Live Premiere V2 placed + exportFramePNG PASS (Full native TakeCutCaption.mogrt parity) | **PASS** | qa_29_presets_render_sheet.png #9 + qa_all_24_mogrts_render_sheet.png + Live CDP |
| Preset #10: One word | M. Presets (Classic/Social) | Live repaint verified | qtrle ARGB MOV PASS (codec_name=qtrle,width=540,height=960,pix_fmt=argb, 108403 B) | Live Premiere V2 placed + exportFramePNG PASS (Full native TakeCutCaption.mogrt parity) | **PASS** | qa_29_presets_render_sheet.png #10 + qa_all_24_mogrts_render_sheet.png + Live CDP |
| Preset #11: Box follow | M. Presets (Classic/Social) | Live repaint verified | qtrle ARGB MOV PASS (codec_name=qtrle,width=540,height=960,pix_fmt=argb, 183618 B) | Live Premiere V2 placed + exportFramePNG Partial (TakeCutCaption.mogrt active highlight/outline; per-word sliding pill/cutout alpha needs MOV) | **PASS** | qa_29_presets_render_sheet.png #11 + qa_all_24_mogrts_render_sheet.png + Live CDP |
| Preset #12: Box pop | M. Presets (Classic/Social) | Live repaint verified | qtrle ARGB MOV PASS (codec_name=qtrle,width=540,height=960,pix_fmt=argb, 206059 B) | Live Premiere V2 placed + exportFramePNG PASS (Full native TakeCutCaption.mogrt parity) | **PASS** | qa_29_presets_render_sheet.png #12 + qa_all_24_mogrts_render_sheet.png + Live CDP |
| Preset #13: Iman Gadzhi | M. Presets (Classic/Social) | Live repaint verified | qtrle ARGB MOV PASS (codec_name=qtrle,width=540,height=960,pix_fmt=argb, 76450 B) | Live Premiere V2 placed + exportFramePNG PASS (Full native TakeCutCaption.mogrt parity) | **PASS** | qa_29_presets_render_sheet.png #13 + qa_all_24_mogrts_render_sheet.png + Live CDP |
| Preset #14: White outline | M. Presets (Classic/Social) | Live repaint verified | qtrle ARGB MOV PASS (codec_name=qtrle,width=540,height=960,pix_fmt=argb, 176846 B) | Live Premiere V2 placed + exportFramePNG PASS (Full native TakeCutCaption.mogrt parity) | **PASS** | qa_29_presets_render_sheet.png #14 + qa_all_24_mogrts_render_sheet.png + Live CDP |
| Preset #15: Fitted box | M. Presets (Classic/Social) | Live repaint verified | qtrle ARGB MOV PASS (codec_name=qtrle,width=540,height=960,pix_fmt=argb, 74183 B) | Live Premiere V2 placed + exportFramePNG PASS (Full native TakeCutCaption.mogrt parity) | **PASS** | qa_29_presets_render_sheet.png #15 + qa_all_24_mogrts_render_sheet.png + Live CDP |
| Preset #16: Pink box | M. Presets (Classic/Social) | Live repaint verified | qtrle ARGB MOV PASS (codec_name=qtrle,width=540,height=960,pix_fmt=argb, 111684 B) | Live Premiere V2 placed + exportFramePNG PASS (Full native TakeCutCaption.mogrt parity) | **PASS** | qa_29_presets_render_sheet.png #16 + qa_all_24_mogrts_render_sheet.png + Live CDP |
| Preset #17: Golden cue | M. Presets (Classic/Social) | Live repaint verified | qtrle ARGB MOV PASS (codec_name=qtrle,width=540,height=960,pix_fmt=argb, 81380 B) | Live Premiere V2 placed + exportFramePNG PASS (Full native TakeCutCaption.mogrt parity) | **PASS** | qa_29_presets_render_sheet.png #17 + qa_all_24_mogrts_render_sheet.png + Live CDP |
| Preset #18: Beast blur | M. Presets (Classic/Social) | Live repaint verified | qtrle ARGB MOV PASS (codec_name=qtrle,width=540,height=960,pix_fmt=argb, 180185 B) | Refused cleanly without silent MOV fallback | **PASS** | qa_29_presets_render_sheet.png #18 + Live CDP |
| Preset #19: Outline Reveal | M. Presets (Classic/Social) | Live repaint verified | qtrle ARGB MOV PASS (codec_name=qtrle,width=540,height=960,pix_fmt=argb, 77173 B) | Live Premiere V2 placed + exportFramePNG Partial (TakeCutCaption.mogrt active highlight/outline; per-word sliding pill/cutout alpha needs MOV) | **PASS** | qa_29_presets_render_sheet.png #19 + qa_all_24_mogrts_render_sheet.png + Live CDP |
| Preset #20: Fader | M. Presets (Classic/Social) | Live repaint verified | qtrle ARGB MOV PASS (codec_name=qtrle,width=540,height=960,pix_fmt=argb, 171780 B) | Live Premiere V2 placed + exportFramePNG PASS (Full native TakeCutCaption.mogrt parity) | **PASS** | qa_29_presets_render_sheet.png #20 + qa_all_24_mogrts_render_sheet.png + Live CDP |
| Preset #21: Cinematic | M. Presets (Kinetic) | Live repaint verified | qtrle ARGB MOV PASS (codec_name=qtrle,width=540,height=960,pix_fmt=argb, 383993 B) | Live Premiere V3 placed + exportFramePNG PASS (TakeCutKinetic.mogrt editable 3-tier stacked layout; full color gradient/icons need MOV) | **PASS** | qa_29_presets_render_sheet.png #21 + qa_all_24_mogrts_render_sheet.png + Live CDP |
| Preset #22: Impact | M. Presets (Kinetic) | Live repaint verified | qtrle ARGB MOV PASS (codec_name=qtrle,width=540,height=960,pix_fmt=argb, 470531 B) | Refused cleanly without silent MOV fallback | **PASS** | qa_29_presets_render_sheet.png #22 + Live CDP |
| Preset #23: Gold | M. Presets (Kinetic) | Live repaint verified | qtrle ARGB MOV PASS (codec_name=qtrle,width=540,height=960,pix_fmt=argb, 382671 B) | Live Premiere V3 placed + exportFramePNG PASS (TakeCutKinetic.mogrt editable 3-tier stacked layout; full color gradient/icons need MOV) | **PASS** | qa_29_presets_render_sheet.png #23 + qa_all_24_mogrts_render_sheet.png + Live CDP |
| Preset #24: Silver | M. Presets (Kinetic) | Live repaint verified | qtrle ARGB MOV PASS (codec_name=qtrle,width=540,height=960,pix_fmt=argb, 331443 B) | Live Premiere V3 placed + exportFramePNG PASS (TakeCutKinetic.mogrt editable 3-tier stacked layout; full color gradient/icons need MOV) | **PASS** | qa_29_presets_render_sheet.png #24 + qa_all_24_mogrts_render_sheet.png + Live CDP |
| Preset #25: Mix | M. Presets (Kinetic) | Live repaint verified | qtrle ARGB MOV PASS (codec_name=qtrle,width=540,height=960,pix_fmt=argb, 403340 B) | Live Premiere V3 placed + exportFramePNG PASS (TakeCutKinetic.mogrt editable 3-tier stacked layout; full color gradient/icons need MOV) | **PASS** | qa_29_presets_render_sheet.png #25 + qa_all_24_mogrts_render_sheet.png + Live CDP |
| Preset #26: Luxe | M. Presets (Kinetic) | Live repaint verified | qtrle ARGB MOV PASS (codec_name=qtrle,width=540,height=960,pix_fmt=argb, 285922 B) | Live Premiere V3 placed + exportFramePNG PASS (TakeCutKinetic.mogrt editable 3-tier stacked layout; full color gradient/icons need MOV) | **PASS** | qa_29_presets_render_sheet.png #26 + qa_all_24_mogrts_render_sheet.png + Live CDP |
| Preset #27: Luxe Picto | M. Presets (Kinetic) | Live repaint verified | qtrle ARGB MOV PASS (codec_name=qtrle,width=540,height=960,pix_fmt=argb, 481852 B) | Refused cleanly without silent MOV fallback | **PASS** | qa_29_presets_render_sheet.png #27 + Live CDP |
| Preset #28: Tactic Ultra | M. Presets (Kinetic) | Live repaint verified | qtrle ARGB MOV PASS (codec_name=qtrle,width=540,height=960,pix_fmt=argb, 272561 B) | Refused cleanly without silent MOV fallback | **PASS** | qa_29_presets_render_sheet.png #28 + Live CDP |
| Preset #29: Bouncy | M. Presets (Kinetic) | Live repaint verified | qtrle ARGB MOV PASS (codec_name=qtrle,width=540,height=960,pix_fmt=argb, 426613 B) | Refused cleanly without silent MOV fallback | **PASS** | qa_29_presets_render_sheet.png #29 + Live CDP |
| #reloadWords | S. Timeline Editor | Updates editPreview | Loads JSON/SRT | Loads MOGRT | **PASS** | Live CDP qa_test_editor_live.js |
| #editPreview | S. Timeline Editor | Live canvas paint | Unchanged | Unchanged | **PASS** | Live QA Landscape + phase7-qa-regressions.test.js |
| #findWord | S. Timeline Editor | Updates highlight | Unchanged | Unchanged | **PASS** | Live CDP qa_test_editor_live.js |
| #edReplaceInput | S. Timeline Editor | Unchanged | Unchanged | Unchanged | **PASS** | Live CDP qa_test_editor_live.js |
| #edReplaceAll | S. Timeline Editor | Updates editPreview | Rerenders clip | Updates text | **PASS** | Live CDP qa_test_editor_live.js |
| #edUndo | S. Timeline Editor | Updates editPreview | Preserved | Preserved | **PASS** | Live CDP qa_test_editor_live.js |
| #edRedo | S. Timeline Editor | Updates editPreview | Preserved | Preserved | **PASS** | Live CDP qa_test_editor_live.js |
| #edInsertBefore | S. Timeline Editor | Updates editPreview | Re-encodes cleanly | Updates timings | **PASS** | Live CDP qa_test_editor_live.js |
| #edInsertAfter | S. Timeline Editor | Updates editPreview | Re-encodes cleanly | Updates timings | **PASS** | Live CDP qa_test_editor_live.js |
| #edSplit | S. Timeline Editor | Updates editPreview | Applies cleanly | Updates timings | **PASS** | Live CDP qa_test_editor_live.js |
| #edMerge | S. Timeline Editor | Updates editPreview | Applies cleanly | Updates timings | **PASS** | Live CDP qa_test_editor_live.js |
| #edLineBreak | S. Timeline Editor | Wraps preview | Wraps MOV | Inserts CR break | **PASS** | Live CDP qa_test_editor_live.js |
| #edPageBreak | S. Timeline Editor | Splits/merges row | Respects row split | Preserved | **PASS** | Live LIVE_PAGEBREAK_EXACT + phase7-qa-regressions.test.js |
| #edDelete | S. Timeline Editor | Updates editPreview | Applies | Applies | **PASS** | Live CDP qa_test_editor_live.js |
| #edStartInput | S. Timeline Editor | Updates active word | Exact frame timing | Exact word JSON | **PASS** | Live CDP qa_test_editor_live.js |
| #edEndInput | S. Timeline Editor | Updates active word | Exact frame timing | Exact word JSON | **PASS** | Live CDP qa_test_editor_live.js |
| #discard | S. Timeline Editor | Reverts preview | Unchanged | Unchanged | **PASS** | Live CDP qa_test_editor_live.js |
| #applyWords | S. Timeline Editor | Synced | Relinked cleanly | Updates MGT directly | **PASS** | Live CDP qa_test_editor_live.js |
| #undoWords | S. Timeline Editor | Synced | Restored prior MOV | Restored MGT | **PASS** | Live CDP qa_test_editor_live.js |
| #choose | W2. Rough Cut | N/A | N/A | N/A | **PASS** | qa_roughcut_src.mp4 + panel/edit.test.js |
| #transcribe | W2. Rough Cut | N/A | N/A | N/A | **PASS** | Live CDP Rough Cut form test |
| #srt | W2. Rough Cut | N/A | N/A | N/A | **PASS** | panel.test.js |
| #clear | W2. Rough Cut | N/A | N/A | N/A | **PASS** | panel.test.js |
| #silence | W2. Rough Cut | Matches keep ranges | N/A | N/A | **PASS** | Live CDP + qa_roughcut_src.mp4 |
| #threshold | W2. Rough Cut | Updates preview | N/A | N/A | **PASS** | Live CDP Rough Cut form test |
| #minimum | W2. Rough Cut | Updates preview | N/A | N/A | **PASS** | Live CDP Rough Cut form test |
| #padding | W2. Rough Cut | Updates preview | N/A | N/A | **PASS** | Live CDP Rough Cut form test |
| #zoom | W2. Rough Cut | N/A | N/A | N/A | **PASS** | Live CDP + timeline.test.js |
| #fillers | W2. Rough Cut | N/A | N/A | N/A | **PASS** | Live DOM + edit.test.js |
| #retakes | W2. Rough Cut | N/A | N/A | N/A | **PASS** | Live DOM + edit.test.js |
| #chapters | W2. Rough Cut | N/A | N/A | N/A | **PASS** | Live DOM + timeline.test.js |
| #analyze | W2. Rough Cut | N/A | N/A | N/A | **PASS** | qa_roughcut_src.mp4 + edit.test.js |
| #ranges | W2. Rough Cut | Updates summary | N/A | N/A | **PASS** | panel.test.js |
| #create | W2. Rough Cut | N/A | N/A | N/A | **PASS** | import_fcp_xml verified in TakeCut-QA-Scratch.prproj |
