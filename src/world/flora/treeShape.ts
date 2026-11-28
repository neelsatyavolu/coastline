/** How one tree differs from its neighbours, drawn from its tint so it never changes. */
export function treeShape(tint: number): { readonly variant: 0 | 1; readonly depth: number } {
  const pick = (tint * 17.31) % 1;
  const stretch = 0.78 + 0.4 * ((tint * 29.77) % 1);
  // A negative depth mirrors the tree, which doubles the silhouettes at no cost.
  return { variant: pick < 0.5 ? 0 : 1, depth: (tint * 43.13) % 1 < 0.5 ? -stretch : stretch };
}
