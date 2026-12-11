/** Runs once when the server starts. */
export async function register() {
  // The daily District 04 records import needs the database, so only in the Node.js server (not tests or edge).
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startAreaSchedule } = await import("./lib/area");
    startAreaSchedule();
  }
}
