/* eslint-disable react-hooks/set-state-in-effect */
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { errorText, supabase } from '../lib/supabase'
import type { LineMapping } from '../types'
import { statementNames } from '../types'
import { Empty, Field, Loading, Modal, ConfirmDialog, inputClass, primaryButtonClass, secondaryButtonClass } from './Ui'

const empty = { statement: 'BS', source_code: '', source_name: '', canonical_code: '', canonical_name: '' }

export default function Mappings({ readOnly = false }: { readOnly?: boolean }) {
  const [rows, setRows] = useState<LineMapping[]>([])
  const [loading, setLoading] = useState(true)
  const [modal, setModal] = useState<'new' | LineMapping | null>(null)
  const [form, setForm] = useState(empty)
  const [deleteTarget, setDeleteTarget] = useState<LineMapping | null>(null)
  const [deleting, setDeleting] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    const { data, error } = await supabase.from('line_mappings').select('*').order('statement').order('source_code')
    setLoading(false)
    if (error) toast.error(errorText(error)); else setRows(data ?? [])
  }, [])
  useEffect(() => { void load() }, [load])

  function open(value: 'new' | LineMapping) {
    setModal(value)
    setForm(value === 'new' ? empty : { statement: value.statement, source_code: value.source_code, source_name: value.source_name ?? '', canonical_code: value.canonical_code, canonical_name: value.canonical_name })
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    const result = modal === 'new'
      ? await supabase.from('line_mappings').insert({ ...form, source_name: form.source_name || null })
      : await supabase.from('line_mappings').update({ ...form, source_name: form.source_name || null }).eq('id', (modal as LineMapping).id)
    if (result.error) return toast.error('Ошибка сохранения', { description: errorText(result.error) })
    toast.success('Соответствие сохранено'); setModal(null); await load()
  }

  function remove(row: LineMapping) {
    setDeleteTarget(row)
  }

  async function confirmRemove() {
    if (!deleteTarget || deleting) return
    setDeleting(true)
    const { error } = await supabase.from('line_mappings').delete().eq('id', deleteTarget.id)
    if (error) toast.error(errorText(error))
    else {
      toast.success('Соответствие удалено')
      setDeleteTarget(null)
      await load()
    }
    setDeleting(false)
  }

  return <section className="min-w-0"><div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#d0d0c8] px-5 py-5"><div><h2 className="text-xl font-semibold tracking-tight">Справочник показателей</h2><p className="mt-1 max-w-2xl text-sm leading-6 text-[#6c6e64]">Соответствие исходных кодов РСБУ каноническим кодам FinAnalyst. Используется при импорте новых файлов.</p></div>{!readOnly && <button className={primaryButtonClass} onClick={() => open('new')}><Plus size={16} />Добавить</button>}</div>{loading ? <Loading /> : rows.length === 0 ? <div className="p-5"><Empty title="Справочник пуст" text="Добавьте соответствия из существующего парсера FinAnalyst. Импорт данных будет подставлять canonical_code автоматически." /></div> : <div className="overflow-x-auto"><table className="w-full min-w-[800px] border-collapse text-left text-sm"><thead><tr className="border-b border-[#bcbdb4] bg-[#e9e9e1] text-xs"><th className="px-4 py-3 font-medium">Форма</th><th className="px-4 py-3 font-medium">Код РСБУ</th><th className="px-4 py-3 font-medium">Исходное наименование</th><th className="px-4 py-3 font-medium">Код FinAnalyst</th><th className="px-4 py-3 font-medium">Наименование FinAnalyst</th><th className="px-4 py-3" /></tr></thead><tbody>{rows.map((row) => <tr key={row.id} className="border-b border-[#d8d8d0] hover:bg-[#ecece5]"><td className="px-4 py-3">{statementNames[row.statement]}</td><td className="px-4 py-3 font-mono text-xs">{row.source_code}</td><td className="px-4 py-3">{row.source_name ?? '—'}</td><td className="px-4 py-3 font-mono text-xs">{row.canonical_code}</td><td className="px-4 py-3">{row.canonical_name}</td><td className="px-4 py-2 text-right whitespace-nowrap">{!readOnly && <><button title="Изменить" className="min-h-10 min-w-10 cursor-pointer rounded hover:bg-[#dcded2]" onClick={() => open(row)}><Pencil className="inline" size={16} /></button><button title="Удалить" className="min-h-10 min-w-10 cursor-pointer rounded text-[#8c332e] hover:bg-[#f0dcd8]" onClick={() => void remove(row)}><Trash2 className="inline" size={16} /></button></>}</td></tr>)}</tbody></table></div>}
    {deleteTarget && <ConfirmDialog title="Удалить соответствие?" description={`${deleteTarget.statement} ${deleteTarget.source_code} → ${deleteTarget.canonical_code}`} busy={deleting} onClose={() => setDeleteTarget(null)} onConfirm={() => void confirmRemove()}>Соответствие будет удалено из справочника. Уже импортированные показатели и их канонические коды не изменятся.</ConfirmDialog>}
    {modal && <Modal title={modal === 'new' ? 'Новое соответствие' : 'Редактирование соответствия'} onClose={() => setModal(null)}><form onSubmit={save} className="grid gap-4 sm:grid-cols-2"><Field label="Форма"><select className={inputClass} value={form.statement} onChange={(e) => setForm({ ...form, statement: e.target.value })}><option value="BS">Баланс</option><option value="IS">ОФР</option><option value="CF">ОДДС</option></select></Field><Field label="Код РСБУ" required><input required pattern="\d{4}" className={inputClass} value={form.source_code} onChange={(e) => setForm({ ...form, source_code: e.target.value.replace(/\D/g, '') })} /></Field><div className="sm:col-span-2"><Field label="Исходное наименование"><input className={inputClass} value={form.source_name} onChange={(e) => setForm({ ...form, source_name: e.target.value })} /></Field></div><Field label="Код FinAnalyst" required><input required className={inputClass} value={form.canonical_code} onChange={(e) => setForm({ ...form, canonical_code: e.target.value })} placeholder="fixed_assets" /></Field><Field label="Наименование FinAnalyst" required><input required className={inputClass} value={form.canonical_name} onChange={(e) => setForm({ ...form, canonical_name: e.target.value })} placeholder="Основные средства" /></Field><div className="flex justify-end gap-3 border-t border-[#d0d0c8] pt-5 sm:col-span-2"><button type="button" className={secondaryButtonClass} onClick={() => setModal(null)}>Отмена</button><button className={primaryButtonClass}>Сохранить</button></div></form></Modal>}
  </section>
}
