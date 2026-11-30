/** Maps Toast job descriptions and Sling position names to our position names. */
const POSITION_ALIASES: Record<string, string> = {
  server: "Server",
  host: "Host",
  bartender: "Bartender",
  barback: "Bar back",
  "bar back": "Bar back",
  expo: "Expo",
  busser: "Busser",
  cook: "Cook",
  dish: "Dishwasher",
  dishwasher: "Dishwasher",
};

/** Job descriptions that mark someone as excluded from the labor cap. */
const MANAGER_JOBS = new Set([
  "general manager",
  "shift manager / assistant manager",
  "owner",
  "chef",
]);

export function normalizePosition(raw: string): string | null {
  return POSITION_ALIASES[raw.trim().toLowerCase()] ?? null;
}

export function isManagerJob(raw: string): boolean {
  return MANAGER_JOBS.has(raw.trim().toLowerCase());
}

/** Phase 1 schedules front of house only. */
export const FOH_POSITIONS = ["Server", "Host", "Bartender", "Bar back", "Expo", "Busser"];
