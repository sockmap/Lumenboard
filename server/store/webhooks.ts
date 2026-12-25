import type { Delivery, DeliveryState, Webhook } from '../../shared/types.ts'
import type { Database, Row } from './database.ts'

export interface PendingDelivery extends Delivery {
  body: string
}

function toWebhook(row: Row): Webhook {
  return {
    id: Number(row['id']),
    name: String(row['name']),
    url: String(row['url']),
    secret: String(row['secret']),
    enabled: row['enabled'] === 1,
    createdAt: Number(row['created_at']),
  }
}

function toDelivery(row: Row): Delivery {
  return {
    id: Number(row['id']),
    webhookId: Number(row['webhook_id']),
    event: String(row['event']),
    state: String(row['state']) as DeliveryState,
    attempts: Number(row['attempts']),
    nextAttemptAt: row['next_attempt_at'] as number | null,
    lastStatus: row['last_status'] as number | null,
    lastError: row['last_error'] as string | null,
    createdAt: Number(row['created_at']),
    finishedAt: row['finished_at'] as number | null,
  }
}

export class WebhookStore {
  readonly #db: Database

  constructor(db: Database) {
    this.#db = db
  }

  list(): Webhook[] {
    return this.#db.all('SELECT * FROM webhooks ORDER BY id').map(toWebhook)
  }

  find(id: number): Webhook | null {
    const row = this.#db.get('SELECT * FROM webhooks WHERE id = ?', id)
    return row ? toWebhook(row) : null
  }

  create(name: string, url: string, secret: string, now: number): number {
    return this.#db.run(
      'INSERT INTO webhooks (name, url, secret, created_at) VALUES (?, ?, ?, ?)',
      name,
      url,
      secret,
      now,
    ).id
  }

  update(id: number, name: string, url: string, enabled: boolean): void {
    this.#db.run('UPDATE webhooks SET name = ?, url = ?, enabled = ? WHERE id = ?', name, url, enabled ? 1 : 0, id)
  }

  remove(id: number): boolean {
    return this.#db.run('DELETE FROM webhooks WHERE id = ?', id).changes > 0
  }

  enqueue(webhookId: number, event: string, body: string, now: number): number {
    return this.#db.run(
      'INSERT INTO deliveries (webhook_id, event, body, next_attempt_at, created_at) VALUES (?, ?, ?, ?, ?)',
      webhookId,
      event,
      body,
      now,
      now,
    ).id
  }

  enqueueForAll(event: string, body: string, now: number): void {
    for (const webhook of this.list()) {
      if (webhook.enabled) this.enqueue(webhook.id, event, body, now)
    }
  }

  deliveries(webhookId: number, limit: number): Delivery[] {
    return this.#db
      .all('SELECT * FROM deliveries WHERE webhook_id = ? ORDER BY id DESC LIMIT ?', webhookId, limit)
      .map(toDelivery)
  }

  due(now: number, limit: number): PendingDelivery[] {
    return this.#db
      .all(
        "SELECT * FROM deliveries WHERE state = 'pending' AND next_attempt_at <= ? ORDER BY next_attempt_at, id LIMIT ?",
        now,
        limit,
      )
      .map((row) => ({ ...toDelivery(row), body: String(row['body']) }))
  }

  nextDueAfter(now: number): number | null {
    const row = this.#db.get(
      "SELECT MIN(next_attempt_at) AS due FROM deliveries WHERE state = 'pending' AND next_attempt_at > ?",
      now,
    )
    return (row?.['due'] as number | null | undefined) ?? null
  }

  markDelivered(id: number, status: number, now: number): void {
    this.#db.run(
      `UPDATE deliveries SET state = 'delivered', attempts = attempts + 1, next_attempt_at = NULL,
       last_status = ?, last_error = NULL, finished_at = ? WHERE id = ?`,
      status,
      now,
      id,
    )
  }

  markAttemptFailed(id: number, status: number | null, error: string, retryAt: number | null, now: number): void {
    this.#db.run(
      `UPDATE deliveries SET state = ?, attempts = attempts + 1, next_attempt_at = ?,
       last_status = ?, last_error = ?, finished_at = ? WHERE id = ?`,
      retryAt === null ? 'failed' : 'pending',
      retryAt,
      status,
      error,
      retryAt === null ? now : null,
      id,
    )
  }

  requeue(id: number, now: number): number | null {
    const row = this.#db.get('SELECT webhook_id FROM deliveries WHERE id = ?', id)
    if (!row) return null
    this.#db.run(
      `UPDATE deliveries SET state = 'pending', attempts = 0, next_attempt_at = ?, finished_at = NULL
       WHERE id = ? AND state <> 'pending'`,
      now,
      id,
    )
    return Number(row['webhook_id'])
  }

  prune(before: number): void {
    this.#db.run("DELETE FROM deliveries WHERE state <> 'pending' AND created_at < ?", before)
  }
}
