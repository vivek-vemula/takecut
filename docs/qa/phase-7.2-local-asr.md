# Phase 7.2: bounded local Telugu ASR comparison

**Exploratory result, not a new default.** On the same 3.84 s public Telugu clip for which the Linux reference Whisper small run produced Devanagari, a local IndicConformer ONNX conversion returned Telugu with one spelling error. This is enough to justify a larger evaluation of the alternate, not to claim Telugu is fixed in Premiere. No Mac installation, client media, cloud inference, or shipping model change was used.

## Candidates

| Candidate | Size, licenses and local runtime | Caption fit |
|---|---|---|
| [AI4Bharat IndicConformer Telugu](https://huggingface.co/ai4bharat/indicconformer_stt_te_hybrid_ctc_rnnt_large), via [Telugu-only CTC INT8 export](https://huggingface.co/csndhanasekar/sherpa-onnx-indicconformer-te-int8/tree/638940e6fe0302e50042e865a26d5e45579ebce5) | 137,563,720 bytes plus tokenizer, 120M-parameter parent. Original author and converter both designate MIT; the original NeMo weights are gated and the converter's LICENSE file is a short attribution stub. Confirm full upstream notice and provenance before redistribution. [Sherpa-ONNX](https://github.com/k2-fsa/sherpa-onnx) is Apache-2.0 and has [macOS ARM64 wheels](https://pypi.org/project/sherpa-onnx/2.0.4/#files); only Linux CPU ran here. | Emits native-script text and CTC subword timestamps. Telugu-only vocabulary transliterates English. Word ends, punctuation and hand-aligned timing still need work. |
| [Udgam Labs Shruti Telugu](https://huggingface.co/udgamlabs/shruti-telugu) | 29.7 MB quantized model, Apache-2.0, local native or WASM Cactus engine. Retain notices; disable Cactus Python telemetry before any test. | Publisher reports stronger Latin-script retention on Telugu–English conversation but weaker read-Telugu accuracy than IndicConformer. Published example yields text, not verified usable word timings; no punctuation, number words. Not run here. |
| [IIT Madras Telugu Whisper-small fine-tune](https://huggingface.co/vasista22/whisper-telugu-small), [GGML q5_1 conversion](https://huggingface.co/bhaskaro/ainotes-whisper-telugu-q5_1) | ~190 MB, fine-tune/conversion marked Apache-2.0, originally based on OpenAI Whisper; runs locally with whisper.cpp, potentially the smallest integration change. | Converter recommends no timestamp tokens due to text-quality errors with them enabled. Do not assume TakeCut's existing DTW/word timings will carry over. Needs separate alignment and accuracy validation; not run here. |

## Observed comparison

Linux x86-64, sherpa-onnx and sherpa-onnx-core 2.0.4, CTC greedy search, 4 CPU threads, 16 kHz mono s16 converted from source WAV, no punctuation or romanization step. Audio and reference text are from [Google FLEURS](https://huggingface.co/datasets/google/fleurs), `te_in` dev, CC BY 4.0, plus one locally synthesized silent control. Use the same NFC, lower-case and punctuation-normalized scorer in `scripts/phase72-speech-qa.js`. Timing reported below is recognizer decode only; not equivalent to Whisper's cold end-to-end wall time.

| Fixture | Duration | WER | CER | Tokens with valid monotonic times | Decode |
|---|---:|---:|---:|---:|---:|
| `10153315959864382944`, read Telugu | 3.84 s | 1/7 (14.3%) | 1/43 (2.3%) | 26/26 | 0.656 s |
| `1023285196419207528`, read Telugu | 6.60 s | 2/13 (15.4%) | 4/89 (4.5%) | 44/44 | 1.066 s |
| `10158574978715178510`, Telugu read prompt with Latin-script proper names | 13.56 s | 9/21 (42.9%) | 60/165 (36.4%) | 104/104 | 2.007 s |
| Digital silence; intentionally bypassing TakeCut PCM preflight | 3.00 s | One spurious Telugu token | N/A | 1/1 | 0.480 s |

In the matching first clip, the Whisper.cpp 1.9.6 baseline with TakeCut's same small q5_1 weights, Telugu forced and VAD off, was 7/7 WER and 39/43 CER and produced five Devanagari words. The alternate correctly kept Telugu script but inserted one vowel sign into one word. On the proper-name clip the scorer counts transliterations as errors. No baseline result was completed for the other two natural clips in this comparison. Cold ONNX recognizer setup took 2.629 s. Process peak reached approx. 450 MiB across all sequential clips (269 MiB after the first). Direct digital silence produced one token, so any adapter must keep the existing PCM preflight and introduce no silent fallback. No speech onset/end error was measured: monotone bounds do not establish alignment accuracy.

## Reproduce and next gate

- Download only `model.int8.onnx` and `tokens.txt` from the exact linked export revision, keeping attribution. SHA-256: model `076cce7dfc7103d35776323c29cb13422be914d58018f625c08cbb0471683359`; tokens `02488cdcc1e893b392b1ba24f47508e7b7c64b117be249a0d09c5d8b65ecdfcb`.
- In an approved isolated scratch environment, use the pinned sherpa-onnx wheels and call `OfflineRecognizer.from_nemo_ctc(model=..., tokens=..., num_threads=4, provider='cpu', decoding_method='greedy_search', sample_rate=16000)`. Feed file-only resampled PCM normalized to floats via `stream.accept_waveform(16000, samples)`; after `decode_stream`, score `stream.result.text` and capture `tokens` and `timestamps` locally. Model/tokenizer acquisition is the only network step apart from runtime setup.
- Evaluate a held-out, rights-cleared set with multiple Telugu voices, Telugu–English in conversation, genuine repeats, quiet near-onsets, music/noise and silence. Score native Telugu and literal Latin retention separately. Compare after hand-aligning word times; CTC token time alone does not provide word ends. Measure long clips and memory on Apple silicon without replacing the working panel. Keep the default unchanged unless the adapter preserves editor grouping, user corrections, timing, save/reopen and baseline languages.
