-- SQL de v1.0.16, commit 359ac7a233dba95f4d13cb9240ef10597b46f5c3
-- Fixture sintetica vacia, sin datos personales.

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_agent TEXT,
  last_model TEXT,
  last_effort TEXT,
  draft TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_conv_project ON conversations(project_id, updated_at DESC);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  role TEXT NOT NULL,
  agent TEXT,
  model TEXT,
  effort TEXT,
  content TEXT NOT NULL DEFAULT '',
  items TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'done',
  error TEXT,
  usage TEXT NOT NULL DEFAULT 'null',
  context_note TEXT NOT NULL DEFAULT 'null',
  attachments TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  completed_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_msg_seq ON messages(conversation_id, seq);
CREATE TABLE IF NOT EXISTS provider_sessions (
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  agent TEXT NOT NULL,
  session_id TEXT NOT NULL,
  last_seq INTEGER NOT NULL,
  account_id TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (conversation_id, agent)
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  agent TEXT NOT NULL,
  label TEXT NOT NULL,
  config_dir TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS usage_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id TEXT,
  agent TEXT NOT NULL,
  model TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  cached_input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL,
  created_at INTEGER NOT NULL
);


CREATE TABLE IF NOT EXISTS execution_queue (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    payload TEXT NOT NULL,
    position INTEGER NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('pending','running','blocked','review','done','removed')),
    revision INTEGER NOT NULL DEFAULT 0,
    detail TEXT,
    message_id TEXT,
    session_id TEXT,
    turn_id TEXT,
    created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_queue_position ON execution_queue(conversation_id, position);
