import { supabase } from './supabaseClient'
import { useState, useEffect, useRef, useCallback } from 'react';
import './App.css';
import { useAuth } from './AuthContext';
import Login from './Login';
import PasswordRecovery from './PasswordRecovery';
import Groups from './Groups';
import Home from './Home';
import BottomNav from './BottomNav';
import Predictions from './Predictions';
import Classement from './Classement';
import Roulette from './Roulette';
import TeamReveal from './TeamReveal';
import PenaltyDuel from './PenaltyDuel';
import WeeklyDuel from './WeeklyDuel';
import FreeBets from './FreeBets';
import JuggleGame from './JuggleGame';
import DribbleGame from './DribbleGame';
import FreeKickGame from './FreeKickGame';
import RondoGame from './RondoGame';
import Rules from './Rules';
import ToroSpectator from './ToroSpectator';
import JuggleSpectator from './JuggleSpectator';
import WeeklySpecial from './WeeklySpecial';
import Avatar from './Avatar'
import TeamBadge from './TeamBadge'
import PredictionsHistory from './PredictionsHistory'
import MyStats from './MyStats'
import Recap from './Recap'
import PullToRefresh from './PullToRefresh'
import Help from './Help'
import AdminEvents from './AdminEvents'
import AppEventScreen from './AppEventScreen'
import { SketchController, WhistleIcon } from './Icons'
import Chat from './Chat'
import { useWizzChannel } from './wizzChannel'
import { readPendingJoin, clearPendingJoin } from './invite'
import { useRedCards, redCardUntilLabel } from './redCards'
import { useAppUpdate } from './useAppUpdate'
import Announcement from './Announcement'
import ChampionshipEnd from './ChampionshipEnd'
import WaitingRoom from './WaitingRoom'
import ProfileSetup from './ProfileSetup'
import type { Gender } from './ProfileSetup'

// Photos "presets" proposées pour l'avatar (remplacent l'ancien choix
// d'emoji) : des images toutes faites, stockées dans public/avatar-presets,
// que la personne peut choisir sans avoir à importer sa propre photo.
// un pote « en direct » reste affiché ce temps-là après la fin de sa partie
const LIVE_GRACE_MS = 25000

const AVATAR_PRESETS = Array.from({ length: 46 }, (_, i) => `preset-${i + 1}.jpg`)

// Recadre l'image importée en carré (centré) et la redimensionne, pour que
// toutes les photos de profil aient le même format avant l'upload — évite
// d'envoyer des fichiers énormes ou des rectangles déformés par le CSS.
function cropImageToSquare(file: File, size: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    const url = URL.createObjectURL(file)
    img.onload = () => {
      URL.revokeObjectURL(url)
      const side = Math.min(img.width, img.height)
      const sx = (img.width - side) / 2
      const sy = (img.height - side) / 2
      const canvas = document.createElement('canvas')
      canvas.width = size
      canvas.height = size
      const ctx = canvas.getContext('2d')
      if (!ctx) { reject(new Error('Canvas non disponible sur cet appareil.')); return }
      ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size)
      canvas.toBlob((blob) => {
        if (blob) resolve(blob)
        else reject(new Error("Échec de la conversion de l'image."))
      }, 'image/jpeg', 0.85)
    }
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Impossible de lire cette image.")) }
    img.src = url
  })
}

type Screen =
  | 'accueil'
  | 'pronostics'
  | 'classement'
  | 'jeux'
  | 'roulette'
  | 'penalty'
  | 'quiz'
  | 'paris'
  | 'jonglages'
  | 'chat'
  | 'profil'
  | 'parametres'
  | 'historique-pronos'
  | 'stats'
  | 'aide'
  // récap de la semaine écoulée d'un groupe (case de l'accueil, notif du lundi)
  | 'recap'
  // événement But en or en cours (bannière de l'accueil, notif de lancement)
  | 'evenement'
  // événement de journée (Journée x2, Total de buts, Duo) : voir openEventId
  | 'evenement-journee'
  // gestion des événements, réservée à l'administrateur (Profil)
  | 'admin-events'
  // règles du jeu (accessibles depuis le Profil)
  | 'regles'
  // regarder un pote jouer au toro en direct (voir watching)
  | 'regarder'
  // prototype du mini-jeu Le toro, réservé à l'administrateur (Profil)
  | 'test-toro'
  // écran d'accueil de groupe (une seule fois, à la première entrée dans
  // un groupe) : explique + révèle l'équipe tirée au sort, voir TeamReveal
  | 'team-reveal';

// les 5 onglets de la barre de navigation en bas — "Jeux" regroupe les
// mini-jeux (Mon équipe / Duel penalty / Quiz / Mini-jeu), atteints via le
// hub plutôt que directement depuis la barre. Le Profil n'a pas son propre
// onglet ici : il reste accessible via l'avatar rond en haut à droite, ce
// qui libère une place pour le Tchat.
const BOTTOM_TABS: { key: Screen; label: string; icon: string }[] = [
  { key: 'accueil', label: 'Accueil', icon: '⚽' },
  { key: 'classement', label: 'Classement', icon: '🏆' },
  { key: 'jeux', label: 'Jeux', icon: '🎮' },
  { key: 'paris', label: 'Paris', icon: '🤝' },
  { key: 'chat', label: 'Tchat', icon: '💬' },
]

// "Mini-jeu" est une case unique dont le contenu tourne chaque semaine
// (jonglage / dribble / But en or...) — voir activeMinigame ; son
// icône/libellé/sous-titre sont recalculés à l'affichage plutôt que fixés
// ici, pour refléter le jeu réellement actif cette semaine.
const JEUX_HUB: { key: Screen; label: string; icon: string; sub: string; color: 'cream' | 'red' | 'green' | 'gold' }[] = [
  { key: 'penalty', label: 'Duel penalty', icon: '🥅', sub: 'Défie un membre du groupe', color: 'red' },
  { key: 'quiz', label: 'Quiz', icon: '🧠', sub: 'Duel de culture générale', color: 'green' },
  { key: 'jonglages', label: 'Mini-jeu', icon: '🤹', sub: 'Le défi de la semaine', color: 'gold' },
]

// Les 3 tuiles du sélecteur affiché en entrant dans "jonglages" : une case
// par mini-jeu possible, celle qui correspond à activeMinigame est
// cliquable (elle lance le jeu en plein écran), les deux autres restent
// grisées — même traitement visuel que l'ancien "teaser" de But en or.
// les 4 mini-jeux de la rotation hebdomadaire (voir assign_weekly_minigame)
type MinigameKey = 'jonglage' | 'dribble' | 'coup-franc' | 'toro' | 'jeu-semaine'

const MINIGAME_INFO: Record<MinigameKey, { icon: string; label: string }> = {
  jonglage: { icon: '🤹', label: 'Jonglage' },
  dribble: { icon: '⚽', label: 'Dribble' },
  'coup-franc': { icon: '🧱', label: 'Coup franc' },
  toro: { icon: '🐂', label: 'Le toro' },
  'jeu-semaine': { icon: '🎯', label: 'But en or' },
}

const MINIGAME_TILES: {
  key: MinigameKey
  icon: string
  label: string
  subActive: string
  subDisabled: string
}[] = [
  { key: 'jonglage', icon: '🤹', label: 'Jonglages', subActive: 'Ton défi de la semaine', subDisabled: 'Pas cette semaine' },
  { key: 'dribble', icon: '⚽', label: 'Dribble', subActive: 'Ton défi de la semaine', subDisabled: 'Pas cette semaine' },
  { key: 'coup-franc', icon: '🧱', label: 'Coup franc', subActive: 'Vise la lucarne', subDisabled: 'Pas cette semaine' },
  { key: 'toro', icon: '🐂', label: 'Le toro', subActive: 'Fais tourner le ballon', subDisabled: 'Pas cette semaine' },
  // But en or n'est plus un jeu de la semaine mais un événement (bannière de
  // l'accueil, lancé par l'administrateur — voir AdminEvents.tsx)
]

// à quel onglet du bas rattacher chaque écran interne (ex. "pronostics",
// atteint depuis le tableau de bord, reste sous l'onglet "Pronos")
function bottomTabFor(screen: Screen): Screen {
  if (screen === 'pronostics' || screen === 'recap' || screen === 'evenement' || screen === 'evenement-journee') return 'accueil'
  if (screen === 'regarder') return 'jeux'
  if (screen === 'penalty' || screen === 'quiz' || screen === 'jonglages') return 'jeux'
  if (screen === 'roulette') return 'accueil'
  if (screen === 'parametres' || screen === 'historique-pronos' || screen === 'stats' || screen === 'aide' || screen === 'admin-events' || screen === 'regles' || screen === 'test-toro') return 'profil'
  return screen
}

const DOMAIN_SWITCH_AT = '2026-09-27T19:40:00Z'

const VAPID_PUBLIC_KEY = 'BODqLXOAm-EvaSnvqqQCmRdfvSPk-QEZ1SAc8BDd8x-Fn3r-AteEiUDqCcciJ5ZxG5XR1z-zd8jgca1kjKfYiVg'

function urlBase64ToUint8Array(base64String: string) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const rawData = atob(base64)
  const outputArray = new Uint8Array(rawData.length)
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i)
  }
  return outputArray
}

// "aujourd'hui 17:00", "hier 17:00", sinon "24 sept. 17:00"
function friendlyDate(iso: string): string {
  const d = new Date(iso)
  const time = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
  const startOfDay = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const days = Math.round((startOfDay(new Date()) - startOfDay(d)) / 86400000)
  if (days === 0) return `aujourd'hui ${time}`
  if (days === 1) return `hier ${time}`
  return `${d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })} ${time}`
}

type PushStatus = 'ok' | 'unsupported' | 'ios-needs-install' | 'needs-permission' | 'denied' | 'error' | 'disabled'

// Un abonnement push est propre à cet appareil/navigateur (l'endpoint est
// stocké par ligne dans push_subscriptions) — la préférence "j'ai désactivé
// les notifications" est donc, logiquement, elle aussi locale à l'appareil :
// pas besoin d'une colonne en base, juste ce petit drapeau localStorage pour
// empêcher le useEffect de mount de se ré-abonner automatiquement tant que
// la permission navigateur reste "granted".
const PUSH_DISABLED_KEY = 'entrenous_push_disabled'
const PUSH_TIP_DISMISSED_KEY = 'entrenous_push_tip_dismissed_until'
// Bandeau "Installe l'appli" (joueur arrivé par un lien d'invitation, qui
// joue dans son navigateur) : croix mémorisée 7 jours sur l'appareil.
const INSTALL_TIP_DISMISSED_KEY = 'entrenous_install_tip_dismissed_until'
// Toujours la dernière version publiée par le workflow Android. Le jour où
// l'appli est sur le Play Store, remplacer par le lien du Play Store.
const ANDROID_APK_URL = 'https://github.com/yoannhalter93-ui/vitejs-vite-jyaqyfrc/releases/latest/download/entre-nous.apk'

// Où proposer l'installation : jamais dans l'appli installée (ni sur
// ordinateur), sinon selon le téléphone.
function installTarget(): 'android' | 'ios' | 'ios-other-browser' | null {
  if (pushClientKind() === 'app') return null
  const ua = navigator.userAgent
  if (/Android/i.test(ua)) return 'android'
  if (/iP(hone|od|ad)/.test(ua)) return /CriOS|FxiOS|EdgiOS/.test(ua) ? 'ios-other-browser' : 'ios'
  return null
}

// promptIfDefault ne doit être `true` que lors d'un appel déclenché par un
// vrai clic utilisateur (bouton "Activer les notifications") : demander la
// permission automatiquement au chargement (sans geste utilisateur) est
// silencieusement ignoré ou bloqué par la plupart des navigateurs récents
// (Chrome notamment), ce qui expliquait sans doute pourquoi personne
// n'avait jamais d'abonnement enregistré malgré aucune erreur visible.
interface PushResult {
  status: PushStatus
  // message technique brut, affiché tel quel dans la bannière d'erreur pour
  // pouvoir diagnostiquer à distance (par capture d'écran) sans avoir besoin
  // d'ouvrir la console du navigateur
  detail?: string
}

// L'appli Android (Trusted Web Activity) et l'icône d'écran d'accueil
// s'affichent en mode "standalone" ; un onglet de navigateur, non.
function pushClientKind(): 'app' | 'web-android' | 'web' {
  const standalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches ||
    (navigator as any).standalone === true ||
    document.referrer.startsWith('android-app://')
  if (standalone) return 'app'
  return /Android/i.test(navigator.userAgent) ? 'web-android' : 'web'
}

