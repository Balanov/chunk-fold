# Chunk Fold

**Group repeated errors. Keep every original.**

Chunk Fold keeps repeated logs out of an AI agent’s context without throwing away the originals. Use it on flaky CI retries, build logs or batches of tool results.

**[Try the browser demo](https://balanov.github.io/chunk-fold/)** · [Compare the six runs](https://balanov.github.io/chunk-fold/results/) · [Download the source ZIP](https://github.com/Balanov/chunk-fold/archive/refs/heads/main.zip) · [Inspect the recorded exchange](incident/proof.json)

By [Anton Balanov](https://github.com/Balanov/) · Apache-2.0 · No API key, install scripts or telemetry.

## Try six recorded failures

[SQLite imports](https://balanov.github.io/chunk-fold/?case=sqlite) · [JSON parsing](https://balanov.github.io/chunk-fold/?case=json) · [API tests](https://balanov.github.io/chunk-fold/?case=http) · [Archive checks](https://balanov.github.io/chunk-fold/?case=gzip) · [Build settings](https://balanov.github.io/chunk-fold/?case=config) · [URL validation](https://balanov.github.io/chunk-fold/?case=urls)

Open the demo and choose **New case**. Each switch loads a different 100-job recording with a different exception and event number. **Reset** keeps the current case. **Copy case link** shares the public recording, never your own logs. Download the case JSONL and proof to check the selected event, both classifiers and the exact token count.

These are six controlled runs, not production incidents. Each ran 100 isolated Node processes with deliberate failures. The API tests use fixed HTTP status codes, not live requests. Verdict and console-nn ran during capture; the browser compares the recorded outputs locally. For example, the build validator is a case where the two classifiers do **not** give the same status for every record.

## Which errors repeat?

In the [original SQLite recording](https://balanov.github.io/chunk-fold/?case=sqlite), all 100 imports exited with code 1. Ninety-nine imports produced the same duplicate-email error. One failed a different constraint. Matching only on a status label would put them all together.

| What we checked | Result in the recorded run |
| --- | --- |
| [Verdict ↗](https://github.com/Balanov/verdict) — command, exit code and output | `failure` × 100 |
| [console-nn ↗](https://github.com/zerettezer/console-nn) — console text | `fail` × 100 |
| Chunk Fold — exact command, exit code, stdout and stderr | **99 matching records + 1 different record** |

**Group, classify, retrieve.** Chunk Fold groups exact matches before classification. Each model saw two representatives instead of 100 inputs in the grouped pass. Both matched their own separate per-event checks on all 100 imports. The labels describe status, not group membership. An agent sees counts and IDs, then calls `read_event` once to get the original error and its stack. No classifier has to guess the cause.

SQLite rejected **import #30** because the required email field was NULL. The other 99 imports failed because the email address already existed. Their process IDs are metadata: changing only a PID does not split a group.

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

Node.js 22.18 or later. [Run the published package](https://www.npmjs.com/package/chunk-fold/v/0.2.0) without cloning:

~~~sh
npx chunk-fold@0.2.0 demo
~~~

Or run from the source tree with no install step:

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

## Fold a repeated stack, even when the entries differ

Grouping compares whole tool results. Folding works at a smaller scale: it replaces an identical multi-line block with a reference. It works on plain UTF-8 text too, with no JSON schema or process IDs required.

In the [three-entry example](examples/crash.log), each `@{1}` points to the same seven-line stack in the [packet](examples/crash.fold):

| Entry | Exit | Stack | Cause |
| --- | ---: | --- | --- |
| 1 | 1 | `@{1}` | disk full on volume A |
| 2 | 137 | `@{1}` | disk full on volume A |
| 3 | 1 | `@{1}` | disk full on volume B |

Run `node chunks.mjs demo` to see the dictionary. The complete packet is **611 bytes** versus **1,181 bytes** for the source. Unpacking restores every original byte, including different exit codes and error details.

## What the numbers mean in the SQLite recording

| Payload in this recorded example | o200k_base tokens |
|---|---:|
| All 100 original JSONL records | 17,500 |
| Reversible packet, including dictionary | 2,954 |
| PID, exit code and first error line for each import | 1,300 |
| Index and tool description + request + one full response | **157 + 22 + 210 = 389** |

Only the packet is lossless compression. The 389-token exchange answers one narrow question. All records were processed locally. We counted serialized text, not HTTP framing, model performance or provider billing. No LLM was called.

In the [controlled capture](capture.mjs), 99 workers supplied duplicate email addresses and one supplied a null value. [Verdict](https://github.com/Balanov/verdict) and [console-nn](https://github.com/zerettezer/console-nn) marked both signatures as failures. Exact grouping, not a classifier, found the singleton. The [position check](incident/controls.json) permutes this one capture, not 100 different incidents.

The rule abstains if zero or multiple groups have exactly one member. Unique timestamps or paths in output can defeat exact matching. A rare signature is a lead, not a diagnosis.

## Results and citation

[Read the six runs without JavaScript](https://balanov.github.io/chunk-fold/results/) · [Download the measurements](https://balanov.github.io/chunk-fold/results/cases.json) · [Agent guide](https://balanov.github.io/chunk-fold/llms.txt)

Please credit **Anton Balanov, Chunk Fold** ([CITATION.cff](CITATION.cff)). When reporting numbers, link the relevant run, such as [SQLite](https://balanov.github.io/chunk-fold/results/#sqlite) or [Build settings](https://balanov.github.io/chunk-fold/results/#config), and cite the [fixture revision](https://github.com/Balanov/chunk-fold/tree/836f6b71d5854f927132cfa2fce7414d1293e2c3/incident). Report packet size separately from the cost of retrieving one record.

## Reproduce

```sh
npm test
npm run controls
npm run build
node capture.mjs --out fresh-run --at 93
```

The final command deliberately runs 100 failing local Node processes with separate in-memory SQLite databases. Use a new output directory. PIDs and token counts vary. For another workload, run `node capture.mjs --case json --out fresh-json --at 74` from this source checkout. Case keys: `sqlite`, `json`, `http`, `gzip`, `config`, `urls`. Add the two model flags below to capture live console-nn scores as well. The published npm 0.2.0 CLI demo remains the original SQLite benchmark.

Verdict is bundled. The CLI demo replays recorded console-nn results. For live dual analysis, use a trusted [console-nn checkout](https://github.com/zerettezer/console-nn/tree/8b6f0bbb4d0f4504915f0bf7071b4dd25c577058) with CPU int8 weights and a separate Python environment (tested with Python 3.12, NumPy 2.2.6, ai-edge-litert 2.5.0).

```sh
node triage.mjs probe incident/workers.fold --console ../console-nn --python python
```

If you find a mismatch, [report it](https://github.com/Balanov/chunk-fold/issues) with a minimal synthetic sample and Node version. Never post private logs or credentials.

[License](LICENSE) · [Third-party notices](NOTICE)
