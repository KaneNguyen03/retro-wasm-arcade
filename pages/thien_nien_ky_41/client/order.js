export const rank = async (list, roll, tie) => {
  const sum = await roll(list), out = [];
  const total = p => sum[list.indexOf(p)];
  for (const v of [...new Set(sum)].sort((x, y) => y - x)) {
    const same = list.filter(p => total(p) == v);
    if (same.length > 1) {
      await tie(v, same);
      out.push(...await rank(same, roll, tie));
    } else out.push(...same);
  }
  return out;
};
