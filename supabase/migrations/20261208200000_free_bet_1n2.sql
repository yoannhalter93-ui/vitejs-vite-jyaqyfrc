-- Paris libres : mode « 3 choix » (par défaut Domicile / Nul / Extérieur,
-- noms modifiables à la création, ex. PSG / Nul / OM) en plus de Oui / Non. Tables existantes : pas de nouveaux GRANT nécessaires.
--  * free_bets.bet_type : 'oui_non' (défaut, paris existants) ou '1n2'
--  * free_bets.final_odds : cotes figées à l'échéance pour un pari 1N2
--    ({"dom":3,"nul":5,"ext":1}) ; les paris oui/non gardent
--    final_odds_oui / final_odds_non
--  * côtés : 'oui' / 'non' ou 'dom' / 'nul' / 'ext'

alter table public.free_bets
  add column if not exists bet_type text not null default 'oui_non' check (bet_type in ('oui_non', '1n2')),
  add column if not exists final_odds jsonb,
  add column if not exists side_labels jsonb; -- noms des 3 choix : {"dom":"PSG","nul":"Nul","ext":"OM"}

alter table public.free_bets drop constraint if exists free_bets_actual_result_check;
alter table public.free_bets add constraint free_bets_actual_result_check
  check (actual_result in ('oui', 'non', 'dom', 'nul', 'ext'));
alter table public.free_bet_votes drop constraint if exists free_bet_votes_side_check;
alter table public.free_bet_votes add constraint free_bet_votes_side_check
  check (side in ('oui', 'non', 'dom', 'nul', 'ext'));
alter table public.free_bet_resolutions drop constraint if exists free_bet_resolutions_confirmed_side_check;
alter table public.free_bet_resolutions add constraint free_bet_resolutions_confirmed_side_check
  check (confirmed_side in ('oui', 'non', 'dom', 'nul', 'ext'));

-- les choix possibles d'un pari
create or replace function public.free_bet_sides(p_type text)
returns text[] language sql immutable as $$
  select case when p_type = '1n2' then array['dom', 'nul', 'ext'] else array['oui', 'non'] end
$$;

-- libellé lisible d'un choix (notifications)
create or replace function public.free_bet_side_label(p_bet free_bets, p_side text)
returns text language sql immutable as $$
  select coalesce(nullif(p_bet.side_labels ->> p_side, ''),
    case p_side when 'dom' then 'Domicile' when 'nul' then 'Nul' when 'ext' then 'Extérieur' else p_side end)
$$;

-- cote (points) d'un choix une fois le pari fermé
create or replace function public.free_bet_odds(p_bet free_bets, p_side text)
returns integer language sql immutable as $$
  select case
    when p_bet.bet_type = '1n2' then coalesce((p_bet.final_odds ->> p_side)::integer, 1)
    when p_side = 'oui' then p_bet.final_odds_oui
    else p_bet.final_odds_non end
$$;

-- création : rien de pré-rempli côté cotes, même pour un 1N2
create or replace function public.freeze_bet_validation_rules()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare
  v_period_id uuid;
begin
  new.validation_mode := 'confiance';
  new.validator_id := new.author_id;
  new.resolution_deadline := new.deadline + interval '48 hours';
  new.final_odds := null;
  -- noms des 3 choix : seulement pour un pari 3 choix, 30 caractères max
  if new.bet_type = '1n2' and new.side_labels is not null then
    new.side_labels := jsonb_build_object(
      'dom', left(coalesce(nullif(trim(new.side_labels ->> 'dom'), ''), 'Domicile'), 30),
      'nul', left(coalesce(nullif(trim(new.side_labels ->> 'nul'), ''), 'Nul'), 30),
      'ext', left(coalesce(nullif(trim(new.side_labels ->> 'ext'), ''), 'Extérieur'), 30));
  else
    new.side_labels := null;
  end if;

  perform pg_advisory_xact_lock(hashtext(new.group_id::text));
  select id into v_period_id from group_periods
    where group_id = new.group_id and is_current = true limit 1;
  if v_period_id is null then raise exception 'Aucune période active'; end if;
  new.period_id := v_period_id;

  return new;
end;
$function$;

create or replace function public.cast_free_bet_vote(p_bet_id uuid, p_side text)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare
  me uuid := auth.uid();
  bet record;
begin
  if me is null then raise exception 'Utilisateur non authentifié'; end if;

  select * into bet from free_bets where id = p_bet_id for update;
  if not found then raise exception 'Pari introuvable'; end if;
  if not (p_side = any (free_bet_sides(bet.bet_type))) then raise exception 'Choix invalide'; end if;
  if not exists (select 1 from group_members where group_id = bet.group_id and profile_id = me) then
    raise exception 'Tu ne fais pas partie de ce groupe';
  end if;
  if bet.status <> 'open' or now() >= bet.deadline then
    raise exception 'Ce pari est fermé, plus moyen de voter ou de changer d''avis';
  end if;

  insert into free_bet_votes (bet_id, profile_id, side)
  values (p_bet_id, me, p_side)
  on conflict (bet_id, profile_id) do update set side = excluded.side;
