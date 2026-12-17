# Phase 7.2 speech QA: natural Telugu, 2026-12-17

**Open defect, not a release pass.** On one public native Telugu recording, the
decoder reported `te` but every recognized word was written in Devanagari.
Changing the CLI version, enabling the bundled VAD, or trying a larger
multilingual model did not recover a single reference word. Do not swap the
default weights or silently transliterate or delete words on this evidence.
This is one short read utterance, not an estimate of performance across speakers.

## Inputs and provenance

- Google, [FLEURS, Telugu dev](https://huggingface.co/datasets/google/fleurs/tree/70bb2e84b976b7e960aa89f1c648e09c59f894dd/data/te_in),
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Dataset revision
  `70bb2e84b976b7e960aa89f1c648e09c59f894dd`. Used
  `audio/dev.tar.gz` member basename `10153315959864382944.wav` (3.84 s, 16 kHz
  mono, floating point) and the matching `dev.tsv` row (ID 1577, column 2 =
  filename, column 3 = original written reference; columns numbered from 1).
  Reference: 7 Telugu tokens, 43 normalized Unicode code points including spaces.
  Converted to signed 16-bit PCM for analysis; no fixture or transcript included.
  Original WAV SHA-256: `fe9490ea8c9cfd792953ac4f57801d038f209a770c100ec3cb5283fa8630c19a`.
  Converted WAV SHA-256: `0050bffaeb7704830abd12f4d20a9a9f6d049963a1d2b9e7d0e70c3dd04dc3f1`
  (container metadata may vary by FFmpeg version).
- TakeCut small multilingual `speech/ggml-small-q5_1.bin` (190,085,487 bytes),
  SHA-256 `ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb`.
  Bundled `lib/silero.bin`, SHA-256
  `2aa269b785eeb53a82983a20501ddf7c1d9c48e33ab63a41391ac6c9f7fb6987`.
- Scratch comparison only: [ggerganov/whisper.cpp, multilingual medium q5_0](https://huggingface.co/ggerganov/whisper.cpp/blob/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-medium-q5_0.bin)
  (MIT, 539,212,467 bytes), SHA-256
  `19fea4b380c3a618ec4723c3eef2eb785ffba0d0538cf43f8f235e7b3b34220f`.
  No weights or executables added to the project. All decoding was local.
- **Reference builds only**, Linux x86-64 CPU, GCC 14.2.0, CMake 3.31.6,
  FFmpeg 7.1.6, Node 24.24.0. Upstream whisper.cpp
  [v1.8.2](https://github.com/ggml-org/whisper.cpp/tree/4979e04f5dcaccb36057e059bbaed8a2f5288315)
  and [v1.9.6](https://github.com/ggml-org/whisper.cpp/tree/96ec4d9823e9d0211944172da35f9f29134af990)
  (the latter identifies as 1.9.6-dev at configure time). The shipped Mach-O
  ARM64 CLI did **not** run on Linux; matching version text is not binary parity.

## Measured runs

Forced `-l te`, transcription (not translation), no prompt. VAD ON used the
verified Silero file, not the fallback. S/D/I = substitutions/deletions/insertions.
Segments are raw JSON entries before TakeCut alignment. Words are aligned
hypothesis tokens. All five runs reported **WER 7/7 = 100%**, zero invalid
aligned intervals and no repeated runs in hypothesis or reference.

| CLI | Model | VAD | Segments → words | S/D/I | CER | Final end (s) | CLI wall (s) | Peak RSS (KiB) |
|---|---|---|---:|---:|---:|---:|---:|---:|
| 1.8.2 | small | off | 6 → 5 | 5/2/0 | 39/43 (90.70%) | 3.00 | 49.855 | 640,964 |
| 1.8.2 | small | on  | 7 → 6 | 6/1/0 | 39/43 (90.70%) | 2.71 | 439.711 | 641,332 |
| 1.9.6 | small | off | 6 → 5 | 5/2/0 | 39/43 (90.70%) | 3.00 | 214.580 | 595,624 |
| 1.9.6 | small | on  | 7 → 6 | 6/1/0 | 39/43 (90.70%) | 2.71 | 99.113 | 596,984 |
| 1.9.6 | medium | off | 8 → 7 | 7/0/0 | 38/43 (88.37%) | 3.00 | 300.066 | 1,307,660 |

The larger model used about 2.2× the peak memory of v1.9.6 small without
VAD, for one fewer code-point edit and no word-level improvement. These
are single CLI executions on a shared, concurrently loaded Linux machine:
elapsed time measured via Python `time.monotonic()` around process execution,
RSS via `os.wait4` child `ru_maxrss`. **Not** a valid speed comparison, end-to-end
plugin timing, memory budget for Apple silicon, or test of native Premiere.
Final word end is not timing drift; there are no hand-aligned anchors here.
This sample does not reproduce or rule out the reported repetition issue.

Separately, a 3.0 s mono 16 kHz s16 WAV generated with FFmpeg
`anullsrc=r=16000:cl=mono:d=3` returned false from
`lib/words.hasPcmSpeechInput`. This tests preflight only: no model call,
no words, WER and CER undefined. It is not a noise test.

## Reproduction in isolated scratch

Use the pinned files above, compare their hashes, and keep both audio and
output outside the repo. From the repository root in Bash, set `SRC` to one
of the pinned whisper.cpp source trees, `W` to a new empty scratch directory,
`INPUT` to the original WAV, and `TSV` to the matching `dev.tsv`. For each
additional run use another output prefix. The commands below show small with
VAD off; set `VAD=(--vad -vm "$PWD/lib/silero.bin")` for VAD on. For medium
use `SIZE=medium` and `MODEL` pointing to the verified scratch weights.

```bash
cmake -S "$SRC" -B "$W/build" -DCMAKE_BUILD_TYPE=Release \
  -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_SERVER=OFF \
  -DBUILD_SHARED_LIBS=OFF -DGGML_OPENMP=OFF
cmake --build "$W/build" --target whisper-cli -j3

awk -F '\t' '$2=="10153315959864382944.wav" { print $3 }' "$TSV" > "$W/ref.txt"
test "$(wc -l < "$W/ref.txt")" -eq 1 || exit 1
ffmpeg -nostdin -v error -protocol_whitelist file -ss 0 -i "$INPUT" \
  -map 0:a:0 -ar 16000 -ac 1 -c:a pcm_s16le "$W/audio.wav"
SIZE=small
MODEL="$PWD/speech/ggml-small-q5_1.bin"
VAD=()
PREFIX="$W/small-off"
"$W/build/bin/whisper-cli" -m "$MODEL" -f "$W/audio.wav" -l te "${VAD[@]}" \
  -t 4 -ng -np -ml 1 -sow -nfa -dtw "$SIZE" -ojf -of "$PREFIX" > /dev/null
node - "$PREFIX.json" "$W/ref.txt" <<'JS'
const fs = require('node:fs')
const { alignedWords } = require('./lib/words')
const { score } = require('./scripts/phase72-speech-qa')
const [json, ref] = process.argv.slice(2)
const data = JSON.parse(fs.readFileSync(json, 'utf8'))
const words = alignedWords(data.transcription, 0, 3.84) // this fixture only
const metrics = score(fs.readFileSync(ref, 'utf8'), words.map(w => w.text).join(' '))
console.log({...metrics, language:data.result.language, segments:data.transcription.length,
  aligned:words.length, lastEnd:words.at(-1)?.end,
  invalid:words.filter(w=>w.start<0 || w.end>3.84 || w.end<=w.start).length})
JS
```

Scoring: lowercase NFC, replace non-letter/mark/number runs (except joiners)
with spaces, then trim. Word edit distance uses tokens; character distance uses
Unicode code points of space-joined tokens, not grapheme clusters. Script
counts are per-token presence, not language identification.

## Pending grid and release gate

| Condition | Still required |
|---|---|
| This reference recording | Auto-detect × VAD off/on; optional medium VAD on. Confirm default settings with actual shipped CLI on Apple silicon. |
| Broader natural Telugu | Multiple speakers and speeds; forced vs auto × VAD off/on, controlled prompt/no prompt, spontaneous Telugu–English switches, real repeated words and pauses. A read sentence with English names is not spontaneous code-switching. |
| Hindi, Tamil, English | Same forced/auto × VAD grid, matched transcripts and script counts; compare against unchanged baseline. |
| Silence, room noise, quiet speech | Separate preflight skip from decoder behavior. Count unexpected words, missed quiet speech and repeated phrases. Use empty references only for non-speech. |
| Timing and long takes | Manually verified word starts/ends, correspondence coverage and errors, including words crossing 600 s boundaries; inspect omissions/duplication on either side. |
| Mac host | Verify hashes and executable architecture, measure per-process memory and end-to-end timing in repeatable conditions, then check phrase splits, editable words, playback and export on an authorized scratch Premiere project. |

On a compatible Mac with the already-authorized dependencies, run
`node scripts/phase72-speech-qa.js "$INPUT" "$W/ref.txt" te` from the checkout.
This invokes TakeCut's pipeline four times: forced and automatic language,
each VAD off/on. Ensure the Silero file exists first; a missing file changes
the decoder flags to a fallback. An optional fourth argument is a path to
a JSON array of hand-timed entries, e.g.
`[{"text":"word","start":0.1,"end":0.4}]` in seconds. Only aligned, matching
words contribute to mean and maximum absolute errors; always report matched
coverage. Do not infer word timing from identical decoder output or assign
a passing score to unmatched words. Keep original audio, reference files,
model downloads, logs and raw transcripts out of Git.
