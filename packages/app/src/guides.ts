import { CHAT_PANEL } from './ai/handle.ts'
import { type Announcement, type CardDef, type CardHost, type Guide, type GuideStep, cardsFor } from './cards.ts'
import { SITE_KITS } from './siteKits.ts'

/*
 * The cards the sidebar can show, first match wins. Guides come before
 * announcements, so a new person finishes setting up before hearing news.
 * See docs/sidebar-cards.md for how to add one.
 */

const write: GuideStep = {
  id: 'write',
  label: 'Write a note',
  done: (c) => c.notes > c.memory.notesAtStart,
  run: (store) => void store.newNote(),
}
const search: GuideStep = {
  id: 'search',
  label: 'Search your notes',
  done: (c) => c.state.paletteOpen,
  run: (store) => store.openPalette(),
}
const chat: GuideStep = {
  id: 'chat',
  label: 'Ask the chat about them',
  done: (c) => c.state.panel === CHAT_PANEL,
  run: (store) => store.ai.show(),
  when: (s) => s.features.ai,
}
const theme: GuideStep = {
  id: 'theme',
  label: 'Pick a theme',
  done: (c) => c.state.settingsOpen && c.state.settingsTab === 'appearance',
  run: (store) => store.openSettings('appearance'),
}
const publish: GuideStep = {
  id: 'publish',
  label: 'Set up publishing',
  done: (c) => c.state.settingsOpen && c.state.settingsTab === 'publish',
  run: (store) => store.openSettings('publish'),
  when: (s) => s.features.publish,
}

const isKit = (how: string | null) => SITE_KITS.some((k) => k.id === how)

/** After the start screen: a few first steps, for notes or for a site */
export const GET_STARTED: Guide = {
  kind: 'guide',
  id: 'get-started',
  title: 'Get started',
  steps: [write, search, chat, theme],
  when: (c) => c.memory.started !== null && !isKit(c.memory.started),
}
export const GET_STARTED_SITE: Guide = {
  kind: 'guide',
  id: 'get-started-site',
  title: 'Set up your site',
  steps: [write, publish, search, theme],
  when: (c) => isKit(c.memory.started),
}

/** News for people who were already here. Newest first. Give each an end date so the list stays short */
const ANNOUNCEMENTS: Announcement[] = []

const CARDS: readonly CardDef[] = [GET_STARTED, GET_STARTED_SITE, ...ANNOUNCEMENTS]

/** The sidebar cards for this store */
export const sidebarCards = (store: CardHost) => cardsFor(store, () => CARDS)
