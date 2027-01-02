import { useState, type FormEvent } from 'react'
import { ArrowRight } from 'lucide-react'
import AdminLogo from './AdminLogo'
import BrandSignature from './BrandSignature'
import { toast } from 'sonner'
import { errorText, supabase } from '../lib/supabase'
import { Field, inputClass, primaryButtonClass } from './Ui'

export default function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setLoading(true)
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    setLoading(false)
    if (error) toast.error('Не удалось войти', { description: errorText(error) })
  }

  return (
    <main className="grid min-h-dvh bg-[#f5f4ef] lg:grid-cols-[minmax(320px,0.85fr)_minmax(500px,1.15fr)]">
      <section className="flex flex-col justify-between bg-[#171914] p-7 text-[#f4f3ed] sm:p-10">
        <div className="flex items-center gap-3">
          <AdminLogo size={40} className="shrink-0" />
          <div className="flex flex-col items-start gap-[5px]">
            <div className="text-[15px] font-extrabold uppercase leading-none tracking-[0.45px] text-[#f4f3ed]">FIN ANALYST</div>
            <div className="flex items-center gap-[5px] whitespace-nowrap text-[9.5px] leading-3">
              <span className="font-bold uppercase tracking-[1.1px] text-[#c5c7b2]">ADMIN</span>
              <span className="text-[#b7b9ac]">· База данных</span>
            </div>
          </div>
        </div>
        <div className="py-14">
          <p className="mb-4 text-sm text-[#b7b9ac]">База данных бухгалтерской отчётности РСБУ</p>
          <h1 className="max-w-md text-4xl font-medium leading-[1.08] tracking-[-0.035em] sm:text-5xl">Данные, источник и каждая версия.</h1>
          <p className="mt-6 max-w-md text-base leading-7 text-[#c7c8be]">Единое рабочее пространство для РСБУ: исходные XLSX, актуальные показатели и история уточнений.</p>
        </div>
        <div className="flex flex-col gap-4 border-t border-[#3a3d34] pt-5 text-[#96998b] sm:flex-row sm:items-end sm:justify-between"><p className="text-xs leading-5">Подключение к защищённой базе данных РСБУ.<br />Доступ только по учётной записи.</p><BrandSignature /></div>
      </section>
      <section className="flex items-center justify-center p-6 sm:p-12">
        <form onSubmit={submit} className="w-full max-w-md">
          <div className="mb-8 border-b border-[#cacac2] pb-6"><h2 className="text-2xl font-semibold tracking-tight text-[#292b24]">Вход в FinAnalyst Admin</h2><p className="mt-2 text-[15px] leading-6 text-[#6c6d64]">Используйте email и пароль вашей учётной записи FinAnalyst Admin.</p></div>
          <div className="space-y-5">
            <Field label="Email" required><input className={inputClass} type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@company.ru" /></Field>
            <Field label="Пароль" required><input className={inputClass} type="password" autoComplete="current-password" required minLength={6} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="••••••••" /></Field>
          </div>
          <button className={`${primaryButtonClass} mt-7 w-full`} disabled={loading}>{loading ? 'Проверяем доступ…' : <>Войти <ArrowRight size={17} /></>}</button>
          <p className="mt-5 text-xs leading-5 text-[#77786f]">Секретные ключи не используются. Сессия сохраняется в этом браузере и может быть завершена кнопкой выхода.</p>
        </form>
      </section>
    </main>
  )
}
