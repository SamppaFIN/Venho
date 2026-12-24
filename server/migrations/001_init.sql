create extension if not exists btree_gist;

create table users (
  id            bigint generated always as identity primary key,
  email         text not null,
  name          text not null,
  phone         text,
  password_hash text not null,
  created_at    timestamptz not null default now()
);
create unique index users_email_key on users (lower(email));

create table sessions (
  token_hash bytea primary key,
  user_id    bigint not null references users on delete cascade,
  expires_at timestamptz not null
);

create table boats (
  id            bigint generated always as identity primary key,
  owner_id      bigint not null references users,
  name          text not null,
  place         text not null,
  description   text not null default '',
  seats         int not null check (seats between 1 and 12),
  length_cm     int check (length_cm between 150 and 1200),
  life_jackets  int not null default 0 check (life_jackets between 0 and 20),
  -- Omistajan oma kuntoarvio, 1 (välttävä) – 5 (erinomainen)
  condition     int not null check (condition between 1 and 5),
  condition_note text not null default '',
  hourly_cents  int not null check (hourly_cents between 0 and 100000),
  daily_cents   int check (daily_cents between 0 and 1000000),
  payment_info  text not null default '',
  home_lat      double precision not null,
  home_lng      double precision not null,
  radius_m      int not null check (radius_m between 200 and 20000),
  listed        boolean not null default true,
  created_at    timestamptz not null default now()
);
create index boats_owner on boats (owner_id);

create table boat_photos (
  id         bigint generated always as identity primary key,
  boat_id    bigint not null references boats on delete cascade,
  data       bytea not null,
  created_at timestamptz not null default now()
);
create index boat_photos_boat on boat_photos (boat_id, id);

create table locks (
  id                bigint generated always as identity primary key,
  serial            text not null unique,
  pairing_code_hash bytea not null,
  device_key_hash   bytea not null unique,
  simulated         boolean not null default false,
  boat_id           bigint unique references boats on delete set null,
  -- Palvelimen pyyntö ja lukon itse ilmoittama tila pidetään erillään:
  -- käyttäjälle näytetään "auki" vasta kun lukko on vahvistanut sen.
  desired_state     text not null default 'locked' check (desired_state in ('locked', 'unlocked')),
  reported_state    text not null default 'locked' check (reported_state in ('locked', 'unlocked')),
  battery           int check (battery between 0 and 100),
  lat               double precision,
  lng               double precision,
  accuracy_m        real,
  seen_at           timestamptz,
  created_at        timestamptz not null default now()
);

create table lock_orders (
  id         bigint generated always as identity primary key,
  user_id    bigint not null references users,
  boat_id    bigint not null references boats on delete cascade,
  address    text not null,
  status     text not null default 'received' check (status in ('received', 'shipped', 'done')),
  created_at timestamptz not null default now()
);

create table bookings (
  id          bigint generated always as identity primary key,
  boat_id     bigint not null references boats,
  renter_id   bigint not null references users,
  starts_at   timestamptz not null,
  ends_at     timestamptz not null,
  total_cents int not null,
  status      text not null default 'confirmed'
              check (status in ('confirmed', 'active', 'completed', 'cancelled', 'expired')),
  unlocked_at timestamptz,
  returned_at timestamptz,
  created_at  timestamptz not null default now(),
  check (ends_at > starts_at),
  -- Tietokanta estää päällekkäiset varaukset myös samanaikaisissa pyynnöissä.
  constraint bookings_no_overlap exclude using gist (
    boat_id with =, tstzrange(starts_at, ends_at) with &&
  ) where (status in ('confirmed', 'active'))
);
create index bookings_renter on bookings (renter_id, starts_at desc);
create unique index bookings_one_active on bookings (boat_id) where (status = 'active');

create table positions (
  id         bigint generated always as identity primary key,
  boat_id    bigint not null references boats on delete cascade,
  booking_id bigint references bookings on delete cascade,
  lat        double precision not null,
  lng        double precision not null,
  at         timestamptz not null default now()
);
create index positions_booking on positions (booking_id, at);
create index positions_at on positions (at);

create table alerts (
  id          bigint generated always as identity primary key,
  boat_id     bigint not null references boats on delete cascade,
  booking_id  bigint references bookings on delete cascade,
  -- outside: poistui sovitulta alueelta; moved: liikkuu ilman vuokrausta;
  -- late: palautus myöhässä; open: lukko jäi auki vuokrauksen jälkeen
  kind        text not null check (kind in ('outside', 'moved', 'late', 'open')),
  created_at  timestamptz not null default now(),
  resolved_at timestamptz
);
-- Yksi avoin hälytys lajia kohti, jotta GPS-kohina ei synnytä hälytystulvaa.
create unique index alerts_open on alerts (boat_id, kind) where (resolved_at is null);

create table reviews (
  id         bigint generated always as identity primary key,
  booking_id bigint not null unique references bookings on delete cascade,
  boat_id    bigint not null references boats on delete cascade,
  rating     int not null check (rating between 1 and 5),
  condition  int not null check (condition between 1 and 5),
  comment    text not null default '',
  created_at timestamptz not null default now()
);
create index reviews_boat on reviews (boat_id, created_at desc);
