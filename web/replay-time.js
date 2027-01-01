export const localISO = (time) => new Date(time - new Date(time).getTimezoneOffset()*60_000).toISOString().slice(0,19);

export function occurrences(value) {
  const first = Date.parse(value);
  if (!Number.isFinite(first)) return [];
  const wall = value.length === 16 ? value + ":00" : value;
  if (localISO(first) !== wall) return []; // Spring gap
  const offset = time => new Date(time).getTimezoneOffset();
  const delta = offset(first + 86400000) - offset(first);
  const second = first + delta * 60000;
  return delta > 0 && localISO(second) === wall ? [first, second] : [first];
}
