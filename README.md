# TakeCut for Adobe Premiere Pro

TakeCut is a CEP panel for editing captions and rough cuts on Apple silicon Macs. It transcribes dialogue locally with Whisper. You can edit the transcript, style captions, and place them on the active sequence as editable motion graphics, a transparent movie, or a subtitle track. You can also export an SRT.

[Preview the presets](https://github.com/vivek-vemula/takecut/blob/main/docs/qa/qa_29_presets_render_sheet.png) · [See the editable graphics](https://github.com/vivek-vemula/takecut/blob/main/docs/qa/qa_all_24_mogrts_render_sheet.png) · [Read the 6.2.1 QA report](https://github.com/vivek-vemula/takecut/blob/main/docs/qa/TakeCut-QA-Report.md)

## Phase 10 • 6.5.0 Smart Cuts review build

In the setup screen, expand **Smart Cuts · edit video with text**. Select a separate local video or a supported saved Premiere sequence. Optionally load a source-timed SRT or transcribe locally. Adjust the quiet threshold, minimum pause, breathing room and handles, then analyze. No cut is approved by default.

Audition suggestions, compare repeated takes, or select transcript rows to propose a deletion, restore cuts, protect a range or move it before another original time. Undo and redo change the review, not your Premiere sequence. Save a review only to reopen against the same analysis. Optional picture-only fades do not change the audio timing.

Create a new sequence or save XML without importing. The export folder contains the sequence XML, the frame map and, when captions are available, a remapped SRT to place at the resulting sequence start. Use a scratch project. Complex or unverifiable timelines are blocked rather than flattened or changed. Native Premiere import and playback are not certified by the Linux tests. See [Phase 10 evidence and live checks](docs/qa/phase-10.md).

## Phase 9 • 6.4.0 review build

In the Styled workspace, open **Match a reference caption style**. Choose your own local MOV or MP4, select a range up to 12 seconds and narrow the region around captions. Compare sampled frames against a draft rendered on different dialogue. Add exact sample text only if you want a local shape-based font comparison; no OCR is bundled. Refine or reset the draft, apply it for preview, or save it to My Presets to rename, duplicate and reuse.

This is a starting point, not an exact match or a recreation of the reference's animation. Weak estimates stay unresolved. Saved presets contain editable style values, not images, video, font files, sample words or original timings. No uploads or paid services. See [Phase 9 evidence and open checks](docs/qa/phase-9.md).

## Phase 8 • 6.3.0 review build

Use a duplicate sequence for review. The existing native MOGRTs and default Whisper route remain unchanged. The automated checks use local media and simulated Adobe calls, not a certification of the installed panel.

- **Caption script:** Keep native text or review Roman spellings for Telugu, Hindi and Tamil. Choose explicit Roman SRT or Rendered MOV; the MOV keeps the original and display sidecars. Existing Whisper translation is separate from importing and approving a timed English cue list.
- **Corrections and emphasis:** Review local suggestions, apply only selected items, or undo a batch. Use a Kinetic Rendered MOV for per-word effects. Unsupported native output stops rather than discarding an approved style.
- **Speakers:** On a fresh saved-sequence transcription of up to 10 minutes, use **Detect possible turns from local audio** or import a trusted local candidate list. Confirm, split, or merge turns and edit speaker styles. The detector uses pitch and pauses. It may split one voice or confuse speakers; it cannot distinguish overlap. Choose a Kinetic preset and Rendered MOV, preview the styles and opt in to render. Save the project explicitly to retain the reviewed labels.
- **Positions:** Optional static Classic review needs a separately prepared trusted local YuNet runtime and an exact clean video export. Choose a range of up to 30 seconds, check suggested positions and opt in to separate, original-script MOV clips. No runtime, face images or identities are saved.
- **Client kit and sounds:** Import/export visual settings and declared local assets, display a safe-zone guide and approve individual cues for a separate WAV. No font or logo files are fetched, and dialogue is not overwritten.

## Install on macOS

The reference setup is **Premiere Pro 2027 with CEP 12** in its standard location under `/Applications`. The bundled Whisper executable requires Apple silicon. TakeCut uses Homebrew's `ffmpeg` and `ffprobe` in `/opt/homebrew/bin`.

1. Save your project and quit Premiere. Install FFmpeg with `brew install ffmpeg`.
2. If you have the packaged **TakeCut-macOS-arm64.zip**, unzip it, open Terminal in the extracted `local.vivek.takecut` folder and run `bash install.sh`. For a source checkout, use these commands instead with a GitHub account that can read this repository.

   ```sh
   brew install git-lfs
   git lfs install
   git clone https://github.com/vivek-vemula/takecut.git
   cd takecut
   git lfs pull
   bash install.sh
   ```

3. This is an unsigned development panel. If your Mac does not already allow unsigned CEP 12 extensions, review [Adobe's CEP guide](https://github.com/Adobe-CEP/CEP-Resources/blob/master/CEP_12.x/Documentation/CEP%2012%20HTML%20Extension%20Cookbook.md) before enabling that setting. It applies to **all CEP 12 extensions** for your account. The installer leaves this preference unchanged. To enable it for local development, run `defaults write com.adobe.CSXS.12 PlayerDebugMode 1`.
4. Start Premiere, open a project, then choose **Window → Extensions → TakeCut**.

The installer checks the full Whisper model and both motion graphics templates. If the model check fails, use the Git LFS checkout above. A source ZIP containing an LFS pointer cannot transcribe audio.

**Update or uninstall** by quitting Premiere and moving `~/Library/Application Support/Adobe/CEP/extensions/local.vivek.takecut` outside the extensions directory. For an update, run the new installer and keep the old folder as a backup. The installer refuses to overwrite an existing panel.

## Caption a sequence

1. Open a sequence with audible dialogue. Choose **Full sequence** or set In and Out points and select **In/Out points**.
2. Pick the audio language, optionally add names or spellings to the guidance prompt, then click **Transcribe**.
3. Correct the transcript and choose an output.
   - **Styled → Editable MOGRT** places graphics you can edit in Premiere Properties. The panel flags presets with limited support.
   - **Styled → Rendered MOV** preserves the full animation for all 29 presets. Keep the rendered media with your project.
   - **Text-only** creates subtitles. Select **Export SRT only** for a standalone file.
4. Generate the captions and review timing on the timeline. Save a `.takecut.json` project to resume editing later.

For video editing rather than caption correction, use Smart Cuts separately. Caption edits in the Styled workspace do not cut picture or sound.

Whisper remains the default. An [experimental local Telugu option](https://github.com/vivek-vemula/takecut/blob/takecut/phase-7.2-stabilization/docs/qa/phase-7.2-indic-setup.md) can be tested with an explicitly approved, separately prepared local runtime. It is not bundled, and mixed-language accuracy and Premiere timing are not yet verified.

## Develop and package

The repo root is the CEP source. `CSXS/manifest.xml` loads `index.html`, which starts `panel.js`. The panel uses the Node runtime provided by CEP. Both After Effects templates are prebuilt in `assets/`. The authoring scripts in `scripts/` resolve that directory relative to the checkout.

- Run `node --test tests/*.test.js` with Node.js 22+ and Python 3 for caption, timeline XML and simulated Premiere host tests.
- Run `bash install.sh --package` with the LFS model present to create `dist/TakeCut-macOS-arm64.zip`. The archive includes the installer, the runtime, licenses and the full speech model. It excludes debugging settings, tests, authoring scripts, reports and demos.
- Find the original working notes, separate tooling and preliminary guide in the [initial import](https://github.com/vivek-vemula/takecut/tree/e9e2f394692130b5ffa5424adc65b984a9985fb2/outputs).
