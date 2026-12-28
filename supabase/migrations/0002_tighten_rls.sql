-- Replace the permissive demo policies from 0001_init.sql.
--
-- The app still has no Supabase Auth, so nothing can be scoped to an owner yet.
-- What the two clients actually do with the anon key:
--   * storefront (web/src/routes/+page.server.ts) INSERTs into automation_events
--   * Crystarium (src/lib/realtimeAutomations.ts) receives those INSERTs over
--     Realtime, which requires SELECT on the new row
-- Nothing reads or writes businesses, nodes, agents or chat_messages, so those
-- get no policy at all: with RLS enabled that denies anon and authenticated.
-- No table keeps an UPDATE or DELETE policy.

drop policy if exists businesses_all_demo        on public.businesses;
drop policy if exists nodes_all_demo             on public.nodes;
drop policy if exists agents_all_demo            on public.agents;
drop policy if exists chat_messages_all_demo     on public.chat_messages;
drop policy if exists automation_events_all_demo on public.automation_events;

-- Storefront signup event. Bounded so the public key cannot write arbitrary
-- rows: only the storefront → email edge, a short label, no business link and
-- no back- or forward-dated timestamp.
create policy automation_events_insert_signup on public.automation_events
  for insert to anon
  with check (
    from_node = 'node-storefront'
    and to_node = 'node-email'
    and char_length(label) <= 200
    and business_id is null
    and created_at between now() - interval '1 minute' and now() + interval '1 minute'
  );

-- Realtime delivery needs SELECT on the row just inserted. Labels carry a
-- subscriber's display name, so only fresh rows are readable — the log cannot
-- be paged through with the public key.
create policy automation_events_select_recent on public.automation_events
  for select to anon
  using (created_at > now() - interval '10 minutes');
