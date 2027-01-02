import { useEffect, useRef, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { BookOpen, Building2, Calculator, Database, Eye, FileSpreadsheet, FileUp, LogOut, Menu, PanelLeftClose, ShieldCheck, WifiOff, X } from 'lucide-react'
import { Toaster } from 'sonner'
import { supabase, SUPABASE_NETWORK_ERROR_EVENT, SUPABASE_NETWORK_RESTORED_EVENT } from './lib/supabase'
import Login from './components/Login'
import Registry from './components/Registry'
import Facts from './components/Facts'
import Metrics from './components/Metrics'
import Documents from './components/Documents'
import Mappings from './components/Mappings'
import ImportBfo from './components/ImportBfo'
import { Loading } from './components/Ui'
import AdminLogo from './components/AdminLogo'
import BrandSignature from './components/BrandSignature'

const tabs = [
  { id: 'registry', label: 'Реестр', icon: Building2, description: 'Компании и периоды' },
  { id: 'facts', label: 'Показатели', icon: Database, description: 'Данные и версии' },
  { id: 'metrics', label: 'Семантика', icon: Calculator, description: 'Метрики и формулы' },
  { id: 'import', label: 'Импорт данных', icon: FileUp, description: 'Очередь и сравнение' },
  { id: 'documents', label: 'Документы', icon: FileSpreadsheet, description: 'Исходные файлы' },
  { id: 'mappings', label: 'Справочник', icon: BookOpen, description: 'Коды FinAnalyst' },
] as const

type Tab = typeof tabs[number]['id']

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [tab, setTab] = useState<Tab>('registry')
  const [mobileMenu, setMobileMenu] = useState(false)
  const [connectionWarning, setConnectionWarning] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return window.localStorage.getItem('finanalyst_admin_sidebar_collapsed') === '1'
    } catch {
      return false
    }
  })
  const [isDesktop, setIsDesktop] = useState(() => window.matchMedia('(min-width: 1024px)').matches)
  const menuButtonRef = useRef<HTMLButtonElement>(null)
  const collapseButtonRef = useRef<HTMLButtonElement>(null)
  const expandButtonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next))
    return () => data.subscription.unsubscribe()
  }, [])

  useEffect(() => {
    const onNetworkError = () => setConnectionWarning(true)
    const onNetworkRestored = () => setConnectionWarning(false)
    window.addEventListener(SUPABASE_NETWORK_ERROR_EVENT, onNetworkError)
    window.addEventListener(SUPABASE_NETWORK_RESTORED_EVENT, onNetworkRestored)
    return () => {
      window.removeEventListener(SUPABASE_NETWORK_ERROR_EVENT, onNetworkError)
      window.removeEventListener(SUPABASE_NETWORK_RESTORED_EVENT, onNetworkRestored)
    }
  }, [])

  useEffect(() => {
    const media = window.matchMedia('(min-width: 1024px)')
    const onChange = () => {
      setIsDesktop(media.matches)
      if (media.matches) setMobileMenu(false)
    }
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])

  useEffect(() => {
    if (!mobileMenu || isDesktop) return
    const previousOverflow = document.body.style.overflow
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileMenu(false)
        menuButtonRef.current?.focus()
      }
    }
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [isDesktop, mobileMenu])

  if (session === undefined) return <div className="min-h-dvh bg-[#f5f4ef]"><Loading label="Проверяем сессию…" /></div>
  if (!session) return <><Login /><Toaster richColors position="top-right" /></>

  const readOnly = session.user.app_metadata.role === 'reader'
  const currentTab: Tab = readOnly && tab === 'import' ? 'registry' : tab
  const visibleTabs = readOnly ? tabs.filter((item) => item.id !== 'import') : tabs
  const active = tabs.find((item) => item.id === currentTab) ?? tabs[0]
  const changeSidebarCollapsed = (next: boolean) => {
    setSidebarCollapsed(next)
    try {
      window.localStorage.setItem('finanalyst_admin_sidebar_collapsed', next ? '1' : '0')
    } catch {
      // Состояние продолжит работать в рамках текущего сеанса.
    }
    window.requestAnimationFrame(() => {
      const target = next ? expandButtonRef.current : collapseButtonRef.current
      target?.focus()
    })
  }
  const closeMobileMenu = () => {
    setMobileMenu(false)
    window.requestAnimationFrame(() => menuButtonRef.current?.focus())
  }
  const navigate = (next: Tab) => {
    const returnFocus = mobileMenu && !isDesktop
    setTab(next)
    setMobileMenu(false)
    if (returnFocus) window.requestAnimationFrame(() => menuButtonRef.current?.focus())
  }

  return (
    <div className="min-h-dvh bg-[#f5f4ef] text-[#292b25]">
      {mobileMenu && <button type="button" className="fixed inset-0 z-40 cursor-default bg-[#0a0c09]/50 lg:hidden" aria-label="Закрыть меню" onClick={closeMobileMenu} />}

      <aside
        id="main-navigation"
        aria-label="Основная навигация"
        aria-hidden={!isDesktop && !mobileMenu}
        inert={!isDesktop && !mobileMenu}
        className={`fixed inset-y-0 left-0 z-50 flex w-[260px] flex-col bg-[#171914] text-[#f1f0e9] transition-[transform,width] duration-200 ease-out motion-reduce:transition-none lg:z-30 lg:translate-x-0 ${sidebarCollapsed ? 'lg:w-[68px]' : 'lg:w-60'} ${mobileMenu ? 'translate-x-0 shadow-[8px_0_24px_rgba(0,0,0,0.12)]' : '-translate-x-full'}`}
      >
        <div className={`flex min-h-[73px] items-center justify-between border-b border-[#3a3d34] px-4 py-3 lg:px-3 ${sidebarCollapsed ? 'lg:justify-center lg:px-2' : ''}`}>
          {sidebarCollapsed && (
            <button
              ref={expandButtonRef}
              type="button"
              className="hidden h-8 w-8 cursor-pointer items-center justify-center rounded-md text-[#a9ac9e] transition hover:bg-[#292c24] hover:text-[#f1f0e9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c5c7b2] lg:flex"
              aria-label="Развернуть меню"
              title="Развернуть меню"
              onClick={() => changeSidebarCollapsed(false)}
            >
              <AdminLogo size={24} className="shrink-0" />
            </button>
          )}
          <div className={`flex items-center gap-3 ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
            <AdminLogo size={36} className="shrink-0" />
            <div className="flex flex-col items-start gap-[5px]">
              <div className="text-[15px] font-extrabold uppercase leading-none tracking-[0.45px] text-[#f1f0e9]">FIN ANALYST</div>
              <div className="flex items-center gap-[5px] whitespace-nowrap text-[9.5px] leading-3">
                <span className="font-bold uppercase tracking-[1.1px] text-[#c5c7b2]">ADMIN</span>
                <span className="text-[#a9ac9e]">· База данных</span>
              </div>
            </div>
          </div>
          {!sidebarCollapsed && (
            <button
              ref={collapseButtonRef}
              type="button"
              className="hidden h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-[#929688] transition hover:bg-[#292c24] hover:text-[#f1f0e9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c5c7b2] lg:flex"
              aria-label="Свернуть меню"
              title="Свернуть меню"
              aria-expanded={!sidebarCollapsed}
              aria-controls="main-navigation"
              onClick={() => changeSidebarCollapsed(true)}
            >
              <PanelLeftClose size={18} />
            </button>
          )}
          <button type="button" className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-md text-[#929688] transition hover:bg-[#292c24] hover:text-[#f1f0e9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c5c7b2] lg:hidden" aria-label="Закрыть меню" onClick={closeMobileMenu}><X size={20} /></button>
        </div>
        <nav className="flex-1 overflow-y-auto py-3 lg:py-4">
          {visibleTabs.map((item) => {
            const Icon = item.icon
            return <button type="button" key={item.id} title={item.label} aria-label={item.label} className={`group flex min-h-[51px] w-full cursor-pointer items-center gap-3 border-l-2 px-5 py-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#c5c7b2] ${sidebarCollapsed ? 'lg:justify-center lg:gap-0 lg:px-0' : ''} ${currentTab === item.id ? 'border-[#c5c7b2] bg-[#292c24] text-white' : 'border-transparent text-[#bfc1b5] hover:bg-[#22251e] hover:text-white'}`} onClick={() => navigate(item.id)}><Icon size={18} className="shrink-0" /><span className={sidebarCollapsed ? 'lg:hidden' : ''}><span className="block text-sm font-medium">{item.label}</span><span className="mt-0.5 hidden text-[11px] text-[#929688] lg:block">{item.description}</span></span></button>
          })}
        </nav>
        <div
          aria-hidden={isDesktop && sidebarCollapsed}
          inert={isDesktop && sidebarCollapsed}
          className={`overflow-hidden border-t border-[#3a3d34] p-5 transition-[max-height,padding,opacity] duration-200 motion-reduce:transition-none ${sidebarCollapsed ? 'lg:max-h-0 lg:border-t-transparent lg:p-0 lg:opacity-0' : 'lg:max-h-56'}`}
        >
          <p className="truncate text-xs text-[#a9ac9e]" title={session.user.email}>{session.user.email}</p>
          <button type="button" className="mt-3 flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-md px-3 text-sm text-[#d4d5cd] transition hover:bg-[#292c24] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c5c7b2]" onClick={() => void supabase.auth.signOut()}><LogOut size={16} />Выйти</button>
          <div className="mt-4 border-t border-[#3a3d34] pt-4 text-center text-[#a9ac9e]"><BrandSignature small /></div>
        </div>
      </aside>

      <div className={`transition-[padding] duration-200 ease-out motion-reduce:transition-none ${sidebarCollapsed ? 'lg:pl-[68px]' : 'lg:pl-60'}`}>
        <header className="sticky top-0 z-20 flex min-h-[73px] items-center justify-between border-b border-[#3a3d34] bg-[#171914]/95 px-4 py-3 text-[#f1f0e9] backdrop-blur-sm sm:px-5 lg:border-[#c6c7be] lg:bg-[#f5f4ef]/95 lg:text-[#292b25]">
          <div className="flex items-center gap-3">
            <button ref={menuButtonRef} type="button" className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-md border border-[#55594c] text-[#e4e5dc] transition hover:bg-[#292c24] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c5c7b2] lg:hidden" aria-label={mobileMenu ? 'Закрыть меню' : 'Открыть меню'} aria-expanded={mobileMenu} aria-controls="main-navigation" onClick={() => setMobileMenu(!mobileMenu)}>{mobileMenu ? <X size={19} /> : <Menu size={19} />}</button>
            <div><h1 className="text-lg font-semibold tracking-tight">{active.label}</h1><p className="hidden text-xs text-[#a9ac9e] sm:block lg:text-[#71736a]">Актуальные данные РСБУ</p></div>
          </div>
          {readOnly ? <div className="flex items-center gap-2 rounded-full border border-[#8a7a50] bg-[#3a3324] px-3 py-2 text-xs text-[#e4d8b8] lg:border-[#d1c39f] lg:bg-[#eee7d6] lg:text-[#665735]" role="status" aria-label="Режим только чтения"><Eye size={16} /><span className="hidden sm:inline">Только чтение</span></div> : <div className="flex items-center gap-2 rounded-full border border-[#4f6640] bg-[#24321f] px-3 py-2 text-xs text-[#c4dbb4] lg:border-[#b6c8a7] lg:bg-[#e5ecde] lg:text-[#38532d]" role="status" aria-label="Защищённый сеанс"><ShieldCheck size={16} /><span className="hidden sm:inline">Защищённый сеанс</span></div>}
        </header>
        {readOnly && <div className="flex items-start gap-3 border-b border-[#d7cbaa] bg-[#eee7d6] px-5 py-3 text-sm text-[#665735]" role="status"><Eye className="mt-0.5 shrink-0" size={17} /><p className="leading-5"><span className="font-medium">Режим только чтения.</span> Загрузка, редактирование и удаление данных отключены.</p></div>}
        {connectionWarning && <div className="flex items-center gap-3 border-b border-[#d5a49c] bg-[#f4e2df] px-4 py-3 text-sm text-[#74362f] sm:px-5" role="alert"><WifiOff className="shrink-0" size={18} /><p className="min-w-0 flex-1 leading-5"><span className="font-medium">Соединение с сервером данных нестабильно.</span> Часть данных может быть не загружена. Проверьте сеть или VPN и повторите операцию.</p><button type="button" className="flex min-h-8 min-w-8 shrink-0 cursor-pointer items-center justify-center rounded-md transition hover:bg-[#e9cfc9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8c332e]" aria-label="Скрыть предупреждение о соединении" onClick={() => setConnectionWarning(false)}><X size={17} /></button></div>}
        <main className="min-w-0">
          {currentTab === 'registry' && <Registry onNavigate={navigate} readOnly={readOnly} />}
          {currentTab === 'facts' && <Facts readOnly={readOnly} />}
          {currentTab === 'metrics' && <Metrics readOnly={readOnly} />}
          {!readOnly && currentTab === 'import' && <ImportBfo />}
          {currentTab === 'documents' && <Documents readOnly={readOnly} />}
          {currentTab === 'mappings' && <Mappings readOnly={readOnly} />}
        </main>
      </div>
      <Toaster richColors position="top-right" closeButton />
    </div>
  )
}
