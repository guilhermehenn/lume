// Telas do menu lateral, em grupos com título (o Início fica sozinho no alto). Antes, os dez itens
// vinham numa coluna só, todos com o mesmo peso.

import {
  LuArrowLeftRight,
  LuBell,
  LuChartColumn,
  LuChartNoAxesCombined,
  LuCreditCard,
  LuDownload,
  LuHouse,
  LuLandmark,
  LuSettings,
  LuShapes,
} from 'react-icons/lu'
import type { TKey } from '../i18n'

export interface NavItem {
  path: string
  key: TKey
  icon: typeof LuHouse
  /** Telas que se abrem a partir desta e a deixam marcada no menu (o relatório anual, de Exportar). */
  also?: string[]
}

export interface NavGroup {
  id: 'home' | 'daily' | 'wealth' | 'insights' | 'setup'
  /** Título do grupo; o Início não tem. */
  title?: TKey
  items: NavItem[]
}

export const NAV_GROUPS: NavGroup[] = [
  { id: 'home', items: [{ path: '/', key: 'nav.home', icon: LuHouse }] },
  {
    id: 'daily',
    title: 'nav.groups.daily',
    items: [
      { path: '/transactions', key: 'nav.transactions', icon: LuArrowLeftRight },
      { path: '/cards', key: 'nav.cards', icon: LuCreditCard },
      { path: '/reminders', key: 'nav.reminders', icon: LuBell },
    ],
  },
  {
    id: 'wealth',
    title: 'nav.groups.wealth',
    items: [
      { path: '/investments', key: 'nav.investments', icon: LuChartNoAxesCombined },
      { path: '/banks', key: 'nav.banks', icon: LuLandmark },
    ],
  },
  {
    id: 'insights',
    title: 'nav.groups.insights',
    items: [
      { path: '/reports', key: 'nav.reports', icon: LuChartColumn },
      { path: '/export', key: 'nav.export', icon: LuDownload, also: ['/print'] },
    ],
  },
  {
    id: 'setup',
    title: 'nav.groups.setup',
    items: [
      { path: '/categories', key: 'nav.categories', icon: LuShapes },
      { path: '/settings', key: 'nav.settings', icon: LuSettings },
    ],
  },
]
