import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Bot,
  BotOff,
  ExternalLink,
  ImageOff,
  MoreHorizontal,
  Search,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { api } from '../../lib/api.js'
import {
  buildQuery,
  useBulkProductAgent,
  useProductsInfinite,
} from '../../api/queries.js'
import type { Product } from '../../api/types.js'
import { formatCurrency } from '../../lib/format.js'
import { useInfiniteScroll } from '../../lib/useInfiniteScroll.js'
import { Page } from '../../components/layout/Page.js'
import { DataTable, type DataTableColumn } from '../../components/data/DataTable.js'
import { DetailRow } from '../../components/data/DetailRow.js'
import {
  Badge,
  Button,
  buttonVariants,
  Checkbox,
  Dialog,
  DialogContent,
  DrawerContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  ErrorState,
  IconButton,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Spinner,
} from '../../components/primitives/index.js'

type StockFilter = 'all' | 'in_stock' | 'low_stock' | 'out_of_stock'
type CatalogSortKey = 'name' | 'price' | 'stockQty' | 'category' | 'variants' | 'createdAt'

const stockLabelKey: Record<string, string> = {
  in_stock: 'stock.inStock',
  low_stock: 'stock.lowStock',
  out_of_stock: 'stock.outOfStock',
}

const stockBadgeVariant: Record<string, 'success' | 'warning' | 'neutral'> = {
  in_stock: 'success',
  low_stock: 'warning',
  out_of_stock: 'neutral',
}

function getSku(variants: Product['variants']): string {
  if (!variants || variants.length === 0) return '—'
  const skus = variants.map((variant) => variant.sku).filter(Boolean)
  return skus.length > 0 ? skus.join(', ') : '—'
}

function getTotalStock(variants: Product['variants']): number {
  if (!variants) return 0
  return variants.reduce((sum, variant) => sum + Number(variant.inventory_quantity ?? 0), 0)
}

function ProductThumb({ src }: { src: string | null }) {
  const [failed, setFailed] = useState(false)
  if (!src || failed) {
    return (
      <div className="flex size-10 items-center justify-center rounded-card bg-surface-sunken text-ink-faint">
        <ImageOff className="size-4" aria-hidden />
      </div>
    )
  }
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
      className="size-10 rounded-card border border-line object-cover"
    />
  )
}

function stockTone(totalStock: number): string {
  if (totalStock === 0) return 'text-danger'
  if (totalStock <= 10) return 'text-signal'
  return 'text-success'
}

