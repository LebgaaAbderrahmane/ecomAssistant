import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  Bell,
  CheckCircle2,
  Info,
  Package,
  Plus,
} from 'lucide-react'
import {
  Badge,
  Banner,
  Button,
  Card,
  CardHeader,
  Checkbox,
  Dialog,
  DialogContent,
  DialogTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  IconButton,
  Input,
  PageSection,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  StatusBadge,
  Switch,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from '../../components/primitives/index.js'
import { HeaderActions } from '../../components/layout/HeaderActions.js'

function Swatches() {
  const tokens = [
    ['canvas', 'bg-canvas'],
    ['surface', 'bg-surface'],
    ['surface-sunken', 'bg-surface-sunken'],
    ['brand', 'bg-brand-600'],
    ['brand-soft', 'bg-brand-soft'],
    ['success', 'bg-success'],
    ['signal', 'bg-signal'],
    ['danger', 'bg-danger'],
    ['info', 'bg-info'],
    ['ink', 'bg-ink'],
    ['line', 'bg-line'],
  ]
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
      {tokens.map(([name, cls]) => (
        <div key={name} className="overflow-hidden rounded-card border border-line">
          <div className={`h-14 ${cls}`} />
          <p className="px-2 py-1.5 text-xs text-ink-muted">{name}</p>
        </div>
      ))}
    </div>
  )
}

