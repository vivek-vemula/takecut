# Phase 7.2: optional Indic path, local pipeline probe

Linux x86-64, Node 24.24.0, FFmpeg/FFprobe 7.1.6, pinned Sherpa process
2.0.4, CPU with four decoding threads. Unlike the raw comparison in
[local ASR](phase-7.2-local-asr.md), this probe exercised the complete
`transcribeWords` path with a temporary test grant from `approveIndicRuntime`.
The only executable override was mapping TakeCut's fixed Mac FFmpeg path to
the test machine's `/usr/bin/ffmpeg` with identical arguments. No decoder or
word alignment was mocked. A spy would fail the run on any Whisper fallback.
No network decoding, installation on the user's machine, or Premiere
placement was involved.

## Results

| Input | FFmpeg calls | Indic child calls | Words | WER / CER | Invalid ranges | Pipeline wall |
|---|---:|---:|---:|---|---:|---:|
| 3.84 s native Telugu | 1 | 1 | 7 Telugu-script | 1/7 (14.29%) / 1/43 (2.33%) | 0 | 3,101.595 ms |
| 3.00 s digital silence | 1 | 0 | 0 | Undefined (empty reference) | 0 | 405.838 ms |

- Input: Google [FLEURS Telugu dev](https://huggingface.co/datasets/google/fleurs/tree/70bb2e84b976b7e960aa89f1c648e09c59f894dd/data/te_in)
  utterance `10153315959864382944.wav`, CC BY 4.0. Use exact audio hash
  and reference from [speech QA](phase-7.2-speech.md#inputs-and-provenance).
  The one error was a substitution; no additions, deletions, or repeated
  spans. The copied interpreter and pinned model/tokenizer were already in
  a scratch directory; no user media or raw transcript was saved to Git.
- The native Telugu result's first start was 0.640 s and last end was
  3.080 s. All intervals were finite, positive, nonoverlapping, and within
  the source range. **No** hand-aligned timestamp accuracy was measured.
  Existing text editing and timeline placement were not tested here.
- Grant and file hashes took 501.519 ms, outside pipeline timing.
  Native Telugu PCM conversion took 135.469 ms, and the approved helper
  call took 2,962.989 ms including cold startup and model decode. Digital
  silence took 397.032 ms to convert, bypassed the helper and had no words.
  Both temporary WAV directories were confirmed removed. These are single
  runs on shared Linux hardware, not latency/memory claims for a Mac.
- Only digital zero samples were tested for silence here. The exact-PCM
  gate is not speech/noise discrimination and is not the Whisper VAD.
  Telugu-only CTC can transliterate English; this single sample does not
  prove code-switching, long takes, or caption parity. Offset and whole-job
  failure behavior across chunks are covered by injected pipeline tests,
  not by this short natural recording.

## Repeat in an authorized scratch environment

Keep approval ephemeral. Use a trusted copied Python interpreter with
Sherpa 2.0.4 in an isolated runtime folder with the verified files from
[local ASR](phase-7.2-local-asr.md#reproduce-and-next-gate). Use a permitted,
file-only input WAV and reference as above. Run the example from the
repository root after setting `RUNTIME`, `PYTHON`, `INPUT` and `REFERENCE`
to their absolute paths, and choose a fresh scratch path for `SILENCE`.

```bash
/usr/bin/ffmpeg -nostdin -v error -f lavfi -i 'anullsrc=r=16000:cl=mono:d=3' \
  -c:a pcm_s16le "$SILENCE"
node - "$RUNTIME" "$PYTHON" "$INPUT" "$REFERENCE" "$SILENCE" <<'JS'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {performance} = require('node:perf_hooks')
const run = require('node:util').promisify(require('node:child_process').execFile)
const indic = require('./lib/indic-asr')
const {createTranscriber} = require('./lib/words')
const {score} = require('./scripts/phase72-speech-qa')
const [approvedRoot,pythonPath,native,ref,silent] = process.argv.slice(2)
;(async ()=>{
  const t = performance.now()
  const approvedRuntime = await indic.approveIndicRuntime({approvedRoot,pythonPath,
    modelPath:path.join(approvedRoot,'model.int8.onnx'),
    tokensPath:path.join(approvedRoot,'tokens.txt')})
  console.log({approvalMs:performance.now()-t})
  for (const [name,input,reference] of [['native',native,ref],['silence',silent,null]]) {
    const {stdout} = await run('/usr/bin/ffprobe',['-v','error','-show_entries',
      'format=duration','-of','csv=p=0',input])
    const duration = Number(stdout.trim())
    const folders = []
    let conversionMs = 0, decoderMs = 0, decoderCalls = 0
    const transcribe = createTranscriber({
      execute: async (bin,args)=>{
        assert.equal(bin,'/opt/homebrew/bin/ffmpeg')
        folders.push(path.dirname(args.at(-1)))
        const t = performance.now()
        await run('/usr/bin/ffmpeg',args)
        conversionMs += performance.now()-t
      },
      whisperDecode:()=>assert.fail('unexpected Whisper fallback'),
      loadIndic:()=>({...indic,transcribeIndic:async args=>{
        decoderCalls++
        const t = performance.now()
        try { return await indic.transcribeIndic(args) }
        finally { decoderMs += performance.now()-t }
      }})
    })
    const t = performance.now()
    const words = await transcribe({path:input,duration},undefined,
      {engine:'indic-te',language:'te',approvedRuntime})
    const totalMs = performance.now()-t
    const invalid = words.filter((w,i)=>!Number.isFinite(w.start)||!Number.isFinite(w.end)||
      w.start<0||w.start>=w.end||w.end>duration||(i>0&&words[i-1].end>w.start)).length
    assert.equal(invalid,0)
    assert.equal(decoderCalls,reference?1:0)
    assert.equal(words.length>0,Boolean(reference))
    assert.ok(folders.every(f=>!fs.existsSync(f)))
    console.log({name,duration,invalid,conversionMs,decoderMs,decoderCalls,totalMs,
      firstStart:words[0]?.start,lastEnd:words.at(-1)?.end,
      ...score(reference?fs.readFileSync(reference,'utf8'):'',words.map(w=>w.text).join(' '))})
  }
})().catch(error=>{console.error(error.message);process.exitCode=1})
JS
```
