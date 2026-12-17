# Experimental local Telugu transcription

Whisper is still the default. This path is an opt-in for native, mostly Telugu speech. There is no network or fallback inside the panel. It does not support Hindi, Tamil, English translation, a glossary prompt, or the Whisper VAD option. It preserves genuine repetitions and uses approximate CTC word timings; review every cue. The evaluation set is small and the Telugu–English clip lost some literal English spellings.

## Optional runtime for a scratch test

Prepare a dedicated, trusted, non-shared directory. Use a copied Python executable inside a venv (a standard symlink pointing outside the directory is rejected), and install the evaluated Sherpa-ONNX 2.0.4 environment into that venv only. Before use, verify and retain the upstream license and provenance. See [local ASR comparison](phase-7.2-local-asr.md) for the exact immutable export revision and SHA-256 pins of the model and tokenizer. Keep the model, tokenizer and copied interpreter inside the same dedicated directory and not group/world-writable. The plugin neither downloads nor bundles them. Do not use a folder provided by a film project or an untrusted executable.

In the TakeCut panel's transcription setup, choose experimental Telugu and turn translation off. Choose the trusted folder, then the copied Python executable, the model and matching tokenizer. Review the warning, approve this transcribe action, and start. The picker and consent reset after each attempt. Local runtime paths and consent are not stored in TakeCut project files.

If setup fails or you want to revert, select Whisper (the default) and run a fresh transcription. Do not overwrite a corrected transcript or media copy. No migration or change to the packaged Whisper model is required. Uninstall the optional runtime separately only if you no longer need it; the bundled runtime is independent.

## Verification still needed

Linux reference model comparison and simulated panel/host tests do not certify the Apple silicon or live Premiere route. On an authorized scratch installation, test pure Telugu, Telugu–English, quiet and silent sections, intentional repetition, multiple speakers and several cuts across the 30-second chunk boundary. Measure script accuracy and word drift against manual references, then test editor, subtitle/MOGRT/MOV output and reopen. Do not adopt the optional workflow for mixed dialogue or deliver unreviewed captions.
