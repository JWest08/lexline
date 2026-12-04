// src/tracking/mathutil.js — Tracking (pure, no DOM)
//
// Minimal linear algebra for ridge regression (features -> screen Y).
// Small dimensionality (~5 features), so a plain Gaussian-elimination solve is fine.
// Ported verbatim from experiments/measurement/js/mathutil.js.

// Solve (X^T X + lambda I) w = X^T y  for w.
// X: array of feature rows (n x d). y: array (n). Returns w (length d).
export function ridgeFit(X, y, lambda = 1e-3) {
  const n = X.length;
  const d = X[0].length;
  // A = X^T X + lambda I  (d x d)
  const A = Array.from({ length: d }, () => new Float64Array(d));
  const b = new Float64Array(d);
  for (let i = 0; i < n; i++) {
    const xi = X[i];
    const yi = y[i];
    for (let a = 0; a < d; a++) {
      b[a] += xi[a] * yi;
      const xa = xi[a];
      for (let c = 0; c < d; c++) A[a][c] += xa * xi[c];
    }
  }
  for (let a = 0; a < d; a++) A[a][a] += lambda;
  return solve(A, b);
}

// Gaussian elimination with partial pivoting. A: d x d (mutated), b: length d.
function solve(A, b) {
  const d = b.length;
  const M = A.map((row, i) => Float64Array.from([...row, b[i]]));
  for (let col = 0; col < d; col++) {
    // pivot
    let piv = col;
    for (let r = col + 1; r < d; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    [M[col], M[piv]] = [M[piv], M[col]];
    const p = M[col][col] || 1e-12;
    for (let c = col; c <= d; c++) M[col][c] /= p;
    for (let r = 0; r < d; r++) {
      if (r === col) continue;
      const f = M[r][col];
      if (f === 0) continue;
      for (let c = col; c <= d; c++) M[r][c] -= f * M[col][c];
    }
  }
  return Array.from({ length: d }, (_, i) => M[i][d]);
}

export function dot(w, x) {
  let s = 0;
  for (let i = 0; i < w.length; i++) s += w[i] * x[i];
  return s;
}
