/**
 * Shift classification, in one place. A shift is classified by its start time:
 * before 2:00p is day, 2:00p to 3:59p is a mid, 4:00p or later is night.
 * A mid counts toward both the day and the night minimums; a night shift that
 * starts at 4:00p or later counts toward night only.
 */
export type ShiftKind = "day" | "mid" | "night";

export const MID_START_MIN = 14 * 60;
export const NIGHT_START_MIN = 16 * 60;

export const shiftOf = (startMin: number): ShiftKind =>
  startMin < MID_START_MIN ? "day" : startMin < NIGHT_START_MIN ? "mid" : "night";

/** Which of the two standard shifts' minimums a shift counts toward. */
export const countsToward = (shift: ShiftKind): ("day" | "night")[] =>
  shift === "mid" ? ["day", "night"] : [shift];
