import {
  AlertTriangle,
  Bell,
  CreditCard,
  LayoutDashboard,
  MessageSquare,
  Package,
  Settings,
  ShoppingCart,
  Users,
  type LucideIcon,
} from 'lucide-react'

export interface NavItem {
  labelKey: string
  to: string
  icon: LucideIcon
  end?: boolean
}

export interface NavGroup {
  labelKey: string
  items: NavItem[]
}

export const mainNav: NavItem[] = [
  { labelKey: 'sidebar.home', to: '/dashboard', icon: LayoutDashboard, end: true },
  { labelKey: 'sidebar.inbox', to: '/dashboard/inbox', icon: MessageSquare },
  { labelKey: 'sidebar.orders', to: '/dashboard/orders', icon: ShoppingCart },
  { labelKey: 'sidebar.customers', to: '/dashboard/customers', icon: Users },
  { labelKey: 'sidebar.catalog', to: '/dashboard/catalog', icon: Package },
  { labelKey: 'sidebar.escalations', to: '/dashboard/escalations', icon: AlertTriangle },
]

export const secondaryNav: NavItem[] = [
  { labelKey: 'sidebar.notifications', to: '/dashboard/notifications', icon: Bell },
  { labelKey: 'sidebar.billing', to: '/dashboard/billing', icon: CreditCard },
  { labelKey: 'sidebar.settings', to: '/dashboard/settings', icon: Settings },
]

export const routeTitles: Array<{ prefix: string; labelKey: string }> = [
  { prefix: '/dashboard/inbox', labelKey: 'sidebar.inbox' },
  { prefix: '/dashboard/orders', labelKey: 'sidebar.orders' },
  { prefix: '/dashboard/customers', labelKey: 'sidebar.customers' },
  { prefix: '/dashboard/catalog', labelKey: 'sidebar.catalog' },
  { prefix: '/dashboard/escalations', labelKey: 'sidebar.escalations' },
  { prefix: '/dashboard/notifications', labelKey: 'sidebar.notifications' },
  { prefix: '/dashboard/billing', labelKey: 'sidebar.billing' },
  { prefix: '/dashboard/settings', labelKey: 'sidebar.settings' },
  { prefix: '/dashboard/profile', labelKey: 'sidebar.profile' },
  { prefix: '/dashboard', labelKey: 'sidebar.home' },
]
