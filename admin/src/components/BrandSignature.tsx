export default function BrandSignature({
  small = false,
  className = ''
}: {
  small?: boolean
  className?: string
}) {
  return (
    <span className={`inline-flex items-center whitespace-nowrap leading-[1.4] opacity-75 ${small ? 'gap-1 text-[10px]' : 'gap-1.5 text-[13px]'} ${className}`}>
      <svg
        width={small ? 10 : 12}
        height={small ? 10 : 12}
        viewBox="0 0 65.28 65.28"
        aria-hidden="true"
        focusable="false"
        className="shrink-0 fill-current"
      >
        <path d="M0 0h10v10H0zM13.82 0h10v10h-10zM27.64 0h10v10h-10zM41.46 0h10v10h-10zM55.28 0h10v10h-10zM0 13.82h10v10H0zM0 27.64h10v10H0zM0 41.46h10v10H0zM0 55.28h10v10H0zM13.82 55.28h10v10h-10zM27.64 55.28h10v10h-10zM41.46 55.28h10v10h-10zM55.28 55.28h10v10h-10zM55.28 41.46h10v10h-10zM55.28 27.64h10v10h-10z" />
        <path fill="#4F86BF" d="M41.46 27.64h10v10h-10z" />
      </svg>
      <span>Developed by <b className="font-semibold">Gadalov BI</b> · Built with AI</span>
    </span>
  )
}
