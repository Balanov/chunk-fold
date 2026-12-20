"""Compare restored logs or analyze a chunk-fold packet using a trusted console-nn checkout and LiteRT."""
import importlib.util
import json
from pathlib import Path
import sys
from types import SimpleNamespace

sys.dont_write_bytecode = True  # Keep the supplied repository read-only.


def load_analyzer(root):
    # LiteRT 2.5.0's Windows package initializer prepends to PATH. Load its
    # interpreter submodule directly; the CPU wrapper finds its sibling DLLs.
    spec = importlib.util.find_spec("ai_edge_litert")
    if spec is None:
        raise ImportError("ai_edge_litert")
    sys.modules[spec.name] = importlib.util.module_from_spec(spec)
    from ai_edge_litert.interpreter import Interpreter

    # The TFLite branch of console_nn.engine uses exactly this TensorFlow API.
    sys.modules["tensorflow"] = SimpleNamespace(lite=SimpleNamespace(Interpreter=Interpreter))
    sys.path.insert(0, str(root))
    from console_nn import ConsoleAnalyzer

    cpu = root / "console_nn" / "pretrained" / "cpu"
    analyzer = ConsoleAnalyzer(model_dir=str(cpu), tflite=True)
    if Path(analyzer.tflite_path) != cpu / "model_int8.tflite":
        raise RuntimeError("unexpected model")
    if not isinstance(analyzer.engine.interpreter, Interpreter):
        raise RuntimeError("unexpected backend")
    return analyzer


def compare(analyzer, pair):
    original, restored = pair["original"], pair["restored"]
    equal = {"bytes": original.encode("utf-8") == restored.encode("utf-8")}
    before = analyzer.analyze(original)
    after = analyzer.analyze(restored)
    for key in ("status", "confidence", "probs", "completed", "completed_confidence"):
        equal[key] = getattr(before, key) == getattr(after, key)
    equal["chunk_labels"] = (
        before.n_chunks == after.n_chunks
        and [c.label for c in before.chunks] == [c.label for c in after.chunks]
    )
    return {"name": pair["name"], "status": before.status, "n_chunks": before.n_chunks, "equal": equal}


def analyze_file(root, path):
    # Explicit transport boundary: never treat dictionary references as original evidence.
    import subprocess
    packed = Path(path).read_bytes()
    cli = Path(__file__).with_name('chunks.mjs')
    data = subprocess.run(['node', str(cli), 'unpack', '-'], input=packed, stdout=subprocess.PIPE, check=True, timeout=25).stdout
    analyzer = load_analyzer(Path(root).resolve())
    original = analyzer.analyze(data.decode('utf-8'))
    def summary(r):
        return dict(status=r.status, confidence=r.confidence, probs=r.probs, completed=r.completed,
                    completed_confidence=r.completed_confidence, chunks=r.n_chunks)
    result = {'decoded': summary(original)}
    if packed != data:
        # Diagnostic control only, NOT the verdict returned to a consumer.
        wrong_input = analyzer.analyze(packed.decode('utf-8'))
        result['packet_as_log_negative_control'] = summary(wrong_input)
    print(json.dumps(result))


def main():
    if len(sys.argv) == 4 and sys.argv[2] == '--input':
        analyze_file(sys.argv[1], sys.argv[3])
        return 0
    if len(sys.argv) != 3:
        print("usage: compare.py CONSOLE_NN_ROOT PAIRS.json", file=sys.stderr)
        return 2
    stage = "input"
    try:
        pairs = json.loads(Path(sys.argv[2]).read_text(encoding="utf-8-sig"))
        if not isinstance(pairs, list) or not pairs:
            raise ValueError("expected a non-empty array")
        for i, pair in enumerate(pairs):
            stage = f"input[{i}] (name, original, restored must be strings)"
            if not isinstance(pair, dict) or not all(
                isinstance(pair.get(k), str) for k in ("name", "original", "restored")
            ):
                raise ValueError
        stage = "CPU int8 model loading"
        analyzer = load_analyzer(Path(sys.argv[1]).resolve())
        results = []
        for i, pair in enumerate(pairs):
            stage = f"analysis[{i}]"
            results.append(compare(analyzer, pair))
        print(json.dumps(results, separators=(",", ":")))
        return 0 if all(all(r["equal"].values()) for r in results) else 1
    except Exception as exc:
        # A model or decoding exception may contain log data. Never echo it.
        print(f"compare: {stage}: {type(exc).__name__}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
