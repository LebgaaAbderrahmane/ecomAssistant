import { isWhatsAppConnected, normalizeWhatsAppStatus } from "../whatsapp/whatsapp.helpers";

export type OnboardingNextStep = "store" | "whatsapp" | "agent" | "activate";

export interface OnboardingStatus {
  steps: {
    store: { done: boolean };
    whatsapp: { done: boolean; status: string; hasSession: boolean };
    agent: { done: boolean; isActive: boolean };
    catalog: { done: boolean; productsCount: number };
  };
  nextStep: OnboardingNextStep;
  complete: boolean;
}

export interface OnboardingStateInput {
  storeConnected: boolean;
  whatsappHasSession: boolean;
  whatsappStatus: string | null;
  agentConfigured: boolean;
  agentActive: boolean;
  productsCount: number;
}

export function buildOnboardingStatus(input: OnboardingStateInput): OnboardingStatus {
  const whatsappConnected = input.whatsappHasSession && isWhatsAppConnected(input.whatsappStatus);
  const whatsappStatus = input.whatsappHasSession
    ? normalizeWhatsAppStatus(input.whatsappStatus)
    : "disconnected";
  const whatsappPending = input.whatsappHasSession && !whatsappConnected && whatsappStatus !== "disconnected";

  const nextStep: OnboardingNextStep = whatsappPending
    ? "whatsapp"
    : !input.storeConnected
      ? "store"
      : !whatsappConnected
        ? "whatsapp"
        : !input.agentConfigured
          ? "agent"
          : "activate";

  return {
    steps: {
      store: { done: input.storeConnected },
      whatsapp: {
        done: whatsappConnected,
        status: whatsappStatus,
        hasSession: input.whatsappHasSession,
      },
      agent: { done: input.agentConfigured, isActive: input.agentActive },
      catalog: { done: input.productsCount > 0, productsCount: input.productsCount },
    },
    nextStep,
    complete:
      input.storeConnected &&
      whatsappConnected &&
      input.agentConfigured &&
      input.agentActive,
  };
}
