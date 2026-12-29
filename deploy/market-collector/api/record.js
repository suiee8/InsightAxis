import { handleSchedule } from "@vercel/schedules";
import { put } from "@vercel/blob";
import { collect } from "../market.js";

export const POST = handleSchedule(async () => {
  const { key, compressed, summary } = await collect(Date.now());
  await put(key, compressed, {
    access: "private", allowOverwrite: true, addRandomSuffix: false,
    contentType: "application/gzip", cacheControlMaxAge: 60
  });
  console.log(JSON.stringify(summary));
  if (summary.missing) throw new Error("Incomplete minute window. Review the saved gap counts.");
});
