-- One-off fix for rows imported before 2026-10-12: teammates' mail was stored as INBOUND (partner), and bounces were left to Jev.
-- Gmail is not touched. Run once against the dev DB; the triage cron then re-reads the re-queued threads.
begin;
create temp table own as select lower(google_domain) d from tenants union select lower(split_part(email_address,'@',2)) from inboxes;

-- Threads where Jev judged a teammate's message as the partner's latest.
create temp table misread as
  select t.id from email_threads t
  where t.jev_evaluated_at is not null and (
    select lower(split_part(m.from_email,'@',2)) from email_messages m where m.thread_id = t.id and m.direction = 'INBOUND' order by m.sent_at desc limit 1
  ) in (select d from own);

update email_messages set direction = 'OUTBOUND' where direction = 'INBOUND' and lower(split_part(from_email,'@',2)) in (select d from own);

-- No partner message at all: nothing for Jev to have read.
update email_threads t set jev_intent = null, jev_confidence = null, jev_answers = null, jev_model = null, jev_evaluated_at = null, needs_reply = false, triage_pending = false
  where not exists (select 1 from email_messages m where m.thread_id = t.id and m.direction = 'INBOUND') and (t.jev_intent is not null or t.needs_reply or t.triage_pending);

-- We (or a teammate) wrote last: nothing is waiting on us.
update email_threads t set needs_reply = false
  where needs_reply and (select direction from email_messages m where m.thread_id = t.id order by sent_at desc limit 1) = 'OUTBOUND';

-- The partner did write, but Jev read a teammate's message: read again.
update email_threads set triage_pending = true
  where id in (select id from misread) and exists (select 1 from email_messages m where m.thread_id = email_threads.id and m.direction = 'INBOUND');

-- Bounces: the code rule files them as "bounced", no Jev call.
update email_threads t set triage_pending = true where (
  select m.from_email ~* '^(mailer-daemon|mail-daemon|maildaemon|postmaster)@' or m.subject ~* '^(undeliver|delivery status notification|mail delivery (failed|subsystem)|returned mail|failure notice)'
  from email_messages m where m.thread_id = t.id and m.direction = 'INBOUND' order by m.sent_at desc limit 1);

select 'queued for triage', count(*) from email_threads where triage_pending;
commit;
