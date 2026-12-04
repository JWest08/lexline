// tests/mathutil.test.js — QA
// src/tracking/mathutil.js is pure linear algebra (ridge regression solve).
// We recover a KNOWN linear mapping (y = w.x, no noise) and check ridgeFit
// finds weights within tolerance, then confirm dot() reproduces predictions.

import { test } from "node:test";
import assert from "node:assert/strict";
import { ridgeFit, dot } from "../src/tracking/mathutil.js";

test("ridgeFit recovers a known linear mapping (noise-free, tiny lambda)", () => {
  const trueW = [2, -3, 0.5];
  const X = [
    [1, 0, 2],
    [0, 1, 1],
    [2, 1, 0],
    [1, 1, 1],
    [3, -1, 2],
    [-1, 2, 0.5],
  ];
  const y = X.map((row) => dot(trueW, row));

  const w = ridgeFit(X, y, 1e-6);

  assert.equal(w.length, trueW.length);
  for (let i = 0; i < trueW.length; i++) {
    assert.ok(
      Math.abs(w[i] - trueW[i]) < 1e-3,
      `weight[${i}] expected ~${trueW[i]}, got ${w[i]}`
    );
  }
});

test("ridgeFit predictions (via dot) match target y within tolerance", () => {
  const trueW = [1, 1, 1, 1];
  const X = [
    [1, 2, 3, 4],
    [4, 3, 2, 1],
    [2, 2, 2, 2],
    [0, 1, 0, 1],
    [5, 0, 5, 0],
  ];
  const y = X.map((row) => dot(trueW, row));
  const w = ridgeFit(X, y, 1e-6);
  for (let i = 0; i < X.length; i++) {
    assert.ok(Math.abs(dot(w, X[i]) - y[i]) < 1e-3);
  }
});

test("ridgeFit with larger lambda shrinks weights toward zero (regularization sanity check)", () => {
  const trueW = [10, -10];
  const X = [
    [1, 0],
    [0, 1],
    [1, 1],
    [1, -1],
  ];
  const y = X.map((row) => dot(trueW, row));

  const wSmallLambda = ridgeFit(X, y, 1e-6);
  const wBigLambda = ridgeFit(X, y, 50);

  const norm = (w) => Math.sqrt(w.reduce((s, v) => s + v * v, 0));
  assert.ok(
    norm(wBigLambda) < norm(wSmallLambda),
    "heavier regularization should shrink weight norm"
  );
});

test("dot() computes the inner product", () => {
  assert.equal(dot([1, 2, 3], [4, 5, 6]), 1 * 4 + 2 * 5 + 3 * 6);
  assert.equal(dot([], []), 0);
});
