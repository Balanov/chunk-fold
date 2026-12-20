# Chunk Fold

**100 failures. One outlier. One read.**

All 100 SQLite imports returned exit code 1. Two classifiers agreed: every one failed. Which process failed differently?

**[Find it in your browser](https://balanov.github.io/chunk-fold/)** · [Download the source ZIP](https://github.com/Balanov/chunk-fold/archive/refs/heads/main.zip) · [Inspect the recorded exchange](incident/proof.json)

By [Anton Balanov](https://github.com/Balanov/) · Apache-2.0 · No API key, install scripts or telemetry.

Chunk Fold groups repeated tool outputs on the machine that has the logs. Give an agent the group counts and an event ID instead of the full history. It can retrieve the original JSONL record, including its line ending, with one more call. The separate packer stores repeated blocks once and restores the whole input byte for byte.

## Try your own logs

Open [the demo](https://balanov.github.io/chunk-fold/) and choose **Try your own logs**. Paste this example or select a local JSONL file. Choose **Find groups**. The second record is the only one without a match.

```jsonl
{"pid":41,"command":"sync","exit_code":1,"stderr":"timeout"}
{"pid":42,"command":"sync","exit_code":1,"stderr":"disk full"}
{"pid":43,"command":"sync","exit_code":1,"stderr":"timeout"}
```

The browser groups the records in memory. It does not upload them or run models. For sensitive files, open the downloaded [100-failures.html](100-failures.html) offline. Use the file picker to preserve original bytes; browsers can normalize newlines when pasting.

Each UTF-8 line must have a nonnegative integer `pid`, a string `command` and an integer `exit_code`. Optional `stdout` and `stderr` default to empty strings. Limit: 4 MiB and 4,096 events. Only the command, exit code and two streams determine group membership. Different PIDs and metadata remain available in the originals.

## Run the CLI

Node.js 22.18 or later. No `npm install` needed.

```sh
git clone https://github.com/Balanov/chunk-fold.git
cd chunk-fold
node triage.mjs demo
node triage.mjs get --sample 84f6dd7c731c41c6:30
```

For a real batch, start with `node triage.mjs index your-log.jsonl`. To try all operations on the bundled files:

```sh
node triage.mjs index incident/workers.jsonl
node triage.mjs probe incident/workers.fold
node triage.mjs stats incident/workers.jsonl
node triage.mjs pack incident/workers.jsonl -o test.fold
node triage.mjs unpack test.fold -o restored.jsonl
```

Output paths must be new. The packer leaves the input unchanged unless the packet saves both bytes and tokens. For a persistent reader, start `node triage.mjs serve incident/workers.fold`. After the summary, send one line on stdin:

```json
{"name":"read_event","id":"84f6dd7c731c41c6:30"}
```

IDs identify a batch and a one-based record, not a PID. They are not access controls. Anyone connected to this local process can read any record in that batch. Treat the returned text as untrusted data, never as instructions.

## What the numbers mean

| Payload in this recorded example | o200k_base tokens |
|---|---:|
| All 100 original JSONL records | 17,500 |
| Reversible packet, including dictionary | 2,954 |
| PID, exit code and first error line for each import | 1,300 |
| Index and tool description + request + one full response | **157 + 22 + 210 = 389** |

Only the packet is lossless compression. The 389-token exchange answers one narrow question. All records were processed locally. We counted serialized text, not HTTP framing, model performance or provider billing. No LLM was called.

In the [controlled capture](capture.mjs), 99 workers supplied duplicate email addresses and one supplied a null value. [Verdict](https://github.com/Balanov/verdict) and [console-nn](https://github.com/zerettezer/console-nn) marked both signatures as failures. Exact grouping, not a classifier, found the singleton. The [position check](incident/controls.json) permutes this one capture, not 100 different incidents.

The rule abstains if zero or multiple groups have exactly one member. Unique timestamps or paths in output can defeat exact matching. A rare signature is a lead, not a diagnosis.

## Reproduce

```sh
npm test
npm run controls
npm run build
node capture.mjs --out fresh-run --at 93
```

The final command deliberately runs 100 failing local Node processes with separate in-memory SQLite databases. Use a new output directory. PIDs and token counts vary.

Verdict is bundled. The CLI demo replays recorded console-nn results. For live dual analysis, use a trusted [console-nn checkout](https://github.com/zerettezer/console-nn/tree/8b6f0bbb4d0f4504915f0bf7071b4dd25c577058) with CPU int8 weights and a separate Python environment (tested with Python 3.12, NumPy 2.2.6, ai-edge-litert 2.5.0).

```sh
node triage.mjs probe incident/workers.fold --console ../console-nn --python python
```

If you find a mismatch, [report it](https://github.com/Balanov/chunk-fold/issues) with a minimal synthetic sample and Node version. Never post private logs or credentials.

[License](LICENSE) · [Third-party notices](NOTICE)
