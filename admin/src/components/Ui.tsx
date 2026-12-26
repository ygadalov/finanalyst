import { useEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'

export const inputClass = 'h-11 w-full rounded-md border border-[#c9c9c2] bg-[#fbfaf7] px-3 text-[15px] text-[#242421] outline-none transition placeholder:text-[#85857e] focus:border-[#626b4d] focus:ring-2 focus:ring-[#626b4d]/20 disabled:cursor-not-allowed disabled:opacity-50'
export const labelClass = 'mb-1.5 block text-[13px] font-medium text-[#55564f]'
export const buttonClass = 'inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-md px-4 text-[14px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#626b4d] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50'
export const primaryButtonClass = `${buttonClass} bg-[#30352b] text-[#f7f6f1] hover:bg-[#454c3b] active:bg-[#252921]`
export const secondaryButtonClass = `${buttonClass} border border-[#b9bab2] bg-transparent text-[#30352b] hover:bg-[#e7e7df] active:bg-[#dcded2]`
export const dangerButtonClass = `${buttonClass} border border-[#b5564f] bg-transparent text-[#8c332e] hover:bg-[#f4e2df]`

export function Field({ label, children, required }: { label: string; children: ReactNode; required?: boolean }) {
  return <label className="block"><span className={labelClass}>{label}{required && <span className="text-[#8c332e]"> *</span>}</span>{children}</label>
}

export function Modal({ title, description, children, onClose, wide = false }: {
  title: string
  description?: string
  children: ReactNode
  onClose: () => void
  wide?: boolean
}) {
  const closeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    closeRef.current?.focus()
    const handler = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    document.addEventListener('keydown', handler)
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.removeEventListener('keydown', handler); document.body.style.overflow = previous }
  }, [onClose])

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#151711]/60 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <section role="dialog" aria-modal="true" aria-labelledby="modal-title" className={`max-h-[92dvh] w-full overflow-y-auto rounded-lg border border-[#77796e] bg-[#f5f4ef] shadow-2xl ${wide ? 'max-w-5xl' : 'max-w-2xl'}`}>
        <header className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-[#d1d0c8] bg-[#f5f4ef] px-5 py-4">
          <div><h2 id="modal-title" className="text-xl font-semibold text-[#252720]">{title}</h2>{description && <p className="mt-1 text-sm text-[#66675f]">{description}</p>}</div>
          <button ref={closeRef} type="button" onClick={onClose} aria-label="Закрыть" className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-md text-[#55564f] transition hover:bg-[#e5e5dd] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#626b4d]"><X size={20} /></button>
        </header>
        <div className="p-5">{children}</div>
      </section>
    </div>
  )
}

export function ConfirmDialog({ title, description, children, confirmLabel = 'Удалить', busy = false, onConfirm, onClose }: {
  title: string
  description?: string
  children: ReactNode
  confirmLabel?: string
  busy?: boolean
  onConfirm: () => void
  onClose: () => void
}) {
  return <Modal title={title} description={description} onClose={() => { if (!busy) onClose() }}>
    <div className="space-y-5">
      <div className="text-sm leading-6 text-[#62645b]">{children}</div>
      <div className="flex flex-wrap justify-end gap-3 border-t border-[#d0d0c8] pt-5">
        <button type="button" className={secondaryButtonClass} disabled={busy} onClick={onClose}>Отмена</button>
        <button type="button" className={dangerButtonClass} disabled={busy} onClick={onConfirm}>{busy ? 'Удаляем…' : confirmLabel}</button>
      </div>
    </div>
  </Modal>
}

export function Loading({ label = 'Загрузка данных…' }: { label?: string }) {
  return <div className="flex min-h-40 items-center justify-center gap-3 text-[15px] text-[#66675f]" role="status"><span className="h-4 w-4 animate-spin rounded-full border-2 border-[#a6a79c] border-t-[#30352b]" aria-hidden="true" />{label}</div>
}

export function Empty({ title, text }: { title: string; text: string }) {
  return <div className="flex h-44 w-full flex-col items-center justify-center border border-dashed border-[#b9bab0] px-5 py-6 text-center"><h3 className="font-medium text-[#30352b]">{title}</h3><p className="mx-auto mt-2 max-w-lg text-sm leading-6 text-[#6a6b63]">{text}</p></div>
}

export function StatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    processed: 'bg-[#dfe7d6] text-[#34472d]', ready: 'bg-[#dfe7d6] text-[#34472d]',
    uploaded: 'bg-[#e5e5e0] text-[#51524c]', processing: 'bg-[#ede4c9] text-[#69551c]',
    needs_review: 'bg-[#ede4c9] text-[#69551c]', error: 'bg-[#f1dcd8] text-[#83362f]',
  }
  const names: Record<string, string> = { processed: 'Обработан', uploaded: 'Загружен', processing: 'Обработка', needs_review: 'Нужна проверка', error: 'Ошибка', ready: 'Готов' }
  return <span className={`inline-flex rounded px-2 py-1 text-xs font-medium ${styles[status] ?? styles.uploaded}`}>{names[status] ?? status}</span>
}
