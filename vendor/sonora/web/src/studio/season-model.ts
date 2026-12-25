export type Season = 'snow' | 'fireworks';

/** Heiligabend bis zweiter Feiertag: Schnee. Silvesterabend und Neujahr: Feuerwerk. */
export function seasonFor(date: Date): Season | null {
  const day = date.getDate();
  if (date.getMonth() === 11) {
    if (day >= 24 && day <= 26) return 'snow';
    if (day === 31 && date.getHours() >= 18) return 'fireworks';
  }
  return date.getMonth() === 0 && day === 1 ? 'fireworks' : null;
}

export interface Flake {
  x: number;
  y: number;
  radius: number;
  sway: number;
}

export function createFlakes(
  count: number,
  random: () => number = Math.random,
): Flake[] {
  return Array.from({ length: count }, () => ({
    x: random(),
    y: random(),
    radius: 0.8 + random() ** 2 * 2.6,
    sway: random() * Math.PI * 2,
  }));
}

/** Große Flocken fallen schneller, der Bass schiebt sie wie ein Windstoß. */
export function moveFlake(
  flake: Flake,
  seconds: number,
  timeSec: number,
  bass: number,
): void {
  flake.y += (0.018 + flake.radius * 0.014) * seconds;
  flake.x +=
    (Math.sin(timeSec * 0.6 + flake.sway) * 0.012 + bass * 0.05) * seconds;
  if (flake.y > 1.02) flake.y = -0.02;
  if (flake.x > 1.02) flake.x = -0.02;
  else if (flake.x < -0.02) flake.x = 1.02;
}

export interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  hue: number;
}

export const MAX_SPARKS = 900;

/** Eine Kugel aus Funken; `power` 0–1 macht sie größer und dichter. */
export function burst(
  x: number,
  y: number,
  power: number,
  hue: number,
  random: () => number = Math.random,
): Spark[] {
  const count = Math.round(60 + power * 80);
  return Array.from({ length: count }, (_, index) => {
    const angle = (index / count) * Math.PI * 2;
    const speed = (150 + power * 260) * (0.12 + 0.88 * Math.sqrt(random()));
    return {
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      age: 0,
      life: 1.2 + random() * 1.1,
      // Jede vierte Spur in einer zweiten Farbe.
      hue: hue + (index % 4 === 0 ? 150 : 0) + (random() - 0.5) * 26,
    };
  });
}

/** Funken bremsen in der Luft und sinken; verglühte fallen weg. */
export function moveSparks(sparks: readonly Spark[], seconds: number): Spark[] {
  const drag = Math.exp(-1.7 * seconds);
  return sparks.filter((spark) => {
    spark.age += seconds;
    spark.vx *= drag;
    spark.vy = spark.vy * drag + 46 * seconds;
    spark.x += spark.vx * seconds;
    spark.y += spark.vy * seconds;
    return spark.age < spark.life;
  });
}
