# Premiere Pro plugin guide

Open a Premiere project and choose **Window > Extensions**. Restart Premiere after saving your work if it was already open when TakeCut was installed.

| Panel | What it runs |
| --- | --- |
| FireCut | Your original 1.1.74 installation. |
| FireCut 1.2.41 (Local) | A separate registration of the vendor files from your Mac package. The word “Local” identifies this copy. It still uses FireCut licensing and network services. |
| TakeCut | An independent editor for active-sequence captions and single-file rough cuts. It does not need a FireCut account. |

## Animate words on your timeline

1. Select the sequence with your dialogue. Open **Window > Extensions > TakeCut** and choose **Animated**. Close and reopen the panel if the two tabs are missing.
2. Pick a preset or click the next arrow. The example loops with the selected animation. Use the controls for words per line, size, vertical position, text color and accent. Reset restores the selected preset.
3. Click **Animate active sequence**. Keep that sequence open. TakeCut exports its full audio mix, uses local Whisper word alignment and renders a transparent QuickTime movie. It places the movie above the occupied video tracks. If Premiere cannot add a track, drag the imported movie to the start of a new track.
4. Hide older captions to avoid doubling the text. Keep the movie beside the project in **TakeCut Captions**. Each run creates new files and a separate layer. Changing the preview does not update a previously rendered movie. The accompanying word-timed SRT is a plain text backup. Editing it does not change the movie.

[Watch all 20 preset examples](TakeCut-Presets.mp4). The comparison centers and enlarges the text for legibility. The panel preview uses each preset's actual placement.

These styles use FireCut 1.2.41 preset values with TakeCut's own grouping and motion curves. Exact frame matching against licensed FireCut output is unverified. Komika, TTfors, The Bold Font and Futura Std are loaded from the local 1.2.41 panel when available. Missing fonts fall back to installed alternatives. Speech recognition and timing are approximate, especially for overlapping voices and languages without spaces.

**Model the Domain** kept word times in seconds and converted them to frames at the sequence rate. **Prove It Works** caught a Premiere scripting error that the simulated tests missed. After the fix, Premiere Pro 2027 placed 22 words on V2 above an 11-second clip using the Hormozi preset. All 20 styles were tested for changing pixels and transparent backgrounds in portrait and landscape. The full test run passed 55 checks.

## Create editable subtitles

1. Open the sequence you want to subtitle. Check that the dialogue is audible. Mute any music you want excluded from transcription.
2. Choose **Window > Extensions > TakeCut** and select **Subtitles**. Click **Caption active sequence** once. Keep the same sequence active while it runs.
3. Review the new editable Subtitle track in Premiere. The panel transcribes the full audio mix locally with Whisper. It saves a timestamped SRT in **TakeCut Captions** next to your saved project. Each run adds a new track. Review the timing and wording before exporting.

The **Prove It Works** check used the installed button in Premiere Pro 2027. On the 11-second speech test, three caption clips appeared on C1 and the Program Monitor displayed the text. This workflow uses Premiere's standard subtitle style.

## Make a rough cut with TakeCut

Expand **Rough cut a separate video** for this optional workflow.

1. Choose a local video with a constant frame rate, one video stream and one synchronized mono or stereo audio stream. Use a progressive, square-pixel export for predictable results. If your source is a multitrack timeline, export a reference video first. The new edit will link to that export.
2. Select **Generate captions on this Mac** or load an SRT timed to the original recording. An imported SRT takes precedence. Local transcription uses Whisper and processes ten-minute chunks. Check names, numbers and phrases across chunk boundaries.
3. Adjust the silence threshold, minimum pause and padding. Start with the defaults. A higher threshold treats more sounds as quiet. Padding protects speech near cuts. Enable zooms or transcript options if useful.
4. Click **Analyze video**. Review the checked ranges. Detected silences start checked. Standalone English fillers and adjacent repeated phrases start unchecked. The chapter option uses excerpts near one-minute intervals.
5. Click **Save and import a new sequence** and choose an output folder. TakeCut creates a uniquely named folder for the XML and any SRT. Keep those files and the source video. If the automatic import does not complete, use **File > Import** for the XML and then for the SRT.
6. Open the new sequence in the Project panel. Drag the SRT to the beginning of the sequence. Check cuts and caption timing before export.

