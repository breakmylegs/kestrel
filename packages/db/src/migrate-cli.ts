import { createDb } from './client';
import { migrate } from './migrate';

const { db, close } = await createDb();
try {
  const n = await migrate(db, (m) => console.log(m));
  console.log(n ? `migrations applied: ${n}` : 'database is up to date');
} finally {
  await close();
}
