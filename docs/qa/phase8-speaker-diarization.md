# Phase 8C: local speaker diarization probe

**A local prototype is feasible. This is not a shipping detector or a
benchmark on recorded conversations.** Sherpa-ONNX found two anonymous
clusters, all six constructed turns, and the deliberate overlap in one
28.49 s English synthetic fixture. A separate 3 s digital-silence control
returned no turns. No human identities, uploads, web inference, or
client materials were used. Nothing was installed on a Mac.

## Provenance and local environment

| Component | Tested pin | License / shipment caveat |
|---|---|---|
| [Sherpa-ONNX](https://pypi.org/project/sherpa-onnx/2.0.4/) | Python package and native core both 2.0.4, copied interpreter from the already approved Linux scratch environment | [Apache-2.0 runtime](https://github.com/k2-fsa/sherpa-onnx/blob/master/LICENSE); Apple-silicon wheels exist but this probe did not execute one. |
| [Pyannote segmentation 3.0 ONNX release archive](https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-segmentation-models/sherpa-onnx-pyannote-segmentation-3-0.tar.bz2) | Archive: 6,958,444 bytes, SHA-256 `24615ee884c897d9d2ba09bb4d30da6bb1b15e685065962db5b02e76e4996488`. Tested **FP32** `model.onnx`: 5,992,913 bytes, SHA-256 `220ad67ca923bef2fa91f2390c786097bf305bceb5e261d4af67b38e938e1079`. | Public official conversion [documented by Sherpa](https://k2-fsa.github.io/sherpa/onnx/speaker-diarization/models.html). Archive includes MIT notice, copyright 2022 CNRS; [original model card](https://huggingface.co/pyannote/segmentation-3.0) says MIT. No request to the gated original checkpoint was needed. |
| [3D-Speaker ERes2Net-base ONNX release asset](https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx) | 39,593,762 bytes, SHA-256 `f1ee61be04000b50392a63442e5dd9feaea7e81dddd494d3647cf1c3d88a1498`. | [The upstream maintainer confirms Apache-2.0 for the corresponding ModelScope checkpoint](https://github.com/modelscope/3D-Speaker/issues/268); that reply does **not** establish the exact source checkpoint/revision for this exported file. The [Sherpa release discussion](https://github.com/k2-fsa/sherpa-onnx/discussions/3939) refers licensing questions to original authors. Confirm exact conversion provenance and notices or export directly from a verified source before user distribution. Do not bundle, auto-download, or ship either model on the strength of this probe. |
| Fixture generator | FFmpeg 7.1.6 (Debian package build `7.1.6-0+deb13u1`), its builtin `flite` filter with two distinct stock synthesis presets; local Python 3.12 wave assembly | Original, generic test sentences and [Flite's upstream notices](https://github.com/festvox/flite/blob/master/COPYING). No waveform or TTS model copied into Git. A/B denote authored synthetic tracks, not people. |

The benchmark ran on Linux x86-64, AMD EPYC 7763 shared CPU, two CPU threads
per model, no GPU. The scratch Python process loaded an additional Linux
libseccomp filter **before model import**, denying socket creation,
connection, listening, sends, and `io_uring_setup`; a test
`socket.socket()` raised `PermissionError` before inference. Model weights
were acquired separately from the public release; decoder input was a
local waveform only. This test process restriction is not a feature of
the TakeCut shipping plugin.

## Results

Settings: Pyannote sliding window shift ratio 0.1, minimum speech segment
0.3 s, minimum gap 0.5 s, mono 16 kHz signed PCM converted to float in
memory. The automatic run used `num_clusters=-1`, threshold 0.5; known-two
fixed `num_clusters=2`; neither used speaker enrollment or transcripts.

| Input / cluster setting | Found | Init | Buffer to result | Process max RSS |
|---|---|---:|---:|---:|
| 28.493 s, known two | 2 clusters / 6 turns | 1.235 s | 9.274 s (~0.33× duration) | 277,488 KiB |
| Same mix, automatic count | 2 clusters / identical 6 turns | 0.830 s | 10.364 s (~0.36× duration) | 340,688 KiB |
| 3.000 s, automatic count | 0 clusters / 0 turns | 1.015 s | 0.065 s | 376,168 KiB |

These are single sequential runs, not controlled performance comparisons.
RSS is a **cumulative peak** for the Python process; later numbers are not
memory footprints of individual clips. Input read and import are outside
the init/processing columns. No Mac estimate is implied.

| Fixture track | Assigned source range (s) | Predicted span (s) |
|---|---:|---:|
| A | 0.600–5.440 | 0.571–5.414 |
| B | 6.240–10.047 | 6.207–10.072 |
| A | 10.727–15.024 | 10.679–14.999 |
| B | 13.724–17.618 | 13.649–17.665 |
| A | 18.368–22.491 | 18.323–22.441 |
| B | 23.321–27.243 | 23.285–27.250 |

A/B mapping was permuted after decode to maximize agreement; there is no
persistent meaning to an internal cluster ID. All six track assignments
matched and all segment bounds were valid. Against the known *trimmed
clip extents* (internal pauses retained), exact interval accounting with
no collar produced 0.102 speaker-seconds missed, 0.346 excess, and 0.000
misassigned over 24.883 reference speaker-seconds: **1.80% fixture-interval
discrepancy**, not corpus diarization error rate. The 12 endpoint errors
averaged 37.3 ms, max 75.3 ms, relative to clip extents, not
hand-annotated acoustic voice boundaries. Expected overlap 1.300 s;
predicted 1.350 s; time intersection 1.275 s, overlap IoU 92.7%.
Both configurations had identical extents. There is no evidence here
about three or more speakers, similar real voices, noisy rooms,
cross-language conversations, false alarms on nonzero noise, or longer
recordings.

## Mapping into TakeCut

The tested Python result has anonymous `speaker`, `start`, and `end`.
Pass those as candidates to `createSpeakerTurns`. **Do not invent a
confidence score** from cluster count, duration, or this external fixture.
Use `confidence:null`. If analyzing a bounded mix rendered from timeline
In/Out, add the verified source/timeline offset exactly once; clip bounds
to the authorized range and retain overlapping segments. Keep cluster IDs
local to one run/range. Do not keep embeddings, combine across projects,
or identify speakers.

Actual automatic result fed into `lib/speaker-turns.js` created two
neutral labels, six pending turns, and the expected interval statuses:

- 1.000–2.000 s: `uncertain`, `missing-or-low-confidence`; no automatic
  label write. Explicit confirmation separately yields `confirmed`.
- 14.000–14.800 s: `overlap`, with both candidate labels.
- 28.000–28.400 s: `unassigned`; no label in the trailing gap.
- The digital-silence result creates no labels.

## Reproduce in approved scratch only

Use the exact pin and hashes above. Extract only `model.onnx` and
`LICENSE` from the named archive, and name the embedding `emb.onnx`.
Do not run scripts included in a model archive. Use the approved
Sherpa 2.0.4/Core 2.0.4 Linux environment. Disable network for inference
at the process/container level; leave the models and fixture off Git.

Generate six mono 16 kHz s16 clips with existing FFmpeg using
`-f lavfi -i "flite=voice=VOICE:text=TEXT" -ar 16000 -ac 1 -c:a pcm_s16le`.
A uses preset `slt`; B uses `awb`. Test texts in chronological order:

1. A: The afternoon recording has room for a short introduction and a clear second example.
2. B: Take a moment to listen carefully to the question before you give an answer.
3. A: Leave a little space between the scenes so that the transition does not feel rushed.
4. B: I would like to add two simple points before we finish the recording today.
5. A: The final take should leave enough time for a quiet ending and the closing title.
6. B: We can save a clean version of the recording and check it again tomorrow morning.

Trim each to the first and last sample with absolute value ≥250, retaining
internal pauses. Insert initial/gap times of 0.60, 0.80, 0.68, −1.30, 0.75,
0.83 seconds in that order (negative time overlaps the preceding clip).
Add 1.25 s of trailing silence. At each sample use floor((A+B)/2) for
headroom; use digital zeros outside clips. Save `mix.wav` and an independent
3-second zero PCM `silence.wav`. Reference Linux hashes:
mix `f4fa5446b6f8c4cb1691b32f8567b9d047aff5da39cf7c6a7bc24492d8bf1d7a`,
silence `d303811b8c84619667cd0501342f84ec6cbe69f7aa3856dcf52fabda374c92b8`.
Synthesis WAV bytes can vary with the linked Flite library version.

In that directory, run the following with the approved Python interpreter:

```python
import json, wave, time, resource, sherpa_onnx as so
from array import array
from importlib.metadata import version
assert so.__version__ == version('sherpa-onnx-core') == '2.0.4'
seg = so.OfflineSpeakerSegmentationModelConfig(
    pyannote=so.OfflineSpeakerSegmentationPyannoteModelConfig(model='model.onnx'),
    num_threads=2, provider='cpu')
emb = so.SpeakerEmbeddingExtractorConfig(model='emb.onnx', num_threads=2, provider='cpu')
for name, count, file in [('known2', 2, 'mix.wav'),
                          ('estimate', -1, 'mix.wav'),
                          ('silence', -1, 'silence.wav')]:
    with wave.open(file, 'rb') as w:
        assert (w.getframerate(), w.getsampwidth(), w.getnchannels()) == (16000, 2, 1)
        pcm = array('h', w.readframes(w.getnframes()))  # tested little-endian Linux
    cfg = so.OfflineSpeakerDiarizationConfig(segmentation=seg, embedding=emb,
        clustering=so.FastClusteringConfig(num_clusters=count, threshold=0.5),
        min_duration_on=0.3, min_duration_off=0.5)
    assert cfg.validate()
    t = time.perf_counter()
    model = so.OfflineSpeakerDiarization(cfg)
    init = time.perf_counter()-t
    assert model.sample_rate == 16000
    t = time.perf_counter()
    out = model.process([v/32768 for v in pcm])
    secs = time.perf_counter()-t
    rows = [{'speaker': x.speaker, 'start': x.start, 'end': x.end, 'confidence': None}
            for x in out.sort_by_start_time()]
    print(json.dumps(dict(name=name, init=init, secs=secs, turns=rows,
                          peak_rss=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss)))
```

Next gate before integration or any distribution: explicit local runtime
approval for the separate model files and hash pin checks; natural
consented/licensed speech with Hindi/Telugu/English, similar voices,
music/noise, quiet speech, real overlaps, mono/stereo and timeline range
offsets; disable/undo; no-word and audio export errors; Apple-silicon runtime
and Premiere review/export. The existing manual speaker workflow remains
usable without installing a new detector.
