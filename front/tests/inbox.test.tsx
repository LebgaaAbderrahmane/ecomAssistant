import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../src/i18n/index.js'
import { Inbox } from '../src/pages/dashboard/inbox/Inbox.js'
import type {
  ConversationDetail,
  ConversationSummary,
  InboxMessage,
} from '../src/api/types.js'

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}))

const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}))

vi.mock('../src/lib/api.js', () => ({ api: apiMock }))
vi.mock('sonner', () => ({ toast: toastMock }))

function makeMessage(overrides: Partial<InboxMessage> = {}): InboxMessage {
  return {
    id: 'm1',
    conversationId: 'conv-a',
    content: 'Bonjour',
    text: 'Bonjour',
    contentType: 'text',
    messageType: 'text',
    mediaUrl: null,
    mimeType: null,
    direction: 'IN',
    sender: 'CUSTOMER',
    role: 'user',
    deliveryStatus: null,
    deliveryError: null,
    whatsappMessageId: null,
    createdAt: '2026-12-18T10:00:00.000Z',
    ...overrides,
  }
}

function makeSummary(overrides: Partial<ConversationSummary> = {}): ConversationSummary {
  return {
    id: 'conv-a',
    status: 'ACTIVE',
    owner: 'AI',
    takenOverByHuman: false,
    escalatedAt: null,
    escalationReason: null,
    lastMessageAt: '2026-12-18T10:00:00.000Z',
    lastReadMessageAt: null,
    currentOrderId: 'o1',
    createdAt: '2026-12-18T09:00:00.000Z',
    customer: {
      id: 'c1',
      name: 'Amina Benali',
      phone: '+213555000001',
      blocked: false,
      wilaya: 'Alger',
      commune: 'Bab Ezzouar',
      language: 'fr',
      createdAt: '2026-12-01T09:00:00.000Z',
    },
    lastMessage: makeMessage(),
    unreadCount: 1,
    ...overrides,
  }
}

function makeDetail(conversation: ConversationSummary, messages: InboxMessage[]): ConversationDetail {
  return {
    conversation,
    customer: conversation.customer,
    context: {
      currentOrder: {
        id: 'o1',
        platformOrderId: 'DEMO-1001',
        productName: 'Montre Connectée',
        quantity: 1,
        totalAmount: 12900,
        deliveryCost: 400,
        status: 'PENDING',
        wilaya: 'Alger',
        commune: 'Bab Ezzouar',
        address: '12 rue des Tests',
        trackingNumber: null,
        createdAt: '2026-12-18T08:00:00.000Z',
      },
      recentOrders: [],
      productsDiscussed: ['Montre Connectée'],
      escalationReason: null,
      escalatedAt: null,
      currentProduct: null,
    },
    messages,
  }
}

type State = {
  connected: boolean
  conversations: ConversationSummary[]
  details: Record<string, ConversationDetail>
}

function makeState(connected = true): State {
  const convA = makeSummary()
  const convB = makeSummary({
    id: 'conv-b',
    owner: 'HUMAN',
    takenOverByHuman: true,
    unreadCount: 0,
    customer: {
      ...makeSummary().customer,
      id: 'c2',
      name: 'Karim Bensalah',
      phone: '+213555000002',
    },
    lastMessage: makeMessage({
      id: 'm-b1',
      conversationId: 'conv-b',
      content: 'Dernier message',
    }),
  })
  const messagesA: InboxMessage[] = [
    makeMessage(),
    makeMessage({
      id: 'm2',
      content: 'Bonjour, comment puis-je aider ?',
      text: 'Bonjour, comment puis-je aider ?',
      sender: 'AI',
      role: 'assistant',
      direction: 'OUT',
      deliveryStatus: 'sent',
      createdAt: '2026-12-18T10:01:00.000Z',
    }),
    makeMessage({
      id: 'm3',
      content: 'Photo du colis',
      text: 'Photo du colis',
      contentType: 'image',
      messageType: 'image',
      mediaUrl: '/uploads/media/photo.png',
      mimeType: 'image/png',
      createdAt: '2026-12-18T10:02:00.000Z',
    }),
  ]
  const messagesB: InboxMessage[] = [
    makeMessage({
      id: 'm-b1',
      conversationId: 'conv-b',
      content: 'Dernier message',
      createdAt: '2026-12-18T10:00:00.000Z',
    }),
    makeMessage({
      id: 'm-failed',
      conversationId: 'conv-b',
      content: 'Votre commande arrive',
      text: 'Votre commande arrive',
      sender: 'MERCHANT',
      role: 'agent',
      direction: 'OUT',
      deliveryStatus: 'failed',
      deliveryError: 'Network error',
      createdAt: '2026-12-18T10:03:00.000Z',
    }),
  ]
  return {
    connected,
    conversations: [convA, convB],
    details: {
      'conv-a': makeDetail(convA, messagesA),
      'conv-b': makeDetail(convB, messagesB),
    },
  }
}

