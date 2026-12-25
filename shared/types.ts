export type MonitorKind = 'http' | 'tcp' | 'tls'
export type Outcome = 'ok' | 'degraded' | 'down'
export type MonitorStatus = 'pending' | 'up' | 'degraded' | 'down' | 'paused'
export type Severity = 'degraded' | 'outage'
export type Range = '1h' | '24h' | '7d' | '30d'

export interface MonitorConfig {
  name: string
  kind: MonitorKind
  target: string
  port: number
  method: 'GET' | 'HEAD'
  expectedStatus: string
  keyword: string
  followRedirects: boolean
  verifyCertificate: boolean
  warnDays: number
  slowMs: number
  intervalSeconds: number
  timeoutMs: number
  retries: number
  failureThreshold: number
  recoveryThreshold: number
  isPublic: boolean
}

export interface StripCell {
  start: number
  ok: number
  degraded: number
  down: number
}

export interface MonitorSummary {
  id: number
  config: MonitorConfig
  status: MonitorStatus
  statusSince: number
  suspect: boolean
  flapping: boolean
  lastCheckAt: number | null
  lastLatencyMs: number | null
  lastMessage: string | null
  certExpiresAt: number | null
  openIncidentId: number | null
  uptime: number | null
  strip: StripCell[]
}

export interface CheckRecord {
  id: number
  at: number
  outcome: Outcome
  latencyMs: number | null
  statusCode: number | null
  message: string
  attempts: number
}

export interface UptimeFigures {
  day: number | null
  week: number | null
  month: number | null
  quarter: number | null
}

export interface DayCell {
  day: string
  ok: number
  degraded: number
  down: number
}

export interface LatencyPoint {
  start: number
  p50: number | null
  p95: number | null
  checks: number
  failures: number
}

export interface MonitorDetail extends MonitorSummary {
  uptimes: UptimeFigures
  days: DayCell[]
  recentChecks: CheckRecord[]
  incidents: Incident[]
  createdAt: number
}

export type IncidentEventKind =
  | 'opened'
  | 'escalated'
  | 'eased'
  | 'flapping'
  | 'acknowledged'
  | 'note'
  | 'resolved'

export interface IncidentEvent {
  id: number
  at: number
  kind: IncidentEventKind
  message: string
  isPublic: boolean
}

export interface Incident {
  id: number
  monitorId: number
  monitorName: string
  severity: Severity
  cause: string
  openedAt: number
  acknowledgedAt: number | null
  resolvedAt: number | null
}

export interface IncidentDetail extends Incident {
  events: IncidentEvent[]
}

export interface Webhook {
  id: number
  name: string
  url: string
  secret: string
  enabled: boolean
  createdAt: number
}

export type DeliveryState = 'pending' | 'delivered' | 'failed'

export interface Delivery {
  id: number
  webhookId: number
  event: string
  state: DeliveryState
  attempts: number
  nextAttemptAt: number | null
  lastStatus: number | null
  lastError: string | null
  createdAt: number
  finishedAt: number | null
}

export interface StatusPageSettings {
  title: string
  description: string
  enabled: boolean
}

export interface SettingsView {
  statusPage: StatusPageSettings
  allowedNetworks: string[]
  retentionDays: number
}

export interface SessionView {
  setupRequired: boolean
  setupCodeRequired: boolean
  username: string | null
  csrfToken: string | null
}

export interface PublicMonitor {
  name: string
  status: MonitorStatus
  uptime: number | null
  days: DayCell[]
}

export interface PublicIncident {
  id: number
  monitorName: string
  severity: Severity
  openedAt: number
  resolvedAt: number | null
  updates: { at: number; kind: IncidentEventKind; message: string }[]
}

export interface PublicStatus {
  title: string
  description: string
  generatedAt: number
  monitors: PublicMonitor[]
  incidents: PublicIncident[]
}

export type Topic = 'monitors' | 'incidents' | 'webhooks' | 'settings'

export interface LiveMessage {
  topic: Topic
  id: number | null
}

export interface ApiError {
  error: string
  fields?: Record<string, string>
  retryAfterSeconds?: number
}
