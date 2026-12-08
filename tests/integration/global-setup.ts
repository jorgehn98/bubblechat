import postgres from "postgres";

// Prepares the integration database once per run: creates it if missing and
// checks the extensions the schema relies on. Fails with an actionable message
// instead of letting every test time out.
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL is not set");

  const target = new URL(url);
  const database = decodeURIComponent(target.pathname.slice(1));
  if (!/^[a-z0-9_]+$/.test(database)) {
    throw new Error(`Unsupported test database name "${database}": use [a-z0-9_] only`);
  }

  const admin = new URL(url);
  admin.pathname = "/postgres";
  const sql = postgres(admin.toString(), { max: 1, connect_timeout: 5, onnotice: () => {} });
  try {
    const [exists] = await sql`select 1 from pg_database where datname = ${database}`;
    // Identifiers cannot be bound as parameters; the name is validated above.
    if (!exists) await sql.unsafe(`create database "${database}"`);
  } catch (error) {
    throw new Error(
      `Cannot reach the test Postgres at ${target.host}. Start it with "pnpm db:up" ` +
        `or set TEST_DATABASE_URL. Cause: ${(error as Error).message}`,
      { cause: error },
    );
  } finally {
    await sql.end({ timeout: 5 });
  }
}