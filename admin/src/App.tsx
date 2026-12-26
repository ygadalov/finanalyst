import { useEffect, useRef, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { BookOpen, Building2, Calculator, Database, FileSpreadsheet, FileUp, LogOut, Menu, ShieldCheck, X } from 'lucide-react'
import { Toaster } from 'sonner'
import { supabase } from './lib/supabase'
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
  const [isDesktop, setIsDesktop] = useState(() => window.matchMedia('(min-width: 1024px)').matches)
  const menuButtonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next))
    return () => data.subscription.unsubscribe()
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

  const active = tabs.find((item) => item.id === tab) ?? tabs[0]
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
        className={`fixed inset-y-0 left-0 z-50 flex w-[260px] flex-col bg-[#171914] text-[#f1f0e9] transition-transform duration-200 ease-out motion-reduce:transition-none lg:z-30 lg:w-60 lg:translate-x-0 ${mobileMenu ? 'translate-x-0 shadow-[8px_0_24px_rgba(0,0,0,0.12)]' : '-translate-x-full'}`}
      >
        <div className="flex min-h-[73px] items-center justify-between border-b border-[#3a3d34] px-5 py-3">
          <div className="flex items-center gap-3">
            <AdminLogo size={36} className="shrink-0" />
            <div><div className="font-semibold tracking-tight">FinAnalyst Admin</div><div className="mt-0.5 text-xs text-[#a9ac9e]">База данных РСБУ</div></div>
          </div>
          <button type="button" className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-md border border-[#55594c] text-[#e4e5dc] transition hover:bg-[#292c24] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c5c7b2] lg:hidden" aria-label="Закрыть меню" onClick={closeMobileMenu}><X size={19} /></button>
        </div>
        <nav className="flex-1 overflow-y-auto py-3 lg:py-4">
          {tabs.map((item) => {
            const Icon = item.icon
            return <button type="button" key={item.id} className={`group flex min-h-[51px] w-full cursor-pointer items-center gap-3 border-l-2 px-5 py-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#c5c7b2] ${tab === item.id ? 'border-[#c5c7b2] bg-[#292c24] text-white' : 'border-transparent text-[#bfc1b5] hover:bg-[#22251e] hover:text-white'}`} onClick={() => navigate(item.id)}><Icon size={18} /><span><span className="block text-sm font-medium">{item.label}</span><span className="mt-0.5 hidden text-[11px] text-[#929688] lg:block">{item.description}</span></span></button>
          })}
        </nav>
        <div className="border-t border-[#3a3d34] p-5">
          <p className="truncate text-xs text-[#a9ac9e]" title={session.user.email}>{session.user.email}</p>
          <button type="button" className="mt-3 flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-md px-3 text-sm text-[#d4d5cd] transition hover:bg-[#292c24] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c5c7b2]" onClick={() => void supabase.auth.signOut()}><LogOut size={16} />Выйти</button>
          <div className="mt-4 border-t border-[#3a3d34] pt-4 text-center text-[#a9ac9e]"><BrandSignature compact /></div>
        </div>
      </aside>

      <div className="lg:pl-60">
        <header className="sticky top-0 z-20 flex min-h-[73px] items-center justify-between border-b border-[#3a3d34] bg-[#171914]/95 px-4 py-3 text-[#f1f0e9] backdrop-blur-sm sm:px-5 lg:border-[#c6c7be] lg:bg-[#f5f4ef]/95 lg:text-[#292b25]">
          <div className="flex items-center gap-3">
            <button ref={menuButtonRef} type="button" className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-md border border-[#55594c] text-[#e4e5dc] transition hover:bg-[#292c24] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c5c7b2] lg:hidden" aria-label={mobileMenu ? 'Закрыть меню' : 'Открыть меню'} aria-expanded={mobileMenu} aria-controls="main-navigation" onClick={() => setMobileMenu(!mobileMenu)}>{mobileMenu ? <X size={19} /> : <Menu size={19} />}</button>
            <div><h1 className="text-lg font-semibold tracking-tight">{active.label}</h1><p className="hidden text-xs text-[#a9ac9e] sm:block lg:text-[#71736a]">Supabase · актуальные данные РСБУ</p></div>
          </div>
          <div className="flex items-center gap-2 rounded-full border border-[#4f6640] bg-[#24321f] px-3 py-2 text-xs text-[#c4dbb4] lg:border-[#b6c8a7] lg:bg-[#e5ecde] lg:text-[#38532d]" role="status" aria-label="Защищённый сеанс"><ShieldCheck size={16} /><span className="hidden sm:inline">Защищённый сеанс</span></div>
        </header>
        <main className="min-w-0">
          {tab === 'registry' && <Registry onNavigate={navigate} />}
          {tab === 'facts' && <Facts />}
          {tab === 'metrics' && <Metrics />}
          {tab === 'import' && <ImportBfo />}
          {tab === 'documents' && <Documents />}
          {tab === 'mappings' && <Mappings />}
        </main>
      </div>
      <Toaster richColors position="top-right" closeButton />
    </div>
  )
}
