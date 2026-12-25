import type { StatusPageSettings } from '../../shared/types.ts'
import type { Database } from './database.ts'

const defaults: StatusPageSettings = {
  title: 'Service status',
  description: '',
  enabled: true,
}

export class SettingsStore {
  readonly #db: Database

  constructor(db: Database) {
    this.#db = db
  }

  statusPage(): StatusPageSettings {
    const row = this.#db.get("SELECT value FROM settings WHERE key = 'statusPage'")
    return row ? { ...defaults, ...(JSON.parse(String(row['value'])) as Partial<StatusPageSettings>) } : defaults
  }

  saveStatusPage(settings: StatusPageSettings): void {
    this.#db.run(
      "INSERT INTO settings (key, value) VALUES ('statusPage', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
      JSON.stringify(settings),
    )
  }
}
