-- After the token the team selects the pairs for one buyer and sends a video of exactly those pairs.
-- lead_id null = a general video of the lot; otherwise the video of the pairs selected for that buyer.
alter table wholesale_videos
  add column lead_id bigint references wholesale_leads(id) on delete cascade,
  add column sent_at timestamptz;
create index wholesale_videos_lead_idx on wholesale_videos (lead_id) where lead_id is not null;
