-- Quitter une ligue (tout membre) et retirer un participant (créateur).
-- Pas de nouvelle table. Le membre qui part perd sa place dans la ligue
-- et son équipe tirée au sort ; son historique (pronos, points) reste en
-- base mais il n'apparaît plus dans le classement (lié à group_members).

create or replace function public.leave_group(p_group_id uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_new_owner uuid;
  v_pseudo text;
  v_name text;
begin
  if v_uid is null then raise exception 'Utilisateur non authentifié'; end if;
  select role into v_role from group_members where group_id = p_group_id and profile_id = v_uid;
  if v_role is null then raise exception 'Tu ne fais pas partie de cette ligue'; end if;
  select pseudo into v_pseudo from profiles where id = v_uid;
  select name into v_name from groups where id = p_group_id;

  -- le créateur s'en va : la ligue passe au plus ancien membre
  if v_role = 'owner' then
    select profile_id into v_new_owner from group_members
    where group_id = p_group_id and profile_id <> v_uid
    order by (role = 'admin') desc, joined_at asc limit 1;
    if v_new_owner is null then
      raise exception 'Tu es le seul membre : supprime plutôt la ligue';
    end if;
    update group_members set role = 'owner' where group_id = p_group_id and profile_id = v_new_owner;
  end if;

  delete from group_members where group_id = p_group_id and profile_id = v_uid;
  delete from team_assignments where group_id = p_group_id and profile_id = v_uid;

  -- on prévient le créateur (ou le nouveau créateur)
  insert into notifications (profile_id, type, text, ref_table, ref_id, related_profile_id)
  select gm.profile_id, 'result',
    '👋 ' || coalesce(v_pseudo, 'Un membre') || ' a quitté la ligue « ' || v_name || ' ».'
      || case when v_new_owner is not null then ' Tu en es maintenant le créateur 👑' else '' end,
    'groups', p_group_id, v_uid
  from group_members gm where gm.group_id = p_group_id and gm.role = 'owner';
end;
$$;

create or replace function public.remove_group_member(p_group_id uuid, p_profile_id uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
declare
  v_name text;
begin
  if auth.uid() is null then raise exception 'Utilisateur non authentifié'; end if;
  if not is_group_owner(p_group_id) then raise exception 'Seul le créateur de la ligue peut retirer un participant'; end if;
  if p_profile_id = auth.uid() then raise exception 'Utilise « Quitter la ligue » pour partir toi-même'; end if;
  if not exists (select 1 from group_members where group_id = p_group_id and profile_id = p_profile_id) then
    raise exception 'Ce joueur ne fait pas partie de la ligue';
  end if;
  select name into v_name from groups where id = p_group_id;

  delete from group_members where group_id = p_group_id and profile_id = p_profile_id;
  delete from team_assignments where group_id = p_group_id and profile_id = p_profile_id;

  insert into notifications (profile_id, type, text)
  values (p_profile_id, 'result', '🚪 Tu as été retiré de la ligue « ' || v_name || ' » par son créateur.');
end;
$$;

revoke execute on function public.leave_group(uuid) from anon;
revoke execute on function public.remove_group_member(uuid, uuid) from anon;
