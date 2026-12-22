# Local progress classifier experiment

This is an optional Node evaluation. The desktop package contains no ONNX weights, HTTP service or runtime dependency on this experiment. It has no authority to call tools, retry a request or approve changes.

Use Node 22 on a host supported by ONNX Runtime. Run in this directory with about 1 GiB free.

```sh
npm ci --ignore-scripts
node model.mjs download
node compare.mjs
```

The download command pins [Kev 0.6B ONNX](https://huggingface.co/onnx-community/kev-0.6b-ONNX/tree/5a827091b3d58fe4fdfc02a5a5b2ce364047d678) to one revision and verifies SHA-256 for every required file. The single inference check is `node model.mjs`. Inference loads the checked local files with remote models disabled. For a separate data volume, pass a model directory to the download command and use `node compare.mjs ../../scripts/bench/observer.cjs /path/to/models`.

[open-jev](https://www.npmjs.com/package/open-jev/v/0.1.2) runs Kev Q4 on CPU. It is an independent implementation. This test does not call TypeSafe Jev or run Mu. The output `observer.json` contains outcomes and timing for 24 synthetic prefixes. The hybrid keeps definite rule alerts, consulting Kev only on uncertain prefixes at probability 0.8 or greater. Kev alone uses 0.5. The evaluator runs Kev on all rows to measure both conditions. Some identical event sequences have different intent labels, so perfect classification is impossible with this evidence alone. This is a diagnostic fixture, not a model ranking.
