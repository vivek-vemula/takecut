# Phase 10 • Smart Cuts (6.5.0 review candidate)

## Review, then export

Open **Smart Cuts · edit video with text**. Use **Separate video**, or select **Active Premiere sequence** in a saved scratch project. The active-source path reads the full sequence. Supply a matching local SRT or generate a transcript locally, then choose **Analyze video** or **Analyze active sequence**. Adjust **Threshold**, **Minimum pause**, **Breathing room by silence** and **Extra handles**. **Fade through black at cut joins** is optional, picture-only and off by default. A preview or audition does not apply any edit.

- Compare the reasons, overlap warnings and available alternate takes. A suggestion stays pending until approved. Review source audio rather than treating local heuristics as proof of a mistake, intentional pause, or better delivery. Reject anything ambiguous.
- Expand **Propose edits from transcript or source times**. Select timed rows or enter the original range. Propose, accept, reject or restore cuts; mark a range protected; or move it before a position on the original source. Restore re-enables complete overlapping accepted cuts rather than splitting a decision. Inspect the resulting duration. **Undo/Redo decision** affects this review only. **Save review…** and **Open review…** bind decisions to the matching source, transcript and settings.
- Choose **Save XML without importing** for manual import of the edit, or **Save and import a new sequence** in the same saved project. Look for a fresh export folder containing editable Sequence XML, an edit-map JSON and an SRT when a transcript was supplied. No XML means no sequence to import. If the panel cannot confirm an import, check the Project panel before importing manually. Do not retry an ambiguous import automatically. The original sequence is never rewritten.

Approval changes one frame-snapped map. Accepted overlapping removals are unioned; protected ranges take precedence. Output time is calculated from kept source frames and their order, not by accumulating rounded seconds. Markers and captions are mapped using the same plan. Caption sidecars are separate from linked media. Existing native titles/subtitle tracks and custom effects are not claimed as portable; eligible transparent rendered video is a separate case. Unsupported or unverifiable source configuration must stop with a reason rather than silently dropping it.

## What the candidate cannot guarantee

Reference platform: Apple-silicon macOS, Premiere Pro 2027, and CEP. The authoring checks below use generated media on Linux; Premiere import, project save/reopen, native encoder availability, native fade appearance, rendered overlays and actual playback are **UNTESTED** unless separately evidenced. The live panel was not installed or replaced. The active-source adapter expects matching, frame-aligned picture and source audio. It may refuse proxies, nests, multicam, speed effects, transitions, unsupported track settings, unknown effects or unsupported source clips. It does not promise to clone a Premiere project. Conservative text heuristics do not reliably distinguish acting choices, overlapping voices, music and breath across arbitrary footage. A cut proposal is not automatic clearance to remove it. If an active stereo sequence can only be captured in mono, silence suggestions are disabled rather than trusting the downmix, which can hide speech or music.

## Local evidence and test method

Run `node --test tests/phase10*.test.js` from the source root. Tests that exercise FFmpeg/FFprobe and Python 3 report skipped if those programs are unavailable. Fixtures use generated picture and audio, and are written only to temporary folders. The end-to-end evidence test muxes indexed lossless camera frames and deterministic PCM to real mono and stereo MOVs, parses emitted XML with an independent parser, then interprets its frame ranges and writes and decodes a local media readback. Source checks include merged overlapping cuts, protected pauses, exact marker frame remapping, cuts through a caption group, fractional timing, movement, preservation of the original camera change, and per-channel source-frame correspondence. This is a validation of the exported instructions against real media, not confirmation of what Premiere imported. See the [control matrix](phase-10.csv) for each evidence type and outstanding native retest.


| Independent local fixture | Measured result |
| --- | --- |
| 23.976 mono with intersecting removals and a protected pause | 127 → 97 video frames; 194,194 PCM samples at 48 kHz; all surviving frames and matching source audio checked. |
| 29.97 stereo, >1 minute, two cuts and a moved range | 2,100 → 2,027 frames; 3,246,443 PCM samples per channel at 48 kHz; zero frame errors. Preserved/relocated markers were at frames 8, 175, 945 and 1,939. The removed marker did not reappear. Overlapping and manually identified caption groups retained their metadata. |
| Right-only audio and silent source | Quiet intervals matched to within 80 ms on the real two-channel clip; no silence cut overlapped its right-only audio. Fully silent input returned none. |
| Active-sequence XML with two actual sources, a gap and a transparent third clip | Independently parsed XML reflects the preserved 8-frame gap, matching clip/source ranges on picture/audio, a distinct straight-alpha track, and optional picture-only fade keyframes without changing duration. Native playback was not attempted. |

The above four checks passed without skips. Each decoded output video frame was matched to its source index. PCM was assembled on the output frame clock and inspected at the midpoint of each frame on each channel; a cut seam allows at most one sample of boundary rounding. Source MOV bytes were unchanged. No native Adobe verification is inferred from the independent media readback.

