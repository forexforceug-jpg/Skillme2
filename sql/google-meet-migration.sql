alter table public.bookings
  add column if not exists google_meet_link text,
  add column if not exists google_calendar_event_id text;

create index if not exists idx_bookings_google_meet
  on public.bookings(id)
  where google_meet_link is not null;

alter table public.bookings
  drop column if exists jitsi_room_url;
