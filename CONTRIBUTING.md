# Contributing to chunk-fold

chunk-fold folds repeated failures out of CI logs: it groups the events of one failing test across shards, finds the one line that differs between two runs, and keeps the original recoverable by ID.

## Run it locally

```sh
git clone https://github.com/Balanov/chunk-fold.git
cd chunk-fold
node triage.mjs demo
node triage.mjs ci test-results.json
```

## Run the tests

```sh
npm test
```

## What a good pull request looks like

1. One topic per pull request. A bug fix and a refactor in the same diff are hard to review.
2. The pull request says what changed and how it was checked: the exact command and what it
   printed. A test that fails before your change and passes after it is the proof.
3. Tests come with the change, not after it. If you fix a bug, add the case that was missing.
4. Public behaviour changes come with a version bump and a CHANGELOG.md entry.
5. Keep the diff small and the history readable: no unrelated formatting changes, no vendored
   copies of other people's code.

## What helps more than a pull request

- An issue that reproduces a bug exactly, with the command and the output.
- A failing test case in the tests folder that shows the behaviour you would expect. That is
  often the fastest way to get a fix merged.
- A study or a measurement: a fixture from a CI system we have not seen yet, with the grouping it produces.

## Reporting a bug

Use the bug report form. Please remove credentials, private paths and customer data before you
post: issues are public.

## Code of Conduct

By taking part in this project you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

Contributions are accepted under the same terms as the rest of this repository. See LICENSE.