A separate `scripts/phase10-cut-review-browser.cjs` run passed at 280 and 900 px in Chromium. It exercised actual DOM, keyboard, frame-map preview, transcript move, XML-only and import controls with a simulated host. There was no pane overflow or page error. This does not verify Adobe audio/video preview, native picker, or XML import.

## Scratch fixture for live Adobe verification

Use a newly created scratch folder and project, never an existing job. On the Mac used to verify this candidate, create a 12.012-second test clip with linked stereo PCM, known silence and a one-channel interval. This command only writes the named new file in the current folder and rejects collisions. Use Homebrew FFmpeg from the default shell:

```sh
ffmpeg -n -v error \
  -f lavfi -i 'testsrc2=size=1280x720:rate=30000/1001:duration=12.012' \
  -f lavfi -i "aevalsrc=0.22*sin(2*PI*330*t)*if(between(t,2,3.2)+between(t,5,6.1)+between(t,7,8),0,1)|0.18*sin(2*PI*550*t)*if(between(t,2,3.2)+between(t,7,8),0,1):s=48000:d=12.012:c=stereo" \
  -map 0:v:0 -map 1:a:0 -c:v libx264 -pix_fmt yuv420p -c:a pcm_s16le 'QA Stereo & Cut.mov'
ffmpeg -n -v error -i 'QA Stereo & Cut.mov' -map 0:v:0 -map 0:a:0 \
  -c:v copy -af 'pan=mono|c0=c0' -c:a pcm_s16le 'QA Mono.mov'
```

Create known SRT cues crossing 3.200 seconds, ending before 7 seconds, at the one-channel stretch, and near the final second. For example, use **“Remaining group”** from 00:00:03,100 to 00:00:04,000 and **“Cut phase check”** from 00:00:09,500 to 00:00:10,500. No spoken transcript is implied by this tone fixture. Separately use a short rights-cleared source for meaningful pauses, actual overlapping speech, fillers, repeated takes and spoken numbers. Keep media, transcripts and Adobe projects out of the repository.

### Native acceptance steps (pending)

1. In a saved scratch sequence, cut linked picture/audio at original frame 180. Create a documented 12-frame gap between test clips, use a second angle with matching format, and create a point marker before, inside and after proposed removals. Include one ranged marker and a separate transparent rendered overlay on V2. Set sequence timecode and sample rate to known values. List source sequence ID, total frames, media links, in/out, marker ticks and original Audio 1 peak. Save a separate untouched backup.
2. Open Smart Cuts at a narrow and wide width. With a file source and with the active source, run and cancel analysis. Change a setting and verify the result is invalidated. In stereo verify the right-only audio from 5.0 to 6.1 seconds never becomes a cut. Listen before accepting. Compare to mono; try a fully silent file. Let a quiet meaningful pause and actual breath remain protected. Write down analysis time, memory if available, Premiere/CEP versions and the available Adobe encoder preset.
3. Accept one cut, reject another, move a distinct source range, add a protection that bisects one proposed deletion, and try an invalid moved/protected overlap. Check the duration preview against `Edit Map.json`; Undo/Redo and save/reopen the review. Changed source, modified transcript, changed settings and stale project focus must reject the old review or publication. None should make changes to source footage.
4. Export XML without importing, then import a fresh export into the same scratch project and confirm exactly one new sequence ID. Verify the chronological source frame number of the first and last clip and both sides of each cut. Compare native Premiere clip timings, audio links, mono/stereo maps, gaps, cut/reordered camera edits and markers to the XML. Check that the original remains unchanged. Confirm captions and generated overlay timings, including across a cut through a caption group, before saving and reopening the scratch project. For transparent clips, verify exact alpha compositing with After Effects closed. Existing native captions or MOGRTs should fail closed unless explicitly supported and tested.
5. Repeat with optional 3-frame picture fade and verify the output is the same length and both channels still align. Check all joins and a minute-plus endpoint in a fractional-rate project. Export a readback MOV with PCM, measure frame/sample durations, inspect audio waveforms around each join, and compare relative timing at start and end; no growing drift. Test a locked/muted track, nest, retime, existing transition, multicam, unsupported native title, and missing source separately and record the refusal without creating a new sequence.

## Integrated candidate gate

- Full repository suite on Linux: **456 passed, 0 failed, 1 skipped**, the optional Phase 8 external YuNet fixture. The last XML regression check also confirms a three-frame interior cut has exactly one full-opacity midpoint and the audio ranges are unchanged.
- The Mac archive passed ZIP integrity. The 6.5.0 manifest and packaged runtime match the tested source; speech weights, templates, and licenses are present and tests, debug settings and media fixtures are not bundled. Repeat with `bash install.sh --package`. SHA-256 of the checked delivery archive: `19e54a0a9c416b73280623960074a90cd4b1fd26565b155b42348aa62c605c49`. This validates a package, not a native install.