TakeCut does not replicate FireCut’s cloud services, stock footage, multicamera switching, animated caption templates, or every automatic editing decision. It uses FFmpeg silence detection and simple transcript rules. It does not modify an existing sequence.

## Installation details

Both new entries are unsigned CEP panels. This Mac already had CEP developer mode enabled. No system-wide developer setting changed. To remove either new panel, quit Premiere and move its folder out of `~/Library/Application Support/Adobe/CEP/extensions/`. The two folders are `local.vivek.firecut1241` and `local.vivek.takecut`. Leave `com.firecut.base` in place. The FireCut copies can share vendor preferences, so use one at a time.

The [build script](build_firecut.py) checks your exact package hash, extracts the package without invoking its removal script, changes the CEP ID and menu text, and omits the obsolete extension signature. It refuses to overwrite existing folders. Run it in an empty working directory to rebuild a folder without installing it.

```sh
python3 /path/to/build_firecut.py "$HOME/Documents/FireCut_v1.2.41.pkg"
```

[TakeCut](TakeCut/) contains the editable source and local speech runtime. This build targets Apple silicon and expects FFmpeg and FFprobe under `/opt/homebrew/bin`. The speech folder contains [whisper.cpp v1.9.6](https://github.com/ggml-org/whisper.cpp/tree/v1.9.6), the [multilingual small Q5_1 model](https://huggingface.co/ggerganov/whisper.cpp/blob/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-small-q5_1.bin), and their licenses.

## What the inspection established

The uploaded package matched the [official download](https://firecut.ai/downloads/premiere-pro/). Apple’s package tool verified the original installer certificate and trusted timestamp. The new local panel has its own manifest. All 1,565 other copied files and symbolic links matched the source. All 182 local script and stylesheet references checked in the HTML resolved.

REA 7.0.0 is installed in this workspace. From this guide’s folder, run `./REA/node_modules/.bin/rea --version`. The [Git repository](https://github.com/morluto/rea) was also built at commit `6b57f9db6fe5759f647cffbe530482c48df1c6f8` with Node 24.22.1. The source checkout is in the adjacent work directory under `rea`. No global MCP configuration changed.

The package inventory completed. The JavaScript scan parsed all 187 selected library files. macOS blocked the final process-table check, so REA reported incomplete cleanup. A separate file comparison verified the selected list. The compiled Premiere host binary and remote service implementations were not reconstructed.

| Component | Evidence in the extracted extension |
| --- | --- |
| Panel startup | The CEP manifest opens `client/index.html`. The startup code in `lib/js/node_imports.js` loads the JSON helper and the compiled `host/index.jsxbin`. |
| Silence editing | `lib/silence_cutting/detector.js` contains processing stages for frame power, speech levels, background noise, edge refinement and padding. The turbo module includes routines for splitting and shifting linked timeline items. |
| Captions | `lib/captions/main.js` includes transcription, translation, word alignment, graphics and subtitle export. Worker code manages fonts and rendering. |
| Other tools | The magic cut, multitrack, zoom, B-roll and related modules are in `lib`. Their presence establishes which code shipped. Licensed behavior remains untested. |

## What passed

Premiere Pro 2026 opened the local 1.2.41 panel at the license screen. No key was entered. Premiere Pro 2027 opened TakeCut. A scratch project imported two test XML sequences and an SRT through **File > Import**. The saved project confirmed matching audio and video cuts, source paths, chapter markers and a 110% scale value. The automated test uses a simulated Adobe callback. The separate rough-cut file picker and automatic XML import still need an end-to-end check.

See the [test results](Verification/tests.txt), [Premiere checks](Verification/premiere.txt), [REA inventory summary](Verification/inspection.json) and [decision log](decisions.tsv).

## Verification approach

**Build the Lever** led to a repeatable, hash-checked build script. **Model the Domain** kept edit boundaries in source frames and subtitle times in seconds. **Prove It Works** led to checking the saved Premiere project for media links and actual edit points. The final preview fix also has a regression test for pauses fully protected by padding.
