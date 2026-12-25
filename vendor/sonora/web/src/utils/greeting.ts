export function getTimeOfDayGreeting(
  hour: number = new Date().getHours(),
): string {
  if (hour < 11) return 'Guten Morgen';
  if (hour < 18) return 'Guten Tag';
  return 'Guten Abend';
}
