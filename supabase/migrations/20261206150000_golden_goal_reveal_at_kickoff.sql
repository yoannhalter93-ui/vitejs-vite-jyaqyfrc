-- But en or : les pronostics du groupe sont visibles dès le coup d'envoi
-- (avant : seulement une fois le résultat connu). Table existante : pas de
-- nouveaux GRANT nécessaires.
drop policy if exists weekly_special_predictions_select on public.weekly_special_predictions;
create policy weekly_special_predictions_select on public.weekly_special_predictions
  for select to authenticated using (
    is_group_member(group_id) and (
      profile_id = auth.uid()
      or exists (
        select 1 from weekly_special_matches m
        where m.id = weekly_special_predictions.match_id
          and (m.resolved = true or m.kickoff_at <= now())
      )
    )
  );
