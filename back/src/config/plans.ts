export interface PlanLimits {
  ordersPerMonth: number | null
  conversationsPerMonth: number | null
}

export interface PlanDefinition {
  name: string
  amount: number
  currency: string
  recommended: boolean
  limits: PlanLimits
  features: readonly string[]
}

export const PLANS = {
  base: {
    name: "Base",
    amount: 10000,
    currency: "dzd",
    recommended: false,
    limits: { ordersPerMonth: 300, conversationsPerMonth: 1000 },
    features: ["aiAgent", "followUps", "deliveryPricing", "emailSupport"],
  },
  max: {
    name: "Max",
    amount: 30000,
    currency: "dzd",
    recommended: true,
    limits: { ordersPerMonth: 1500, conversationsPerMonth: 5000 },
    features: ["aiAgent", "followUps", "deliveryPricing", "inbox", "deliveryCarriers", "prioritySupport"],
  },
  entreprise: {
    name: "Entreprise",
    amount: 100000,
    currency: "dzd",
    recommended: false,
    limits: { ordersPerMonth: null, conversationsPerMonth: null },
    features: ["aiAgent", "followUps", "deliveryPricing", "inbox", "deliveryCarriers", "dedicatedSupport", "customOnboarding"],
  },
} as const satisfies Record<string, PlanDefinition>;

export type PlanKey = keyof typeof PLANS;

export const PLAN_KEYS = Object.keys(PLANS) as PlanKey[];