end;
$function$;

-- cotes : le choix majoritaire rapporte 1 point, les autres jusqu'à 5
-- selon à quel point ils sont minoritaires (même barème qu'avant)
create or replace function public.close_expired_free_bets()
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare
  bet record;
  oui_count integer;
  non_count integer;
  total integer;
  min_required integer;
  odds_oui integer;
  odds_non integer;
  v_counts jsonb;
  v_odds jsonb;
  v_max integer;
  v_nmax integer;
  s text;
  c integer;
begin
  for bet in select * from free_bets where status = 'open' and now() >= deadline for update loop
    select ceil(count(*) / 2.0) into min_required from group_members where group_id = bet.group_id;

    if bet.bet_type = '1n2' then
      select coalesce(jsonb_object_agg(side, n), '{}'::jsonb), coalesce(sum(n), 0)
        into v_counts, total
        from (select side, count(*)::integer n from free_bet_votes where bet_id = bet.id group by side) x;
      if total < min_required or total = 0 then
        update free_bets set status = 'voided' where id = bet.id;
        continue;
      end if;
      select max(value::integer) into v_max from jsonb_each_text(v_counts);
      select count(*) into v_nmax from jsonb_each_text(v_counts) where value::integer = v_max;
      v_odds := '{}'::jsonb;
      foreach s in array array['dom', 'nul', 'ext'] loop
        c := coalesce((v_counts ->> s)::integer, 0);
        v_odds := v_odds || jsonb_build_object(s,
          case when c = v_max and v_nmax = 1 then 1
               else greatest(1, round(1 + (1 - c::numeric / total) * 4))::integer end);
      end loop;
      update free_bets set status = 'closed', final_odds = v_odds where id = bet.id;
      continue;
    end if;

    select count(*) filter (where side = 'oui'), count(*) filter (where side = 'non')
      into oui_count, non_count from free_bet_votes where bet_id = bet.id;
    total := oui_count + non_count;

    if total < min_required then
      update free_bets set status = 'voided' where id = bet.id;
    else
      odds_oui := round(1 + ((100.0 - (oui_count::numeric / total * 100)) / 100) * 4);
      odds_non := round(1 + ((oui_count::numeric / total * 100) / 100) * 4);

      if oui_count > non_count then
        odds_oui := 1;
      elsif non_count > oui_count then
        odds_non := 1;
      end if;

      update free_bets
        set status = 'closed', final_odds_oui = greatest(1, odds_oui), final_odds_non = greatest(1, odds_non)
        where id = bet.id;
    end if;
  end loop;
end;
$function$;

create or replace function public.confirm_free_bet_result(p_bet_id uuid, p_side text)
 returns integer language plpgsql security definer set search_path to 'public' as $function$
declare
  me uuid := auth.uid();
  b free_bets%rowtype;
  s record;
  v_count integer := 0;
begin
  if me is null then raise exception 'Utilisateur non authentifié'; end if;
  select * into b from free_bets where id = p_bet_id;
  if not found then raise exception 'Pari introuvable'; end if;
  if not (p_side = any (free_bet_sides(b.bet_type))) then raise exception 'Résultat invalide'; end if;

  for s in
    select fb.id from free_bets fb
    where (fb.id = b.id
           or (fb.author_id = b.author_id and fb.text = b.text and fb.deadline = b.deadline and fb.bet_type = b.bet_type))
      and fb.status = 'closed'
      and (
        (fb.validation_mode = 'confiance' and (fb.validator_id = me or exists (
          select 1 from group_members gm where gm.group_id = fb.group_id and gm.role = 'owner' and gm.profile_id = me)))
        or (fb.validation_mode = 'majorite' and fb.id = b.id and is_group_member(fb.group_id))
      )
      and not exists (select 1 from free_bet_resolutions r where r.bet_id = fb.id and r.profile_id = me)
  loop
    insert into free_bet_resolutions (bet_id, profile_id, confirmed_side) values (s.id, me, p_side);
    perform try_resolve_free_bet(s.id);
    v_count := v_count + 1;
  end loop;

  if v_count = 0 then raise exception 'Tu ne peux pas (ou plus) confirmer ce pari'; end if;
  return v_count;
end;
$function$;

create or replace function public.try_resolve_free_bet(p_bet_id uuid)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare
  bet free_bets%rowtype;
  min_required integer;
  winning_side text;
  owner_id uuid;
  v_top integer;
  v_ntop integer;
begin
  select * into bet from free_bets where id = p_bet_id and status = 'closed';
  if not found then return; end if;

  if bet.validation_mode = 'confiance' then
    select profile_id into owner_id from group_members where group_id = bet.group_id and role = 'owner' limit 1;

    select confirmed_side into winning_side
      from free_bet_resolutions
      where bet_id = p_bet_id
        and profile_id in (bet.validator_id, owner_id)
      order by confirmed_at asc
      limit 1;

    if winning_side is null then return; end if;
  else
    -- mode majorité (anciens paris) : le choix le plus confirmé, s'il atteint la majorité des membres
    select ceil(count(*) / 2.0) into min_required from group_members where group_id = bet.group_id;
    select max(n) into v_top from (select count(*) n from free_bet_resolutions where bet_id = p_bet_id group by confirmed_side) x;
    if v_top is null or v_top < min_required then return; end if;
    select count(*) into v_ntop from (select count(*) n from free_bet_resolutions where bet_id = p_bet_id group by confirmed_side) x where n = v_top;
    if v_ntop > 1 then
      update free_bets set status = 'contested' where id = p_bet_id;
      return;
    end if;
    select confirmed_side into winning_side from free_bet_resolutions where bet_id = p_bet_id
      group by confirmed_side having count(*) = v_top;
  end if;

  update free_bets
    set status = 'resolved', actual_result = winning_side, resolved_at = now(),
        resolved_by_mode = bet.validation_mode,
        resolved_by_profile = case when bet.validation_mode = 'confiance' then bet.validator_id else null end
    where id = p_bet_id;

  insert into points_ledger (group_id, profile_id, period_id, source_type, source_id, points)
  select bet.group_id, v.profile_id, bet.period_id, 'free_bet', bet.id,
         free_bet_odds(bet, winning_side) * (case when b.profile_id is not null then 2 else 1 end)
  from free_bet_votes v
  left join free_bet_boosts b on b.bet_id = p_bet_id and b.profile_id = v.profile_id
  where v.bet_id = p_bet_id and v.side = winning_side
  on conflict (group_id, profile_id, period_id, source_type, source_id) do nothing;

  insert into notifications (profile_id, type, text, ref_table, ref_id)
  select v.profile_id, 'result',
         'Résultat du pari « ' || left(bet.text, 80) || case when length(bet.text) > 80 then '…' else '' end
           || ' » : ' || free_bet_side_label(bet, winning_side),
         'free_bets', bet.id
  from free_bet_votes v
  where v.bet_id = p_bet_id;
end;
$function$;

create or replace function public.resolve_contested_bet(p_bet_id uuid, p_winning_side text)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare
  bet free_bets%rowtype;
begin
  select * into bet from free_bets where id = p_bet_id and status = 'contested';
  if not found then
    raise exception 'Pari introuvable ou pas en litige';
  end if;
  if not is_group_admin(bet.group_id) then
    raise exception 'Seul un owner/admin peut trancher un pari contesté';
  end if;
  if not (p_winning_side = any (free_bet_sides(bet.bet_type))) then
    raise exception 'Résultat invalide';
  end if;

  update free_bets
    set status = 'resolved', actual_result = p_winning_side, resolved_at = now(),
        resolved_by_mode = 'admin_tiebreak', resolved_by_profile = auth.uid()
    where id = p_bet_id;

  insert into points_ledger (group_id, profile_id, period_id, source_type, source_id, points)
  select bet.group_id, v.profile_id, bet.period_id, 'free_bet', bet.id,
         free_bet_odds(bet, p_winning_side) * (case when b.profile_id is not null then 2 else 1 end)
  from free_bet_votes v
  left join free_bet_boosts b on b.bet_id = p_bet_id and b.profile_id = v.profile_id
  where v.bet_id = p_bet_id and v.side = p_winning_side
  on conflict (group_id, profile_id, period_id, source_type, source_id) do nothing;

  insert into notifications (profile_id, type, text, ref_table, ref_id)
  select v.profile_id, 'result',
         'Résultat du pari « ' || left(bet.text, 80) || case when length(bet.text) > 80 then '…' else '' end
           || ' » : ' || free_bet_side_label(bet, p_winning_side),
         'free_bets', bet.id
  from free_bet_votes v
  where v.bet_id = p_bet_id;
end;
$function$;

-- décompte par choix (ajout des 3 colonnes 1N2 : le type de retour change)
drop function if exists public.get_free_bet_vote_counts(uuid);
create function public.get_free_bet_vote_counts(p_group_id uuid)
 returns table(bet_id uuid, oui_count integer, non_count integer, dom_count integer, nul_count integer, ext_count integer)
 language sql stable security definer set search_path to 'public' as $function$
  select v.bet_id,
    count(*) filter (where v.side = 'oui')::integer,
    count(*) filter (where v.side = 'non')::integer,
    count(*) filter (where v.side = 'dom')::integer,
    count(*) filter (where v.side = 'nul')::integer,
    count(*) filter (where v.side = 'ext')::integer
  from free_bet_votes v
  join free_bets fb on fb.id = v.bet_id
  where fb.group_id = p_group_id and is_group_member(p_group_id)
  group by v.bet_id;
$function$;
revoke execute on function public.get_free_bet_vote_counts(uuid) from anon;
