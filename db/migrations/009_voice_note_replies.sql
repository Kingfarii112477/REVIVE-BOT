-- A customer's voice note is answered with a voice note only (no text copy). Text remains the fallback when no speech
-- can be made, and for order steps and payment details. The owner can change this again in Voice agent.
insert into automation_settings (key, value) values
  ('voice_enabled', 'true'),
  ('voice_transcribe_incoming', 'true'),
  ('voice_reply_mode', '"voice"')
on conflict (key) do update set value = excluded.value, updated_at = now();
