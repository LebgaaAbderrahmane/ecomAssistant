import prisma from "../../config/db.config";
import { buildOnboardingStatus, type OnboardingStatus } from "./onboarding.helpers";

export async function getOnboardingStatus(merchantId: string): Promise<OnboardingStatus> {
  const [connection, waSession, agentConfig, productsCount] = await Promise.all([
    prisma.storeConnection.findFirst({
      where: { merchantId, isActive: true },
      select: { id: true },
    }),
    prisma.whatsAppSession.findUnique({
      where: { merchantId },
      select: { status: true },
    }),
    prisma.agentConfig.findUnique({
      where: { merchantId },
      select: { isActive: true },
    }),
    prisma.product.count({ where: { merchantId, available: true } }),
  ]);

  return buildOnboardingStatus({
    storeConnected: Boolean(connection),
    whatsappHasSession: Boolean(waSession),
    whatsappStatus: waSession?.status ?? null,
    agentConfigured: Boolean(agentConfig),
    agentActive: Boolean(agentConfig?.isActive),
    productsCount,
  });
}
