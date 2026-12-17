// A reading rounded to one decimal, as the dashboard shows it. Rounding a
// small negative value gives "0.0", not "-0.0".
export function oneDecimal(value: number): string {
  const text = value.toFixed(1);
  return text === "-0.0" ? "0.0" : text;
}
