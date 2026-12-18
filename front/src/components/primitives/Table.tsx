import type { HTMLAttributes, ReactNode, TableHTMLAttributes } from 'react'
import { cn } from '../../lib/cn.js'

export function TableContainer({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('relative w-full overflow-x-auto', className)}>{children}</div>
}

export function Table({ className, ...props }: TableHTMLAttributes<HTMLTableElement>) {
  return <table className={cn('w-full caption-bottom text-sm', className)} {...props} />
}

export function TableCaption({ className, ...props }: HTMLAttributes<HTMLTableCaptionElement>) {
  return <caption className={cn('mt-4 text-sm text-ink-muted', className)} {...props} />
}

export function TableHeader({ className, ...props }: HTMLAttributes<HTMLTableSectionElement>) {
  return (
    <thead
      className={cn('bg-surface-sunken [&_tr]:border-b [&_tr]:border-line', className)}
      {...props}
    />
  )
}

export function TableBody({ className, ...props }: HTMLAttributes<HTMLTableSectionElement>) {
  return <tbody className={cn('[&_tr:last-child]:border-0', className)} {...props} />
}

export function TableRow({ className, ...props }: HTMLAttributes<HTMLTableRowElement>) {
  return (
    <tr
      className={cn('border-b border-line-light transition-colors hover:bg-surface-sunken/60', className)}
      {...props}
    />
  )
}

export function TableHead({ className, ...props }: HTMLAttributes<HTMLTableCellElement>) {
  return (
    <th
      scope="col"
      className={cn('h-10 whitespace-nowrap px-3 text-start align-middle text-xs font-semibold text-ink-muted', className)}
      {...props}
    />
  )
}

export function TableCell({ className, ...props }: HTMLAttributes<HTMLTableCellElement>) {
  return <td className={cn('whitespace-nowrap px-3 py-3 align-middle text-ink', className)} {...props} />
}
