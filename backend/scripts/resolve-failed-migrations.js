// Runs before every start. A migration that stopped half way leaves the database between two shapes. It used to be
// erased from the record here and run again by itself, on customers' money and data. Now the start stops and says what
// to do: a person looks, and there is a backup to go back to (DEPLOY.md, "Backups").
const { Client } = require("pg");

/** What to print when migrations are unfinished; null when there are none. */
function unfinishedMessage(rows) {
  if (!rows.length) return null;
  return [
    `[Migrations] ${rows.length} migration(s) did not finish. The server is not started:`,
    ...rows.map((r) => `  - ${r.migration_name} (started ${r.started_at})`),
    "[Migrations] Take a backup, look at what the migration did, then mark it with ONE of:",
    "  npx prisma migrate resolve --rolled-back <name>   (nothing of it is left: it will run again)",
    "  npx prisma migrate resolve --applied <name>       (all of it is there)",
  ].join("\n");
}

async function checkMigrations(client) {
  const table = await client.query(
    `SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = '_prisma_migrations'`,
  );
  if (table.rowCount === 0) return null;
  const { rows } = await client.query(
    `SELECT migration_name, started_at FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL`,
  );
  return unfinishedMessage(rows);
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) return console.log("[Migrations] DATABASE_URL not set; check skipped.");
  const config = { connectionString: url };
  if (url.includes("sslmode=") || url.includes("supabase") || url.includes("rds")) config.ssl = { rejectUnauthorized: false };
  const client = new Client(config);
  let stop = null;
  try {
    await client.connect();
    stop = await checkMigrations(client);
  } catch (error) {
    // the check itself failed: `prisma migrate deploy` comes next, and refuses an unfinished migration too
    console.warn("[Migrations] Could not check:", error.message);
  } finally {
    await client.end().catch(() => {});
  }
  if (stop) {
    console.error(stop);
    process.exit(1);
  }
}

if (require.main === module) main();
module.exports = { checkMigrations, unfinishedMessage };
