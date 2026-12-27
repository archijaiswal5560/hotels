export const config = {
  apiKey: process.env.HOTEL_API_KEY || "",
  apiBase: (process.env.HOTEL_API_BASE || "https://ai-interview.azzurrohotels.com/api/hotel/v1").replace(/\/+$/, ""),
  pollIntervalMs: Number(process.env.POLL_INTERVAL_MS || 1500),
  minRequestGapMs: 260, // <= ~3.8 req/s to stay safely under 5 req/s
  maxCleaners: 2,
  maxRepairWorkers: 1,
  roomTypesOrder: ["single", "double", "family"],
  validTopics: [
    "room_problem",
    "noise",
    "late_arrival",
    "early_checkin",
    "refund",
    "lost_property",
    "safety",
    "question",
  ],
};

if (!config.apiKey) {
  console.error("ERROR: HOTEL_API_KEY is missing. Set it in .env");
  process.exit(1);
}
