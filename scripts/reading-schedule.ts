import { beijingDay } from "../src/lib/reading-store";

export function readingSchedule(now: number, publishStatic: boolean) {
  const local = new Date(now + 8 * 3600000);
  const hour = local.getUTCHours();
  // Use the same job keys whether the worker also exports static data or not.
  const slot = local.getUTCMinutes() < 30 ? String(hour) : `${hour}:30`;
  const jobs = [["recommended", "daily"]];
  if (publishStatic) jobs.push(["recommendation-static", "daily"]);
  if (hour === 23 && local.getUTCMinutes() >= 30) jobs.push(["prepare-recommended", "daily"]);
  jobs.push(["hot", slot]);
  if (publishStatic) jobs.push(["static", slot]);
  return { day: beijingDay(now), jobs };
}