export function Design() {
  const [checked, setChecked] = useState(true)
  const [switched, setSwitched] = useState(true)
  const [select, setSelect] = useState('pending')
  const [dialogOpen, setDialogOpen] = useState(false)

  return (
    <div className="min-h-dvh bg-canvas text-ink">
      <header className="sticky top-0 z-40 flex items-center gap-3 border-b border-line bg-canvas px-4 py-3 sm:px-6">
        <h1 className="text-lg font-semibold">Design system</h1>
        <Link to="/dashboard" className="text-sm font-medium text-brand-600 hover:underline dark:text-brand-300">
          Open dashboard
        </Link>
        <div className="ms-auto">
          <HeaderActions />
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
        <Card>
          <CardHeader title="Tokens" description="Light and dark swap through variables only." />
          <Swatches />
        </Card>

        <Card>
          <CardHeader title="Typography" description="IBM Plex Sans, Arabic and Mono." />
          <div className="space-y-2">
            <p className="text-[32px] font-semibold leading-tight">Page display 32</p>
            <p className="text-2xl font-semibold">Section title 24</p>
            <p className="text-xl font-semibold">Card title 20</p>
            <p className="text-base font-medium">Body emphasized 16</p>
            <p className="text-sm">Body 14 — The merchant confirms cash-on-delivery orders.</p>
            <p className="text-[13px] text-ink-muted">Dense UI 13 — secondary row text</p>
            <p className="text-xs text-ink-faint">Metadata 12 — never below 12px</p>
            <p className="font-mono text-sm tabular">+213 555 01 02 03 · #ORD-0047 · 12 900 DZD</p>
            <p className="text-base" dir="rtl">مرحبا بكم في إيكوم أسيستانت</p>
          </div>
        </Card>

        <Card>
          <CardHeader title="Buttons and badges" />
          <div className="flex flex-wrap items-center gap-2">
            <Button>Primary</Button>
            <Button variant="secondary">Secondary</Button>
            <Button variant="outline">Outline</Button>
            <Button variant="ghost">Ghost</Button>
            <Button variant="soft">Soft</Button>
            <Button variant="danger">Danger</Button>
            <Button variant="link">Link</Button>
            <Button loading>Loading</Button>
            <IconButton aria-label="Notifications">
              <Bell aria-hidden />
            </IconButton>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Badge>Neutral</Badge>
            <Badge variant="primary">Primary</Badge>
            <Badge variant="success">Success</Badge>
            <Badge variant="warning">Warning</Badge>
            <Badge variant="danger">Danger</Badge>
            <Badge variant="info">Info</Badge>
            <StatusBadge status="confirmed" label="Confirmed" />
            <StatusBadge status="pending" label="En attente" />
            <StatusBadge status="cancelled" label="Cancelled" />
          </div>
        </Card>

        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader title="Forms" />
            <div className="space-y-4">
              <Input label="Shop name" placeholder="Ma boutique" hint="Shown in customer replies." />
              <Input label="Email" placeholder="you@shop.dz" error="Enter a valid email address." />
              <Textarea label="Confirmation message" placeholder="Hello {clientName}…" />
              <Select value={select} onValueChange={setSelect}>
                <SelectTrigger aria-label="Status">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="pending">Pending</SelectItem>
                  <SelectItem value="confirmed">Confirmed</SelectItem>
                  <SelectItem value="shipped">Shipped</SelectItem>
                </SelectContent>
              </Select>
              <div className="flex flex-wrap gap-6">
                <Checkbox checked={checked} onCheckedChange={(v) => setChecked(Boolean(v))} label="Select row" />
                <Switch checked={switched} onCheckedChange={setSwitched} label="Agent active" />
              </div>
            </div>
          </Card>

          <Card>
            <CardHeader title="Feedback and states" />
            <div className="space-y-3">
              <Banner tone="info" title="Heads up">Follow-ups are sent 2h, 24h and 48h after the question.</Banner>
              <Banner tone="success" title="Order confirmed" />
              <Banner tone="warning" title="WhatsApp disconnected" />
              <Banner tone="danger" title="Could not save" />
              <div className="flex items-center gap-3">
                <Skeleton className="h-10 w-32" />
                <Skeleton className="h-10 w-10 rounded-full" />
                <Skeleton className="h-10 flex-1" />
              </div>
              <EmptyState
                icon={<Package className="size-5" />}
                title="No products yet"
                description="Connect your Shopify store to import the catalog."
                action={<Button size="sm"><Plus className="size-4" aria-hidden /> Import</Button>}
              />
            </div>
          </Card>
        </div>

        <Card>
          <CardHeader
            title="Table"
            action={<Button size="sm" variant="secondary"><Plus className="size-4" aria-hidden /> Add</Button>}
          />
          <TableContainer>
            <Table>
              <TableCaption className="sr-only">Design system table</TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead>Order</TableHead>
                  <TableHead>Customer</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-end">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {[
                  ['#0047', 'Karim B.', 'confirmed', '12 900 DZD'],
                  ['#0046', 'Amina Z.', 'pending', '8 900 DZD'],
                  ['#0045', 'Yassine H.', 'cancelled', '3 500 DZD'],
                ].map(([id, customer, status, total]) => (
                  <TableRow key={id}>
                    <TableCell className="font-mono tabular">{id}</TableCell>
                    <TableCell>{customer}</TableCell>
                    <TableCell><StatusBadge status={status} /></TableCell>
                    <TableCell className="text-end font-mono tabular">{total}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Card>

        <Card>
          <CardHeader title="Overlays and tabs" />
          <Tabs defaultValue="orders">
            <TabsList>
              <TabsTrigger value="orders">Orders</TabsTrigger>
              <TabsTrigger value="customers">Customers</TabsTrigger>
              <TabsTrigger value="catalog">Catalog</TabsTrigger>
            </TabsList>
            <TabsContent value="orders">Orders tab content.</TabsContent>
            <TabsContent value="customers">Customers tab content.</TabsContent>
            <TabsContent value="catalog">Catalog tab content.</TabsContent>
          </Tabs>
          <div className="mt-4 flex flex-wrap gap-2">
            <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
              <DialogTrigger asChild>
                <Button variant="secondary">Open dialog</Button>
              </DialogTrigger>
              <DialogContent title="Confirm order" description="This marks the order as confirmed.">
                <p className="text-sm text-ink-muted">Dialog content with focus trap and Escape close.</p>
                <div className="mt-4 flex justify-end gap-2">
                  <Button variant="secondary" onClick={() => setDialogOpen(false)}>Cancel</Button>
                  <Button onClick={() => setDialogOpen(false)}>
                    Confirm <ArrowRight className="size-4" aria-hidden />
                  </Button>
                </div>
              </DialogContent>
            </Dialog>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline">Dropdown</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem>Action one</DropdownMenuItem>
                <DropdownMenuItem>Action two</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button variant="soft"><CheckCircle2 className="size-4" aria-hidden /> Ready</Button>
            <Button variant="ghost"><Info className="size-4" aria-hidden /> Info</Button>
          </div>
        </Card>
      </main>
    </div>
  )
}
