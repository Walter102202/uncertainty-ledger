// Forge SQL schema. Runs in the queue consumer when it receives { t: 'migrate' }: it is queued by the install
// and upgrade events, and by the hourly scheduledTrigger (a minor version does not fire the upgrade event).
//
// Schema rules:
// - No foreign keys or transactions: whatever must be atomic is a single statement backed by a unique key or by
//   a conditional UPDATE (see store.ts).
// - INT ids (BIGINT comes back as text in Forge). store.ts assigns them as MAX(id) + 1 with a retry on collision, so they
//   grow in the order they are saved, also on TiDB (its AUTO_INCREMENT only grows within a single server).
// - Dates as text: they come back identical. The ones that are compared (lock, pending request) are written by store.ts with
//   toISOString, so text order is time order.
// - utf8mb4_bin collation on every table: exact comparisons, as on TiDB, whatever the database default says.
// - Idempotent DDL (IF NOT EXISTS). A migration already applied is never changed: a change is a new migration.
//   (v007, v008 and v012 were changed on 2026-12-08, before any installation applied them.)
import { migrationRunner } from '@forge/sql';

const TABLE_OPTIONS = 'DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin';

export const MIGRATIONS: [name: string, ddl: string][] = [
  ['v001_setting', `CREATE TABLE IF NOT EXISTS setting (
    setting_name VARCHAR(64) NOT NULL,
    setting_value MEDIUMTEXT NOT NULL,
    PRIMARY KEY (setting_name)
  ) ${TABLE_OPTIONS}`],
  ['v002_component', `CREATE TABLE IF NOT EXISTS component (
    epic VARCHAR(100) NOT NULL,
    is_sample TINYINT NOT NULL,
    state VARCHAR(16) NOT NULL,
    data MEDIUMTEXT NOT NULL,
    queued_at VARCHAR(40) NULL,
    queued_prev VARCHAR(16) NULL,
    PRIMARY KEY (epic),
    KEY idx_component_sample (is_sample, epic)
  ) ${TABLE_OPTIONS}`],
  ['v003_epic_lock', `CREATE TABLE IF NOT EXISTS epic_lock (
    epic VARCHAR(100) NOT NULL,
    lock_token VARCHAR(255) NULL,
    locked_at VARCHAR(40) NULL,
    dirty TINYINT NOT NULL DEFAULT 0,
    PRIMARY KEY (epic)
  ) ${TABLE_OPTIONS}`],
  ['v004_evaluation', `CREATE TABLE IF NOT EXISTS evaluation (
    id INT NOT NULL,
    epic VARCHAR(100) NOT NULL,
    evaluated_at TEXT NOT NULL,
    model TEXT NOT NULL,
    reason VARCHAR(16) NOT NULL,
    input_hash TEXT NOT NULL,
    evaluation MEDIUMTEXT NOT NULL,
    input_tokens INT NOT NULL,
    output_tokens INT NOT NULL,
    PRIMARY KEY (id),
    KEY idx_evaluation_epic (epic)
  ) ${TABLE_OPTIONS}`],
  ['v005_ledger', `CREATE TABLE IF NOT EXISTS ledger (
    id INT NOT NULL,
    epic VARCHAR(100) NOT NULL,
    n INT NOT NULL,
    issue VARCHAR(100) NOT NULL,
    kind VARCHAR(16) NOT NULL,
    body MEDIUMTEXT NOT NULL,
    author_key TEXT NOT NULL,
    author_name TEXT NOT NULL,
    jira_date TEXT NULL,
    source_id VARCHAR(512) NOT NULL,
    supersedes INT NULL,
    captured_at TEXT NOT NULL,
    content_hash CHAR(64) NOT NULL,
    prev_hash CHAR(64) NOT NULL,
    row_hash CHAR(64) NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_ledger_epic_n (epic, n),
    UNIQUE KEY uq_ledger_content (epic, kind, source_id, content_hash),
    KEY idx_ledger_issue (issue),
    KEY idx_ledger_source (source_id)
  ) ${TABLE_OPTIONS}`],
  ['v006_question', `CREATE TABLE IF NOT EXISTS question (
    id INT NOT NULL,
    epic VARCHAR(100) NOT NULL,
    issue VARCHAR(100) NOT NULL,
    test_key VARCHAR(32) NOT NULL,
    body MEDIUMTEXT NOT NULL,
    status VARCHAR(16) NOT NULL,
    outcome VARCHAR(16) NULL,
    asked_at TEXT NOT NULL,
    asked_of_key VARCHAR(255) NULL,
    asked_of_name TEXT NULL,
    comment_id TEXT NULL,
    PRIMARY KEY (id),
    KEY idx_question_epic (epic),
    KEY idx_question_issue (issue),
    KEY idx_question_status (status),
    KEY idx_question_asked_of (asked_of_key)
  ) ${TABLE_OPTIONS}`],
  ['v007_hours', `CREATE TABLE IF NOT EXISTS hours (
    epic VARCHAR(100) NOT NULL,
    batch_id INT NOT NULL,
    seq INT NOT NULL,
    issue TEXT NOT NULL,
    worklog_id TEXT NOT NULL,
    person_key TEXT NOT NULL,
    person_name TEXT NOT NULL,
    started TEXT NOT NULL,
    started_year INT NOT NULL,
    seconds DOUBLE NOT NULL,
    PRIMARY KEY (epic, batch_id, seq),
    KEY idx_hours_year (started_year)
  ) ${TABLE_OPTIONS}`],
  ['v008_hours_current', `CREATE TABLE IF NOT EXISTS hours_current (
    epic VARCHAR(100) NOT NULL,
    batch_id INT NOT NULL,
    PRIMARY KEY (epic)
  ) ${TABLE_OPTIONS}`],
  ['v009_rate', `CREATE TABLE IF NOT EXISTS rate (
    person VARCHAR(255) NOT NULL,
    person_name TEXT NOT NULL,
    hourly_cost_cents DOUBLE NOT NULL,
    rate_class VARCHAR(16) NOT NULL,
    PRIMARY KEY (person)
  ) ${TABLE_OPTIONS}`],
  ['v010_link', `CREATE TABLE IF NOT EXISTS link (
    id INT NOT NULL,
    epic VARCHAR(100) NOT NULL,
    issue VARCHAR(100) NOT NULL,
    kind VARCHAR(16) NOT NULL,
    item_hash CHAR(64) NOT NULL,
    data MEDIUMTEXT NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_link_item (epic, issue, kind, item_hash)
  ) ${TABLE_OPTIONS}`],
  ['v011_frozen', `CREATE TABLE IF NOT EXISTS frozen (
    id INT NOT NULL,
    fiscal_year INT NOT NULL,
    run_mode VARCHAR(8) NOT NULL,
    data MEDIUMTEXT NOT NULL,
    heads MEDIUMTEXT NOT NULL,
    PRIMARY KEY (id),
    KEY idx_frozen_year_mode (fiscal_year, run_mode)
  ) ${TABLE_OPTIONS}`],
  ['v012_usage_bucket', `CREATE TABLE IF NOT EXISTS usage_bucket (
    bucket VARCHAR(16) NOT NULL,
    total INT NOT NULL,
    PRIMARY KEY (bucket)
  ) ${TABLE_OPTIONS}`],
  ['v013_token_day', `CREATE TABLE IF NOT EXISTS token_day (
    day_key VARCHAR(16) NOT NULL,
    input_tokens BIGINT NOT NULL,
    output_tokens BIGINT NOT NULL,
    PRIMARY KEY (day_key)
  ) ${TABLE_OPTIONS}`],
  ['v014_op', `CREATE TABLE IF NOT EXISTS op (
    op_id VARCHAR(255) NOT NULL,
    done TINYINT NOT NULL,
    result MEDIUMTEXT NULL,
    PRIMARY KEY (op_id)
  ) ${TABLE_OPTIONS}`],
  ['v015_job', `CREATE TABLE IF NOT EXISTS job (
    id INT NOT NULL,
    kind VARCHAR(16) NOT NULL,
    job_key VARCHAR(255) NOT NULL,
    status VARCHAR(16) NOT NULL,
    data MEDIUMTEXT NULL,
    progress TEXT NOT NULL,
    error_text TEXT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_job_kind_key (kind, job_key)
  ) ${TABLE_OPTIONS}`],
  ['v016_job_item', `CREATE TABLE IF NOT EXISTS job_item (
    job_id INT NOT NULL,
    item INT NOT NULL,
    saved TINYINT NOT NULL,
    result MEDIUMTEXT NULL,
    PRIMARY KEY (job_id, item)
  ) ${TABLE_OPTIONS}`],
  ['v017_usage_day', `CREATE TABLE IF NOT EXISTS usage_day (
    bucket VARCHAR(16) NOT NULL,
    day_key VARCHAR(16) NOT NULL,
    n INT NOT NULL,
    PRIMARY KEY (bucket, day_key)
  ) ${TABLE_OPTIONS}`],
  ['v018_hours_batch', `CREATE TABLE IF NOT EXISTS hours_batch (
    id INT NOT NULL,
    epic VARCHAR(100) NOT NULL,
    PRIMARY KEY (id)
  ) ${TABLE_OPTIONS}`],
];

/**
 * Applies the missing migrations. Retries for `deadlineMs` (60 s, as the Forge docs ask: the limit of 25 DDL
 * per minute can cut a run short) and then throws the last error: the consumer catches it and the next hour
 * tries again.
 */
export async function runMigrations(o: { deadlineMs?: number; pauseMs?: number } = {}): Promise<void> {
  const deadline = Date.now() + (o.deadlineMs ?? 60_000);
  let runner = migrationRunner;
  for (const [name, ddl] of MIGRATIONS) runner = runner.enqueue(name, ddl);
  for (;;) {
    try {
      await runner.run();
      return;
    } catch (e) {
      if (Date.now() >= deadline) throw e;
      await new Promise((r) => setTimeout(r, o.pauseMs ?? 2_000));
    }
  }
}
