# Chunk Fold

**Group repeated errors. Keep every original.**

Chunk Fold keeps repeated logs out of an AI agent’s context without throwing away the originals. Use it on flaky CI retries, build logs or batches of tool results.

**[Try the browser demo](https://balanov.github.io/chunk-fold/)** · [Compare the six runs](https://balanov.github.io/chunk-fold/results/) · [Download the source ZIP](https://github.com/Balanov/chunk-fold/archive/refs/heads/main.zip) · [Inspect the recorded exchange](incident/proof.json)

By [Anton Balanov](https://github.com/Balanov/) · Apache-2.0 · No API key, install scripts or telemetry.

## Group repeated test failures in GitHub Actions

Two timeouts with different request IDs can belong together. A failed schema assertion should stay separate. Chunk Fold counts both the structural patterns and the exact variants, without printing your test messages into the job summary.

After a test step that produces a report, add this step for the [v1 Action release](https://github.com/Balanov/chunk-fold/releases/tag/v1):

~~~yaml
- name: Analyze repeated failures
  if: ${{ !cancelled() }}
  uses: Balanov/chunk-fold@v1
  with:
    report: test-results.json
~~~

- **Vitest:** `npx vitest run --reporter=default --reporter=json --outputFile=test-results.json`
- **Jest:** `npx jest --json --outputFile=test-results.json`
- **pytest:** `pytest --junitxml=test-results.xml` and set `report: test-results.xml`.

[Full Vitest workflow](examples/ci-vitest.yml) · [Project CI](https://github.com/Balanov/chunk-fold/actions/workflows/ci.yml?query=event%3Apush) · [Intentional failure demo](https://github.com/Balanov/chunk-fold/actions/workflows/ci.yml?query=event%3Arelease) · [Report a real-world result](https://github.com/Balanov/chunk-fold/issues/new?template=ci-field-report.yml)

The demo deliberately leaves pytest **red**. Look for **3 failed tests → 2 patterns** (two timeouts, one type error) in the run summary. It is a controlled example, not an independent adoption. Regular pushes and pull requests run the project's own Node tests and summarize their JUnit report. For production, pin the Action to a reviewed commit SHA.

No test report yet? From this checkout, run `node triage.mjs ci incident/workers.fold` with Node.js 22.18 or later. The Action uses Node 24. The Action and `ci` command are not part of the original npm 0.2.0 release.

### Five failed GitHub Actions jobs

We ran the [unchanged baseline](https://github.com/Balanov/chunk-fold/tree/9a704afa5f8f640cfefc949c75b868e5d365d21d) on the **complete job text entries** from three GitHub run ZIPs, one file at a time. These are GitHub's archived bytes, not streams captured before the runner added timestamps and masking. They include UTF-8 BOMs, ANSI sequences and, on Windows, mixed line endings. We did not strip them or repeat a trace to improve the score.

| Failed job | Bytes in → packet | o200k_base in → packet | Marker checks | Restored |
| --- | ---: | ---: | ---: | --- |
| [shim · Ubuntu](https://github.com/Balanov/shim/actions/runs/41767267424/job/127604746336) | 16,368 → 16,368 | 6,903 → 6,903 | 4 | exact |
| [pytest · Windows, pluggy](https://github.com/pytest-dev/pytest/actions/runs/50730961140/job/156544738894) | 138,555 → 138,555 | 84,255 → 84,255 | 5 | exact |
| [pytest · Windows, xdist](https://github.com/pytest-dev/pytest/actions/runs/50730961140/job/156544738952) | 139,452 → 139,452 | 84,659 → 84,659 | 5 | exact |
| [Jest · Ubuntu, shard 3/4](https://github.com/jestjs/jest/actions/runs/50796976582/job/156762729319) | 69,147 → 66,636 | 31,254 → 30,659 | 5 | exact |
| [Jest · Ubuntu, shard 4/4](https://github.com/jestjs/jest/actions/runs/50796976582/job/156762729236) | 73,745 → 72,039 | 32,029 → 31,611 | 5 | exact |

All 24 per-file marker checks remained visible at least once. Counts across those checks were **111 original → 97 literal matches in packets → 111 restored**. A dictionary entry can stand for multiple mentions. Count on restored data, not on the packet. The Jest memory warning, for example, appeared 18 → 14 → 18 times on shard 3. The Go failure at `manager_test.go:68` and pytest's nested `assert 1 == 0` survived unchanged. A warning is not proof of a root cause.

**Small compression effect:** 239,100 → 238,087 tokens in aggregate (0.42%). Only the two Jest files shrank; the other three passed through. Five selected jobs are not five independent root causes, a representative benchmark, or an adoption count. No model inference, billing or speed claim is made.

[Machine-readable evidence](results/ci-preservation.json) records source links, exact ZIP entry names, head and checkout revisions, SHA-256 digests and literal checks. To repeat, while GitHub still retains the run, download its logs, extract each listed file without opening/resaving it, and name it `job-<jobId>.log` in a local directory. The script rejects an input whose bytes differ. Run `node verify-ci.mjs DIRECTORY` for all five, or `node verify-ci.mjs DIRECTORY 156762729319` for just one. No job logs, download credentials or signed URLs are included here.

### Analyze a report directly

~~~sh
# Use a file your test runner already produced. No manual JSONL conversion.
node triage.mjs ci test-results.json
node triage.mjs ci pytest.xml --details
node triage.mjs ci job.log --format log
node triage.mjs ci incident/workers.fold
~~~

Produce an input with one of these commands in your own test project:

~~~sh
npx vitest run --reporter=json --outputFile=test-results.json
npx jest --json --outputFile=test-results.json
pytest --junitxml=pytest.xml
# Optional pytest-json-report plugin:
pytest --json-report --json-report-file=pytest.json
~~~

- `--format auto` recognizes Jest-compatible JSON (including Vitest), pytest-json-report, JUnit XML, Chunk Fold JSONL and selected plain log markers. Overrides: `jest`, `vitest`, `pytest` (JSON), `junit` (XML), `jsonl`, `log`. Use one UTF-8 file, up to 4 MiB restored and 4,096 failures (4,096 total rows for JSONL). DTDs are not accepted.
- Test reports group the extracted failure messages, not whole report documents. Multiple messages on a failed assertion stay together. Suite or collection errors are not invented failed tests. JSONL counts nonzero exits and uses the original event IDs with `get`. Raw logs count **marker occurrences only** (including retries and downstream errors); not every tool emits a recognized marker.
- Exact variants retain the literal fields. Structural matching additionally recognizes line-leading ISO UTC timestamps, labeled numeric or UUID-style identifiers and Jest timing lines in GitHub error annotations. This is a heuristic, not a diagnosis. Commands, exit codes, plain numbers and assertion text are not globally normalized. The matching key is separate from the packet, exact index and classifiers. In each tested Jest shard, three retry annotations grouped together despite different timestamps and durations; the two shards expected different files.
- The default CLI returns categories, counts and IDs. **Only use `--details` privately:** it includes untrusted strings, variable values, test names and locations. Report locations refer to the input (JSON paths, XML case ordinal or log lines), not new byte-exact JSONL records. Keep the original report, or use `pack` and `unpack` for exact recovery. No output is executed or uploaded.

### Action safety and local use

For an offline copy, run `node build-action.mjs ../my-project/.github/actions/chunk-fold` from the source tree with a new destination. Include the resulting directory in your checkout and replace the remote reference with `uses: ./.github/actions/chunk-fold`. Copying the entire project would also copy its test files into your test runner's discovery path.

See [the full Vitest example](examples/ci-vitest.yml). Paths are relative to the workspace. The Action reads a file, not the live console of another step. Do not suppress the test exit code or use `continue-on-error` on the test step. Analysis succeeds when it can read a failing report; it does not reset an earlier failure. Missing or unsupported input fails the analysis step. The [job summary](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-commands#adding-a-job-summary) lists up to 12 patterns, fixed categories and a run link. It deliberately omits test names and free text. Summary counts are visible to readers of the run; they are not private. Use a trusted Action source and do not run untrusted pull requests in a privileged context.

[Checked locally](results/ci-local.json) under Node 24 against the five job logs and ten reports from Vitest 4.0.18, Jest 30.2.0 and pytest 8.4.2 (built-in XML and pytest-json-report 1.5.0). Four controlled reports had 3 failed tests (2 timeouts with different request IDs, 1 type error), 1 pass and 1 skip. Four separate collection reports contained 0 failed tests and 1 loading error. Two additional reports of a single pytest test that failed both in the call and during cleanup preserved 1 failed test and 1 other error each. These fixtures are **not** additional failed CI jobs. A separate consumer check with the runtime-only ZIP discovered exactly one application test, exited 1, and produced a one-failure summary. These are local checks; the linked Actions tab is the source for hosted run status.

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

### Pytest workflow example

[Copy the pytest workflow](examples/ci-pytest.yml). Its three intentional failed cases become **two patterns**: two timeout failures together, and one schema TypeError separately. There is also one passing and one skipped case. The pytest step intentionally remains red. The action uses an immutable commit SHA so reviewing a dependency pins the code that runs, instead of trusting a movable tag.

With pytest installed, reproduce offline from the repository root: `python -m pytest --junitxml=demo.xml examples/pytest_demo.py` (expected exit 1), then `node triage.mjs ci demo.xml`. Workflow setup still needs the ordinary checkout and pytest installation; the demo and analysis make no external requests.

### Compact CI groups

`node triage.mjs ci incident/workers.fold --format json` prints a JSON array of groups with `key`, `count`, `ids`, and `firstDifferingEvent` (null when there is only one exact variant). Keys are the first reusable event ID of each group. Input format is detected automatically for this option; other --format values still select the input parser. The default remains the existing full JSON analysis object.
