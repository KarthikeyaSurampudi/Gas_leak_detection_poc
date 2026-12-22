/** sigmoid(logits) × validmask, rounded to float32 like PyTorch. */
export function probabilityFromLogits(
  logits: ArrayLike<number>,
  validmask: ArrayLike<number>,
): Float32Array {
  const probability = new Float32Array(logits.length);
  for (let i = 0; i < probability.length; i++) {
    const p = Math.fround(1 / (1 + Math.exp(-logits[i])));
    probability[i] = validmask[i] ? p : 0;
  }
  return probability;
}