export function Catalog() {
  const { t, i18n } = useTranslation('catalog')
  const { t: tc } = useTranslation('common')

  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [stockFilter, setStockFilter] = useState<StockFilter>('all')
  const [selectedProducts, setSelectedProducts] = useState<Set<string>>(new Set())
  const [pendingAgent, setPendingAgent] = useState<{
    ids: string[]
    agentEnabled: boolean
  } | null>(null)
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null)
  const [sort, setSort] = useState<{ key: CatalogSortKey; dir: 'asc' | 'desc' }>({
    key: 'createdAt',
    dir: 'desc',
  })

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 300)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  const queryParams = useMemo(
    () => ({
      search: search || undefined,
      stockStatus: stockFilter === 'all' ? undefined : stockFilter,
      limit: 20,
    }),
    [search, stockFilter],
  )

  const productsQuery = useProductsInfinite(queryParams)
  const agentMutation = useBulkProductAgent()
  const products = useMemo(
    () => productsQuery.data?.pages.flatMap((page) => page.data) ?? [],
    [productsQuery.data],
  )
  const total = productsQuery.data?.pages[0]?.pagination.total ?? 0

  const loadMoreRef = useInfiniteScroll({
    hasNextPage: Boolean(productsQuery.hasNextPage),
    isFetchingNextPage: productsQuery.isFetchingNextPage,
    fetchNextPage: productsQuery.fetchNextPage,
  })

  useEffect(() => {
    setSelectedProducts(new Set())
  }, [search, stockFilter])

  useEffect(() => {
    const handler = () => {
      void productsQuery.refetch()
      toast.success(t('toast.synced'))
    }
    window.addEventListener('products:synced', handler)
    return () => window.removeEventListener('products:synced', handler)
  }, [productsQuery, t])

  const selectedIds = useMemo(() => Array.from(selectedProducts), [selectedProducts])
  const allSelected = total > 0 && selectedProducts.size >= total
  const selectedDisabledCount = products.filter(
    (product) => selectedProducts.has(product.id) && !product.agentEnabled,
  ).length
  const majorityDisabled = selectedDisabledCount > selectedIds.length / 2
  const singleSelected =
    selectedIds.length === 1 ? products.find((product) => selectedIds.includes(product.id)) : null

  const toggleSelect = (id: string) => {
    setSelectedProducts((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const handleSelectAll = async (checked: boolean) => {
    if (!checked) {
      setSelectedProducts(new Set())
      return
    }
    if (total > 0 && products.length >= total) {
      setSelectedProducts(new Set(products.map((product) => product.id)))
      return
    }
    try {
      const response = await api.get<{ ids: string[] }>(
        `/products/ids${buildQuery({
          search: search || undefined,
          stockStatus: stockFilter === 'all' ? undefined : stockFilter,
        })}`,
      )
      setSelectedProducts(new Set(response.ids))
    } catch {
      setSelectedProducts(new Set(products.map((product) => product.id)))
    }
  }

  const confirmAgentToggle = async () => {
    if (!pendingAgent) return
    try {
      const result = await agentMutation.mutateAsync({
        productIds: pendingAgent.ids,
        agentEnabled: pendingAgent.agentEnabled,
      })
      toast.success(
        pendingAgent.agentEnabled
          ? t('toast.agentEnabled', { count: result.count })
          : t('toast.agentDisabled', { count: result.count }),
      )
      setSelectedProducts((previous) => {
        const next = new Set(previous)
        for (const id of pendingAgent.ids) next.delete(id)
        return next
      })
      setPendingAgent(null)
    } catch {
      toast.error(tc('updateError'))
    }
  }

  const sortedProducts = useMemo(() => {
    const collator = new Intl.Collator(i18n.language || 'fr', {
      numeric: true,
      sensitivity: 'base',
    })
    const factor = sort.dir === 'asc' ? 1 : -1
    const valueFor = (product: Product, key: CatalogSortKey): string | number => {
      switch (key) {
        case 'name':
          return product.name
        case 'price':
          return product.price
        case 'stockQty':
          return getTotalStock(product.variants)
        case 'category':
          return product.category ?? ''
        case 'variants':
          return product.variants?.length ?? 0
        case 'createdAt':
        default:
          return new Date(product.createdAt).getTime()
      }
    }
    return [...products].sort((a, b) => {
      const left = valueFor(a, sort.key)
      const right = valueFor(b, sort.key)
      const primary =
        typeof left === 'number' && typeof right === 'number'
          ? left - right
          : collator.compare(String(left), String(right))
      if (primary !== 0) return primary * factor
      return collator.compare(a.id, b.id) * factor
    })
  }, [products, sort, i18n.language])

  const toggleSort = (key: string) => {
    setSort((previous) =>
      previous.key === key
        ? { key: key as CatalogSortKey, dir: previous.dir === 'asc' ? 'desc' : 'asc' }
        : {
            key: key as CatalogSortKey,
            dir: key === 'createdAt' || key === 'name' ? 'desc' : 'asc',
          },
    )
  }

  const rowMenu = (product: Product) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton aria-label={t('actions.menu')} title={t('actions.menu')} size="icon-sm">
          <MoreHorizontal aria-hidden />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem
          disabled={!product.shopDomain}
          onSelect={() => {
            if (product.shopDomain) {
              window.open(
                `https://${product.shopDomain}/admin/products/${product.platformProductId}`,
                '_blank',
              )
            }
          }}
        >
          <ExternalLink className="size-4" aria-hidden />
          {t('actions.viewOnShopify')}
        </DropdownMenuItem>
        <DropdownMenuItem
          danger={product.agentEnabled}
          onSelect={() =>
            setPendingAgent({ ids: [product.id], agentEnabled: !product.agentEnabled })
          }
        >
          {product.agentEnabled ? (
            <BotOff className="size-4" aria-hidden />
          ) : (
            <Bot className="size-4" aria-hidden />
          )}
          {product.agentEnabled ? t('actions.disableAgent') : t('actions.enableAgent')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )

  const columns: DataTableColumn<Product>[] = [
    {
      key: 'image',
      header: t('columns.image'),
      width: 'w-[6%]',
      render: (product) => <ProductThumb src={product.images?.[0] ?? null} />,
    },
    {
      key: 'product',
      header: t('columns.product'),
      width: 'w-[24%]',
      sortKey: 'name',
      render: (product) => (
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-ink">{product.name}</p>
          <p className="truncate text-xs text-ink-muted">{product.description}</p>
        </div>
      ),
    },
    {
      key: 'sku',
      header: t('columns.sku'),
      width: 'w-[11%]',
      render: (product) => (
        <span className="block truncate font-mono text-xs tabular text-ink-muted">
          {getSku(product.variants)}
        </span>
      ),
    },
    {
      key: 'price',
      header: t('columns.price'),
      width: 'w-[9%]',
      align: 'end',
      sortKey: 'price',
      render: (product) => (
        <span className="font-mono text-sm font-medium tabular">
          {formatCurrency(product.price, i18n.language, product.currency)}
        </span>
      ),
    },
    {
      key: 'stock',
      header: t('columns.stock'),
      width: 'w-[12%]',
      align: 'center',
      sortKey: 'stockQty',
      render: (product) => {
        const totalStock = getTotalStock(product.variants)
        return (
          <div className="flex flex-col items-center gap-1">
            <span className={`font-mono text-sm font-medium tabular ${stockTone(totalStock)}`}>
              {totalStock}
            </span>
            <Badge variant={stockBadgeVariant[product.stockStatus] ?? 'neutral'}>
              {t(stockLabelKey[product.stockStatus] ?? product.stockStatus)}
            </Badge>
          </div>
        )
      },
    },
    {
      key: 'category',
      header: t('columns.category'),
      width: 'w-[10%]',
      sortKey: 'category',
      render: (product) => (
        <span className="block truncate text-xs text-ink-muted">{product.category || '—'}</span>
      ),
    },
    {
      key: 'variants',
      header: t('columns.variants'),
      width: 'w-[7%]',
      align: 'center',
      sortKey: 'variants',
      render: (product) => (
        <span className="font-mono text-xs tabular text-ink-muted">
          {product.variants?.length > 1 ? product.variants.length : '—'}
        </span>
      ),
    },
    {
      key: 'agent',
      header: t('columns.agent'),
      width: 'w-[7%]',
      align: 'center',
      render: (product) => (
        <IconButton
          aria-label={product.agentEnabled ? t('actions.disableAgent') : t('actions.enableAgent')}
          title={product.agentEnabled ? t('actions.disableAgent') : t('actions.enableAgent')}
          size="icon-sm"
          variant={product.agentEnabled ? 'soft' : 'secondary'}
          className={product.agentEnabled ? '' : 'text-signal'}
          onClick={() =>
            setPendingAgent({ ids: [product.id], agentEnabled: !product.agentEnabled })
          }
        >
          {product.agentEnabled ? <Bot aria-hidden /> : <BotOff aria-hidden />}
        </IconButton>
      ),
    },
    {
      key: 'actions',
      header: t('columns.actions'),
      width: 'w-[6%]',
      align: 'end',
      render: (product) => <div className="flex justify-end">{rowMenu(product)}</div>,
    },
  ]

  const mobileHeader = (
    <div className="flex items-center justify-between gap-2">
      <Checkbox
        checked={allSelected}
        onCheckedChange={(checked) => void handleSelectAll(Boolean(checked))}
        label={tc('selectAll')}
      />
      <span className="text-xs text-ink-muted">{t('subtitle', { count: total })}</span>
    </div>
  )

  return (
    <Page stickyTableHeader title={t('title')} description={t('subtitle', { count: total })}>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex w-full flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative w-full sm:max-w-xs">
            <Search
              className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-ink-faint"
              aria-hidden
            />
            <Input
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder={tc('search')}
              aria-label={t('stock.label')}
              className="ps-9"
            />
          </div>
          <div className="w-full sm:w-48">
            <Select
              value={stockFilter}
              onValueChange={(value) => setStockFilter(value as StockFilter)}
            >
              <SelectTrigger aria-label={t('stock.label')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('stock.allStocks')}</SelectItem>
                <SelectItem value="in_stock">{t('stock.inStock')}</SelectItem>
                <SelectItem value="low_stock">{t('stock.lowStock')}</SelectItem>
                <SelectItem value="out_of_stock">{t('stock.outOfStock')}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>

      {productsQuery.isPending ? (
        <div className="space-y-3 rounded-card border border-line bg-surface p-4">
          {Array.from({ length: 5 }).map((_, index) => (
            <div key={index} className="flex items-center gap-4">
              <Skeleton className="size-10 rounded-card" />
              <Skeleton className="h-4 flex-1" />
              <Skeleton className="h-4 flex-1" />
              <Skeleton className="h-4 w-20" />
              <Skeleton className="h-5 w-20 rounded-full" />
            </div>
          ))}
        </div>
      ) : productsQuery.isError ? (
        <ErrorState
          title={tc('loadError')}
          onRetry={() => void productsQuery.refetch()}
          retryLabel={tc('retry')}
        />
      ) : sortedProducts.length === 0 ? (
        <EmptyState
          icon={<ImageOff className="size-5" />}
          title={tc('noResults')}
          description={t('emptyDescription')}
          action={
            (search || stockFilter !== 'all') ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setSearchInput('')
                  setSearch('')
                  setStockFilter('all')
                }}
              >
                {tc('clear')}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
                    <DataTable
            caption={t('title')}
            columns={columns}
            rows={sortedProducts}
            getRowId={(product) => product.id}
            onRowClick={(product) => setSelectedProduct(product)}
            sort={sort}
            onSort={toggleSort}
            selectedIds={selectedProducts}
            allSelected={allSelected}
            onToggleSelect={toggleSelect}
            onToggleSelectAll={(checked) => void handleSelectAll(checked)}
            selectAllLabel={tc('selectAll')}
            selectRowLabel={(product) => t('actions.selectProduct', { name: product.name })}
            mobileHeader={mobileHeader}
            renderMobileCard={(product) => {
              const totalStock = getTotalStock(product.variants)
              return (
                <div className="space-y-3">
                  <div className="flex items-start gap-2">
                    <Checkbox
                      checked={selectedProducts.has(product.id)}
                      onCheckedChange={() => toggleSelect(product.id)}
                      label={
                        <span className="sr-only">
                          {t('actions.selectProduct', { name: product.name })}
                        </span>
                      }
                    />
                    <ProductThumb src={product.images?.[0] ?? null} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink">{product.name}</p>
                      <p className="truncate font-mono text-xs text-ink-muted">
                        {getSku(product.variants)}
                      </p>
                    </div>
                    {rowMenu(product)}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 ps-7">
                    <span className="font-mono text-sm font-medium tabular text-ink">
                      {formatCurrency(product.price, i18n.language, product.currency)}
                    </span>
                    <span className={`font-mono text-xs font-medium tabular ${stockTone(totalStock)}`}>
                      {totalStock} {t('columns.stockQty')}
                    </span>
                    <Badge variant={stockBadgeVariant[product.stockStatus] ?? 'neutral'}>
                      {t(stockLabelKey[product.stockStatus] ?? product.stockStatus)}
                    </Badge>
                    {product.category && (
                      <span className="text-xs text-ink-muted">{product.category}</span>
                    )}
                    <IconButton
                      aria-label={
                        product.agentEnabled
                          ? t('actions.disableAgent')
                          : t('actions.enableAgent')
                      }
                      size="icon-sm"
                      variant={product.agentEnabled ? 'soft' : 'secondary'}
                      className={product.agentEnabled ? 'ms-auto' : 'ms-auto text-signal'}
                      onClick={() =>
                        setPendingAgent({
                          ids: [product.id],
                          agentEnabled: !product.agentEnabled,
                        })
                      }
                    >
                      {product.agentEnabled ? <Bot aria-hidden /> : <BotOff aria-hidden />}
                    </IconButton>
                  </div>
                </div>
              )
            }}
          />

          <div
            ref={loadMoreRef}
            className="flex min-h-10 items-center justify-center py-2"
            aria-live="polite"
          >
            {productsQuery.isFetchingNextPage ? (
              <span className="inline-flex items-center gap-2 text-xs text-ink-muted">
                <Spinner className="size-4" />
                {tc('loading')}
              </span>
            ) : !productsQuery.hasNextPage && sortedProducts.length > 0 ? (
              <span className="text-xs text-ink-faint">
                {t('paginationEnd', { total })}
              </span>
            ) : null}
          </div>
        </>
      )}

      {selectedIds.length > 0 && (
        <div className="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center px-3">
          <div
            role="region"
            aria-label={t('subtitle', { count: selectedIds.length })}
            className="pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-1.5 rounded-card border border-line bg-surface p-2 shadow-pop"
          >
            <span className="px-2 text-sm font-semibold text-ink">
              {t('subtitle', { count: selectedIds.length })}
            </span>
            <Button
              size="sm"
              variant={majorityDisabled ? 'primary' : 'danger'}
              loading={agentMutation.isPending}
              onClick={() =>
                setPendingAgent({ ids: selectedIds, agentEnabled: majorityDisabled })
              }
            >
              {majorityDisabled ? (
                <Bot className="size-4" aria-hidden />
              ) : (
                <BotOff className="size-4" aria-hidden />
              )}
              {majorityDisabled ? t('actions.enableAgent') : t('actions.disableAgent')}
            </Button>
            {singleSelected?.shopDomain && (
              <a
                href={`https://${singleSelected.shopDomain}/admin/products/${singleSelected.platformProductId}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-8 items-center gap-1.5 rounded-btn border border-line bg-surface px-3 text-[13px] font-medium text-ink hover:bg-surface-sunken"
              >
                <ExternalLink className="size-3.5" aria-hidden />
                {t('actions.viewOnShopify')}
              </a>
            )}
            <IconButton
              aria-label={tc('deselect')}
              title={tc('deselect')}
              size="icon-sm"
              onClick={() => setSelectedProducts(new Set())}
            >
              <X aria-hidden />
            </IconButton>
          </div>
        </div>
      )}

      <Dialog
        open={Boolean(pendingAgent)}
        onOpenChange={(open) => {
          if (!open && !agentMutation.isPending) setPendingAgent(null)
        }}
      >
        <DialogContent
          title={
            pendingAgent?.agentEnabled
              ? t('confirm.enableTitle', { count: pendingAgent.ids.length })
              : t('confirm.disableTitle', { count: pendingAgent?.ids.length ?? 0 })
          }
          description={
            pendingAgent?.agentEnabled
              ? t('confirm.enableDescription')
              : t('confirm.disableDescription')
          }
          side="center"
        >
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={agentMutation.isPending}
              onClick={() => setPendingAgent(null)}
            >
              {tc('cancel')}
            </Button>
            <Button
              variant={pendingAgent?.agentEnabled ? 'primary' : 'danger'}
              size="sm"
              loading={agentMutation.isPending}
              onClick={() => void confirmAgentToggle()}
            >
              {pendingAgent?.agentEnabled ? t('actions.enableAgent') : t('actions.disableAgent')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(selectedProduct)}
        onOpenChange={(open) => {
          if (!open) setSelectedProduct(null)
        }}
      >
        <DrawerContent
          title={selectedProduct?.name ?? ''}
          description={t('drawer.description')}
        >
          {selectedProduct && (() => {
            const totalStock = getTotalStock(selectedProduct.variants)
            return (
              <div className="space-y-4">
                <div className="flex items-start gap-3">
                  <ProductThumb src={selectedProduct.images?.[0] ?? null} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap gap-1.5">
                      <Badge variant={selectedProduct.agentEnabled ? 'success' : 'warning'}>
                        {selectedProduct.agentEnabled ? t('agentEnabled') : t('agentDisabled')}
                      </Badge>
                      <Badge variant={stockBadgeVariant[selectedProduct.stockStatus] ?? 'neutral'}>
                        {t(stockLabelKey[selectedProduct.stockStatus] ?? selectedProduct.stockStatus)}
                      </Badge>
                    </div>
                    {selectedProduct.description && (
                      <p className="mt-2 text-sm text-ink-muted">{selectedProduct.description}</p>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {selectedProduct.shopDomain && (
                    <a
                      href={`https://${selectedProduct.shopDomain}/admin/products/${selectedProduct.platformProductId}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                    >
                      <ExternalLink className="size-3.5" aria-hidden />
                      {t('actions.viewOnShopify')}
                    </a>
                  )}
                  <Button
                    variant={selectedProduct.agentEnabled ? 'secondary' : 'primary'}
                    size="sm"
                    onClick={() => {
                      const product = selectedProduct
                      setSelectedProduct(null)
                      setPendingAgent({
                        ids: [product.id],
                        agentEnabled: !product.agentEnabled,
                      })
                    }}
                  >
                    {selectedProduct.agentEnabled ? (
                      <BotOff className="size-4" aria-hidden />
                    ) : (
                      <Bot className="size-4" aria-hidden />
                    )}
                    {selectedProduct.agentEnabled
                      ? t('actions.disableAgent')
                      : t('actions.enableAgent')}
                  </Button>
                </div>
                <dl className="rounded-card border border-line px-3">
                  <DetailRow label={t('columns.product')}>{selectedProduct.name}</DetailRow>
                  <DetailRow label={t('columns.sku')}>
                    <span className="font-mono text-xs tabular">{getSku(selectedProduct.variants)}</span>
                  </DetailRow>
                  <DetailRow label={t('columns.price')}>
                    <span className="font-mono tabular">
                      {formatCurrency(selectedProduct.price, i18n.language, selectedProduct.currency)}
                    </span>
                  </DetailRow>
                  <DetailRow label={t('columns.stock')}>
                    <span className={`font-mono font-medium tabular ${stockTone(totalStock)}`}>
                      {totalStock}
                    </span>{' '}
                    <Badge variant={stockBadgeVariant[selectedProduct.stockStatus] ?? 'neutral'}>
                      {t(stockLabelKey[selectedProduct.stockStatus] ?? selectedProduct.stockStatus)}
                    </Badge>
                  </DetailRow>
                  <DetailRow label={t('columns.category')}>
                    {selectedProduct.category || '—'}
                  </DetailRow>
                  <DetailRow label={t('columns.variants')}>
                    {selectedProduct.variants?.length ?? 0}
                  </DetailRow>
                </dl>
              </div>
            )
          })()}
        </DrawerContent>
      </Dialog>
    </Page>
  )
}
