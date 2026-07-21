-- Two people, one pair, everything hangs off pair_id

CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  avatar_url TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE pairs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_a UUID REFERENCES users(id),
  user_b UUID REFERENCES users(id),
  invite_code TEXT UNIQUE,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pair_id UUID REFERENCES pairs(id),
  sender_id UUID REFERENCES users(id),
  kind TEXT NOT NULL DEFAULT 'text', -- text | voice | image
  content TEXT,                       -- text body, or URL for voice/image
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE presence (
  user_id UUID PRIMARY KEY REFERENCES users(id),
  is_online BOOLEAN DEFAULT false,
  last_seen TIMESTAMPTZ DEFAULT now(),
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  location_shared BOOLEAN DEFAULT false, -- explicit opt-in toggle
  location_updated_at TIMESTAMPTZ
);

CREATE TABLE pet (
  pair_id UUID PRIMARY KEY REFERENCES pairs(id),
  name TEXT DEFAULT 'Bean',
  stage INTEGER DEFAULT 0,       -- egg -> baby -> grown etc
  affection INTEGER DEFAULT 0,   -- goes up when both partners interact
  last_fed_a TIMESTAMPTZ,
  last_fed_b TIMESTAMPTZ,
  updated_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE push_subscriptions (
  user_id UUID REFERENCES users(id),
  endpoint TEXT NOT NULL,
  subscription_json JSONB NOT NULL,
  PRIMARY KEY (user_id, endpoint)
);
