import { z } from 'zod'
import { WILAYAS } from '../utils/index.js'

export const storePlatformSchema = z.enum(['shopify', 'woocommerce'])
export const languageSchema = z.enum(['derdja', 'french', 'arabic'])
export const agentToneSchema = z.enum(['formal', 'friendly'])
export const orderStatusSchema = z.enum(['pending', 'confirmed', 'shipped', 'delivered', 'cancelled', 'failed'])
export const deliveryProviderSchema = z.enum(['yalidine', 'procolis', 'maystro', 'noest'])

// Wait times in hours, one per Follow-up.
export const followUpSettingsSchema = z.object({
  followUpsEnabled: z.boolean(),
  followUpDelays: z.array(z.number().int().min(1).max(168)).min(1).max(5),
})

export const agentConfigSchema = followUpSettingsSchema.extend({
  defaultLanguage: z.union([languageSchema, z.literal('auto')]),
  tone: agentToneSchema,
  deliveryProvider: deliveryProviderSchema.nullable(),
})

export const signupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  name: z.string().min(2),
})

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string(),
})

export const wilayaCostMatrixSchema = z.array(
  z.object({
    wilaya: z.string(),
    wilayaCode: z.number().int().min(1).max(WILAYAS.length),
    cost: z.number().nonnegative(),
  })
)
