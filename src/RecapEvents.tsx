// Récap de la semaine : résultats des événements terminés (But en or,
// Total de buts, Journée x2, Duo). Une fois terminés, ils quittent
// l'accueil et ne se retrouvent plus qu'ici.
import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'
import { APP_EVENT_INFO, type AppEventKind } from './events'
import { TEAM_LABELS, minuteLabel, scoreForPrediction } from './WeeklySpecial'

type Team = 'domicile' | 'exterieur' | 'aucun_but'
interface GgMatch {
  id: string; home_team: string; away_team: string; resolved: boolean
  real_first_scorer_team: Team | null; real_first_goal_minute: number | null
}
interface GgPred { profile_id: string; match_id: string; pred_team: Team; pred_minute: number | null; profiles: { pseudo: string } | { pseudo: string }[] | null }
interface GoldenGoal {
  matches: (GgMatch & { mine: GgPred | null; myPts: number })[]
  top: { pseudo: string; pts: number; me: boolean }[]
}
interface EventResult {
  id: string; kind: AppEventKind; matchday: number
  result: { total?: number; best_gap?: number; best_avg?: number; winners?: string[] } | null
  my_prediction: number | null
}

const teamName = (m: GgMatch, t: Team) => (t === 'domicile' ? m.home_team : t === 'exterieur' ? m.away_team : TEAM_LABELS[t])
const pickLabel = (m: GgMatch, t: Team | null, minute: number | null) =>
  !t ? '—' : t === 'aucun_but' ? 'Aucun but' : `${teamName(m, t)}${minute != null ? ` ${minuteLabel(minute)}e` : ''}`
const MEDALS = ['🥇', '🥈', '🥉']

export default function RecapEvents({ groupId, weekStart, userId }: { groupId: string; weekStart: string; userId: string | undefined }) {
  const [gg, setGg] = useState<GoldenGoal | null>(null)
  const [events, setEvents] = useState<EventResult[]>([])
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      // But en or de la semaine (seulement s'il est terminé)
      const { data: ms } = await supabase.from('weekly_special_matches')
        .select('id, home_team, away_team, resolved, real_first_scorer_team, real_first_goal_minute, match_number')
        .eq('week_start', weekStart).order('match_number', { ascending: true })
      const matches = (ms ?? []) as GgMatch[]
      let golden: GoldenGoal | null = null
      if (matches.length > 0 && matches.every((m) => m.resolved)) {
        const { data: ps } = await supabase.from('weekly_special_predictions')
          .select('profile_id, match_id, pred_team, pred_minute, profiles(pseudo)')
          .eq('group_id', groupId).in('match_id', matches.map((m) => m.id))
        const preds = (ps ?? []) as unknown as GgPred[]
        const totals: Record<string, { pseudo: string; pts: number }> = {}
        for (const p of preds) {
          const m = matches.find((x) => x.id === p.match_id)!
          const prof = Array.isArray(p.profiles) ? p.profiles[0] : p.profiles
          const pts = scoreForPrediction(p.pred_team, p.pred_minute, m.real_first_scorer_team, m.real_first_goal_minute)
          totals[p.profile_id] = { pseudo: prof?.pseudo ?? '???', pts: (totals[p.profile_id]?.pts ?? 0) + pts }
        }
        golden = {
          matches: matches.map((m) => {
            const mine = preds.find((p) => p.match_id === m.id && p.profile_id === userId) ?? null
            return { ...m, mine, myPts: mine ? scoreForPrediction(mine.pred_team, mine.pred_minute, m.real_first_scorer_team, m.real_first_goal_minute) : 0 }
          }),
          top: Object.entries(totals).map(([id, v]) => ({ ...v, me: id === userId })).sort((a, b) => b.pts - a.pts).slice(0, 3),
        }
      }
      // événements de journée terminés dont la journée a commencé cette semaine
      const from = new Date(`${weekStart}T00:00:00Z`), to = new Date(from.getTime() + 7 * 86400000)
      const { data: evs } = await supabase.from('app_events').select('id')
        .not('resolved_at', 'is', null).gte('first_kickoff', from.toISOString()).lt('first_kickoff', to.toISOString())
      const views: EventResult[] = []
      for (const ev of (evs ?? []) as { id: string }[]) {
        const { data } = await supabase.rpc('get_event_view', { p_event_id: ev.id, p_group_id: groupId })
        if (data) views.push(data as EventResult)
      }
      if (!cancelled) { setGg(golden); setEvents(views); setLoaded(true) }
    }
    load()
    return () => { cancelled = true }
  }, [groupId, weekStart, userId])

  if (!loaded || (!gg && events.length === 0)) return null

  return (
    <div className="stats-card">
      <h3 className="stats-card-title">🎉 Événements de la semaine</h3>

      {gg && (
        <div className="recap-ev">
          <p className="recap-ev-title">🎯 But en or</p>
          <ul className="recap-ev-matches">
            {gg.matches.map((m) => (
              <li key={m.id}>
                <span className="recap-ev-match">{m.home_team} – {m.away_team}</span>
                <span>1er but : <b>{pickLabel(m, m.real_first_scorer_team, m.real_first_goal_minute)}</b></span>
                <span className="recap-ev-mine">
                  {m.mine ? <>Toi : {pickLabel(m, m.mine.pred_team, m.mine.pred_minute)} → <b>{m.myPts} pts</b></> : "Tu n'avais pas joué"}
                </span>
              </li>
            ))}
          </ul>
          {gg.top.length > 0 && (
            <ul className="recap-ev-top">
              {gg.top.map((t, i) => (
                <li key={t.pseudo} className={t.me ? 'is-me' : undefined}>
                  <span>{MEDALS[i]} {t.pseudo}{t.me ? ' (toi)' : ''}</span><b>{t.pts} pts</b>
                </li>
              ))}
            </ul>
          )}
          <p className="recap-ev-foot">Le 1er gagne +3 points au classement et +2 🪙.</p>
        </div>
      )}

      {events.map((ev) => {
        const info = APP_EVENT_INFO[ev.kind]
        const winners = ev.result?.winners ?? []
        return (
          <div className="recap-ev" key={ev.id}>
            <p className="recap-ev-title">{info.icon} {info.label} · journée {ev.matchday}</p>
            {ev.kind === 'total_buts' && ev.result?.total != null && (
              <p className="recap-ev-line">
                <b>{ev.result.total} buts</b> marqués
                {ev.my_prediction != null ? <> · toi : {ev.my_prediction} (écart {Math.abs(ev.my_prediction - ev.result.total)})</> : " · tu n'avais pas joué"}
              </p>
            )}
            {ev.kind === 'duo' && ev.result?.best_avg != null && (
              <p className="recap-ev-line">Meilleure équipe : <b>{ev.result.best_avg} pts</b> de moyenne</p>
            )}
            {ev.kind === 'journee_x2' ? (
              <p className="recap-ev-line">Tous les pronos de la journée ont compté double.</p>
            ) : (
              <p className="recap-ev-line">🏆 {winners.length ? winners.join(', ') : 'Pas de gagnant'}{winners.length ? ' : +3 points et +2 🪙' : ''}</p>
            )}
          </div>
        )
      })}
    </div>
  )
}
