// Guard Vitest runs against accidentally connecting to the .env database.
// Runs before backend/src/config/database.ts or dotenv loads .env.
if (process.env["VITEST"] === "true") {
  const testDbUrl = process.env["TEST_DATABASE_URL"]?.trim();
  if (testDbUrl) {
    process.env["DATABASE_URL"] = testDbUrl;
  } else {
    // Set to empty string rather than deleting the key so dotenv.config()
    // sees Object.prototype.hasOwnProperty(process.env, "DATABASE_URL") === true
    // and will not repopulate DATABASE_URL from .env.
    process.env["DATABASE_URL"] = "";
  }
}
