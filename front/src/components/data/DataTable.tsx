import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'
import { cn } from '../../lib/cn.js'
import {
  Checkbox,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from '../primitives/index.js'

export type DataTableSortDir = 'asc' | 'desc'

export interface DataTableSort {
  key: string
  dir: DataTableSortDir
}

export interface DataTableColumn<T> {
  key: string
  header: ReactNode
  width?: string
  align?: 'start' | 'center' | 'end'
  sortKey?: string
  render: (row: T) => ReactNode
  headerClassName?: string
  cellClassName?: string
}

export interface DataTableProps<T> {
  columns: DataTableColumn<T>[]
  rows: T[]
  getRowId: (row: T) => string
  sort?: DataTableSort
  onSort?: (key: string) => void
  selectedIds?: Set<string>
  allSelected?: boolean
  onToggleSelect?: (id: string) => void
  onToggleSelectAll?: (checked: boolean) => void
  selectAllLabel?: string
  selectRowLabel?: (row: T) => string
  onRowClick?: (row: T) => void
  rowClassName?: (row: T) => string
  mobileHeader?: ReactNode
  renderMobileCard: (row: T) => ReactNode
  caption?: string
}

const alignClass = (align: DataTableColumn<unknown>['align']) => {
  if (align === 'center') return 'text-center'
  if (align === 'end') return 'text-end'
  return 'text-start'
}

function isInteractiveTarget(target: EventTarget | null) {
  const element = target as HTMLElement | null
  return Boolean(element?.closest('a, button, input, select, textarea, [role="checkbox"], [role="menuitem"]'))
}

export function DataTable<T>({
  columns,
  rows,
  getRowId,
  sort,
  onSort,
  selectedIds,
  allSelected = false,
  onToggleSelect,
  onToggleSelectAll,
  selectAllLabel,
  selectRowLabel,
  onRowClick,
  rowClassName,
  mobileHeader,
  renderMobileCard,
  caption,
}: DataTableProps<T>) {
  const selectable = Boolean(onToggleSelect)
  const cellClass = 'px-2 py-2.5 align-middle text-[13px]'

  const handleRowClick = (event: ReactMouseEvent<HTMLElement>, row: T) => {
    if (!onRowClick || isInteractiveTarget(event.target)) return
    onRowClick(row)
  }

  return (
    <div className="rounded-card border border-line bg-surface">
      <TableContainer className="hidden xl:block xl:overflow-x-visible">
        <Table className="w-full table-fixed border-separate border-spacing-0 text-[13px]">
          {caption && <TableCaption className="sr-only">{caption}</TableCaption>}
          <TableHeader className="[&_th]:sticky [&_th]:top-3 [&_th]:z-20 [&_th]:border-b [&_th]:border-line [&_th]:bg-surface-sunken sm:[&_th]:top-4 lg:[&_th]:top-5">
            <tr>
              {selectable && (
                <TableHead className="w-[4%] px-2">
                  <Checkbox
                    checked={allSelected}
                    onCheckedChange={(checked) => onToggleSelectAll?.(Boolean(checked))}
                    label={<span className="sr-only">{selectAllLabel}</span>}
                  />
                </TableHead>
              )}
              {columns.map((column) => {
                const active = Boolean(sort && column.sortKey && sort.key === column.sortKey)
                const ariaSort = column.sortKey
                  ? active
                    ? sort?.dir === 'asc'
                      ? 'ascending'
                      : 'descending'
                    : 'none'
                  : undefined
                const sortButton =
                  column.sortKey && onSort ? (
                    <button
                      type="button"
                      onClick={() => onSort(column.sortKey as string)}
                      className="inline-flex max-w-full items-center gap-1 text-start text-xs font-semibold text-ink-muted transition-colors hover:text-ink"
                    >
                      <span className="truncate">{column.header}</span>
                      {active ? (
                        sort?.dir === 'asc' ? (
                          <ArrowUp className="size-3.5 shrink-0" aria-hidden />
                        ) : (
                          <ArrowDown className="size-3.5 shrink-0" aria-hidden />
                        )
                      ) : (
                        <ArrowUpDown className="size-3.5 shrink-0 text-ink-faint" aria-hidden />
                      )}
                    </button>
                  ) : (
                    column.header
                  )
                return (
                  <TableHead
                    key={column.key}
                    aria-sort={ariaSort}
                    className={cn(
                      'px-2',
                      column.width,
                      alignClass(column.align),
                      column.headerClassName,
                    )}
                  >
                    {sortButton}
                  </TableHead>
                )
              })}
            </tr>
          </TableHeader>
          <TableBody>
            {rows.map((row) => {
              const id = getRowId(row)
              const selected = selectedIds?.has(id) ?? false
              return (
                <TableRow
                  key={id}
                  tabIndex={onRowClick ? 0 : undefined}
                  onClick={(event) => handleRowClick(event, row)}
                  onKeyDown={(event) => {
                    if (!onRowClick || event.target !== event.currentTarget) return
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      onRowClick(row)
                    }
                  }}
                  className={cn(
                    onRowClick && 'cursor-pointer',
                    selected && 'bg-brand-soft/40 hover:bg-brand-soft/60',
                    rowClassName?.(row),
                  )}
                >
                  {selectable && (
                    <TableCell className={cn(cellClass, 'w-[4%]')}>
                      <Checkbox
                        checked={selected}
                        onCheckedChange={() => onToggleSelect?.(id)}
                        label={<span className="sr-only">{selectRowLabel?.(row)}</span>}
                      />
                    </TableCell>
                  )}
                  {columns.map((column) => (
                    <TableCell
                      key={column.key}
                      className={cn(
                        cellClass,
                        alignClass(column.align),
                        column.align === 'end' && 'font-medium tabular',
                        column.cellClassName,
                      )}
                    >
                      {column.render(row)}
                    </TableCell>
                  ))}
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </TableContainer>

      <div className="space-y-3 p-3 xl:hidden">
        {mobileHeader}
        {rows.map((row) => {
          const id = getRowId(row)
          const selected = selectedIds?.has(id) ?? false
          return (
            <div
              key={id}
              role="group"
              tabIndex={onRowClick ? 0 : undefined}
              onClick={(event) => handleRowClick(event, row)}
              onKeyDown={(event) => {
                if (!onRowClick || event.target !== event.currentTarget) return
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  onRowClick(row)
                }
              }}
              className={cn(
                'rounded-card border border-line bg-surface p-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500',
                onRowClick && 'cursor-pointer',
                selected && 'border-brand-600 bg-brand-soft/30',
                rowClassName?.(row),
              )}
            >
              {renderMobileCard(row)}
            </div>
          )
        })}
      </div>
    </div>
  )
}
