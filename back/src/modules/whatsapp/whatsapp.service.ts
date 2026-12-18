import { config } from "../../config";

const BASE = config.openwaUrl.replace(/\/+$/, "") + "/api";
const API_KEY = config.openwaApiKey;

interface OpenwaResponse<T = unknown> {
  status: "success" | "error";
  data?: T;
  message?: string;
}

class OpenwaError extends Error {
  constructor(
    message: string,
    public statusCode: number,
  ) {
    super(message);
    this.name = "OpenwaError";
  }
}

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const url = `${BASE}${path}`;
  const headers: Record<string, string> = {
    "X-API-Key": API_KEY,
  };

  if (body) {
    headers["Content-Type"] = "application/json";
  }

  const res = await fetch(url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });

  const json = (await res.json().catch(() => ({}))) as OpenwaResponse<T>;

  if (!res.ok) {
    throw new OpenwaError(
      json.message || `OpenWA request failed: ${res.status}`,
      res.status,
    );
  }

  return (json.data ?? json) as T;
}

function stripSuffix(phone: string): string {
  return phone.replace(/@[a-z.]+$/g, "");
}

function addSuffix(phoneOrJid: string): string {
  if (phoneOrJid.includes("@")) {
    return phoneOrJid; // already a full JID (e.g. <lid>@lid) — do not re-suffix
  }
  const clean = phoneOrJid.replace(/^\+/, "").replace(/@[a-z.]+$/g, "");
  return `${clean}@c.us`;
}

export interface Session {
  id: string;
  name: string;
  status: string;
  phone?: string | null;
  pushName?: string | null;
}

export interface SessionQR {
  qrCode: string;
}

export interface Webhook {
  id: string;
  url: string;
  events: string[];
}

export interface SendResult {
  messageId: string;
}

export const openwaService = {
  createSession: async (name: string): Promise<Session> => {
    return request<Session>("POST", "/sessions", { name });
  },

  startSession: async (sessionId: string): Promise<void> => {
    await request("POST", `/sessions/${sessionId}/start`);
  },

  stopSession: async (sessionId: string): Promise<void> => {
    await request("POST", `/sessions/${sessionId}/stop`);
  },

  logoutSession: async (sessionId: string): Promise<void> => {
    await request("POST", `/sessions/${sessionId}/logout`);
  },

  getQR: async (sessionId: string): Promise<string> => {
    const result = await request<SessionQR>("GET", `/sessions/${sessionId}/qr`);
    return result.qrCode;
  },

  getSession: async (sessionId: string): Promise<Session> => {
    return request<Session>("GET", `/sessions/${sessionId}`);
  },

  sendText: async (
    sessionId: string,
    to: string,
    text: string,
  ): Promise<SendResult> => {
    return request<SendResult>(
      "POST",
      `/sessions/${sessionId}/messages/send-text`,
      {
        chatId: addSuffix(to),
        text,
      },
    );
  },

  sendImage: async (
    sessionId: string,
    to: string,
    media: { base64: string; mimetype: string; filename?: string; caption?: string },
  ): Promise<SendResult> => {
    return request<SendResult>(
      "POST",
      `/sessions/${sessionId}/messages/send-image`,
      {
        chatId: addSuffix(to),
        base64: media.base64,
        mimetype: media.mimetype,
        ...(media.filename ? { filename: media.filename } : {}),
        ...(media.caption ? { caption: media.caption } : {}),
      },
    );
  },

  sendChatState: async (
    sessionId: string,
    to: string,
    state: 'typing' | 'recording' | 'paused',
  ): Promise<void> => {
    await request<void>(
      "POST",
      `/sessions/${sessionId}/chats/typing`,
      {
        chatId: addSuffix(to),
        state,
      },
    );
  },

  sendMessagesSequentially: async (
    sessionId: string,
    to: string,
    messages: string[],
  ): Promise<string[]> => {
    let typingFailed = false;
    const messageIds: string[] = [];

    for (let i = 0; i < messages.length; i++) {
      const text = messages[i];

      // Show typing indicator (skip if previous call failed — server doesn't support it)
      if (!typingFailed) {
        try {
          await openwaService.sendChatState(sessionId, to, 'typing');
        } catch (err) {
          console.warn('[whatsapp] sendChatState failed — proceeding without typing indicator', err);
          typingFailed = true;
        }
      }

      // Length-scaled delay to mimic natural typing: ~30ms per char + 500ms base, capped at 1.8s
      if (!typingFailed) {
        const delay = Math.min(500 + text.length * 30, 1800);
        await new Promise(resolve => setTimeout(resolve, delay));
      }

      const { messageId } = await openwaService.sendText(sessionId, to, text);
      messageIds.push(messageId);

      // Clear typing indicator
      if (!typingFailed) {
        try {
          await openwaService.sendChatState(sessionId, to, 'paused');
        } catch {
          // Non-fatal — ignore
        }
      }

      // Brief pause between messages so they don't dump as a wall
      if (i < messages.length - 1) {
        await new Promise(resolve => setTimeout(resolve, 300));
      }
    }

    return messageIds;
  },

  registerWebhook: async (
    sessionId: string,
    url: string,
    events: string[],
    secret: string,
  ): Promise<Webhook> => {
    return request<Webhook>("POST", `/sessions/${sessionId}/webhooks`, {
      url,
      events,
      secret,
    });
  },

  deleteWebhook: async (
    sessionId: string,
    webhookId: string,
  ): Promise<void> => {
    await request("DELETE", `/sessions/${sessionId}/webhooks/${webhookId}`);
  },

  listWebhooks: async (sessionId: string): Promise<Webhook[]> => {
    const result = await request<Webhook[]>(
      "GET",
      `/sessions/${sessionId}/webhooks`,
    );
    return Array.isArray(result) ? result : [];
  },

  listSessions: async (): Promise<Session[]> => {
    const result = await request<Session[]>("GET", "/sessions");
    return Array.isArray(result) ? result : [];
  },

  deleteSession: async (sessionId: string): Promise<void> => {
    await request("DELETE", `/sessions/${sessionId}`);
  },

  checkPhone: async (sessionId: string, phone: string): Promise<boolean> => {
    try {
      const result = await request<{ exists: boolean }>(
        "GET",
        `/sessions/${sessionId}/contacts/check/${stripSuffix(phone)}`,
      );
      return result.exists;
    } catch {
      return false;
    }
  },

  getPairingCode: async (sessionId: string, phoneNumber: string): Promise<string> => {
    const result = await request<{ code: string }>(
      "POST",
      `/sessions/${sessionId}/pairing-code`,
      { phoneNumber: stripSuffix(phoneNumber) },
    );
    return result.code;
  },

  resolveContactPhone: async (
    sessionId: string,
    contactId: string,
  ): Promise<string | null> => {
    try {
      const result = await request<{ phone: string | null }>(
        "GET",
        `/sessions/${sessionId}/contacts/${stripSuffix(contactId)}/phone`,
      );
      return result.phone || null;
    } catch {
      return null;
    }
  },

  stripSuffix,
  addSuffix,
};

export { OpenwaError };
