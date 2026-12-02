import { BookOpen, CalendarRange, Inbox, NotebookPen, Sun } from 'lucide-react'
import { getDayStats, getInboxTodos } from '../shared/reports'
import { useStore } from './store'
import type { View } from './Sidebar'

export function MobileBottomNav({ view, today, upcomingCount, select, navigate, summary }: {
  view: View; today: string; upcomingCount: number; select(date: string): void; navigate(view: View): void; summary(): void
}) {
  const { data } = useStore(), stats = getDayStats(data, today)
  const tabs = [
    { id:'today', label:'今天', icon:Sun, badge:`${stats.completed}/${stats.total}`, active:view === 'day', press:() => select(today) },
    { id:'upcoming', label:'近期', icon:CalendarRange, badge:upcomingCount, active:view === 'upcoming', press:() => navigate('upcoming') },
    { id:'inbox', label:'待定池', icon:Inbox, badge:getInboxTodos(data).length, active:view === 'inbox', press:() => navigate('inbox') },
    { id:'summary', label:'总结', icon:NotebookPen, press:summary },
    { id:'history', label:'复盘', icon:BookOpen, active:view === 'history', press:() => navigate('history') },
  ]
  return <nav className="mobile-nav" aria-label="主导航">{tabs.map(tab => <button key={tab.id}
    data-testid={'mobile-nav-' + tab.id} aria-current={tab.active ? 'page' : undefined} onClick={tab.press}>
    <span><tab.icon size={19} />{tab.badge !== undefined && <small>{tab.badge}</small>}</span>{tab.label}
  </button>)}</nav>
}
