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
  QuickReply,
} from '../src/api/types.js'

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
  upload: vi.fn(),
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
        items: [
          {
            id: 'item-1',
            orderId: 'o1',
            productId: 'prod-1',
            productName: 'Montre Connectée',
            variantId: null,
            optionLabel: '',
            quantity: 1,
            unitPrice: 12500,
            position: 0,
          },
        ],
        totalAmount: 12900,
        currency: 'DZD',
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
  quickReplies: QuickReply[]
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
    quickReplies: [
      {
        id: 'q1',
        text: 'Merci pour votre message!',
        createdAt: '2026-12-18T09:00:00.000Z',
        updatedAt: '2026-12-18T09:00:00.000Z',
      },
    ],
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
    if (path === '/conversations/quick-replies') {
      return state.quickReplies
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
    if (path === '/conversations/quick-replies') {
      const reply: QuickReply = {
        id: `q-${state.quickReplies.length + 1}`,
        text: (body as { text: string }).text,
        createdAt: '2026-12-18T09:01:00.000Z',
        updatedAt: '2026-12-18T09:01:00.000Z',
      }
      state.quickReplies.push(reply)
      return reply
    }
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

  apiMock.patch.mockImplementation(async (path: string, body?: unknown) => {
    const match = path.match(/^\/conversations\/quick-replies\/([^/]+)$/)
    if (!match) throw new Error(`Unexpected PATCH ${path}`)
    const reply = state.quickReplies.find((item) => item.id === match[1])
    if (!reply) throw new Error('Quick reply not found')
    reply.text = (body as { text: string }).text
    reply.updatedAt = '2026-12-18T09:02:00.000Z'
    return reply
  })

  apiMock.delete.mockImplementation(async (path: string) => {
    const match = path.match(/^\/conversations\/quick-replies\/([^/]+)$/)
    if (!match) throw new Error(`Unexpected DELETE ${path}`)
    state.quickReplies = state.quickReplies.filter((item) => item.id !== match[1])
    return { id: match[1] }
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
  apiMock.patch.mockReset()
  apiMock.delete.mockReset()
  apiMock.upload.mockReset()
  toastMock.success.mockReset()
  toastMock.error.mockReset()
  Element.prototype.scrollIntoView = vi.fn()
  Object.defineProperty(URL, 'createObjectURL', { value: vi.fn(() => 'blob:preview'), configurable: true })
  Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), configurable: true })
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

  it('shows every order line in currentOrder and compact summaries in recentOrders', async () => {
    const state = makeState(true)
    state.details['conv-a'].context.currentOrder = {
      id: 'o-multi',
      platformOrderId: 'MULTI-200',
      items: [
        {
          id: 'l-1',
          orderId: 'o-multi',
          productId: 'p-1',
          productName: 'Trail Shoes',
          variantId: 'v-1',
          optionLabel: '42 / Black',
          quantity: 2,
          unitPrice: 45,
          position: 0,
        },
        {
          id: 'l-2',
          orderId: 'o-multi',
          productId: 'p-2',
          productName: 'Cotton Cap',
          variantId: null,
          optionLabel: '',
          quantity: 1,
          unitPrice: 20,
          position: 1,
        },
      ],
      totalAmount: 120,
      currency: 'EUR',
      deliveryCost: 10,
      status: 'PENDING',
      wilaya: 'Alger',
      commune: 'Hydra',
      address: '5 rue Didouche',
      trackingNumber: null,
      createdAt: '2026-12-18T08:00:00.000Z',
    }
    state.details['conv-a'].context.recentOrders = [
      state.details['conv-a'].context.currentOrder,
    ]
    wireApi(state)
    renderInbox('/dashboard/inbox?conversation=conv-a')

    expect((await screen.findAllByText('Trail Shoes')).length).toBeGreaterThan(0)
    const shoesItem = screen.getByText('42 / Black').closest('li')!
    expect(within(shoesItem).getByText('Trail Shoes')).toBeInTheDocument()
    expect(within(shoesItem).getByText('×2')).toBeInTheDocument()
    expect(within(shoesItem).getByText('€45.00')).toBeInTheDocument()
    expect(shoesItem.children[0].querySelectorAll('p')).toHaveLength(2)

    const capItem = screen.getByText('Cotton Cap').closest('li')!
    expect(within(capItem).getByText('×1')).toBeInTheDocument()
    expect(within(capItem).getByText('€20.00')).toBeInTheDocument()
    // Cotton Cap has no option, so only its name paragraph is rendered
    expect(capItem.children[0].querySelectorAll('p')).toHaveLength(1)

    expect(screen.getByText('€10.00')).toBeInTheDocument()
    expect(screen.getAllByText('€120.00').length).toBeGreaterThan(0)

    // Recent orders shows compact summary with +1 for extra lines
    const recentSummary = screen.getByTitle('Trail Shoes (42 / Black) ×2, Cotton Cap ×1')
    expect(recentSummary).toHaveTextContent('Trail Shoes')
    expect(recentSummary).toHaveTextContent('+1')
  })
})

describe('Inbox attachments and quick replies', () => {
  it('uploads an image with an optional caption', async () => {
    const state = makeState(true)
    wireApi(state)
    apiMock.upload.mockResolvedValue({
      message: makeMessage({
        id: 'm-img',
        conversationId: 'conv-b',
        content: 'Voici la photo',
        text: 'Voici la photo',
        contentType: 'image',
        messageType: 'image',
        mediaUrl: '/uploads/media/out.png',
        mimeType: 'image/png',
        sender: 'MERCHANT',
        role: 'agent',
        direction: 'OUT',
        deliveryStatus: 'sent',
      }),
    })
    const { container } = renderInbox('/dashboard/inbox?conversation=conv-b')
    await screen.findByText('Votre commande arrive')

    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'photo.png', {
      type: 'image/png',
    })
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [file] } })
    expect(await screen.findByText('photo.png')).toBeInTheDocument()
    expect(screen.getByAltText('Image preview')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Write a message...'), {
      target: { value: 'Voici la photo' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() =>
      expect(apiMock.upload).toHaveBeenCalledWith(
        '/conversations/conv-b/messages/image',
        file,
        { 'X-Caption': encodeURIComponent('Voici la photo') },
      ),
    )
  })

  it('lists, adds, edits and deletes persisted quick replies', async () => {
    const state = makeState(true)
    wireApi(state)
    renderInbox('/dashboard/inbox?conversation=conv-b')

    expect(await screen.findByRole('button', { name: 'Merci pour votre message!' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Manage' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Quick replies')).toBeInTheDocument()

    fireEvent.change(within(dialog).getByLabelText('New quick reply'), {
      target: { value: 'Nouvelle réponse' },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add' }))
    await waitFor(() =>
      expect(apiMock.post).toHaveBeenCalledWith('/conversations/quick-replies', {
        text: 'Nouvelle réponse',
      }),
    )

    const editInput = within(dialog).getAllByLabelText('Quick reply text')[0]
    fireEvent.change(editInput, { target: { value: 'Réponse modifiée' } })
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Save' })[0])
    await waitFor(() =>
      expect(apiMock.patch).toHaveBeenCalledWith('/conversations/quick-replies/q1', {
        text: 'Réponse modifiée',
      }),
    )

    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Delete' })[0])
    await waitFor(() =>
      expect(apiMock.delete).toHaveBeenCalledWith('/conversations/quick-replies/q1'),
    )
  })
})
