// Vitest global setup: say once, visibly, when the database tests in lib/db are
// skipped because DATABASE_URL is not set. (A console.warn inside a test file is
// hidden by vitest's default reporter.)
export default function setup() {
  if (!process.env.DATABASE_URL) {
    console.log('\nDATABASE_URL is not set: the database tests in lib/db are skipped (run npm run db:up, then npm run test:db).\n');
  }
}
