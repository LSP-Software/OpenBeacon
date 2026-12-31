export const shortestLongitudeBounds = (longitudes: readonly number[]) => {
  const sorted = [...new Set(longitudes)].sort((left, right) => left - right);
  const [first = 0] = sorted;
  const last = sorted.at(-1) ?? first;

  let largestGap = Number.NEGATIVE_INFINITY;
  let bounds = { east: first, west: first };
  let previous = first;

  for (const longitude of sorted) {
    const gap = longitude - previous;
    if (gap > largestGap) {
      largestGap = gap;
      bounds = { east: previous, west: longitude };
    }
    previous = longitude;
  }

  if (first + 360 - last > largestGap) {
    return { east: last, west: first };
  }

  return bounds;
};