function wireApi(state: State) {
  apiMock.get.mockImplementation(async (path: string) => {
    if (path === '/whatsapp/session/status') {
      return {
        status: state.connected ? 'connected' : 'disconnected',
        phoneNumber: '+213555000000',
        hasSession: true,
      }
    }
    if (path.startsWith('/conversations?')) {
      return {
        data: state.conversations,
        pagination: { total: state.conversations.length, hasNextPage: false, nextCursor: null },
      }
    }
    const match = path.match(/^\/conversations\/([^/]+)\/messages$/)
    if (match) {
      const detail = state.details[match[1]]
      if (!detail) throw new Error('Conversation not found')
      return detail
    }
    throw new Error(`Unexpected GET ${path}`)
  })

  apiMock.post.mockImplementation(async (path: string, body?: unknown) => {
    const readMatch = path.match(/^\/conversations\/([^/]+)\/(read|unread|takeover|handback)$/)
    if (readMatch) {
      const [, id, action] = readMatch
      const conversation = state.conversations.find((item) => item.id === id)
      if (!conversation) throw new Error('Conversation not found')
      if (action === 'read') conversation.unreadCount = 0
      if (action === 'unread') conversation.unreadCount = 1
      if (action === 'takeover') {
        conversation.takenOverByHuman = true
        conversation.owner = 'HUMAN'
      }
      if (action === 'handback') {
        conversation.takenOverByHuman = false
        conversation.owner = 'AI'
      }
      state.details[id].conversation = { ...conversation }
      return { conversation }
    }
    const sendMatch = path.match(/^\/conversations\/([^/]+)\/messages$/)
    if (sendMatch) {
      const id = sendMatch[1]
      const text = (body as { text: string }).text
      const message = makeMessage({
        id: 'm-sent',
        conversationId: id,
        content: text,
        text,
        sender: 'MERCHANT',
        role: 'agent',
        direction: 'OUT',
        deliveryStatus: 'sent',
      })
      state.details[id].messages.push(message)
      const conversation = state.conversations.find((item) => item.id === id)
      if (conversation) conversation.lastMessage = message
      return { message }
    }
    const retryMatch = path.match(/^\/conversations\/([^/]+)\/messages\/([^/]+)\/retry$/)
    if (retryMatch) {
      const [, id, messageId] = retryMatch
      const message = state.details[id].messages.find((item) => item.id === messageId)
      if (message) {
        message.deliveryStatus = 'sent'
        message.deliveryError = null
      }
      return { message }
    }
    throw new Error(`Unexpected POST ${path}`)
  })
}

function renderInbox(initialEntry = '/dashboard/inbox') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Inbox />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(async () => {
  await i18n.changeLanguage('en')
  apiMock.get.mockReset()
  apiMock.post.mockReset()
  toastMock.success.mockReset()
  toastMock.error.mockReset()
  Element.prototype.scrollIntoView = vi.fn()
})

describe('Inbox', () => {
  it('lists conversations, opens a thread, renders media/context and takes over', async () => {
    const state = makeState(true)
    wireApi(state)
    renderInbox()

    expect(await screen.findByText('Amina Benali')).toBeInTheDocument()
    expect(screen.getByText('Karim Bensalah')).toBeInTheDocument()
    expect(screen.getByText('Total: 2')).toBeInTheDocument()

    fireEvent.click(screen.getAllByText('Amina Benali')[0])

    expect(await screen.findByText('Bonjour, comment puis-je aider ?')).toBeInTheDocument()
    await waitFor(() =>
      expect(apiMock.post).toHaveBeenCalledWith('/conversations/conv-a/read', {}),
    )
    expect(screen.getByAltText('Photo du colis')).toBeInTheDocument()
    expect(screen.getAllByText('Montre Connectée').length).toBeGreaterThan(0)
    expect(screen.getByRole('link', { name: 'View order' })).toHaveAttribute(
      'href',
      '/dashboard/orders?order=o1',
    )
    const composer = screen.getByLabelText('Write a message...') as HTMLTextAreaElement
    expect(composer).toBeDisabled()
    expect(screen.getByText('Take over the conversation to reply.')).toBeInTheDocument()
    expect(screen.getByText('Sent')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Take over' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Take over this conversation?')).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Take over' }))
    await waitFor(() =>
      expect(apiMock.post).toHaveBeenCalledWith('/conversations/conv-a/takeover', {}),
    )
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Hand back to AI' })).toBeInTheDocument(),
    )
    await waitFor(() => expect(screen.getByLabelText('Write a message...')).toBeEnabled())
  })

  it('sends a reply and retries a failed merchant message', async () => {
    const state = makeState(true)
    wireApi(state)
    renderInbox('/dashboard/inbox?conversation=conv-b')

    expect(await screen.findByText('Votre commande arrive')).toBeInTheDocument()
    expect(screen.getByText('Failed')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() =>
      expect(apiMock.post).toHaveBeenCalledWith('/conversations/conv-b/messages/m-failed/retry', {}),
    )
    await waitFor(() => expect(screen.queryByText('Failed')).not.toBeInTheDocument())

    const composer = screen.getByLabelText('Write a message...')
    fireEvent.change(composer, { target: { value: 'Nouveau message' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() =>
      expect(apiMock.post).toHaveBeenCalledWith('/conversations/conv-b/messages', {
        text: 'Nouveau message',
      }),
    )
    expect(await screen.findByText('Nouveau message')).toBeInTheDocument()
    await waitFor(() => expect(composer).toHaveValue(''))
  })

  it('explains when the composer is disabled because WhatsApp is disconnected', async () => {
    const state = makeState(false)
    wireApi(state)
    renderInbox('/dashboard/inbox?conversation=conv-b')

    expect(
      await screen.findByText(
        'WhatsApp is disconnected. Reconnect it in settings to reply.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('Write a message...')).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Hand back to AI' })).toBeInTheDocument()
  })
})
