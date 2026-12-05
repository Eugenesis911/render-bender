import { DatabaseSync } from 'node:sqlite'
import { BUILTIN_PURPOSES } from '../shared/purposes'

export type Db = DatabaseSync

// Каждая миграция применяется один раз, номер хранится в PRAGMA user_version.
// Уже применённые миграции не меняем, только дописываем новые в конец.
const MIGRATIONS: string[] = [
  `
  CREATE TABLE assets (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    mime TEXT NOT NULL,
    ext TEXT NOT NULL,
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    bytes INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE usage_log (
    id INTEGER PRIMARY KEY,
    key_slot TEXT NOT NULL,
    model TEXT NOT NULL,
    cost_usd REAL,
    ref_type TEXT,
    ref_id TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE bench_batches (
    id TEXT PRIMARY KEY,
    prompt TEXT NOT NULL,
    aspect_ratio TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE bench_runs (
    id INTEGER PRIMARY KEY,
    batch_id TEXT NOT NULL REFERENCES bench_batches(id),
    model TEXT NOT NULL,
    quality TEXT,
    resolution TEXT,
    background TEXT,
    status TEXT NOT NULL,
    asset_id TEXT REFERENCES assets(id),
    cost_usd REAL,
    latency_ms INTEGER,
    error TEXT,
    created_at INTEGER NOT NULL,
    finished_at INTEGER
  );
  CREATE INDEX bench_runs_batch ON bench_runs(batch_id);
  `,
  `
  CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE boards (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX boards_project ON boards(project_id);
  CREATE TABLE pm_notes (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('idea', 'rule', 'bug')),
    text TEXT NOT NULL,
    scope_level TEXT NOT NULL CHECK (scope_level IN ('org', 'project', 'board')),
    scope_id TEXT,
    created_at INTEGER NOT NULL,
    done_at INTEGER
  );
  `,
  `
  CREATE TABLE messages (
    id TEXT PRIMARY KEY,
    board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    parts TEXT NOT NULL,
    model TEXT,
    status TEXT NOT NULL CHECK (status IN ('streaming', 'done', 'failed', 'stopped')),
    error TEXT,
    cost_usd REAL,
    prompt_tokens INTEGER,
    completion_tokens INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX messages_board ON messages(board_id, created_at);
  CREATE TABLE prompt_versions (
    id TEXT PRIMARY KEY,
    board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    parent_id TEXT REFERENCES prompt_versions(id) ON DELETE SET NULL,
    number INTEGER NOT NULL,
    title TEXT,
    prompt TEXT NOT NULL,
    params TEXT NOT NULL,
    rationale TEXT,
    message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX prompt_versions_board ON prompt_versions(board_id, number);
  `,
  `
  ALTER TABLE usage_log ADD COLUMN board_id TEXT;
  ALTER TABLE usage_log ADD COLUMN project_id TEXT;
  CREATE TABLE generations (
    id TEXT PRIMARY KEY,
    board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    version_id TEXT NOT NULL REFERENCES prompt_versions(id) ON DELETE CASCADE,
    batch_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    model TEXT NOT NULL,
    aspect_ratio TEXT NOT NULL,
    quality TEXT,
    resolution TEXT,
    background TEXT,
    refs TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'done', 'failed')),
    asset_id TEXT REFERENCES assets(id),
    cost_usd REAL,
    latency_ms INTEGER,
    error TEXT,
    created_at INTEGER NOT NULL,
    started_at INTEGER,
    finished_at INTEGER
  );
  CREATE INDEX generations_board ON generations(board_id, created_at);
  CREATE INDEX generations_version ON generations(version_id, aspect_ratio);
  CREATE INDEX generations_status ON generations(status);
  CREATE TABLE presets (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    model TEXT NOT NULL,
    quality TEXT,
    resolution TEXT,
    n INTEGER NOT NULL,
    builtin INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  INSERT INTO presets (id, name, model, quality, resolution, n, builtin, created_at) VALUES
    ('draft', 'Draft', 'openai/gpt-image-2.5-flare', 'medium', NULL, 2, 1, 0),
    ('final', 'Final', 'openai/gpt-image-2.5-sunburst', 'xhigh', NULL, 1, 1, 0);
  `,
  // Шаги 5–7: назначения, банк креативов с поиском, экспорт «В работу», уроки из «Внимания».
  // Банк хранит снимок генерации (картинка, промпт, параметры): запись переживает удаление
  // генерации из ленты, доски и проекта и поднимается на уровень выше, как заметки.
  `
  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE purposes (
    id TEXT PRIMARY KEY,
    axis TEXT NOT NULL CHECK (axis IN ('goal', 'placement')),
    label TEXT NOT NULL,
    w INTEGER,
    h INTEGER,
    gen_aspect TEXT,
    zones TEXT NOT NULL DEFAULT '[]',
    builtin INTEGER NOT NULL DEFAULT 0,
    sort INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  ALTER TABLE boards ADD COLUMN default_purposes TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE boards ADD COLUMN start_bank_id TEXT;
  CREATE TABLE bank_entries (
    id TEXT PRIMARY KEY,
    generation_id TEXT UNIQUE REFERENCES generations(id) ON DELETE SET NULL,
    asset_id TEXT NOT NULL REFERENCES assets(id),
    project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
    board_id TEXT REFERENCES boards(id) ON DELETE SET NULL,
    project_name TEXT NOT NULL,
    board_name TEXT NOT NULL,
    version_number INTEGER,
    status TEXT NOT NULL CHECK (status IN ('bank', 'work')),
    taken_to_work_at INTEGER,
    title TEXT,
    description TEXT,
    tags TEXT NOT NULL DEFAULT '[]',
    keywords TEXT NOT NULL DEFAULT '[]',
    journey TEXT,
    analysis TEXT NOT NULL CHECK (analysis IN ('pending', 'running', 'done', 'failed')),
    analysis_error TEXT,
    prompt TEXT NOT NULL,
    params TEXT NOT NULL,
    gen_refs TEXT NOT NULL DEFAULT '[]',
    chat_refs TEXT NOT NULL DEFAULT '[]',
    crops TEXT NOT NULL DEFAULT '{}',
    file_name TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX bank_entries_board ON bank_entries(board_id);
  CREATE INDEX bank_entries_project ON bank_entries(project_id);
  CREATE TABLE bank_entry_purposes (
    entry_id TEXT NOT NULL REFERENCES bank_entries(id) ON DELETE CASCADE,
    purpose_id TEXT NOT NULL REFERENCES purposes(id) ON DELETE CASCADE,
    PRIMARY KEY (entry_id, purpose_id)
  );
  CREATE TABLE exports (
    id INTEGER PRIMARY KEY,
    entry_id TEXT NOT NULL REFERENCES bank_entries(id) ON DELETE CASCADE,
    purpose_id TEXT NOT NULL REFERENCES purposes(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    w INTEGER NOT NULL,
    h INTEGER NOT NULL,
    crop TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE (entry_id, purpose_id)
  );
  -- свой индекс FTS, а не external content: rowid таблицы с TEXT-ключом меняется при VACUUM
  CREATE VIRTUAL TABLE bank_fts USING fts5(
    entry_id UNINDEXED, title, description, tags, keywords, journey, prompt,
    tokenize = 'unicode61 remove_diacritics 2'
  );
  CREATE TRIGGER bank_fts_ai AFTER INSERT ON bank_entries BEGIN
    INSERT INTO bank_fts (entry_id, title, description, tags, keywords, journey, prompt)
    VALUES (new.id, new.title, new.description, new.tags, new.keywords, new.journey, new.prompt);
  END;
  CREATE TRIGGER bank_fts_ad AFTER DELETE ON bank_entries BEGIN
    DELETE FROM bank_fts WHERE entry_id = old.id;
  END;
  CREATE TRIGGER bank_fts_au AFTER UPDATE OF title, description, tags, keywords, journey, prompt
    ON bank_entries BEGIN
    DELETE FROM bank_fts WHERE entry_id = old.id;
    INSERT INTO bank_fts (entry_id, title, description, tags, keywords, journey, prompt)
    VALUES (new.id, new.title, new.description, new.tags, new.keywords, new.journey, new.prompt);
  END;
  CREATE TABLE lessons (
    id TEXT PRIMARY KEY,
    sentiment TEXT NOT NULL CHECK (sentiment IN ('plus', 'minus')),
    comment TEXT NOT NULL,
    rule TEXT NOT NULL,
    model TEXT,
    region TEXT,
    generation_id TEXT REFERENCES generations(id) ON DELETE SET NULL,
    asset_id TEXT REFERENCES assets(id),
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
  );
  -- scope_id '' у уровня org: иначе NULL ломает первичный ключ
  CREATE TABLE lesson_scopes (
    lesson_id TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
    scope_level TEXT NOT NULL CHECK (scope_level IN ('org', 'project', 'board')),
    scope_id TEXT NOT NULL,
    PRIMARY KEY (lesson_id, scope_level, scope_id)
  );
  CREATE TABLE board_lessons_off (
    board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    lesson_id TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
    PRIMARY KEY (board_id, lesson_id)
  );
  `,
  // Банки закреплённых ассетов и референсов, правила LLM, подбор уроков под бриф.
  // scope_id '' у уровня org, как в lesson_scopes. Референсы, поданные раньше, переносятся сразу:
  // картинки с пометками не считаем, рамки на них мешают использовать их повторно.
  `
  CREATE TABLE pinned_assets (
    id TEXT PRIMARY KEY,
    asset_id TEXT NOT NULL REFERENCES assets(id),
    scope_level TEXT NOT NULL CHECK (scope_level IN ('org', 'project', 'board')),
    scope_id TEXT NOT NULL,
    label TEXT,
    created_at INTEGER NOT NULL,
    UNIQUE (asset_id, scope_level, scope_id)
  );
  CREATE TABLE reference_assets (
    id TEXT PRIMARY KEY,
    asset_id TEXT NOT NULL REFERENCES assets(id),
    scope_level TEXT NOT NULL CHECK (scope_level IN ('org', 'project', 'board')),
    scope_id TEXT NOT NULL,
    origin TEXT NOT NULL CHECK (origin IN ('uploaded', 'generated')),
    source_generation_id TEXT REFERENCES generations(id) ON DELETE SET NULL,
    uses INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER NOT NULL,
    UNIQUE (asset_id, scope_level, scope_id)
  );
  CREATE INDEX reference_assets_scope ON reference_assets(scope_level, scope_id);
  INSERT INTO reference_assets (id, asset_id, scope_level, scope_id, origin, source_generation_id,
    uses, created_at, last_used_at)
  SELECT lower(hex(randomblob(16))), u.asset_id, 'board', u.board_id,
    CASE a.kind WHEN 'generation' THEN 'generated' ELSE 'uploaded' END,
    (SELECT g2.id FROM generations g2 WHERE g2.asset_id = u.asset_id LIMIT 1),
    COUNT(DISTINCT u.at), MIN(u.at), MAX(u.at)
  FROM (
    SELECT json_extract(j.value, '$.assetId') AS asset_id, g.board_id, g.created_at AS at
      FROM generations g, json_each(g.refs) j
    UNION ALL
    SELECT json_extract(j.value, '$.assetId'), m.board_id, m.created_at
      FROM messages m, json_each(m.parts) j
      WHERE m.role = 'user' AND json_extract(j.value, '$.type') = 'image'
  ) u
  JOIN assets a ON a.id = u.asset_id
  WHERE a.kind != 'annotation'
  GROUP BY u.asset_id, u.board_id;
  CREATE TABLE rules (
    id TEXT PRIMARY KEY,
    scope_level TEXT NOT NULL CHECK (scope_level IN ('org', 'project', 'board')),
    scope_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('generation', 'chat')),
    name TEXT NOT NULL,
    json_blocks TEXT,
    instruction TEXT,
    rationale TEXT,
    source_version_ids TEXT NOT NULL DEFAULT '[]',
    source_label TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX rules_scope ON rules(scope_level, scope_id);
  CREATE TABLE board_rules_off (
    board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    rule_id TEXT NOT NULL REFERENCES rules(id) ON DELETE CASCADE,
    PRIMARY KEY (board_id, rule_id)
  );
  ALTER TABLE generations ADD COLUMN rules TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE lessons ADD COLUMN keywords TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE lessons ADD COLUMN always INTEGER NOT NULL DEFAULT 0;
  CREATE VIRTUAL TABLE lessons_fts USING fts5(
    lesson_id UNINDEXED, rule, comment, keywords,
    tokenize = 'unicode61 remove_diacritics 2'
  );
  INSERT INTO lessons_fts (lesson_id, rule, comment, keywords)
    SELECT id, rule, comment, keywords FROM lessons;
  CREATE TRIGGER lessons_fts_ai AFTER INSERT ON lessons BEGIN
    INSERT INTO lessons_fts (lesson_id, rule, comment, keywords)
    VALUES (new.id, new.rule, new.comment, new.keywords);
  END;
  CREATE TRIGGER lessons_fts_ad AFTER DELETE ON lessons BEGIN
    DELETE FROM lessons_fts WHERE lesson_id = old.id;
  END;
  CREATE TRIGGER lessons_fts_au AFTER UPDATE OF rule, comment, keywords ON lessons BEGIN
    DELETE FROM lessons_fts WHERE lesson_id = old.id;
    INSERT INTO lessons_fts (lesson_id, rule, comment, keywords)
    VALUES (new.id, new.rule, new.comment, new.keywords);
  END;
  `,
  // Подборки «В работе»: именованная группа записей со своей папкой в папке экспорта.
  // Запись состоит максимум в одной подборке. project_name — снимок: подборка переживает проект,
  // как запись банка. Удаление подборки записи не трогает (pack_id → NULL).
  `
  CREATE TABLE work_packs (
    id TEXT PRIMARY KEY,
    project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
    project_name TEXT NOT NULL,
    name TEXT NOT NULL,
    note TEXT,
    folder TEXT NOT NULL,
    purposes TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX work_packs_project ON work_packs(project_id);
  ALTER TABLE bank_entries ADD COLUMN pack_id TEXT REFERENCES work_packs(id) ON DELETE SET NULL;
  CREATE INDEX bank_entries_pack ON bank_entries(pack_id);
  `,
  // Контекст проекта: наборы тезисов с картинками. Набор живёт в проекте (project_id NULL — «Общее»,
  // действует во всех проектах); main — «Основное», по одному на проект и на «Общее»; design — именованная
  // дизайн-система. На доске набор выключается (board_context_off). Копии между проектами независимы.
  // Удаление проекта удаляет его наборы: перенос в «Общее» пустил бы чужую дизайн-систему во все проекты.
  `
  CREATE TABLE context_sets (
    id TEXT PRIMARY KEY,
    project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('main', 'design')),
    name TEXT NOT NULL,
    description TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX context_sets_project ON context_sets(project_id);
  CREATE UNIQUE INDEX context_sets_main ON context_sets(COALESCE(project_id, ''), kind)
    WHERE kind = 'main';
  CREATE TABLE context_items (
    id TEXT PRIMARY KEY,
    set_id TEXT NOT NULL REFERENCES context_sets(id) ON DELETE CASCADE,
    title TEXT,
    text TEXT NOT NULL,
    vision INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    source_label TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX context_items_set ON context_items(set_id);
  CREATE TABLE context_item_assets (
    item_id TEXT NOT NULL REFERENCES context_items(id) ON DELETE CASCADE,
    asset_id TEXT NOT NULL REFERENCES assets(id),
    caption TEXT,
    sort INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (item_id, asset_id)
  );
  CREATE TABLE board_context_off (
    board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    set_id TEXT NOT NULL REFERENCES context_sets(id) ON DELETE CASCADE,
    PRIMARY KEY (board_id, set_id)
  );
  `,
  // Агенты: специализированный арт-директор, обученный на референсах и оценках своих работ.
  // agent_refs — картинка-референс и её разбор в JSON-дерево. agent_runs — запуск: LLM собирает
  // промпты, они становятся обычными версиями на доске (agent_variants связывает версию с запуском),
  // генерации идут общей очередью. agent_feedback — оценка картинки снимком: переживает удаление
  // генерации, версии и доски, иначе плохие картинки нельзя было бы убрать из ленты, не потеряв урок.
  `
  CREATE TABLE agents (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    brief TEXT NOT NULL DEFAULT '',
    purposes TEXT NOT NULL DEFAULT '[]',
    playbook TEXT,
    playbook_at INTEGER,
    board_id TEXT REFERENCES boards(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE agent_refs (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
    asset_id TEXT NOT NULL REFERENCES assets(id),
    title TEXT,
    summary TEXT,
    note TEXT,
    breakdown TEXT,
    analysis TEXT NOT NULL CHECK (analysis IN ('pending', 'running', 'done', 'failed')),
    analysis_error TEXT,
    model TEXT,
    cost_usd REAL,
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (agent_id, asset_id)
  );
  CREATE INDEX agent_refs_agent ON agent_refs(agent_id);
  CREATE TABLE agent_runs (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
    board_id TEXT REFERENCES boards(id) ON DELETE SET NULL,
    task TEXT NOT NULL,
    mode TEXT NOT NULL CHECK (mode IN ('mix', 'style', 'auto')),
    ref_ids TEXT NOT NULL DEFAULT '[]',
    variants INTEGER NOT NULL,
    n INTEGER NOT NULL,
    params TEXT NOT NULL,
    with_images INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL CHECK (status IN ('composing', 'done', 'failed')),
    error TEXT,
    model TEXT,
    cost_usd REAL,
    created_at INTEGER NOT NULL,
    finished_at INTEGER
  );
  CREATE INDEX agent_runs_agent ON agent_runs(agent_id, created_at);
  CREATE TABLE agent_variants (
    version_id TEXT PRIMARY KEY REFERENCES prompt_versions(id) ON DELETE CASCADE,
    run_id TEXT NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
    agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
    used_refs TEXT NOT NULL DEFAULT '[]',
    idea TEXT
  );
  CREATE INDEX agent_variants_agent ON agent_variants(agent_id);
  CREATE INDEX agent_variants_run ON agent_variants(run_id);
  CREATE TABLE agent_feedback (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
    generation_id TEXT UNIQUE REFERENCES generations(id) ON DELETE SET NULL,
    asset_id TEXT REFERENCES assets(id),
    verdict TEXT NOT NULL CHECK (verdict IN ('good', 'bad')),
    comment TEXT NOT NULL DEFAULT '',
    title TEXT,
    idea TEXT,
    prompt TEXT NOT NULL,
    task TEXT,
    mode TEXT,
    used_refs TEXT NOT NULL DEFAULT '[]',
    model TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX agent_feedback_agent ON agent_feedback(agent_id, created_at);
  `,
  // Агенты в чате доски: сообщение помнит, какому агенту оно адресовано и кто ответил
  // (agent_name — снимок: агента могут удалить, история чата остаётся читаемой).
  // Версия агента теперь бывает и без запуска — из ответа в чате, поэтому run_id необязателен:
  // SQLite не умеет снять NOT NULL, таблица пересобирается.
  `
  ALTER TABLE messages ADD COLUMN agent_id TEXT;
  ALTER TABLE messages ADD COLUMN agent_name TEXT;
  CREATE TABLE agent_variants_new (
    version_id TEXT PRIMARY KEY REFERENCES prompt_versions(id) ON DELETE CASCADE,
    run_id TEXT REFERENCES agent_runs(id) ON DELETE CASCADE,
    agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
    used_refs TEXT NOT NULL DEFAULT '[]',
    idea TEXT
  );
  INSERT INTO agent_variants_new (version_id, run_id, agent_id, used_refs, idea)
    SELECT version_id, run_id, agent_id, used_refs, idea FROM agent_variants;
  DROP TABLE agent_variants;
  ALTER TABLE agent_variants_new RENAME TO agent_variants;
  CREATE INDEX agent_variants_agent ON agent_variants(agent_id);
  CREATE INDEX agent_variants_run ON agent_variants(run_id);
  `,
  // Модели по умолчанию для новых установок стали дешевле Opus 5.5. У тех, кто уже работал (есть проекты,
  // сообщения, расходы или агенты), прежний выбор по умолчанию закрепляется явно, чтобы обновление его
  // не поменяло. Сохранённый руками выбор не трогается (OR IGNORE). На новой базе таблицы пусты: ничего.
  `
  INSERT OR IGNORE INTO settings (key, value)
    SELECT k, 'anthropic/claude-opus-5.5' FROM (SELECT 'agent_model' AS k UNION ALL SELECT 'chat_model')
    WHERE EXISTS (SELECT 1 FROM projects) OR EXISTS (SELECT 1 FROM messages)
       OR EXISTS (SELECT 1 FROM usage_log) OR EXISTS (SELECT 1 FROM agents);
  `,
  // Английский интерфейс. Новые установки берут язык системы; тем, кто уже работал (по тем же признакам,
  // что в миграции 11), закрепляется русский, на котором они работали до 0.4.0.
  `
  INSERT OR IGNORE INTO settings (key, value)
    SELECT 'ui_lang', 'ru'
    WHERE EXISTS (SELECT 1 FROM projects) OR EXISTS (SELECT 1 FROM messages)
       OR EXISTS (SELECT 1 FROM usage_log) OR EXISTS (SELECT 1 FROM agents);
  `
]

// Встроенные цели и площадки. INSERT OR IGNORE: правки пользователя во встроенных не затираются,
// новые встроенные из обновлений появляются при следующем запуске.
function seedPurposes(db: Db): void {
  const insert = db.prepare(
    `INSERT OR IGNORE INTO purposes (id, axis, label, w, h, gen_aspect, zones, builtin, sort, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, 0)`
  )
  BUILTIN_PURPOSES.forEach((p, i) =>
    insert.run(p.id, p.axis, p.label, p.w, p.h, p.genAspect, JSON.stringify(p.zones), i)
  )
}

export function tx<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN')
  try {
    const res = fn()
    db.exec('COMMIT')
    return res
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}

// upTo — для теста миграций: открыть базу на старой версии.
export function openDb(path: string, upTo = MIGRATIONS.length): Db {
  const db = new DatabaseSync(path)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;')
  const { user_version } = db.prepare('PRAGMA user_version').get() as { user_version: number }
  for (let v = user_version; v < upTo; v++) {
    db.exec('BEGIN')
    try {
      db.exec(MIGRATIONS[v])
      db.exec(`PRAGMA user_version = ${v + 1}`)
      db.exec('COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  seedPurposes(db)
  return db
}
