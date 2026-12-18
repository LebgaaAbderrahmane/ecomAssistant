export const isWhatsAppConnected = (status?: string | null): boolean =>
  status === "connected" || status === "ready";

export const normalizeWhatsAppStatus = (status?: string | null): string => {
  if (!status) return "disconnected";
  return status === "ready" ? "connected" : status;
};

export const extractQrBase64 = (raw: string): string =>
  raw.replace(/^data:image\/png;base64,/, "");