CREATE UNIQUE INDEX IF NOT EXISTS idx_queue_running ON execution_queue(conversation_id) WHERE state='running';
CREATE TABLE IF NOT EXISTS steer_attempts (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    message_id TEXT NOT NULL,
    payload TEXT NOT NULL,
    state TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS queue_pauses (
    conversation_id TEXT PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
    reason TEXT NOT NULL,
    message_id TEXT
);


CREATE TABLE IF NOT EXISTS background_images (
  id TEXT PRIMARY KEY,
  data BLOB NOT NULL,
  thumbnail BLOB NOT NULL
);

CREATE TABLE IF NOT EXISTS worktrees (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  branch TEXT,
  label TEXT NOT NULL,
  managed INTEGER NOT NULL DEFAULT 0,
  base_ref TEXT,
  retired INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_worktrees_project ON worktrees(project_id);


CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  scope TEXT NOT NULL DEFAULT 'conversation',
  category TEXT NOT NULL,
  content TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 0,
  author TEXT NOT NULL,
  origin TEXT NOT NULL,
  source_agent TEXT,
  source_model TEXT,
  source_messages TEXT NOT NULL DEFAULT '[]',
  anchor_seq INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 1,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_memories_conversation ON memories(conversation_id, archived);
CREATE TABLE IF NOT EXISTS memory_revisions (
  memory_id TEXT NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  category TEXT NOT NULL,
  content TEXT NOT NULL,
  priority INTEGER NOT NULL,
  archived INTEGER NOT NULL,
  anchor_seq INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (memory_id, revision)
);
CREATE TABLE IF NOT EXISTS memory_deliveries (
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  agent TEXT NOT NULL,
  session_id TEXT NOT NULL,
  account_id TEXT,
  memory_id TEXT NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  state TEXT NOT NULL,
  message_id TEXT,
  updated_at INTEGER NOT NULL,
  account_key TEXT GENERATED ALWAYS AS (CASE WHEN account_id IS NULL THEN '0' ELSE '1' || account_id END) STORED,
  UNIQUE (conversation_id, agent, session_id, account_key, memory_id)
);


CREATE TABLE IF NOT EXISTS imported_sessions (
  agent TEXT NOT NULL,
  session_id TEXT NOT NULL,
  account_id TEXT,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  imported_at INTEGER NOT NULL,
  PRIMARY KEY (agent, session_id)
);


CREATE TABLE IF NOT EXISTS interactions (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  message_id TEXT NOT NULL,
  run_id TEXT,
  agent TEXT NOT NULL,
  account_id TEXT,
  session_id TEXT,
  kind TEXT NOT NULL,
  item_id TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  native INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  response TEXT,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER
);
CREATE INDEX IF NOT EXISTS interactions_conversation ON interactions(conversation_id, created_at);


CREATE TABLE IF NOT EXISTS instructions (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  conversation_id TEXT REFERENCES conversations(id) ON DELETE CASCADE,
  target TEXT NOT NULL DEFAULT 'both',
  content TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  revision INTEGER NOT NULL DEFAULT 1,
  anchor_seq INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_instructions_scope ON instructions(scope, project_id, conversation_id);
CREATE TABLE IF NOT EXISTS instruction_revisions (
  instruction_id TEXT NOT NULL REFERENCES instructions(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  target TEXT NOT NULL,
  content TEXT NOT NULL,
  enabled INTEGER NOT NULL,
  anchor_seq INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (instruction_id, revision)
);
CREATE TABLE IF NOT EXISTS instruction_deliveries (
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  agent TEXT NOT NULL,
  session_id TEXT NOT NULL,
  account_id TEXT,
  instruction_id TEXT NOT NULL REFERENCES instructions(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  state TEXT NOT NULL,
  message_id TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (conversation_id, agent, session_id, instruction_id)
);
-- Solo evidencia de entrega, sin texto ni referencia a instrucciones o conversaciones de origen.
CREATE TABLE IF NOT EXISTS legacy_instruction_context (
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  agent TEXT NOT NULL,
  session_id TEXT NOT NULL,
  account_key TEXT NOT NULL,
  seq INTEGER NOT NULL,
  pending INTEGER NOT NULL CHECK(pending IN (0,1)),
  PRIMARY KEY (conversation_id,agent,session_id,account_key,seq)
);


CREATE TABLE IF NOT EXISTS prompts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);


CREATE TABLE IF NOT EXISTS duo_runs (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL,
  worktree_id TEXT,
  root TEXT NOT NULL,
  modality TEXT NOT NULL,
  state TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  config TEXT NOT NULL DEFAULT '{}',
  request TEXT NOT NULL,
  anchor_message_id TEXT,
  plan TEXT NOT NULL DEFAULT 'null',
  plan_version INTEGER NOT NULL DEFAULT 0,
  plan_warnings TEXT NOT NULL DEFAULT '[]',
  approval TEXT NOT NULL DEFAULT 'null',
  instructions TEXT NOT NULL DEFAULT '[]',
  cycles INTEGER NOT NULL DEFAULT 0,
  retries INTEGER NOT NULL DEFAULT 0,
  current_phase TEXT,
  resume TEXT,
  detail TEXT,
  pause_requested INTEGER NOT NULL DEFAULT 0,
  limit_reached TEXT,
  baseline TEXT NOT NULL DEFAULT 'null',
  summary TEXT NOT NULL DEFAULT 'null',
  revision INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deadline INTEGER,
  finished_at INTEGER
);
CREATE INDEX IF NOT EXISTS duo_runs_conversation ON duo_runs(conversation_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS duo_runs_one_active ON duo_runs(conversation_id) WHERE active = 1;
CREATE TABLE IF NOT EXISTS duo_phases (
  id TEXT PRIMARY KEY,
  duo_id TEXT NOT NULL REFERENCES duo_runs(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  kind TEXT NOT NULL,
  cycle INTEGER NOT NULL DEFAULT 0,
  attempt INTEGER NOT NULL DEFAULT 0,
  agent TEXT NOT NULL,
  model TEXT NOT NULL,
  effort TEXT,
  status TEXT NOT NULL,
  run_id TEXT,
  user_message_id TEXT,
  message_id TEXT,
  contract TEXT NOT NULL DEFAULT 'null',
  problems TEXT NOT NULL DEFAULT '[]',
  warnings TEXT NOT NULL DEFAULT '[]',
  evidence TEXT NOT NULL DEFAULT 'null',
  instructions TEXT NOT NULL DEFAULT '[]',
  error TEXT,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  UNIQUE(duo_id, seq)
);
CREATE INDEX IF NOT EXISTS duo_phases_message ON duo_phases(message_id);

ALTER TABLE conversations ADD COLUMN agent_prefs TEXT NOT NULL DEFAULT '{}';
UPDATE conversations SET agent_prefs = json_object(last_agent, json_object('model', last_model, 'effort', last_effort))              WHERE last_agent IS NOT NULL AND last_model IS NOT NULL;
ALTER TABLE conversations ADD COLUMN draft_attachments TEXT NOT NULL DEFAULT '[]';
ALTER TABLE conversations ADD COLUMN auto_title_pending INTEGER NOT NULL DEFAULT 0;
             UPDATE conversations SET auto_title_pending=1 WHERE title='Nueva conversación'
               AND NOT EXISTS (
                 SELECT 1 FROM messages WHERE conversation_id=conversations.id
                   AND role='user' AND trim(content, char(9, 10, 13, 32)) <> ''
               );
ALTER TABLE conversations ADD COLUMN worktree_id TEXT;
ALTER TABLE conversations ADD COLUMN permission_prefs TEXT NOT NULL DEFAULT '{}';
ALTER TABLE conversations ADD COLUMN context_prefs TEXT NOT NULL DEFAULT '{}';
ALTER TABLE provider_sessions ADD COLUMN uncertain_seq INTEGER;
ALTER TABLE provider_sessions ADD COLUMN native_context TEXT NOT NULL DEFAULT '{}';
ALTER TABLE conversations ADD COLUMN pinned_at INTEGER;
ALTER TABLE conversations ADD COLUMN archived_at INTEGER;
ALTER TABLE conversations ADD COLUMN origin TEXT NOT NULL DEFAULT '{}';
ALTER TABLE conversations ADD COLUMN work_modes TEXT NOT NULL DEFAULT '{}';
CREATE TABLE run_insights (
           message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
           conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
           started_at INTEGER NOT NULL,
           details TEXT NOT NULL DEFAULT '{}',
           metrics TEXT NOT NULL DEFAULT '{}',
           provider_key TEXT UNIQUE,
           duplicate INTEGER NOT NULL DEFAULT 0,
           observed_end INTEGER,
           legacy INTEGER NOT NULL DEFAULT 0,
           input INTEGER GENERATED ALWAYS AS (json_extract(metrics,'$.inputTokens')) STORED,
           fresh INTEGER GENERATED ALWAYS AS (json_extract(metrics,'$.freshInputTokens')) STORED,
           cache_read INTEGER GENERATED ALWAYS AS (json_extract(metrics,'$.cachedInputTokens')) STORED,
           cache_write INTEGER GENERATED ALWAYS AS (json_extract(metrics,'$.cacheWriteInputTokens')) STORED,
           output INTEGER GENERATED ALWAYS AS (json_extract(metrics,'$.outputTokens')) STORED,
           cost_estimated REAL GENERATED ALWAYS AS (CASE WHEN json_extract(metrics,'$.costKind')='estimate' THEN json_extract(metrics,'$.costUsd') END) STORED,
           cost_reported REAL GENERATED ALWAYS AS (CASE WHEN json_extract(metrics,'$.costKind')='reported' THEN json_extract(metrics,'$.costUsd') END) STORED,
           partial INTEGER GENERATED ALWAYS AS (coalesce(json_extract(metrics,'$.partial'),0)) STORED
         );
         CREATE INDEX run_insights_time ON run_insights(started_at);
         CREATE INDEX run_insights_conversation ON run_insights(conversation_id,started_at);
         CREATE TABLE insight_claude_requests (
           session_id TEXT NOT NULL, request_id TEXT NOT NULL,
           message_id TEXT NOT NULL REFERENCES run_insights(message_id) ON DELETE CASCADE,
           PRIMARY KEY(session_id,request_id)
         );
         CREATE INDEX insight_claude_requests_message ON insight_claude_requests(message_id);
         INSERT INTO run_insights(message_id,conversation_id,started_at,legacy,observed_end)
           SELECT id,conversation_id,created_at,1,
                  CASE WHEN status IN ('done','failed','cancelled') THEN completed_at END
           FROM messages WHERE role='assistant' AND agent IN ('claude','codex');
         CREATE TRIGGER run_insights_insert AFTER INSERT ON messages
           WHEN NEW.role='assistant' AND NEW.agent IN ('claude','codex')
         BEGIN
           INSERT INTO run_insights(message_id,conversation_id,started_at)
           VALUES(NEW.id,NEW.conversation_id,NEW.created_at);
         END;
         PRAGMA user_version = 1;
PRAGMA user_version=2;