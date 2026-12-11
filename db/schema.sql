-- Meeting database schema. Applied by lib/db/index.ts on start (CREATE ... IF NOT EXISTS).
-- Later changes go in lib/db/migrations.ts, keyed by PRAGMA user_version.

CREATE TABLE IF NOT EXISTS users (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  email text NOT NULL UNIQUE,
  name text,
  role text DEFAULT 'editor' NOT NULL CHECK (role IN ('admin', 'editor')),
  last_login_at text,
  deleted_at text,
  created_at text DEFAULT (datetime('now')) NOT NULL,
  updated_at text DEFAULT (datetime('now')) NOT NULL
);

CREATE TABLE IF NOT EXISTS login_tokens (
  token_hash text PRIMARY KEY NOT NULL,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at text NOT NULL,
  used_at text
);

CREATE TABLE IF NOT EXISTS sessions (
  id_hash text PRIMARY KEY NOT NULL,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at text NOT NULL,
  created_at text DEFAULT (datetime('now')) NOT NULL
);

CREATE TABLE IF NOT EXISTS regions (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  name text NOT NULL,
  parent_id integer REFERENCES regions(id)
);
CREATE UNIQUE INDEX IF NOT EXISTS regions_name_parent ON regions (name, parent_id);

CREATE TABLE IF NOT EXISTS groups (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  name text NOT NULL UNIQUE,
  notes text,                -- public: published as group_notes
  intergroup_id text,        -- the group's id in the source feed, if imported
  area_id text,              -- GSO / Area service number, nine digits
  area_record text,          -- JSON: the linked district record
  area_synced_at text,
  inferred integer DEFAULT 0 NOT NULL,
  archived_at text,
  created_at text DEFAULT (datetime('now')) NOT NULL,
  updated_at text DEFAULT (datetime('now')) NOT NULL
);

-- District group records (e.g. District 04), refreshed by `npm run sync:district`. Private.
CREATE TABLE IF NOT EXISTS area_groups (
  service_number text PRIMARY KEY NOT NULL,
  name text NOT NULL,
  city text,
  district text,
  status text,
  record text NOT NULL,      -- JSON
  synced_at text NOT NULL
);

-- Private: never published.
CREATE TABLE IF NOT EXISTS contacts (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  group_id integer NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  name text NOT NULL,
  role text,
  email text,
  phone text,
  term_start text,
  term_end text,
  notes text,
  created_at text DEFAULT (datetime('now')) NOT NULL,
  updated_at text DEFAULT (datetime('now')) NOT NULL
);
CREATE INDEX IF NOT EXISTS contacts_group ON contacts (group_id);

CREATE TABLE IF NOT EXISTS locations (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  name text,
  formatted_address text NOT NULL UNIQUE,
  latitude real,
  longitude real,
  geocoded_latitude real,
  geocoded_longitude real,
  region_id integer REFERENCES regions(id),
  notes text,
  created_at text DEFAULT (datetime('now')) NOT NULL,
  updated_at text DEFAULT (datetime('now')) NOT NULL
);

CREATE TABLE IF NOT EXISTS meetings (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  day integer,               -- 0 = Sunday … 6 = Saturday; null = by appointment
  time text,                 -- HH:MM, 24h
  end_time text,
  types text DEFAULT '[]' NOT NULL,  -- JSON array of Meeting Guide codes
  notes text,
  group_id integer REFERENCES groups(id),
  location_id integer REFERENCES locations(id),
  approximate_address text,
  latitude real,
  longitude real,
  region_id integer REFERENCES regions(id),
  conference_url text,
  conference_url_notes text,
  conference_phone text,
  conference_phone_notes text,
  website text,
  email text,
  venmo text,
  paypal text,
  square text,
  source text,               -- where it was imported from: "hacoaa", "d04", or null if made here
  source_id text,            -- its slug or id in that source, for re-imports
  archived_at text,
  created_at text DEFAULT (datetime('now')) NOT NULL,
  updated_at text DEFAULT (datetime('now')) NOT NULL
);
CREATE INDEX IF NOT EXISTS meetings_group ON meetings (group_id);
CREATE INDEX IF NOT EXISTS meetings_location ON meetings (location_id);
CREATE INDEX IF NOT EXISTS meetings_day ON meetings (day);
CREATE UNIQUE INDEX IF NOT EXISTS meetings_source ON meetings (source, source_id) WHERE source IS NOT NULL;

CREATE TABLE IF NOT EXISTS requests (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  kind text NOT NULL CHECK (kind IN ('new', 'change', 'close')),
  meeting_id integer REFERENCES meetings(id),
  data text NOT NULL,        -- JSON
  message text,
  submitter_name text,
  submitter_email text,
  status text DEFAULT 'pending' NOT NULL CHECK (status IN ('pending', 'approved', 'declined')),
  reviewed_by integer REFERENCES users(id),
  reviewed_at text,
  review_note text,
  created_at text DEFAULT (datetime('now')) NOT NULL
);

CREATE TABLE IF NOT EXISTS changes (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  user_id integer REFERENCES users(id),
  entity_type text NOT NULL,
  entity_id integer NOT NULL,
  action text NOT NULL,      -- create, update, archive, restore, delete, import, approve, decline
  diff text,                 -- JSON
  request_id integer,
  created_at text DEFAULT (datetime('now')) NOT NULL
);
CREATE INDEX IF NOT EXISTS changes_entity ON changes (entity_type, entity_id);
CREATE INDEX IF NOT EXISTS changes_created ON changes (created_at);
