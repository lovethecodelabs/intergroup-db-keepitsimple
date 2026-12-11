/** Runs once when the server starts. */
export async function register() {
  // The daily District 04 records import needs the database, so only in the Node.js server (not tests or edge).
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { appBase, appUrlIsLocal } = await import("./lib/format");
    if (process.env.NODE_ENV === "production" && appUrlIsLocal()) {
      console.warn(
        `WARNING: APP_URL is ${process.env.APP_URL ? `"${process.env.APP_URL}"` : "not set"}. Sign-in emails will use the visitor's address, ` +
          `but the feed's feedback_url links will point at ${appBase()}. Set APP_URL=https://ls-l.work/intergroup in .env.local and restart.`,
      );
    }
    const { startAreaSchedule } = await import("./lib/area");
    startAreaSchedule();
  }
}
