import type { Pool } from "pg";
export async function deliver(pool: Pool, id: string) {
  // No job can choose an owner or a revision. Those come from the outbox row.
  const result = await pool.query(
    `
 WITH event AS (
 UPDATE finance_outbox SET delivered_at=now()
 WHERE id=$1 AND delivered_at IS NULL RETURNING id,owner,revision
 )
 INSERT INTO finance_notifications(id,owner,revision) SELECT id,owner,revision FROM event
 ON CONFLICT(id) DO NOTHING RETURNING id`,
    [id],
  );
  return result.rowCount === 1;
}
