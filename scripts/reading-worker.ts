import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { loadEnvConfig } from "@next/env";
import { beijingDay, pruneReadingStore, readingStore, transaction } from "../src/lib/reading-store";
import { readingSchedule } from "./reading-schedule";
import { collectSearchBatch } from "./search-discovery";
import { releasedStories } from "../src/lib/reading-editions";
import { quizEntries, publishedQuizDays } from "../src/lib/quiz-edition";

loadEnvConfig(process.cwd(), false, { info() {}, error() {} });
const staticDir = process.env.READING_STATIC_DIR?.trim();
if (staticDir && !statSync(resolve(staticDir), { throwIfNoEntry: false })?.isDirectory()) {
  console.error("请先创建 READING_STATIC_DIR 指定的发布目录。");
  process.exit(1);
}
function runJob(args: string[], timeout: number, scheduleDay?: string) {
  return new Promise<boolean>(resolve => {
    const child = spawn(process.execPath, ["--import", "tsx", ...args], {
      stdio: "inherit", env: { ...process.env, ...(scheduleDay && { READING_SCHEDULE_DAY: scheduleDay }) },
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), timeout);
    child.once("error", () => {
      clearTimeout(timer);
      resolve(false);
    });
    child.once("close", code => {
      clearTimeout(timer);
      resolve(code === 0);
    });
  });
}

async function tick() {
  const now = Date.now();
  const { day, jobs } = readingSchedule(now, Boolean(staticDir));
  for (const [name, period] of jobs) {
    if (name === "hot" && !process.env.ZHIHU_ACCESS_SECRET?.trim()) continue;
    if (day !== beijingDay()) return;
    const key = [day, name, period].join("/");
    const acquired = transaction((db) => {
      if (name === "recommendation-static" && !db.prepare("SELECT 1 FROM daily_recommendations WHERE day=?").get(day)) return false;
      if (name === "static") {
        const hotJob = db.prepare("SELECT state,expires FROM jobs WHERE slot=?").get([day, "hot", period].join("/"));
        if (hotJob?.state === "running" && Number(hotJob.expires) > now) return false;
      }
      const row = db.prepare("SELECT state,expires FROM jobs WHERE slot=?").get(key);
      if (row?.state === "done" || (row && Number(row.expires) > now)) return false;
      db.prepare("INSERT OR REPLACE INTO jobs VALUES (?,'running',?)").run(key, now + 900000);
      return true;
    });
    if (!acquired) continue;
    const script = name === "static" || name === "recommendation-static" ? ["scripts/publish-static.ts"] :
      ["scripts/zhihu-mcp.ts", name === "hot" ? "--refresh" : "--" + name];
    const succeeded = await runJob(script, 300000, day);
    // After a failure, keep the previous publication and permit a retry after one hour.
    readingStore()
      .prepare("UPDATE jobs SET state=?,expires=? WHERE slot=?")
      .run(succeeded ? "done" : "failed", Date.now() + 3600000, key);
  }
}
function maintain() {
  const now = Date.now();
  const day = beijingDay(now);
  if (new Date(now + 8 * 3600000).getUTCHours() !== 4) return;
  const key = [day, "maintenance", "4"].join("/");
  const acquired = transaction((db) => {
    const row = db.prepare("SELECT state FROM jobs WHERE slot=?").get(key);
    if (row?.state === "done") return false;
    db.prepare("INSERT OR REPLACE INTO jobs VALUES (?,'running',?)").run(key, now + 900000);
    return true;
  });
  if (!acquired) return;
  try {
    const removed = pruneReadingStore(now);
    const backupDir = resolve(process.env.BACKUP_DIR || ".cache/backups");
    mkdirSync(backupDir, { recursive: true });
    const backupFile = resolve(backupDir, "reading-" + day + ".sqlite");
    readingStore().exec("VACUUM INTO '" + backupFile.replace(/'/g, "''") + "'");
    for (const name of readdirSync(backupDir)) {
      const date = name.match(/^reading-(\d{4}-\d{2}-\d{2})\.sqlite$/)?.[1];
      if (date && Date.parse(date) < now - 7 * 86_400_000) rmSync(resolve(backupDir, name), { force: true });
    }
    if (day.endsWith("-01")) {
      const db = readingStore();
      db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      db.exec("VACUUM");
      db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    }
    readingStore().prepare("UPDATE jobs SET state='done',expires=? WHERE slot=?").run(now + 86400000, key);
    console.log("清理过期数据", removed);
  } catch {
    readingStore().prepare("UPDATE jobs SET state='failed',expires=? WHERE slot=?").run(now + 3600000, key);
    console.error("清理任务暂不可用，下次再试。");
  }
}

async function maintainQuiz() {
  const now = Date.now();
  const day = beijingDay(now);
  const target = Number(process.env.QUIZ_DAILY_TARGET ?? 40);
  if (!process.env.DEEPSEEK_API_KEY?.trim() || !Number.isSafeInteger(target) || target <= 0) return;
  const have = Number((readingStore().prepare("SELECT COUNT(*) AS n FROM quiz_items WHERE day=?").get(day) as { n?: number })?.n ?? 0);
  const key = [day, "quiz", "daily"].join("/");
  const previousJob = readingStore().prepare("SELECT expires FROM jobs WHERE slot=?").get(key);
  if (previousJob && Number(previousJob.expires) > now) return;
  if (have >= target && publishedQuizDays().includes(day)) {
    const pool = releasedStories();
    const quizzes = quizEntries(pool, day);
    if (quizzes.length >= target) return;
  }
  const acquired = transaction((db) => {
    const row = db.prepare("SELECT state,expires FROM jobs WHERE slot=?").get(key);
    if (row && Number(row.expires) > now) return false;
    db.prepare("INSERT OR REPLACE INTO jobs VALUES (?,'running',?)").run(key, now + 900000);
    return true;
  });
  if (!acquired) return;
  const succeeded = await runJob(["scripts/build-quiz.ts"], 600000);
  const after = Number((readingStore().prepare("SELECT COUNT(*) AS n FROM quiz_items WHERE day=?").get(day) as { n?: number })?.n ?? 0);
  const wait = after > have ? 300_000 : 3_600_000;
  readingStore()
    .prepare("UPDATE jobs SET state=?,expires=? WHERE slot=?")
    .run(succeeded ? "done" : "failed", Date.now() + wait, key);
}

let busy = false;
async function safeTick() {
  if (busy) return;
  busy = true;
  try {
    maintain();
    const secret = process.env.ZHIHU_ACCESS_SECRET?.trim();
    const jobs = await Promise.allSettled([tick(), secret ? collectSearchBatch(secret) : undefined]);
    if (jobs.some(job => job.status === "rejected")) console.error("采集或发布任务暂不可用，上期选读继续供应。");
  } catch {
    console.error("采集任务暂不可用，上期选读继续供应。");
  } finally {
    busy = false;
  }
}
function schedule() {
  void safeTick();
  void maintainQuiz().catch(() => console.error("猜一猜补题暂时失败，下次再试。"));
}

schedule();
if (!process.argv.includes("--once")) setInterval(schedule, 60000);
