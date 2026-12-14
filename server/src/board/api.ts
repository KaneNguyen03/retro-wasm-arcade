export let boardGen = 0;

export function invalidate(): void {
  boardGen += 1;
}