async function subscribeToPush(profileId: string, promptIfDefault = false): Promise<PushResult> {
  try {
    // Sur iPhone/iPad, Safari ne supporte les notifications push QUE si le
    // site a été ajouté à l'écran d'accueil et tourne en mode "app installée"
    // (display standalone) — dans un onglet Safari normal, PushManager
    // n'existe même pas, donc rien ne se passe silencieusement sans ce
    // détecteur (c'est la cause la plus probable d'un "je ne reçois pas les
    // push" sur iPhone).
    const isIOS = /iP(hone|od|ad)/.test(navigator.userAgent)
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as any).standalone === true
    if (isIOS && !isStandalone) return { status: 'ios-needs-install' }

    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return { status: 'unsupported' }

    // On demande la permission EN TOUT PREMIER, avant le moindre `await` —
    // y compris avant l'enregistrement du service worker. Certains
    // navigateurs (Safari en particulier) n'honorent
    // Notification.requestPermission() que s'il est appelé au tout début de
    // la pile d'appel du clic utilisateur : un `await` intercalé avant,
    // même rapide, peut suffire à leur faire perdre la trace du geste
    // utilisateur et bloquer l'appel sans la moindre erreur visible — ce qui
    // correspond exactement au symptôme observé (0 abonnement enregistré,
    // aucune erreur).
    let permission = Notification.permission
    if (permission === 'default') {
      if (!promptIfDefault) return { status: 'needs-permission' }
      permission = await Notification.requestPermission()
    }
    if (permission !== 'granted') return { status: 'denied' }

    const reg = await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`)
    await navigator.serviceWorker.ready

    let sub = await reg.pushManager.getSubscription()
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
      })
    }
    const json = sub.toJSON()
    if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
      return { status: 'error', detail: 'Abonnement navigateur incomplet (endpoint/clés manquants)' }
    }

    // Avant, l'erreur éventuelle de cet upsert (ex : bloqué par une policy
    // RLS) n'était jamais vérifiée — la fonction renvoyait 'ok' même si rien
    // n'avait été réellement enregistré en base, ce qui rendait ce genre de
    // panne totalement invisible.
    // Appli (Android installée, écran d'accueil) ou simple onglet ? Sur
    // Android, si l'appli est abonnée, on n'enregistre pas en plus l'onglet
    // du navigateur : ses notifs arriveraient en double et ouvriraient le
    // navigateur au lieu de l'appli.
    const client = pushClientKind()
    if (client === 'web-android') {
      const { data: appSubs } = await supabase.from('push_subscriptions')
        .select('id').eq('profile_id', profileId).eq('client', 'app').limit(1)
      if (appSubs && appSubs.length > 0) return { status: 'ok' }
    }
    const { error } = await supabase.from('push_subscriptions').upsert(
      { profile_id: profileId, endpoint: json.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth, client },
      { onConflict: 'endpoint' }
    )
    if (error) {
      console.error('Abonnement push créé côté navigateur mais refusé à l\'enregistrement', error)
      return { status: 'error', detail: `Enregistrement refusé : ${error.message}` }
    }
    // Passage à entrenous-foot.fr (27/09/2026) : les abonnements créés sur
    // l'ancienne adresse github.io restent valides côté navigateur, donc
    // sans ce ménage les notifs arriveraient en double une fois réabonné ici.
    await supabase.from('push_subscriptions').delete()
      .eq('profile_id', profileId)
      .lt('created_at', DOMAIN_SWITCH_AT)
      .neq('endpoint', json.endpoint)
    // l'appli est abonnée : on retire les abonnements "navigateur Android"
    // (ou d'origine inconnue, créés avant cette distinction) du même compte
    if (client === 'app') {
      await supabase.from('push_subscriptions').delete()
        .eq('profile_id', profileId)
        .or('client.is.null,client.eq.web-android')
        .neq('endpoint', json.endpoint)
    }
    return { status: 'ok' }
  } catch (e) {
    console.error('Abonnement aux notifications push impossible', e)
    const detail = e instanceof Error ? `${e.name}: ${e.message}` : String(e)
    return { status: 'error', detail }
  }
}

function App() {
  // Lien de réinitialisation de mot de passe : Supabase redirige ici avec
  // "type=recovery" dans le hash et connecte temporairement la personne le
  // temps qu'elle choisisse un nouveau mot de passe — on l'intercepte avant
  // tout le reste pour lui montrer l'écran dédié plutôt que l'appli.
  const [isRecovery, setIsRecovery] = useState(() => window.location.hash.includes('type=recovery'))
  const [juggleAlert, setJuggleAlert] = useState<{ profileId: string; pseudo: string; game: string } | null>(null)
  // pote qu'on regarde jouer au toro en direct (écran 'regarder')
  const [watching, setWatching] = useState<{ profileId: string; pseudo: string; game?: 'toro' | 'jonglage' } | null>(null)
  const [myPseudo, setMyPseudo] = useState<string | null>(null)
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null)
  const [avatarEmoji, setAvatarEmoji] = useState<string | null>(null)
  const [autoApplyAllLeagues, setAutoApplyAllLeagues] = useState(false)
  // homme / femme (accord des notifs) et profil créé à la 1re connexion ;
  // undefined = pas encore chargé
  const [gender, setGender] = useState<Gender | null | undefined>(undefined)
  const [onboarded, setOnboarded] = useState<boolean | undefined>(undefined)
  const [autoApplySaving, setAutoApplySaving] = useState(false)
  const [editingPseudo, setEditingPseudo] = useState(false)
  const [pseudoInput, setPseudoInput] = useState('')
  const [pseudoSaving, setPseudoSaving] = useState(false)
  const [pseudoError, setPseudoError] = useState<string | null>(null)
  const [showAvatarPicker, setShowAvatarPicker] = useState(false)
  const [avatarSaving, setAvatarSaving] = useState(false)
  const [avatarError, setAvatarError] = useState<string | null>(null)
  const [changingPassword, setChangingPassword] = useState(false)
  const [newPasswordInput, setNewPasswordInput] = useState('')
  const [newPasswordConfirmInput, setNewPasswordConfirmInput] = useState('')
  const [passwordSaving, setPasswordSaving] = useState(false)
  const [passwordError, setPasswordError] = useState<string | null>(null)
  // mini-jeu hebdomadaire actif (jonglages ou dribble) : change chaque
  // semaine via public.minigame_weeks, même classement/mêmes récompenses
  // des deux côtés, seul le jeu affiché change.
  const [activeMinigame, setActiveMinigame] = useState<MinigameKey>('jonglage')
  // écran "jonglages" : false = on affiche le sélecteur des 3 mini-jeux
  // (celui de la semaine cliquable, les 2 autres grisés) ; true = le jeu
  // choisi est lancé en plein écran. Remis à false dès qu'on quitte l'écran,
  // pour retomber sur le sélecteur à chaque nouvelle visite.
  const [minigamePlaying, setMinigamePlaying] = useState(false)
  // Résultat de la dernière semaine jouée pour chaque mini-jeu (jonglage /
  // dribble / but en or) : affiché directement sur la vignette grisée du
  // sélecteur, pour que "qui a gagné avec quel score" reste consultable même
  // une fois la semaine passée (la vignette n'étant alors plus cliquable, on
  // ne peut plus rentrer dans l'écran du jeu pour y voir son Palmarès).
  const [lastMinigameResults, setLastMinigameResults] = useState<
    Record<string, { weekStart: string; podium: { rank: number; pseudo: string; score: number }[] } | null>
  >({})

  useEffect(() => {
    const checkActiveMinigame = () => {
      supabase.rpc('get_active_minigame').then(({ data, error }: any) => {
        if (!error && data) setActiveMinigame(data)
      })
    }
    checkActiveMinigame()
    // Le mini-jeu actif change chaque lundi à minuit UTC : sans ceci, une
    // appli restée ouverte en arrière-plan à ce moment-là (PWA relancée
    // depuis le multitâche plutôt que vraiment fermée) continuerait
    // d'afficher l'ancien jeu jusqu'à un vrai redémarrage — on revérifie
    // donc aussi à chaque retour au premier plan.
    const onVisible = () => { if (document.visibilityState === 'visible') checkActiveMinigame() }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  const { session, loading, signOut } = useAuth();
  const [selectedGroup, setSelectedGroup] = useState<{
    id: string;
    name: string;
  } | null>(null);

  // ligue arrêtée (fin de championnat) : page de fin à la place de l'accueil
  const [groupEnded, setGroupEnded] = useState(false)
  // nouvelle ligue pas encore lancée par son créateur : salle d'attente
  const [groupWaiting, setGroupWaiting] = useState(false)
  useEffect(() => {
    setGroupEnded(false)
    setGroupWaiting(false)
    if (!selectedGroup?.id) return
    let cancelled = false
    supabase.from('groups').select('ended_at, awaiting_kickoff').eq('id', selectedGroup.id).maybeSingle()
      .then(({ data }) => {
        if (cancelled) return
        setGroupEnded(!!data?.ended_at)
        setGroupWaiting(!!data?.awaiting_kickoff)
      })
    return () => { cancelled = true }
  }, [selectedGroup?.id])

  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  // Suppression de compte en 2 temps (voir la migration
  // account_deletion_support côté base) : d'abord la RPC qui anonymise le
  // profil et fait quitter tous les groupes (tourne avec la session en
  // cours, pour que auth.uid() soit bien renseigné), puis la fonction Edge
  // qui supprime réellement la ligne auth.users (email, mot de passe) — la
  // seule étape qui coupe vraiment l'accès au compte.
  const handleDeleteAccount = async () => {
    setDeleteBusy(true)
    setDeleteError(null)
    try {
      const { error: rpcErr } = await supabase.rpc('delete_my_account_data')
      if (rpcErr) throw rpcErr
      const { data: fnData, error: fnErr } = await supabase.functions.invoke('delete-account')
      if (fnErr) throw fnErr
      if (fnData?.error) throw new Error(fnData.error)
      await signOut()
    } catch (e: any) {
      setDeleteError(
        e?.message ||
        'Suppression impossible pour le moment. Tes données ont peut-être déjà été effacées mais ton compte existe peut-être encore — réessaie, ou contacte-nous si ça persiste.'
      )
      setDeleteBusy(false)
    }
  }

  useEffect(() => {
    if (!session?.user?.id) return
    supabase
      .from('profiles')
      .select('pseudo, avatar_url, avatar_emoji, auto_apply_all_leagues, gender, onboarded')
      .eq('id', session.user.id)
      .maybeSingle()
      .then(({ data }) => {
        setMyPseudo(data?.pseudo ?? null)
        setAvatarUrl(data?.avatar_url ?? null)
        setAvatarEmoji(data?.avatar_emoji ?? null)
        setAutoApplyAllLeagues(data?.auto_apply_all_leagues ?? false)
        // ligne absente ou colonnes pas encore en base : on ne bloque personne
        setGender((data?.gender as Gender | null | undefined) ?? (data && 'gender' in data ? null : undefined))
        setOnboarded(data && 'onboarded' in data ? !!data.onboarded : true)
      })
  }, [session?.user?.id])

  // Choix du pseudo : validation légère (longueur) puis mise à jour directe
  // de la ligne profiles — la policy RLS "modifier son profil" (id =
  // auth.uid()) autorise déjà ce self-service, aucun changement côté base
  // n'a été nécessaire pour ça.
  const handleSavePseudo = async () => {
    const trimmed = pseudoInput.trim()
    if (trimmed.length < 2) {
      setPseudoError('Le pseudo doit faire au moins 2 caractères.')
      return
    }
    if (trimmed.length > 20) {
      setPseudoError('Le pseudo doit faire au plus 20 caractères.')
      return
    }
    if (!session?.user?.id) return
    setPseudoSaving(true)
    setPseudoError(null)
    const { error } = await supabase.from('profiles').update({ pseudo: trimmed }).eq('id', session.user.id)
    setPseudoSaving(false)
    if (error) {
      setPseudoError(error.message)
      return
    }
    setMyPseudo(trimmed)
    setEditingPseudo(false)
  }

  // Création du profil (1re connexion) ou simple choix homme / femme
  const handleProfileSetup = async ({ pseudo, gender: g }: { pseudo: string; gender: Gender }) => {
    if (!session?.user?.id) return 'Session expirée, reconnecte-toi.'
    const patch: { gender: Gender; onboarded: boolean; pseudo?: string } = { gender: g, onboarded: true }
    if (!onboarded) patch.pseudo = pseudo
    const { error } = await supabase.from('profiles').update(patch).eq('id', session.user.id)
    if (error) return error.message
    if (patch.pseudo) setMyPseudo(patch.pseudo)
    setGender(g)
    setOnboarded(true)
    return null
  }
  const handleSetGender = async (g: Gender) => {
    if (!session?.user?.id || g === gender) return
    const prev = gender
    setGender(g)
    const { error } = await supabase.from('profiles').update({ gender: g }).eq('id', session.user.id)
    if (error) setGender(prev)
  }

  // Pronostics appliqués automatiquement à toutes les ligues : simple mise à
  // jour optimiste de la colonne profiles.auto_apply_all_leagues (policy RLS
  // "modifier son profil" déjà en place, comme pour le pseudo). Le fan-out
  // réel vers les autres ligues se fait côté RPC submit_prediction_all_leagues
  // (voir Predictions.tsx), pas ici.
  const handleToggleAutoApplyAllLeagues = async () => {
    if (!session?.user?.id || autoApplySaving) return
    const next = !autoApplyAllLeagues
    setAutoApplySaving(true)
    setAutoApplyAllLeagues(next)
    const { error } = await supabase.from('profiles').update({ auto_apply_all_leagues: next }).eq('id', session.user.id)
    setAutoApplySaving(false)
    if (error) setAutoApplyAllLeagues(!next)
  }

  // Changement de mot de passe : Supabase permet de mettre à jour le mot de
  // passe de la session en cours sans redemander l'ancien (auth.updateUser),
  // donc pas besoin de champ "mot de passe actuel" ici — la personne est
  // déjà authentifiée pour arriver jusqu'à cet écran.
  const handleChangePassword = async () => {
    setPasswordError(null)
    if (newPasswordInput.length < 6) {
      setPasswordError('Le mot de passe doit faire au moins 6 caractères.')
      return
    }
    if (newPasswordInput !== newPasswordConfirmInput) {
      setPasswordError('Les deux mots de passe ne correspondent pas.')
      return
    }
    setPasswordSaving(true)
    const { error } = await supabase.auth.updateUser({ password: newPasswordInput })
    setPasswordSaving(false)
    if (error) {
      setPasswordError(error.message)
      return
    }
    setChangingPassword(false)
    setNewPasswordInput('')
    setNewPasswordConfirmInput('')
  }

  // Choix d'une photo preset parmi les préréglages : instantané, et efface
  // une éventuelle photo importée précédente (avatar_url pointe simplement
  // vers l'image statique servie par l'appli plutôt que vers le bucket
  // "avatars" de l'utilisateur).
  const handleSelectPreset = async (filename: string) => {
    if (!session?.user?.id) return
    setAvatarSaving(true)
    setAvatarError(null)
    const url = `${window.location.origin}${import.meta.env.BASE_URL}avatar-presets/${filename}`
    const { error } = await supabase.from('profiles').update({ avatar_url: url, avatar_emoji: null }).eq('id', session.user.id)
    setAvatarSaving(false)
    if (error) {
      setAvatarError(error.message)
      return
    }
    setAvatarUrl(url)
    setAvatarEmoji(null)
    setShowAvatarPicker(false)
  }

  // Import d'une vraie photo : recadrage carré côté client, upload dans le
  // bucket public "avatars" (chemin {user_id}/avatar.jpg, upsert pour
  // remplacer une ancienne photo), puis on stocke l'URL publique. Le "?v="
  // force le navigateur à recharger l'image après un remplacement, vu que
  // le chemin de fichier ne change jamais.
  const handlePhotoInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !session?.user?.id) return
    setAvatarSaving(true)
    setAvatarError(null)
    try {
      const blob = await cropImageToSquare(file, 256)
      const path = `${session.user.id}/avatar.jpg`
      const { error: uploadError } = await supabase.storage.from('avatars').upload(path, blob, {
        upsert: true,
        contentType: 'image/jpeg',
      })
      if (uploadError) throw uploadError
      const { data } = supabase.storage.from('avatars').getPublicUrl(path)
      const publicUrl = `${data.publicUrl}?v=${Date.now()}`
      const { error: updateError } = await supabase.from('profiles').update({ avatar_url: publicUrl, avatar_emoji: null }).eq('id', session.user.id)
      if (updateError) throw updateError
      setAvatarUrl(publicUrl)
      setAvatarEmoji(null)
      setShowAvatarPicker(false)
    } catch (err: any) {
      setAvatarError(err?.message || "Impossible d'importer cette photo.")
    } finally {
      setAvatarSaving(false)
    }
  }

  // Bandeau "X joue au mini-jeu !" : canal partagé avec les mini-jeux (voir
  // wizzChannel.ts), qui y diffusent le début/fin de leurs parties.
  const juggleAlertTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // pendant une partie : simple bulle flottante 4 s (voir plus bas)
  const [playingToast, setPlayingToast] = useState<string | null>(null)
  const playingToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // potes en train de jouer au toro en ce moment (présence du canal du groupe)
  const [liveToro, setLiveToro] = useState<{ profileId: string; pseudo: string; game: 'toro' | 'jonglage' }[]>([])
  const [liveToroClosed, setLiveToroClosed] = useState<string[]>([])
  const liveSeenRef = useRef(new Map<string, { pseudo: string; game: 'toro' | 'jonglage'; at: number }>())
  const liveGraceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const refreshLiveToro = useCallback(() => {
    const now = Date.now()
    for (const [id, v] of liveSeenRef.current) if (now - v.at > LIVE_GRACE_MS) liveSeenRef.current.delete(id)
    setLiveToro((prev) => {
      const next = [...liveSeenRef.current].map(([profileId, v]) => ({ profileId, pseudo: v.pseudo, game: v.game }))
      return next.length === prev.length && next.every((x, i) => x.profileId === prev[i].profileId && x.game === prev[i].game) ? prev : next
    })
    if (liveGraceTimerRef.current) clearTimeout(liveGraceTimerRef.current)
    if (liveSeenRef.current.size) liveGraceTimerRef.current = setTimeout(refreshLiveToro, 5000)
  }, [])
  const sendOnWizzChannel = useWizzChannel(session?.user?.id ? selectedGroup?.id : null, {
    onPresence: (state: Record<string, { playing?: string; profileId?: string; pseudo?: string }[]>) => {
      const seen = new Map<string, { pseudo: string; game: 'toro' | 'jonglage' }>()
      for (const metas of Object.values(state ?? {})) {
        for (const m of metas) {
          if ((m.playing === 'toro' || m.playing === 'jonglage') && m.profileId && m.profileId !== session?.user?.id) {
            seen.set(m.profileId, { pseudo: m.pseudo || 'Un coéquipier', game: m.playing })
          }
        }
      }
      // un pote qui rate et relance tout de suite ne doit pas faire clignoter
      // le bandeau : on le garde encore LIVE_GRACE_MS après la fin de sa partie
      const now = Date.now()
      for (const [id, v] of seen) liveSeenRef.current.set(id, { ...v, at: now })
      refreshLiveToro()
    },
    onPlaying: (payload) => {
      if (!payload || payload.profileId === session?.user?.id) return
      if (payload.action === 'start') {
        setJuggleAlert({ profileId: payload.profileId, pseudo: payload.pseudo || 'Un coéquipier', game: payload.game || 'jonglage' })
        setPlayingToast(`${MINIGAME_INFO[(payload.game || 'jonglage') as MinigameKey]?.icon ?? '🤹'} ${payload.pseudo || 'Un coéquipier'} joue aussi au mini-jeu !`)
        if (playingToastTimerRef.current) clearTimeout(playingToastTimerRef.current)
        playingToastTimerRef.current = setTimeout(() => setPlayingToast(null), 4000)
        if (juggleAlertTimerRef.current) clearTimeout(juggleAlertTimerRef.current)
        juggleAlertTimerRef.current = setTimeout(() => setJuggleAlert(null), 35000)
      } else if (payload.action === 'stop') {
        // pas tout de suite : il relance souvent une partie dans la foulée
        if (juggleAlertTimerRef.current) clearTimeout(juggleAlertTimerRef.current)
        juggleAlertTimerRef.current = setTimeout(() => setJuggleAlert(null), LIVE_GRACE_MS)
      }
    },
  })

  useEffect(() => {
    // changement de groupe : le bandeau de l'ancien groupe n'a plus de sens
    setJuggleAlert(null)
    liveSeenRef.current.clear()
    setLiveToro([])
    return () => {
      if (juggleAlertTimerRef.current) { clearTimeout(juggleAlertTimerRef.current); juggleAlertTimerRef.current = null }
    }
  }, [selectedGroup?.id])

  const sendWizz = () => {
    if (!juggleAlert) return
    // effet en direct seulement : plus de notification à chaque wizz (trop de notifs)
    sendOnWizzChannel('wizz', { targetProfileId: juggleAlert.profileId, fromPseudo: myPseudo || 'Un ami' })
  }

  const [screen, setScreen] = useState<Screen>('accueil');
  // nouvelle version en ligne : rechargement auto au retour sur l'appli (hors partie)
  const updateReady = useAppUpdate(minigamePlaying || screen === 'regarder')

  useEffect(() => {
    if (screen !== 'jonglages') setMinigamePlaying(false)
  }, [screen])

  // chaque écran s'ouvre en haut : sinon il héritait du défilement de
  // l'écran précédent (ex. Classement qui s'ouvrait à moitié descendu)
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [screen, selectedGroup?.id])

  // Historique de navigation : l'appli n'a qu'une seule URL, donc sans ça le
  // bouton "retour" d'Android (et de l'appli Play Store) quittait carrément
  // l'appli au lieu de revenir à l'écran précédent. Chaque changement
  // d'écran/groupe/partie en cours ajoute une entrée d'historique ; "retour"
  // restaure l'entrée précédente.
  useEffect(() => {
    const state = { screen, group: selectedGroup, playing: minigamePlaying }
    const current = window.history.state?.entreNous
    if (!current) {
      window.history.replaceState({ ...window.history.state, entreNous: state }, '')
      return
    }
    // déjà l'entrée courante (cas typique : on vient justement d'un "retour")
    if (current.screen === state.screen && current.group?.id === state.group?.id && current.playing === state.playing) return
    window.history.pushState({ entreNous: state }, '')
  }, [screen, selectedGroup, minigamePlaying])

  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      const s = e.state?.entreNous
      if (!s) return
      setShowNotifPanel(false)
      setShowBonusPanel(false)
      setSelectedGroup(s.group)
      setScreen(s.screen)
      setMinigamePlaying(s.playing)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  // Résultats de la dernière semaine jouée pour chaque mini-jeu, chargés en
  // entrant sur l'écran du sélecteur (voir lastMinigameResults ci-dessus).
  useEffect(() => {
    if (screen !== 'jonglages' || !selectedGroup?.id) return
    const groupId = selectedGroup.id
    ;(['jonglage', 'dribble', 'coup-franc', 'toro', 'jeu-semaine'] as const).forEach((key) => {
      supabase.rpc('get_last_minigame_podium', { p_group_id: groupId, p_game_key: key }).then(({ data, error }: any) => {
        if (error) return
        setLastMinigameResults((prev) => ({
          ...prev,
          [key]: data && data.podium?.length ? { weekStart: data.week_start, podium: data.podium } : null,
        }))
      })
    })
  }, [screen, selectedGroup?.id])

  // nombre de paris libres ouverts sur lesquels je n'ai pas encore voté,
  // pour afficher un petit badge sur l'onglet "Paris libres" (même principe
  // que le badge de la cloche de notifications)
  const [openBetsToVoteCount, setOpenBetsToVoteCount] = useState(0)

  const refreshOpenBetsToVoteCount = async () => {
    if (!selectedGroup?.id || !session?.user?.id) { setOpenBetsToVoteCount(0); return }
    const { data: b } = await supabase
      .from('free_bets').select('id, deadline')
      .eq('group_id', selectedGroup.id).eq('status', 'open')
    const openIds = (b ?? []).filter((x: any) => new Date(x.deadline) > new Date()).map((x: any) => x.id)
    if (openIds.length === 0) { setOpenBetsToVoteCount(0); return }
    const { data: myVotes } = await supabase
      .from('free_bet_votes').select('bet_id').eq('profile_id', session.user.id).in('bet_id', openIds)
    const voted = new Set((myVotes ?? []).map((v: any) => v.bet_id))
    setOpenBetsToVoteCount(openIds.filter((id: string) => !voted.has(id)).length)
  }

  useEffect(() => {
    refreshOpenBetsToVoteCount()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedGroup?.id, session?.user?.id, screen])

  // duels (quiz / penalty) de la semaine où c'est à moi de jouer : badge sur
  // l'onglet "Jeux", même principe que le badge "Paris"
  // adversaire du duel à jouer (null = rien à jouer) : sert au badge et à
  // signaler la bonne tuile dans l'écran Jeux
  const [duelsToPlay, setDuelsToPlay] = useState<{ penalty: string | null; quiz: string | null }>({ penalty: null, quiz: null })
  const duelsToPlayCount = (duelsToPlay.penalty !== null ? 1 : 0) + (duelsToPlay.quiz !== null ? 1 : 0)
  // incrémenté par "tirer pour rafraîchir" : sert de key à <main>, ce qui
  // remonte l'écran courant et recharge donc ses données
  const [refreshKey, setRefreshKey] = useState(0)
  useEffect(() => {
    if (!selectedGroup?.id || !session?.user?.id) { setDuelsToPlay({ penalty: null, quiz: null }); return }
    let cancelled = false
    supabase.rpc('get_my_week_duels', { p_group_id: selectedGroup.id }).then(({ data, error }: any) => {
      if (cancelled || error || !data) return
      const opp = (d: any) => (d?.state === 'to_play' ? d.opponent ?? '' : null)
      setDuelsToPlay({ penalty: opp(data.penalty), quiz: opp(data.quiz) })
    })
    return () => { cancelled = true }
  }, [selectedGroup?.id, session?.user?.id, screen, refreshKey])

  // ordre d'affichage dans le panneau des jetons
  const BONUS_CODES = ['joker_x2', 'double_ou_rien', 'bouclier', 'carton_rouge', 'retirage_force', 'echange_equipe', 'bonus_inverse', 'revanche_duel']
  const [tokenBalance, setTokenBalance] = useState<number | null>(null)
  const [bonusCatalog, setBonusCatalog] = useState<any[]>([])
  const [showBonusPanel, setShowBonusPanel] = useState(false)
  const [bonusTargetPicker, setBonusTargetPicker] = useState<string | null>(null)
  const [groupMembersForBonus, setGroupMembersForBonus] = useState<{ id: string; pseudo: string; avatar_url: string | null; avatar_emoji: string | null; team: string | null; inverted: boolean }[]>([])
  const [myBonusTeam, setMyBonusTeam] = useState<{ team: string | null; inverted: boolean }>({ team: null, inverted: false })
  const [bonusBusy, setBonusBusy] = useState(false)
  const [bonusError, setBonusError] = useState<string | null>(null)
  // message après un bonus (bouclier activé, bonus bloqué par un bouclier…)
  const [bonusNotice, setBonusNotice] = useState<string | null>(null)
  // administrateur de l'appli (gestion des événements) — vérifié côté
  // serveur à chaque action, ceci ne sert qu'à afficher le menu
  const [isAdmin, setIsAdmin] = useState(false)
  const [openEventId, setOpenEventId] = useState<string | null>(null)
  useEffect(() => {
    if (!session?.user?.id) { setIsAdmin(false); return }
    supabase.rpc('is_app_admin').then(({ data }: any) => setIsAdmin(data === true))
  }, [session?.user?.id])
  // mon bouclier actif dans ce groupe (je suis le seul à le voir)
  const [hasShield, setHasShield] = useState(false)
  const [redCardsKey, setRedCardsKey] = useState(0)
  const redCards = useRedCards(selectedGroup?.id, `${redCardsKey}-${refreshKey}`)
  const myRedCardUntil = session?.user?.id ? redCards[session.user.id] : undefined

  // Ouverture de l'appli (et retour au premier plan) : enregistre le "vu
  // pour la dernière fois" et le nombre d'ouvertures du jour (RPC
  // touch_app_open), au plus une fois toutes les 5 min par appareil.
  useEffect(() => {
    if (!session?.user?.id) return
    const KEY = 'entrenous_last_open_ping'
    const ping = () => {
      if (document.visibilityState !== 'visible') return
      let last = 0
      try { last = Number(window.localStorage.getItem(KEY) || 0) } catch { /* stockage indisponible */ }
      if (Date.now() - last < 5 * 60 * 1000) return
      try { window.localStorage.setItem(KEY, String(Date.now())) } catch { /* idem */ }
      supabase.rpc('touch_app_open').then(() => {})
    }
    ping()
    document.addEventListener('visibilitychange', ping)
    return () => document.removeEventListener('visibilitychange', ping)
  }, [session?.user?.id])

  // Chargé une fois connecté : le catalogue n'est lisible que par un
  // utilisateur authentifié. Chargé au démarrage (session pas encore
  // restaurée), la requête partait en anonyme et la liste restait vide.
  useEffect(() => {
    if (!session?.user?.id) return
    supabase.from('bonus_catalog').select('*').in('code', BONUS_CODES).then(({ data }: any) => {
      if (data) setBonusCatalog([...data].sort((a: any, b: any) => BONUS_CODES.indexOf(a.code) - BONUS_CODES.indexOf(b.code)))
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user?.id])

  const refreshTokenBalance = () => {
    if (!selectedGroup?.id) return
    supabase.rpc('get_token_balance', { p_group_id: selectedGroup.id }).then(({ data, error }: any) => {
      if (!error) setTokenBalance(data)
    })
  }

  const refreshShield = () => {
    if (!selectedGroup?.id || !session?.user?.id) { setHasShield(false); return }
    supabase
      .from('bonus_shields')
      .select('id')
      .eq('group_id', selectedGroup.id)
      .eq('profile_id', session.user.id)
      .is('consumed_at', null)
      .then(({ data }: any) => setHasShield((data ?? []).length > 0))
  }

  useEffect(() => {
    if (!selectedGroup?.id) { setTokenBalance(null); return }
    refreshTokenBalance()
  }, [selectedGroup?.id])

  useEffect(() => {
    if (showBonusPanel) { refreshTokenBalance(); refreshShield() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showBonusPanel, selectedGroup?.id])

  // Catalogue vide (réseau coupé au démarrage) : on retente à l'ouverture
  useEffect(() => {
    if (!showBonusPanel || bonusCatalog.length || !session?.user?.id) return
    supabase.from('bonus_catalog').select('*').in('code', BONUS_CODES).then(({ data }: any) => {
      if (data) setBonusCatalog([...data].sort((a: any, b: any) => BONUS_CODES.indexOf(a.code) - BONUS_CODES.indexOf(b.code)))
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showBonusPanel])

  const openBonusTargetPicker = async (code: string) => {
    if (!selectedGroup?.id || !session?.user?.id) return
    setBonusError(null)
    // joueurs + leur équipe attitrée de la période en cours : pour un
    // échange / retirage / inversé, c'est l'équipe qu'on vise
    const [{ data }, { data: period }] = await Promise.all([
      supabase.from('group_members').select('profile_id, profiles(pseudo, avatar_url, avatar_emoji)').eq('group_id', selectedGroup.id),
      supabase.from('group_periods').select('id').eq('group_id', selectedGroup.id).eq('is_current', true).maybeSingle(),
    ])
    const { data: teams } = period
      ? await supabase.from('team_assignments').select('profile_id, team_name, inverted').eq('group_id', selectedGroup.id).eq('period_id', period.id)
      : { data: [] as { profile_id: string; team_name: string; inverted: boolean }[] }
    const teamOf = new Map((teams ?? []).map((t) => [t.profile_id, t]))
    const mine = teamOf.get(session.user.id)
    setMyBonusTeam({ team: mine?.team_name ?? null, inverted: !!mine?.inverted })
    const members = (data ?? [])
      .map((m: any) => ({
        id: m.profile_id,
        pseudo: m.profiles?.pseudo ?? '?',
        avatar_url: m.profiles?.avatar_url ?? null,
        avatar_emoji: m.profiles?.avatar_emoji ?? null,
        team: teamOf.get(m.profile_id)?.team_name ?? null,
        inverted: !!teamOf.get(m.profile_id)?.inverted,
      }))
      .filter((m: any) => m.id !== session.user.id)
      .sort((a: any, b: any) => (a.team ?? '~').localeCompare(b.team ?? '~'))
    setGroupMembersForBonus(members)
    if (code === 'carton_rouge') setRedCardsKey((k) => k + 1)
    setBonusTargetPicker(code)
  }

  const applyBonus = async (code: string, targetId: string | null) => {
    if (!selectedGroup?.id) return
    setBonusBusy(true)
    setBonusError(null)
    try {
      const RPC: Record<string, string> = {
        echange_equipe: 'use_bonus_echange_equipe',
        retirage_force: 'use_bonus_retirage_force',
        bonus_inverse: 'use_bonus_inverse',
        carton_rouge: 'use_bonus_carton_rouge',
      }
      if (!RPC[code]) return
      const { data: outcome, error } = await supabase.rpc(RPC[code], { p_group_id: selectedGroup.id, p_target_id: targetId })
      if (error) throw error
      setBonusTargetPicker(null)
      setShowBonusPanel(false)
      refreshTokenBalance()
      const label = bonusCatalog.find((b) => b.code === code)?.label ?? 'bonus'
      const target = groupMembersForBonus.find((m) => m.id === targetId)?.pseudo ?? 'Ta cible'
      if (outcome === 'bloque') {
        setBonusNotice(`🛡️ ${target} avait un bouclier ! Ton bonus « ${label} » n'a eu aucun effet et tes jetons sont perdus.`)
      } else if (code === 'carton_rouge') {
        setRedCardsKey((k) => k + 1)
        setBonusNotice(`🟥 Carton rouge pour ${target} ! Privé du jeu de la semaine pendant 24 h.`)
      } else {
        setBonusNotice(`✅ « ${label} » utilisé !`)
      }
    } catch (e: any) {
      setBonusError(e.message || 'Erreur')
    } finally {
      setBonusBusy(false)
    }
  }

  const [notifications, setNotifications] = useState<any[]>([])
  const [showNotifPanel, setShowNotifPanel] = useState(false)
  const [freshNotifIds, setFreshNotifIds] = useState<Set<string>>(new Set())

  // Un appui en dehors du panneau jetons / notifications le ferme. Cet
  // appui-là ne fait rien d'autre (pas d'ouverture de jeu par erreur).
  useEffect(() => {
    if (!(showBonusPanel && !bonusTargetPicker) && !showNotifPanel) return
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null
      if (t?.closest('.token-balance-wrap, .notif-bell-wrap')) return
      setShowBonusPanel(false)
      setShowNotifPanel(false)
      const swallow = (ev: MouseEvent) => { ev.stopPropagation(); ev.preventDefault() }
      document.addEventListener('click', swallow, { capture: true, once: true })
      setTimeout(() => document.removeEventListener('click', swallow, { capture: true }), 600)
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [showBonusPanel, showNotifPanel, bonusTargetPicker])
  const unreadNotifCount = notifications.filter((n) => !n.read).length

  const loadNotifications = () => {
    if (!session?.user?.id) return
    supabase
      .from('notifications')
      .select('*')
      .eq('profile_id', session.user.id)
      .order('created_at', { ascending: false })
      .limit(30)
      .then(({ data }: any) => {
        if (data) setNotifications(data)
      })
  }

  useEffect(() => {
    if (!session?.user?.id) { setNotifications([]); return }
    loadNotifications()
  }, [session?.user?.id])

  // Les notifications ci-dessus ne sont chargées qu'une fois à la connexion :
  // sans temps réel, le badge de la cloche (et le point rouge du Tchat,
  // juste en dessous) ne bougerait qu'au prochain rechargement de l'appli.
  // On s'abonne donc aux nouvelles notifications de l'utilisateur, sur le
  // même principe que Chat.tsx s'abonne aux nouveaux messages.
  useEffect(() => {
    if (!session?.user?.id) return
    const channel = supabase
      .channel(`notifications-${session.user.id}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'notifications', filter: `profile_id=eq.${session.user.id}` },
        (payload: any) => {
          const row = payload.new
          setNotifications((prev) => (prev.some((n) => n.id === row.id) ? prev : [row, ...prev]))
        }
      )
      .subscribe()
    return () => {
      supabase.removeChannel(channel)
    }
  }, [session?.user?.id])

  // Nombre de messages de tchat non lus, pour le petit point rouge sur
  // l'onglet Tchat de la barre du bas (même principe que le badge "Paris").
  const unreadMessageCount = notifications.filter((n) => !n.read && n.type === 'message').length

  // En ouvrant le Tchat, on marque les notifications de messages comme lues
  // pour faire disparaître le point rouge (comme sur WhatsApp/Messenger : le
  // badge se vide dès qu'on ouvre la discussion).
  useEffect(() => {
    if (screen !== 'chat' || !session?.user?.id) return
    const unread = notifications.filter((n) => !n.read && n.type === 'message')
    if (unread.length === 0) return
    const ids = unread.map((n) => n.id)
    supabase.from('notifications').update({ read: true }).in('id', ids).then(() => {
      setNotifications((prev) => prev.map((n) => (ids.includes(n.id) ? { ...n, read: true } : n)))
    })
  }, [screen, session?.user?.id, notifications])

  const [pushStatus, setPushStatus] = useState<PushStatus | null>(null)
  const [pushErrorDetail, setPushErrorDetail] = useState<string | null>(null)
  // La croix de la bannière "Active les notifications" est mémorisée sur
  // l'appareil (7 jours) : avant, elle revenait à chaque ouverture de l'appli.
  const [pushTipDismissed, setPushTipDismissedState] = useState(() => {
    try {
      const until = Number(window.localStorage.getItem(PUSH_TIP_DISMISSED_KEY) || 0)
      return until > Date.now()
    } catch { return false }
  })
  const setPushTipDismissed = (v: boolean) => {
    setPushTipDismissedState(v)
    try {
      if (v) window.localStorage.setItem(PUSH_TIP_DISMISSED_KEY, String(Date.now() + 7 * 86400000))
      else window.localStorage.removeItem(PUSH_TIP_DISMISSED_KEY)
    } catch { /* stockage indisponible : la bannière reviendra, sans gravité */ }
  }
  const [pushEnabling, setPushEnabling] = useState(false)

  const [installTipDismissed, setInstallTipDismissedState] = useState(() => {
    try {
      return Number(window.localStorage.getItem(INSTALL_TIP_DISMISSED_KEY) || 0) > Date.now()
    } catch { return false }
  })
  const dismissInstallTip = () => {
    setInstallTipDismissedState(true)
    try { window.localStorage.setItem(INSTALL_TIP_DISMISSED_KEY, String(Date.now() + 7 * 86400000)) } catch { /* sans gravité */ }
  }
  const [installKind] = useState(installTarget)
  const showInstallTip = !!session?.user?.id && !!installKind && !installTipDismissed

  useEffect(() => {
    if (!session?.user?.id) return
    if (typeof window !== 'undefined' && window.localStorage.getItem(PUSH_DISABLED_KEY) === '1') {
      setPushStatus('disabled')
      return
    }
    subscribeToPush(session.user.id).then((r) => { setPushStatus(r.status); setPushErrorDetail(r.detail ?? null) })
  }, [session?.user?.id])

  const enablePushNow = async () => {
    if (!session?.user?.id || pushEnabling) return
    setPushEnabling(true)
    if (typeof window !== 'undefined') window.localStorage.removeItem(PUSH_DISABLED_KEY)
    const r = await subscribeToPush(session.user.id, true)
    setPushStatus(r.status)
    setPushErrorDetail(r.detail ?? null)
    setPushEnabling(false)
  }

  // Désactivation depuis l'appli : on ne peut pas révoquer la permission
  // navigateur en JS (aucune API pour ça), donc on se contente de se
  // désabonner (côté navigateur ET en base) et de mémoriser le choix
  // localement pour que le useEffect de mount ne se ré-abonne pas tout seul
  // au prochain lancement — un vrai bouton on/off plutôt qu'un "activer"
  // à sens unique.
  const disablePushNow = async () => {
    if (pushEnabling) return
    setPushEnabling(true)
    try {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration()
        const sub = await reg?.pushManager.getSubscription()
        if (sub) {
          const endpoint = sub.endpoint
          await sub.unsubscribe()
          await supabase.from('push_subscriptions').delete().eq('endpoint', endpoint)
        }
      }
      if (typeof window !== 'undefined') window.localStorage.setItem(PUSH_DISABLED_KEY, '1')
      setPushStatus('disabled')
      setPushErrorDetail(null)
    } finally {
      setPushEnabling(false)
    }
  }

  const toggleNotifications = () => {
    if (pushStatus === 'ok') {
      disablePushNow()
    } else {
      enablePushNow()
    }
  }

  const markNotifRead = async (id: string) => {
    await supabase.from('notifications').update({ read: true }).eq('id', id)
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)))
  }

  const markAllNotifsRead = async () => {
    if (!session?.user?.id) return
    await supabase.from('notifications').update({ read: true }).eq('profile_id', session.user.id).eq('read', false)
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })))
  }

  // Clique sur une notif de duel (quiz ou penalty) : avant, ça se contentait
  // de la marquer comme lue, donc avec plusieurs groupes ayant chacun leur
  // propre duel de la semaine, impossible de savoir lequel la notif
  // concernait — on tombait facilement sur "en attente de l'adversaire"
  // d'un AUTRE duel que celui visé par la notif. Maintenant ça emmène
  // directement vers le bon groupe + le bon jeu.
  const goToNotification = async (n: any) => {
    if (!n.read) markNotifRead(n.id)
    if (n.ref_table === 'weekly_duels' || n.ref_table === 'penalty_duels') {
      const { data: duelRow } = await supabase.from(n.ref_table).select('group_id').eq('id', n.ref_id).maybeSingle()
      if (!duelRow?.group_id) return
      const { data: groupRow } = await supabase.from('groups').select('name').eq('id', duelRow.group_id).maybeSingle()
      await handleSelectGroup(duelRow.group_id, groupRow?.name ?? '')
      setScreen(n.ref_table === 'weekly_duels' ? 'quiz' : 'penalty')
      setShowNotifPanel(false)
    } else if (n.ref_table === 'groups' && n.ref_id) {
      const { data: groupRow } = await supabase.from('groups').select('name').eq('id', n.ref_id).maybeSingle()
      await handleSelectGroup(n.ref_id, groupRow?.name ?? '')
      // les notifs de nouveau message (contrairement au wizz, qui partage le
      // même ref_table 'groups') emmènent directement sur le Tchat du groupe
      if (n.type === 'message') setScreen('chat')
      // « X fait tourner le ballon au toro » : direction sa partie en direct
      else if ((n.type === 'toro' || n.type === 'jongle') && n.related_profile_id) {
        const { data: p } = await supabase.from('profiles').select('pseudo').eq('id', n.related_profile_id).maybeSingle()
        setWatching({ profileId: n.related_profile_id, pseudo: p?.pseudo ?? 'ton pote', game: n.type === 'jongle' ? 'jonglage' : 'toro' })
        setScreen('regarder')
      }
      // récap du lundi (send_weekly_recaps) : direction le classement du groupe
      else if (typeof n.text === 'string' && n.text.startsWith('📊 Récap')) setScreen('recap')
      setShowNotifPanel(false)
    } else if (n.ref_table === 'matches' && n.ref_id) {
      // rappel "coup d'envoi bientôt, il te manque des pronos"
      const { data: matchRow } = await supabase.from('matches').select('group_id').eq('id', n.ref_id).maybeSingle()
      if (!matchRow?.group_id) return
      const { data: groupRow } = await supabase.from('groups').select('name').eq('id', matchRow.group_id).maybeSingle()
      await handleSelectGroup(matchRow.group_id, groupRow?.name ?? '')
      setScreen('pronostics')
      setShowNotifPanel(false)
    } else if (n.ref_table === 'weekly_special_matches') {
      // lancement d'un événement But en or (commun à tous les groupes)
      if (!selectedGroup) {
        const { data: gm } = await supabase
          .from('group_members').select('group_id, groups(name)')
          .eq('profile_id', session?.user?.id ?? '').limit(1).maybeSingle()
        if (!gm?.group_id) return
        await handleSelectGroup(gm.group_id, (gm as any).groups?.name ?? '')
      }
      setScreen('evenement')
      setShowNotifPanel(false)
    } else if (n.ref_table === 'app_events' && n.ref_id) {
      // événement de journée (lancement, équipe du duo, victoire)
      if (!selectedGroup) {
        const { data: gm } = await supabase
          .from('group_members').select('group_id, groups(name)')
          .eq('profile_id', session?.user?.id ?? '').limit(1).maybeSingle()
        if (!gm?.group_id) return
        await handleSelectGroup(gm.group_id, (gm as any).groups?.name ?? '')
      }
      setOpenEventId(n.ref_id)
      setScreen('evenement-journee')
      setShowNotifPanel(false)
    } else if (n.ref_table === 'free_bets' && n.ref_id) {
      // notif de nouveau pari libre (type 'free_bet') ou de résultat (type
      // 'result') : les deux pointent vers un free_bets.id, direction Paris
      // libres du bon groupe (avec la publication multi-ligues, un même
      // texte de pari peut exister en plusieurs copies, une par groupe — le
      // ref_id ici est bien celui de LA copie qui a généré cette notif)
      const { data: betRow } = await supabase.from('free_bets').select('group_id').eq('id', n.ref_id).maybeSingle()
      if (!betRow?.group_id) return
      const { data: groupRow } = await supabase.from('groups').select('name').eq('id', betRow.group_id).maybeSingle()
      await handleSelectGroup(betRow.group_id, groupRow?.name ?? '')
      setScreen('paris')
      setShowNotifPanel(false)
    }
  }

  // Tap sur une notification push (voir public/sw.js) : l'appli s'ouvre avec
  // ?notif=<id>, ou reçoit un message du service worker si elle était déjà
  // ouverte ; dans les deux cas, même navigation que depuis la cloche.
  const goToNotificationRef = useRef(goToNotification)
  goToNotificationRef.current = goToNotification
  const openNotificationById = async (id: string) => {
    const { data } = await supabase.from('notifications').select('*').eq('id', id).maybeSingle()
    if (data) goToNotificationRef.current(data)
  }
  useEffect(() => {
    if (!session?.user?.id) return
    const params = new URLSearchParams(window.location.search)
    const fromUrl = params.get('notif')
    if (fromUrl) {
      params.delete('notif')
      const qs = params.toString()
      window.history.replaceState(window.history.state, '', window.location.pathname + (qs ? `?${qs}` : '') + window.location.hash)
      openNotificationById(fromUrl)
    }
    if (!('serviceWorker' in navigator)) return
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === 'open-notification' && e.data.id) openNotificationById(e.data.id)
    }
    navigator.serviceWorker.addEventListener('message', onMessage)
    return () => navigator.serviceWorker.removeEventListener('message', onMessage)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user?.id])

  const activateShield = async () => {
    if (!selectedGroup?.id || bonusBusy) return
    if (!window.confirm('Activer un bouclier pour 2 🪙 ? Personne ne le saura, et il bloquera le prochain bonus lancé contre toi.')) return
    setBonusBusy(true)
    const { error } = await supabase.rpc('use_bonus_bouclier', { p_group_id: selectedGroup.id })
    setBonusBusy(false)
    if (error) { setBonusNotice(error.message); return }
    setHasShield(true)
    setShowBonusPanel(false)
    refreshTokenBalance()
    setBonusNotice("🛡️ Bouclier activé ! Personne ne le sait : il bloquera le prochain bonus lancé contre toi.")
  }

  const handleUseBonus = (code: string) => {
    if (code === 'bouclier') {
      activateShield()
      return
    }
    // Le joker se pose sur un prono précis : bouton "🃏 Joker ×2" sous
    // chaque match à venir dans l'écran Pronos.
    if (code === 'joker_x2') {
      setShowBonusPanel(false)
      setScreen('pronostics')
      setBonusNotice('🃏 Choisis ton match : appuie sur « Joker ×2 » sous un prono déjà rempli (avant le coup d\'envoi).')
      return
    }
    if (code === 'double_ou_rien') {
      setShowBonusPanel(false)
      setScreen('paris')
      return
    }
    // Revanche s'utilise sur un duel précis (penalty ou quiz), pas sur un
    // adversaire générique : on ferme juste le panneau et on emmène vers le
    // hub Jeux, où le vrai bouton "Revanche" apparaît directement sur
    // l'écran du duel terminé concerné (même principe que double ou rien
    // ci-dessus, qui renvoie vers Paris libres plutôt que d'agir ici).
    if (code === 'revanche_duel') {
      setShowBonusPanel(false)
      setScreen('jeux')
      return
    }
    openBonusTargetPicker(code)
  }

  // Quand on entre dans un groupe : si on ne l'a encore jamais vu (nouveau
  // membre), on passe par l'écran "team-reveal" qui explique le tirage au
  // sort d'équipe et l'anime, avant l'accueil normal. Les membres qui l'ont
  // déjà vu (flag posé par mark_team_reveal_seen, ou backfillé à true pour
  // tous les membres existant avant ce correctif) vont directement à l'accueil.
  const handleSelectGroup = async (id: string, name: string) => {
    // groupe et écran changés ensemble (après la requête) : une seule entrée
    // d'historique, pas d'étape intermédiaire "nouveau groupe, ancien écran"
    let next: Screen = 'accueil'
    if (session?.user?.id) {
      const { data } = await supabase
        .from('group_members')
        .select('team_reveal_seen')
        .eq('group_id', id)
        .eq('profile_id', session.user.id)
        .maybeSingle()
      if (data?.team_reveal_seen === false) {
        const { data: g } = await supabase.from('groups').select('awaiting_kickoff').eq('id', id).maybeSingle()
        if (!g?.awaiting_kickoff) next = 'team-reveal'
      }
    }
    setSelectedGroup({ id, name })
    setScreen(next)
  }

  // Lien d'invitation (?join=CODE, voir invite.ts) : dès qu'une session
  // existe, on rejoint le groupe et on l'ouvre directement.
  const [inviteMessage, setInviteMessage] = useState<string | null>(null)
  useEffect(() => {
    const code = readPendingJoin()
    if (!session?.user?.id || !code) return
    clearPendingJoin()
    ;(async () => {
      const { data: gid, error } = await supabase.rpc('join_group', { p_invite_code: code })
      if (error || !gid) {
        setInviteMessage("Ce lien d'invitation n'est plus valide. Demande un nouveau lien à ton pote.")
        return
      }
      const { data: groupRow } = await supabase.from('groups').select('name').eq('id', gid).maybeSingle()
      await handleSelectGroup(gid as string, groupRow?.name ?? '')
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user?.id])

  // Carte profil (photo/emoji + pseudo, éditables) — partagée entre les deux
  // écrans Profil (avec et sans groupe sélectionné) pour ne pas dupliquer
  // toute la logique d'édition ; showJetons masque juste la ligne jetons
  // quand aucun groupe n'est sélectionné (le solde est par groupe).
  // Écran Profil : grande photo + pseudo (édition via la modale de pseudo
  // partagée, voir plus bas), puis le menu de navigation vers les autres
  // écrans liés au compte. hasGroup affiche en plus "Retour à mes groupes"
  // quand on y accède sans avoir encore rejoint de groupe.
  const renderProfilScreen = (hasGroup: boolean) => (
    <div className="profil-v2-screen">
      <div className="profil-v2-hero">
        <div className="profil-avatar-wrap profil-v2-avatar-wrap">
          <Avatar pseudo={myPseudo ?? '?'} avatarUrl={avatarUrl} avatarEmoji={avatarEmoji} size={110} className="profil-v2-avatar" />
          <button
            className="profil-avatar-edit-btn"
            onClick={() => { setShowAvatarPicker(true); setAvatarError(null) }}
            aria-label="Changer de photo"
            title="Changer de photo"
          >
            📷
          </button>
        </div>
        <button
          className="profil-v2-name-btn"
          onClick={() => { setPseudoInput(myPseudo ?? ''); setPseudoError(null); setEditingPseudo(true) }}
        >
          {myPseudo ?? 'Joueur'}
        </button>
      </div>

      <div className="profil-v2-menu">
        <button className="profil-v2-menu-row" onClick={() => setScreen('stats')}>
          <span className="profil-v2-menu-icon">📊</span>
          <span className="profil-v2-menu-label">Mes statistiques</span>
          <span className="profil-v2-menu-chevron">›</span>
        </button>
        {selectedGroup && (
          <button className="profil-v2-menu-row" onClick={() => setScreen('roulette')}>
            <span className="profil-v2-menu-icon">🛡️</span>
            <span className="profil-v2-menu-label">Mon équipe ({selectedGroup.name})</span>
            <span className="profil-v2-menu-chevron">›</span>
          </button>
        )}
        <button className="profil-v2-menu-row" onClick={() => setScreen('historique-pronos')}>
          <span className="profil-v2-menu-icon">📋</span>
          <span className="profil-v2-menu-label">Historique de mes pronos</span>
          <span className="profil-v2-menu-chevron">›</span>
        </button>
        <button className="profil-v2-menu-row" onClick={() => setScreen('parametres')}>
          <span className="profil-v2-menu-icon">⚙️</span>
          <span className="profil-v2-menu-label">Paramètres</span>
          <span className="profil-v2-menu-chevron">›</span>
        </button>
        {isAdmin && (
          <button className="profil-v2-menu-row" onClick={() => setScreen('admin-events')}>
            <span className="profil-v2-menu-icon">🎯</span>
            <span className="profil-v2-menu-label">Événements (admin)</span>
            <span className="profil-v2-menu-chevron">›</span>
          </button>
        )}
        <button className="profil-v2-menu-row" onClick={() => setScreen('regles')}>
          <span className="profil-v2-menu-icon">📖</span>
          <span className="profil-v2-menu-label">Règles du jeu</span>
          <span className="profil-v2-menu-chevron">›</span>
        </button>
        <button className="profil-v2-menu-row" onClick={() => setScreen('aide')}>
          <span className="profil-v2-menu-icon">❓</span>
          <span className="profil-v2-menu-label">Aide</span>
          <span className="profil-v2-menu-chevron">›</span>
        </button>
        <button className="profil-v2-menu-row profil-v2-menu-row-danger" onClick={signOut}>
          <span className="profil-v2-menu-icon">🚪</span>
          <span className="profil-v2-menu-label">Déconnexion</span>
          <span className="profil-v2-menu-chevron">›</span>
        </button>
      </div>

      {!hasGroup && (
        <button className="groups-action-btn groups-action-btn-secondary profil-v2-back-groups" onClick={() => setScreen('accueil')}>
          Retour à mes groupes
        </button>
      )}

      <div className="profil-v2-tagline" aria-hidden="true">
        <span>Toujours plus de foot<br />entre potes</span>
        <span className="profil-v2-tagline-smiley">🙂</span>
      </div>
    </div>
  )

  // Le bouton Déconnexion / la zone "Supprimer mon compte" doivent rester
  // accessibles dans tous les cas (avec ou sans groupe sélectionné, sur
  // l'écran Profil comme sur la liste des groupes) — d'où ce petit bloc
  // partagé plutôt que trois copies qui risqueraient de diverger.
  const renderAccountFooter = () => (
    <>
      <button className="home-signout" onClick={signOut}>
        Déconnexion
      </button>
      <div className="account-danger-zone">
        {!showDeleteConfirm ? (
          <button className="account-delete-link" onClick={() => setShowDeleteConfirm(true)}>
            Supprimer mon compte
          </button>
        ) : (
          <div className="account-delete-confirm">
            <p>
              Cette action est définitive : tu quittes tous tes groupes, ton pseudo et tes
              abonnements aux notifications sont supprimés, et tu ne pourras plus te
              reconnecter avec ce compte.
            </p>
            {deleteError && <p className="groups-error">{deleteError}</p>}
            <div className="account-delete-actions">
              <button
                className="groups-action-btn groups-action-btn-secondary"
                disabled={deleteBusy}
                onClick={() => { setShowDeleteConfirm(false); setDeleteError(null) }}
              >
                Annuler
              </button>
              <button className="account-delete-confirm-btn" disabled={deleteBusy} onClick={handleDeleteAccount}>
                {deleteBusy ? 'Suppression...' : 'Oui, supprimer définitivement'}
              </button>
            </div>
          </div>
        )}
      </div>
    </>
  )

  if (isRecovery) {
    return <PasswordRecovery onDone={() => setIsRecovery(false)} />;
  }

  if (loading) {
    return (
      <div className="app-loading">
        <p>Chargement...</p>
      </div>
    );
  }

  if (!session) {
    return <Login />;
  }

  // 1re connexion : on crée son profil avant d'entrer dans l'appli
  if (onboarded === false) {
    return (
      <ProfileSetup
        mode="full"
        initialPseudo={myPseudo ?? ''}
        avatarUrl={avatarUrl}
        avatarEmoji={avatarEmoji}
        presets={AVATAR_PRESETS}
        avatarSaving={avatarSaving}
        avatarError={avatarError}
        onPickPreset={handleSelectPreset}
        onUploadPhoto={handlePhotoInputChange}
        onSubmit={handleProfileSetup}
      />
    )
  }

  // Chaque mini-jeu (jonglage, dribble, But en or) doit se sentir comme un
  // vrai jeu en plein ecran une fois lance depuis le selecteur (pas juste
  // un bout de contenu au milieu de l'appli) : on masque l'en-tete et la
  // barre du bas tant qu'une partie est en cours, et on retire le padding
  // qui leur laissait de la place. Le selecteur lui-meme (minigamePlaying
  // === false) reste affiche normalement, avec l'en-tete et la nav.
  const isActionMinigame = screen === 'jonglages' && minigamePlaying
  // Tchat en plein écran : sans l'en-tête ni la barre du groupe (seule la
  // barre du bas reste), comme une vraie messagerie
  const isFullChat = screen === 'chat' && !!selectedGroup

  // Tirer pour rafraîchir : désactivé sur les écrans où un remontage ferait
  // perdre quelque chose (pronos en cours de saisie, duel en pleine partie,
  // mini-jeu, tirage d'équipe, formulaires des paramètres).
  const pullToRefreshEnabled = !['pronostics', 'quiz', 'penalty', 'jonglages', 'roulette', 'team-reveal', 'parametres', 'chat'].includes(screen)
  const handlePullRefresh = () => {
    setRefreshKey((k) => k + 1)
    loadNotifications()
    refreshTokenBalance()
    refreshOpenBetsToVoteCount()
  }

  return (
    <div className="home-screen">
      {onboarded && gender === null && (
        <ProfileSetup
          mode="gender"
          initialPseudo={myPseudo ?? ''}
          avatarUrl={avatarUrl}
          avatarEmoji={avatarEmoji}
          presets={AVATAR_PRESETS}
          avatarSaving={avatarSaving}
          avatarError={avatarError}
          onPickPreset={handleSelectPreset}
          onUploadPhoto={handlePhotoInputChange}
          onSubmit={handleProfileSetup}
        />
      )}
      {!isActionMinigame && !isFullChat && (
      <header className="home-header">
        <button type="button" className="brand-block brand-block-btn" onClick={() => setScreen('accueil')}>
          <span className="brand-logo">Entre Nous</span>
          <span className="brand-tagline">Foot entre potes</span>
        </button>
        <div className="header-actions">
          <div className="notif-bell-wrap">
            <button className="notif-bell-btn" aria-label="Notifications" onClick={() => {
              // ouvrir la cloche = tout est vu : le point rouge disparaît tout de suite
              // (les nouvelles restent surlignées le temps de cette ouverture)
              if (!showNotifPanel) {
                setFreshNotifIds(new Set(notifications.filter((n) => !n.read).map((n) => n.id)))
                if (unreadNotifCount > 0) markAllNotifsRead()
              }
              setShowNotifPanel((v) => !v)
            }}>
              <WhistleIcon size={32} />{unreadNotifCount > 0 && <span className="notif-badge">{unreadNotifCount}</span>}
            </button>
            {showNotifPanel && (
              <div className="notif-panel">
                <div className="notif-panel-header">
                  <span>Notifications</span>
                </div>
                {notifications.length === 0 && <div className="notif-empty">Aucune notification</div>}
                {notifications.map((n) => (
                  <div key={n.id} className={`notif-row ${!n.read || freshNotifIds.has(n.id) ? 'notif-unread' : ''}`} onClick={() => goToNotification(n)}>
                    <div className="notif-text">{n.text}</div>
                    <div className="notif-date">{friendlyDate(n.created_at)}</div>
                    {(n.type === 'toro' || n.type === 'jongle') && n.related_profile_id && (
                      <button className="juggle-wizz-btn">👀 Regarder en direct</button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
          <button className="avatar-badge" onClick={() => setScreen('profil')} title={myPseudo ?? undefined}>
            <Avatar pseudo={myPseudo ?? '?'} avatarUrl={avatarUrl} avatarEmoji={avatarEmoji} size={36} />
          </button>
        </div>
      </header>
      )}
      {/* Bandeaux (installer l'appli, notifications, « X joue au mini-jeu »)
          masqués pendant une partie de mini-jeu : ils s'insèrent au-dessus du
          jeu et décalaient tout l'écran, le doigt n'était plus au bon
          endroit (coup franc, jonglage…). */}
      {/* pendant la partie : bulle flottante par-dessus le jeu, qui ne
          décale rien et laisse passer le doigt (pointer-events: none) */}
      {isActionMinigame && playingToast && (
        <div className="playing-toast" role="status">{playingToast}</div>
      )}
      {!isActionMinigame && (<>
      {showInstallTip && (
        <div className="push-tip install-tip">
          <div className="install-tip-body">
            <strong>📲 Installe l'appli Entre Nous</strong>
            {installKind === 'android' ? (
              <>
                <span>Plus pratique qu'un onglet, et tu reçois les notifications (duels, wizz, résultats).</span>
                <a className="install-tip-btn" href={ANDROID_APK_URL}>Télécharger l'appli</a>
                <small>Puis ouvre le fichier téléchargé. Si ton téléphone demande, autorise « installer des applis inconnues ».</small>
              </>
            ) : installKind === 'ios' ? (
              <>
                <span>Ajoute-la sur ton écran d'accueil, c'est gratuit et ça prend 5 secondes :</span>
                <ol className="install-tip-steps">
                  <li>
                    Appuie sur
                    <svg className="install-tip-icon" viewBox="0 0 24 24" aria-label="Partager"><path d="M12 3v12M7.5 7.5 12 3l4.5 4.5M6 11H5v10h14V11h-1" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
                    <b>Partager</b> en bas de Safari
                  </li>
                  <li>
                    Choisis
                    <svg className="install-tip-icon" viewBox="0 0 24 24" aria-label="Ajouter"><rect x="4" y="4" width="16" height="16" rx="4" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M12 8v8M8 12h8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
                    <b>Sur l'écran d'accueil</b>
                  </li>
                  <li>Ouvre Entre Nous depuis la nouvelle icône</li>
                </ol>
              </>
            ) : (
              <span>Sur iPhone, ouvre <b>entrenous-foot.fr</b> dans <b>Safari</b>, puis Partager → « Sur l'écran d'accueil ».</span>
            )}
          </div>
          <button className="wizz-alert-close" onClick={dismissInstallTip} aria-label="Fermer">✕</button>
        </div>
      )}
      {!showInstallTip && !pushTipDismissed && pushStatus === 'ios-needs-install' && (
        <div className="push-tip">
          <span>📲 Pour recevoir les notifications sur iPhone : appuie sur Partager, puis « Sur l'écran d'accueil », et rouvre l'appli depuis cette icône.</span>
          <button className="wizz-alert-close" onClick={() => setPushTipDismissed(true)} aria-label="Fermer">✕</button>
        </div>
      )}
      {!showInstallTip && !pushTipDismissed && pushStatus === 'needs-permission' && (
        <div className="push-tip">
          <span>📣 Active les notifications pour ne rien rater (wizz, résultats, nouveaux duels).</span>
          <button className="groups-action-btn groups-action-btn-secondary" disabled={pushEnabling} onClick={enablePushNow}>
            {pushEnabling ? '...' : 'Activer'}
          </button>
          <button className="wizz-alert-close" onClick={() => setPushTipDismissed(true)} aria-label="Fermer">✕</button>
        </div>
      )}
      {!showInstallTip && !pushTipDismissed && pushStatus === 'denied' && (
        <div className="push-tip">
          <span>🔕 Notifications désactivées pour ce site — active-les dans les réglages de ton navigateur si tu veux recevoir les alertes.</span>
          <button className="wizz-alert-close" onClick={() => setPushTipDismissed(true)} aria-label="Fermer">✕</button>
        </div>
      )}
      {!showInstallTip && !pushTipDismissed && pushStatus === 'unsupported' && (
        <div className="push-tip">
          <span>🔕 Ce navigateur ne permet pas les notifications sur ce site.</span>
          <button className="wizz-alert-close" onClick={() => setPushTipDismissed(true)} aria-label="Fermer">✕</button>
        </div>
      )}
      {!showInstallTip && !pushTipDismissed && pushStatus === 'error' && (
        <div className="push-tip">
          <span>
            ⚠️ Impossible d'activer les notifications pour l'instant.
            {pushErrorDetail && <><br /><small>({pushErrorDetail})</small></>}
          </span>
          <button className="groups-action-btn groups-action-btn-secondary" disabled={pushEnabling} onClick={enablePushNow}>
            {pushEnabling ? '...' : 'Réessayer'}
          </button>
          <button className="wizz-alert-close" onClick={() => setPushTipDismissed(true)} aria-label="Fermer">✕</button>
        </div>
      )}
      {inviteMessage && (
        <div className="push-tip">
          <span>⚠️ {inviteMessage}</span>
          <button className="wizz-alert-close" onClick={() => setInviteMessage(null)} aria-label="Fermer">✕</button>
        </div>
      )}
      {updateReady && (
        <div className="wizz-alert-banner">
          <span>✨ Nouvelle version de l'appli disponible</span>
          <button className="juggle-wizz-btn" onClick={() => window.location.reload()}>Mettre à jour</button>
        </div>
      )}
      <div className="live-float">
      {(() => {
        const p = liveToro.find((x) => !liveToroClosed.includes(x.profileId) && !(screen === 'regarder' && watching?.profileId === x.profileId))
        if (!p || showNotifPanel) return null
        return (
          <div className="wizz-alert-banner">
            <span>{p.game === 'jonglage' ? `🤹 ${p.pseudo} jongle en direct !` : `🐂 ${p.pseudo} joue au toro en direct !`}</span>
            <button
              className="juggle-wizz-btn"
              onClick={() => { setWatching({ profileId: p.profileId, pseudo: p.pseudo, game: p.game }); setScreen('regarder') }}
            >👀 Regarder</button>
            <button className="wizz-alert-close" onClick={() => setLiveToroClosed((c) => [...c, p.profileId])} aria-label="Fermer">✕</button>
          </div>
        )
      })()}
      {juggleAlert && !showNotifPanel && !(screen === 'regarder' && watching?.profileId === juggleAlert.profileId)
        && !((juggleAlert.game === 'toro' || juggleAlert.game === 'jonglage') && liveToro.some((x) => x.profileId === juggleAlert.profileId)) && (
        <div className="wizz-alert-banner">
          <span>{MINIGAME_INFO[juggleAlert.game as MinigameKey]?.icon ?? '🤹'} {juggleAlert.pseudo} joue au mini-jeu !</span>
          {juggleAlert.game === 'jonglage' && (
            <button className="juggle-wizz-btn" onClick={sendWizz}>🧪 Envoyer un wizz</button>
          )}
          {(juggleAlert.game === 'toro' || juggleAlert.game === 'jonglage') && screen !== 'regarder' && (
            <button
              className="juggle-wizz-btn"
              onClick={() => { setWatching({ profileId: juggleAlert.profileId, pseudo: juggleAlert.pseudo, game: juggleAlert.game as 'toro' | 'jonglage' }); setScreen('regarder') }}
            >👀 Regarder</button>
          )}
          <button className="wizz-alert-close" onClick={() => setJuggleAlert(null)} aria-label="Fermer">✕</button>
        </div>
      )}
      </div>
      </>)}
      <Announcement userId={session?.user?.id} userCreatedAt={session?.user?.created_at} />
      {bonusNotice && (
        <div className="bonus-target-overlay" onClick={() => setBonusNotice(null)}>
          <div className="bonus-target-modal bonus-notice-modal" onClick={(e) => e.stopPropagation()}>
            <p className="bonus-notice-text">{bonusNotice}</p>
            <button className="bonus-target-member" onClick={() => setBonusNotice(null)}>OK</button>
          </div>
        </div>
      )}
      {bonusTargetPicker && (
        <div className="bonus-target-overlay" onClick={() => setBonusTargetPicker(null)}>
          <div className="bonus-target-modal" onClick={(e) => e.stopPropagation()}>
            <h3>
              {bonusTargetPicker === 'carton_rouge' ? '🟥 Qui reçoit le carton rouge ?'
                : bonusTargetPicker === 'echange_equipe' ? '🔄 Contre quelle équipe échanger ?'
                : bonusTargetPicker === 'retirage_force' ? '🎰 Quelle équipe faire retirer ?'
                : bonusTargetPicker === 'bonus_inverse' ? '🔃 Quelle équipe inverser ?'
                : 'Choisis une cible'}
            </h3>
            {bonusTargetPicker !== 'carton_rouge' && myBonusTeam.team && (
              <div className="bonus-target-mine">
                <TeamBadge name={myBonusTeam.team} size={26} />
                <span>Ton équipe : <b>{myBonusTeam.team}</b>{myBonusTeam.inverted ? ' · 🔄 tu es inversé' : ''}</span>
              </div>
            )}
            {bonusError && <p className="bonus-error">{bonusError}</p>}
            <div className="bonus-target-list">
              {bonusTargetPicker === 'bonus_inverse' && myBonusTeam.team && (
                <button className="bonus-target-member bonus-target-card" onClick={() => applyBonus('bonus_inverse', session!.user.id)} disabled={bonusBusy}>
                  <TeamBadge name={myBonusTeam.team} size={34} />
                  <span className="bonus-target-text">
                    <b>{myBonusTeam.inverted ? '↩️ Annuler ton inversion' : myBonusTeam.team}</b>
                    <small>{myBonusTeam.inverted ? `${myBonusTeam.team} redevient normale` : 'Ta propre équipe'}</small>
                  </span>
                </button>
              )}
              {groupMembersForBonus.map((m) => {
                const disabled = bonusBusy
                  || (bonusTargetPicker === 'carton_rouge' && !!redCards[m.id])
                  || (bonusTargetPicker !== 'carton_rouge' && !m.team)
                  || (bonusTargetPicker === 'bonus_inverse' && m.inverted)
                return (
                  <button
                    key={m.id}
                    className="bonus-target-member bonus-target-card"
                    onClick={() => applyBonus(bonusTargetPicker, m.id)}
                    disabled={disabled}
                  >
                    {bonusTargetPicker === 'carton_rouge' || !m.team
                      ? <Avatar pseudo={m.pseudo} avatarUrl={m.avatar_url} avatarEmoji={m.avatar_emoji} size={34} />
                      : <TeamBadge name={m.team} size={34} />}
                    <span className="bonus-target-text">
                      {bonusTargetPicker === 'carton_rouge' ? (
                        <>
                          <b>{m.pseudo}</b>
                          <small>{redCards[m.id] ? '🟥 déjà exclu' : m.team ?? 'pas encore d\'équipe'}</small>
                        </>
                      ) : (
                        <>
                          <b>{m.team ?? 'Pas encore d\'équipe'}</b>
                          <small>
                            <Avatar pseudo={m.pseudo} avatarUrl={m.avatar_url} avatarEmoji={m.avatar_emoji} size={16} /> {m.pseudo}
                            {m.inverted ? ' · 🔄 inversé' : ''}
                          </small>
                        </>
                      )}
                    </span>
                  </button>
                )
              })}
            </div>
            <button className="bonus-target-cancel" onClick={() => setBonusTargetPicker(null)}>Annuler</button>
          </div>
        </div>
       )}
      {showAvatarPicker && (
        <div className="avatar-picker-overlay" onClick={() => setShowAvatarPicker(false)}>
          <div className="avatar-picker-modal" onClick={(e) => e.stopPropagation()}>
            <h3>Choisis ta photo</h3>
            {avatarError && <p className="groups-error">{avatarError}</p>}
            <label className={"avatar-upload-btn" + (avatarSaving ? " avatar-upload-btn-disabled" : "")}>
              {avatarSaving ? 'Envoi...' : '📤 Importer une photo'}
              <input type="file" accept="image/*" hidden disabled={avatarSaving} onChange={handlePhotoInputChange} />
            </label>
            <p className="avatar-picker-or">ou choisis une photo</p>
            <div className="avatar-preset-grid">
              {AVATAR_PRESETS.map((filename) => {
                const previewUrl = `${import.meta.env.BASE_URL}avatar-presets/${filename}`
                const isActive = !!avatarUrl && avatarUrl.includes(`avatar-presets/${filename}`)
                return (
                  <button
                    key={filename}
                    type="button"
                    className={"avatar-preset-option" + (isActive ? " avatar-preset-option-active" : "")}
                    disabled={avatarSaving}
                    onClick={() => handleSelectPreset(filename)}
                  >
                    <img src={previewUrl} alt="" />
                  </button>
                )
              })}
            </div>
            <button className="groups-action-btn groups-action-btn-secondary" onClick={() => setShowAvatarPicker(false)}>
              Fermer
            </button>
          </div>
        </div>
      )}
      {editingPseudo && (
        <div className="avatar-picker-overlay" onClick={() => { setEditingPseudo(false); setPseudoError(null) }}>
          <div className="avatar-picker-modal" onClick={(e) => e.stopPropagation()}>
            <h3>Ton pseudo</h3>
            <input
              className="profil-pseudo-input"
              value={pseudoInput}
              maxLength={20}
              autoFocus
              onChange={(e) => setPseudoInput(e.target.value)}
            />
            {pseudoError && <p className="groups-error">{pseudoError}</p>}
            <div className="profil-pseudo-edit-actions">
              <button
                className="groups-action-btn groups-action-btn-secondary"
                disabled={pseudoSaving}
                onClick={() => { setEditingPseudo(false); setPseudoError(null) }}
              >
                Annuler
              </button>
              <button className="groups-action-btn" disabled={pseudoSaving} onClick={handleSavePseudo}>
                {pseudoSaving ? '...' : 'Valider'}
              </button>
            </div>
          </div>
        </div>
      )}
      {changingPassword && (
        <div className="avatar-picker-overlay" onClick={() => { setChangingPassword(false); setPasswordError(null) }}>
          <div className="avatar-picker-modal" onClick={(e) => e.stopPropagation()}>
            <h3>Nouveau mot de passe</h3>
            <input
              className="profil-pseudo-input"
              type="password"
              placeholder="Nouveau mot de passe"
              value={newPasswordInput}
              autoFocus
              onChange={(e) => setNewPasswordInput(e.target.value)}
            />
            <input
              className="profil-pseudo-input profil-password-input-confirm"
              type="password"
              placeholder="Confirmer le mot de passe"
              value={newPasswordConfirmInput}
              onChange={(e) => setNewPasswordConfirmInput(e.target.value)}
            />
            {passwordError && <p className="groups-error">{passwordError}</p>}
            <div className="profil-pseudo-edit-actions">
              <button
                className="groups-action-btn groups-action-btn-secondary"
                disabled={passwordSaving}
                onClick={() => { setChangingPassword(false); setPasswordError(null) }}
              >
                Annuler
              </button>
              <button className="groups-action-btn" disabled={passwordSaving} onClick={handleChangePassword}>
                {passwordSaving ? '...' : 'Valider'}
              </button>
            </div>
          </div>
        </div>
      )}
      <PullToRefresh enabled={pullToRefreshEnabled} onRefresh={handlePullRefresh} />
      <main key={refreshKey} className={isActionMinigame ? 'home-main home-main-fullscreen' : isFullChat ? 'home-main home-main-chat' : 'home-main'}>
        {screen === 'parametres' ? (
          <div className="parametres-screen">
            <div className="predictions-header">
              <button className="predictions-back" onClick={() => setScreen('profil')}>← Profil</button>
              <h2>Paramètres</h2>
            </div>

            <div className="parametres-card">
              <h3 className="parametres-card-title">Compte</h3>
              <button
                className="parametres-row"
                onClick={() => { setPseudoInput(myPseudo ?? ''); setPseudoError(null); setEditingPseudo(true) }}
              >
                <span className="parametres-row-icon">👤</span>
                <span className="parametres-row-label">Nom d'utilisateur</span>
                <span className="parametres-row-value">{myPseudo ?? '—'}</span>
                <span className="parametres-row-chevron">›</span>
              </button>
              <div className="parametres-row parametres-row-static">
                <span className="parametres-row-icon">✉️</span>
                <span className="parametres-row-label">E-mail</span>
                <span className="parametres-row-value">{session?.user?.email ?? '—'}</span>
              </div>
              <button
                className="parametres-row"
                onClick={() => { setNewPasswordInput(''); setNewPasswordConfirmInput(''); setPasswordError(null); setChangingPassword(true) }}
              >
                <span className="parametres-row-icon">🔒</span>
                <span className="parametres-row-label">Mot de passe</span>
                <span className="parametres-row-value">••••••••</span>
                <span className="parametres-row-chevron">›</span>
              </button>
              <div className="parametres-row parametres-row-static">
                <span className="parametres-row-icon">🔔</span>
                <span className="parametres-row-label">Notifications</span>
                <button
                  className={"parametres-toggle" + (pushStatus === 'ok' ? " parametres-toggle-on" : "")}
                  disabled={pushEnabling || pushStatus === 'ios-needs-install' || pushStatus === 'unsupported'}
                  onClick={toggleNotifications}
                  aria-label={pushStatus === 'ok' ? 'Désactiver les notifications' : 'Activer les notifications'}
                  title={
                    pushStatus === 'ok'
                      ? 'Désactiver les notifications'
                      : pushStatus === 'denied'
                      ? "Bloquées dans les réglages du navigateur — débloque le site puis réessaie ici"
                      : pushStatus === 'ios-needs-install'
                      ? "Ajoute l'appli à l'écran d'accueil pour activer les notifications"
                      : pushStatus === 'unsupported'
                      ? 'Ce navigateur ne supporte pas les notifications sur ce site'
                      : 'Activer les notifications'
                  }
                >
                  <span className="parametres-toggle-knob" />
                </button>
              </div>
            </div>

            <div className="parametres-card">
              <h3 className="parametres-card-title">Préférences</h3>
              <div className="parametres-row parametres-row-static">
                <span className="parametres-row-icon">🙂</span>
                <span className="parametres-row-label">Je suis</span>
                <span className="parametres-gender">
                  <button className={'parametres-gender-btn' + (gender === 'h' ? ' on' : '')} onClick={() => handleSetGender('h')}>Homme</button>
                  <button className={'parametres-gender-btn' + (gender === 'f' ? ' on' : '')} onClick={() => handleSetGender('f')}>Femme</button>
                </span>
              </div>
              <div className="parametres-row parametres-row-static">
                <span className="parametres-row-icon">🏆</span>
                <span className="parametres-row-label">Compétition</span>
                <span className="parametres-row-value">Ligue 1</span>
              </div>
              <div className="parametres-row parametres-row-static">
                <span className="parametres-row-icon">🔁</span>
                <span className="parametres-row-label">Pronostics dans toutes mes ligues</span>
                <button
                  className={"parametres-toggle" + (autoApplyAllLeagues ? " parametres-toggle-on" : "")}
                  disabled={autoApplySaving}
                  onClick={handleToggleAutoApplyAllLeagues}
                  aria-label={autoApplyAllLeagues ? 'Désactiver' : 'Activer'}
                  title="Quand tu pronostiques un match, applique automatiquement le même score dans toutes tes autres ligues où ce match existe encore"
                >
                  <span className="parametres-toggle-knob" />
                </button>
              </div>
            </div>

            <div className="parametres-card">
              <h3 className="parametres-card-title">Données</h3>
              <a
                className="parametres-row"
                href={`${import.meta.env.BASE_URL}politique-confidentialite.html`}
              >
                <span className="parametres-row-icon">🛡️</span>
                <span className="parametres-row-label">Confidentialité</span>
                <span className="parametres-row-chevron">›</span>
              </a>
              {!showDeleteConfirm ? (
                <button className="parametres-row parametres-row-danger" onClick={() => setShowDeleteConfirm(true)}>
                  <span className="parametres-row-icon">🗑️</span>
                  <span className="parametres-row-label">Supprimer mon compte</span>
                  <span className="parametres-row-chevron">›</span>
                </button>
              ) : (
                <div className="account-delete-confirm">
                  <p>
                    Cette action est définitive : tu quittes tous tes groupes, ton pseudo et tes
                    abonnements aux notifications sont supprimés, et tu ne pourras plus te
                    reconnecter avec ce compte.
                  </p>
                  {deleteError && <p className="groups-error">{deleteError}</p>}
                  <div className="account-delete-actions">
                    <button
                      className="groups-action-btn groups-action-btn-secondary"
                      disabled={deleteBusy}
                      onClick={() => { setShowDeleteConfirm(false); setDeleteError(null) }}
                    >
                      Annuler
                    </button>
                    <button className="account-delete-confirm-btn" disabled={deleteBusy} onClick={handleDeleteAccount}>
                      {deleteBusy ? 'Suppression...' : 'Oui, supprimer définitivement'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : screen === 'historique-pronos' ? (
          <PredictionsHistory onBack={() => setScreen('profil')} />
        ) : screen === 'stats' ? (
          <MyStats onBack={() => setScreen('profil')} />
        ) : screen === 'aide' ? (
          <Help onBack={() => setScreen('profil')} />
        ) : screen === 'regarder' && watching ? (
          watching.game === 'jonglage'
            ? <JuggleSpectator key={watching.profileId} profileId={watching.profileId} pseudo={watching.pseudo} onExit={() => setScreen('jeux')} />
            : <ToroSpectator key={watching.profileId} profileId={watching.profileId} pseudo={watching.pseudo} onExit={() => setScreen('jeux')} />
        ) : screen === 'regles' ? (
          <Rules onBack={() => setScreen('profil')} backLabel="Profil" />
        ) : screen === 'admin-events' && isAdmin ? (
          <AdminEvents onBack={() => setScreen('profil')} />
        ) : selectedGroup ? (
          <>
            {screen !== 'team-reveal' && !isActionMinigame && !isFullChat && (
            <div className="group-nav">
              <button className="group-selector-pill" onClick={() => setSelectedGroup(null)}>
                🏆 {selectedGroup.name} <span className="group-selector-chevron">⌄</span>
              </button>
              <div className="token-balance-wrap">
            <button className="token-balance-btn" onClick={() => setShowBonusPanel((v) => !v)}>
              🪙 {tokenBalance ?? 0}
            </button>
            {showBonusPanel && (
              <div className="bonus-panel">
                <div className="bonus-panel-title">Tes jetons : {tokenBalance ?? 0} 🪙</div>
                {bonusCatalog.length === 0 && <div className="bonus-row-desc">Chargement des bonus…</div>}
                {bonusCatalog.map((b) => (
                  <div className="bonus-row" key={b.code}>
                    <div className="bonus-row-label">{b.label} — {b.cost_jetons}🪙</div>
                    <div className="bonus-row-desc">{b.description}</div>
                    {b.code === 'bouclier' && hasShield ? (
                      <div className="bonus-row-active">🛡️ Bouclier actif (toi seul le vois)</div>
                    ) : (
                      <button
                        className="bonus-use-btn"
                        disabled={(tokenBalance ?? 0) < b.cost_jetons || bonusBusy}
                        onClick={() => handleUseBonus(b.code)}
                      >
                        Utiliser
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
            </div>
            )}
            {(screen === 'penalty' || screen === 'quiz' || screen === 'jonglages') && !isActionMinigame && (
              <button className="jeux-back-btn" onClick={() => setScreen('jeux')}>← Jeux</button>
            )}
            {/* Mon équipe s'ouvre depuis l'accueil (plus dans l'onglet Jeux) */}
            {screen === 'roulette' && (
              <button className="jeux-back-btn" onClick={() => setScreen('accueil')}>← Accueil</button>
            )}
            {screen === 'accueil' && groupEnded && (
              <ChampionshipEnd
                key={selectedGroup.id}
                groupId={selectedGroup.id}
                groupName={selectedGroup.name}
                onRestarted={() => { setGroupEnded(false); setScreen('team-reveal') }}
              />
            )}
            {screen === 'accueil' && groupWaiting && !groupEnded && (
              <WaitingRoom
                key={selectedGroup.id}
                groupId={selectedGroup.id}
                groupName={selectedGroup.name}
                onStarted={() => { setGroupWaiting(false); setScreen('team-reveal') }}
              />
            )}
            {screen === 'accueil' && !groupEnded && !groupWaiting && (
              <Home
                groupId={selectedGroup.id}
                groupName={selectedGroup.name}
                onNavigate={(s) => setScreen(s)}
                onOpenEvent={(id) => { setOpenEventId(id); setScreen('evenement-journee') }}
              />
            )}
            {screen === 'evenement' && (
              <WeeklySpecial
                groupId={selectedGroup.id}
                groupName={selectedGroup.name}
                autoApplyAllLeagues={autoApplyAllLeagues}
                onGoToBonusMatch={() => setScreen('pronostics')}
                onExit={() => setScreen('accueil')}
              />
            )}
            {screen === 'evenement-journee' && openEventId && (
              <AppEventScreen
                eventId={openEventId}
                groupId={selectedGroup.id}
                onBack={() => setScreen('accueil')}
                onGoToPronos={() => setScreen('pronostics')}
              />
            )}
            {screen === 'recap' && (
              <Recap
                groupId={selectedGroup.id}
                groupName={selectedGroup.name}
                onBack={() => setScreen('accueil')}
                onOpenRanking={() => setScreen('classement')}
              />
            )}
            {screen === 'pronostics' && (
              <Predictions
                groupId={selectedGroup.id}
                groupName={selectedGroup.name}
                autoApplyAllLeagues={autoApplyAllLeagues}
                onTokensChanged={refreshTokenBalance}
                onBack={() => setScreen('accueil')}
              />
            )}
            {screen === 'classement' && (
              <Classement
                groupId={selectedGroup.id}
                groupName={selectedGroup.name}
              />
            )}
            {screen === 'jeux' && (
              <div className="jeux-hub">
                <h2 className="jeux-hub-title">Mini-jeux</h2>
                <div className="jeux-hub-list">
                  {JEUX_HUB.map((j) => {
                    // La case "Mini-jeu" change d'icône/libellé selon le jeu
                    // réellement actif cette semaine (jonglage/dribble/Pari
                    // du 1er but), plutôt que de rester figée sur 🤹.
                    const icon =
                      j.key !== 'jonglages' ? j.icon : MINIGAME_INFO[activeMinigame].icon
                    const label = j.key === 'jonglages' && activeMinigame === 'jeu-semaine' ? 'But en or' : j.label
                    const toPlayVs = j.key === 'penalty' ? duelsToPlay.penalty : j.key === 'quiz' ? duelsToPlay.quiz : null
                    const sub = toPlayVs !== null
                      ? (toPlayVs ? `À toi de jouer contre ${toPlayVs} !` : 'À toi de jouer !')
                      : j.key === 'jonglages' && activeMinigame === 'jeu-semaine' ? '2 matchs à deviner' : j.sub
                    return (
                      <button key={j.key} className={`jeux-hub-card jeux-hub-card-${j.color}`} onClick={() => setScreen(j.key)}>
                        {toPlayVs !== null && <span className="dash-action-todo-dot" aria-label="À toi de jouer" />}
                        <span className="jeux-hub-card-icon">{icon}</span>
                        <span className="jeux-hub-card-text">
                          <span className="jeux-hub-card-label">{label}</span>
                          <span className="jeux-hub-card-sub">{sub}</span>
                        </span>
                        <span className="jeux-hub-card-chevron">›</span>
                      </button>
                    )
                  })}
                </div>
                <div className="jeux-hub-tagline" aria-hidden="true">
                  <SketchController size={54} className="jeux-hub-tagline-icon" />
                  <span>Toujours un défi<br />entre potes</span>
                </div>
              </div>
            )}
            {screen === 'team-reveal' && (
              <TeamReveal
                groupId={selectedGroup.id}
                groupName={selectedGroup.name}
                onDone={() => setScreen('accueil')}
              />
            )}
            {screen === 'roulette' && (
              <Roulette
                groupId={selectedGroup.id}
                groupName={selectedGroup.name}
              />
            )}
            {screen === 'penalty' && (
              <PenaltyDuel
                groupId={selectedGroup.id}
                groupName={selectedGroup.name}
              />
            )}
            {screen === 'quiz' && (
              <WeeklyDuel
                groupId={selectedGroup.id}
                groupName={selectedGroup.name}
              />
            )}
            {screen === 'paris' && (
              <FreeBets
              onBonusUsed={refreshTokenBalance}
                groupId={selectedGroup.id}
                groupName={selectedGroup.name}
                onVoteOrCreate={refreshOpenBetsToVoteCount}
              />
            )}
            {screen === 'jonglages' && (
              // Une seule case "Mini-jeu" dans le hub, mais 3 jeux possibles
              // en dessous (jonglage / dribble / But en or) qui tournent
              // chaque semaine. On affiche d'abord un sélecteur avec les 3
              // vignettes : seule celle du jeu actif cette semaine est
              // cliquable, les 2 autres restent grisées comme l'ancien
              // "teaser" de But en or. Cliquer dessus lance ce jeu en plein
              // écran (voir isActionMinigame).
              myRedCardUntil ? (
                <div className="red-card-block">
                  <div className="red-card-block-icon">🟥</div>
                  <h3>Carton rouge !</h3>
                  <p>
                    Un adversaire t'a exclu : tu ne peux pas jouer au jeu de la semaine
                    jusqu'à {redCardUntilLabel(myRedCardUntil)}.
                  </p>
                  <button className="groups-action-btn groups-action-btn-secondary" onClick={() => setScreen('jeux')}>
                    Retour aux jeux
                  </button>
                </div>
              ) : !minigamePlaying ? (
                <div className="minigame-tiles">
                  {MINIGAME_TILES.map((tile) => {
                    const isActive = activeMinigame === tile.key
                    const lastResult = lastMinigameResults[tile.key]
                    return (
                      <button
                        key={tile.key}
                        type="button"
                        className={`minigame-tile ${isActive ? 'minigame-tile-active' : 'minigame-tile-disabled'}`}
                        disabled={!isActive}
                        onClick={() => isActive && setMinigamePlaying(true)}
                      >
                        <span className="minigame-tile-icon">{tile.icon}</span>
                        <div className="minigame-tile-text">
                          <b>{tile.label}</b>
                          {isActive || !lastResult ? (
                            <span>{isActive ? tile.subActive : tile.subDisabled}</span>
                          ) : (
                            <span className="minigame-tile-podium">
                              <span className="minigame-tile-podium-title">Dernière édition</span>
                              {lastResult.podium.map((p) => (
                                <span key={p.pseudo} className="minigame-tile-podium-row">
                                  {['🥇', '🥈', '🥉'][p.rank - 1]} {p.pseudo} <b>{p.score}</b>
                                </span>
                              ))}
                            </span>
                          )}
                        </div>
                        <span className="minigame-tile-tag">{isActive ? 'Cette semaine' : 'Bientôt disponible'}</span>
                      </button>
                    )
                  })}
                </div>
              ) : activeMinigame === 'jeu-semaine' ? (
                <WeeklySpecial
                  groupId={selectedGroup.id}
                  groupName={selectedGroup.name}
                  autoApplyAllLeagues={autoApplyAllLeagues}
                  onGoToBonusMatch={() => setScreen('pronostics')}
                  onExit={() => setScreen('accueil')}
                />
              ) : activeMinigame === 'toro' ? (
                <RondoGame
                  groupId={selectedGroup.id}
                  groupName={selectedGroup.name}
                  autoApplyAllLeagues={autoApplyAllLeagues}
                  onExit={() => setScreen('accueil')}
                />
              ) : activeMinigame === 'coup-franc' ? (
                <FreeKickGame
                  groupId={selectedGroup.id}
                  groupName={selectedGroup.name}
                  autoApplyAllLeagues={autoApplyAllLeagues}
                  onExit={() => setScreen('accueil')}
                />
              ) : activeMinigame === 'dribble' ? (
                <DribbleGame
                  groupId={selectedGroup.id}
                  groupName={selectedGroup.name}
                  autoApplyAllLeagues={autoApplyAllLeagues}
                  onExit={() => setScreen('accueil')}
                />
              ) : activeMinigame === 'jonglage' ? (
                <JuggleGame
                  groupId={selectedGroup.id}
                  groupName={selectedGroup.name}
                  autoApplyAllLeagues={autoApplyAllLeagues}
                  onExit={() => setScreen('accueil')}
                />
              ) : (
                // jeu de la semaine inconnu de cette version : jamais un autre
                // jeu à la place (avant : les Jonglages par défaut)
                <div className="groups-empty" style={{ padding: 24, textAlign: 'center' }}>
                  <p>✨ Le jeu de cette semaine est arrivé avec une nouvelle version de l'appli.</p>
                  <button className="dribble-cta" onClick={() => window.location.reload()}>Mettre à jour</button>
                </div>
              )
            )}
            {screen === 'chat' && (
              <Chat
                groupId={selectedGroup.id}
                groupName={selectedGroup.name}
              />
            )}
            {screen === 'profil' && renderProfilScreen(true)}
          </>
        ) : screen === 'profil' ? (
          // Le bouton profil (avatar rond, en haut à droite) reste cliquable
          // même avant d'avoir rejoint un groupe — jusqu'ici, cliquer dessus
          // ici ne faisait rien puisque seul <Groups /> était rendu, quel que
          // soit l'écran demandé.
          renderProfilScreen(false)
        ) : (
          <>
            <Groups
              onSelectGroup={handleSelectGroup}
            />
            {renderAccountFooter()}
          </>
        )}
      </main>
      {selectedGroup && screen !== 'team-reveal' && !isActionMinigame && (
        <BottomNav
          tabs={BOTTOM_TABS.map((t) =>
            t.key === 'paris' ? { ...t, badge: openBetsToVoteCount } :
            t.key === 'jeux' ? { ...t, badge: duelsToPlayCount } :
            t.key === 'chat' ? { ...t, badge: unreadMessageCount } : t
          )}
          active={bottomTabFor(screen)}
          onSelect={(key) => setScreen(key as Screen)}
        />
      )}
    </div>
  );
}

export default App;
