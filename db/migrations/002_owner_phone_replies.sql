-- Replies the owner sends from the WhatsApp Business app (coexistence) pause the AI
-- for that chat. Those handovers are marked triggered_by = 'phone' so they can
-- resume automatically after a quiet period.
alter table human_handover drop constraint human_handover_triggered_by_check;
alter table human_handover add constraint human_handover_triggered_by_check
  check (triggered_by in ('ai', 'keyword', 'admin', 'system', 'phone'));
