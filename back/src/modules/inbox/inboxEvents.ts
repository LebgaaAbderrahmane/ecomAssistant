import { EventEmitter } from 'events'

const emitter = new EventEmitter()
emitter.setMaxListeners(100)

export interface InboxMessageEvent {
  merchantId: string
  conversationId: string
  messageId?: string
}

export interface InboxConversationEvent {
  merchantId: string
  conversationId: string
}

export const inboxEvents = {
  emitMessage: (data: InboxMessageEvent) => {
    emitter.emit('message', data)
  },
  onMessage: (listener: (data: InboxMessageEvent) => void) => {
    emitter.on('message', listener)
  },
  offMessage: (listener: (data: InboxMessageEvent) => void) => {
    emitter.off('message', listener)
  },
  emitConversation: (data: InboxConversationEvent) => {
    emitter.emit('conversation', data)
  },
  onConversation: (listener: (data: InboxConversationEvent) => void) => {
    emitter.on('conversation', listener)
  },
  offConversation: (listener: (data: InboxConversationEvent) => void) => {
    emitter.off('conversation', listener)
  },
}
