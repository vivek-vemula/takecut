# Phase 7.2 QA — baseline 6.2.1 plus working changes

Run `node --test tests/*.test.js` (Node 22+, Python 3, FFprobe on PATH, or set TAKECUT_TEST_FFPROBE). Latest isolated checkpoint: 104 pass, zero fail. Subsequent experimental work is not included. Run `git diff --check`. Do not interpret the historical 254-row report as current test evidence. The [status matrix](phase-7.2.csv) records current automated checks separately from 254 historical control/scenario rows seeded as UNTESTED for fresh live QA.

## Speech comparison

On Apple silicon in the checkout, with the verified LFS model installed in the repository (not an LFS pointer), run:
```sh
node scripts/phase72-speech-qa.js "/path/to/authorized Telugu take.wav" "/path/to/reference.txt" te
```
The script calls the shipping speech pipeline for forced and auto language, each with VAD on and off. It returns normalized CER/WER (including combining marks), repeated-span counts in reference and hypothesis, additions, omissions, substitutions, output boundary violations and elapsed time. An optional final argument accepts a timed reference JSON with text/start/end per word for mean and max timing drift on matching tokens. WER/CER are undefined for empty reference; report unexpected word counts for silence/noise. Do not add user media or transcripts to Git. Record exact fixture rights, model checksum, decoder flags, process peak RSS, and actual hand-timed word anchor errors externally. Mixed-script and short takes should not stand in for >600 s chunk-boundary audio. Linux reference run completed using the bundled weights (not the shipped macOS executable): Google FLEURS `te_in/dev` file `10153315959864382944.wav` (dataset revision `70bb2e84b976b7e960aa89f1c648e09c59f894dd`, raw SHA-256 `fe9490ea8c9cfd792953ac4f57801d038f209a770c100ec3cb5283fa8630c19a`, CC BY 4.0, 3.84 s, 7 reference words), whisper.cpp 1.8.2 (`4979e04`), forced Telugu, VAD off, no prompt, TakeCut decoding flags. Five output words in Devanagari, 5 substitutions and 2 deletions, WER 100%, CER 90.7%, no detected repeats or invalid ranges. Elapsed 49.855 s and max RSS 640,964 KiB on shared Linux CPU; not representative of Mac performance. Generated 3 s silence was correctly skipped. The [full comparison](phase-7.2-speech.md) confirms VAD and medium model did not resolve this example. [A separate IndicConformer probe](phase-7.2-local-asr.md) improves the plain Telugu clips but is not verified for mixed speech, frame-exact alignment or the Mac host.

## Scratch Premiere/AE check

1. Use a known disposable project and sequence; record their identity before any mutation. Do not alter the existing extension until install is separately authorized.
2. Pick a writable path containing spaces and Telugu characters. Cancel the picker, then check selection persists. Export SRT and transparent MOV; relink/reopen and check captions and sounds. Verify native subtitles/MOGRT placement separately (MOGRT is timeline media, not an SRT-style file export). Remove or deny the selected folder and reattempt, checking no unexpected outputs or track changes.
3. Retest renderer controls at x=15% and 88%, 0% background opacity, pill/text, accent/emphasis, 3+ words per row, split/merge, numerical punctuation, drag undo, save/reopen, and missing temp WAV recovery.
4. Verify codec-preserving updates and cancellation; use separate occupied/locked audio tracks for nesting. Check host sequence and locks restored and neighbors, original audio and timings unchanged. Reopen with AE closed and compare actual output.
5. Log each native panel click, Premiere API readback and decoded frame separately. The remaining live matrix is UNTESTED.
