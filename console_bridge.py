"""A single local model load per batch. No log content is returned in the summary."""
import json
import sys
from pathlib import Path
# Embedded CPython omits the script directory from sys.path. Use only our sibling adapter.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from verify_console import load_analyzer


def classify(texts, root):
    engine = load_analyzer(root)
    result = []
    for text in texts:
        if not isinstance(text, str):
            raise ValueError('Expected plain console output')
        if not text.strip():
            result.append(dict(status='unknown', completed=None, focusLine=None, chunks=0))
            continue
        record = engine.analyze(text)
        focus = max(enumerate(record.lines, start=1), key=lambda item: item[1].severity, default=None)
        result.append(dict(status=record.status, confidence=float(record.confidence),
                           completed=bool(record.completed), chunks=int(record.n_chunks),
                           focusLine=focus[0] if focus else None))
    return result


if __name__ == '__main__':
    try:
        texts = json.loads(sys.stdin.buffer.read().decode('utf-8'))
        output = classify(texts, Path(sys.argv[1]).resolve())
        print(json.dumps(output, allow_nan=False))
    except Exception as err:
        print('console-nn: ' + type(err).__name__, file=sys.stderr)
        sys.exit(2)
