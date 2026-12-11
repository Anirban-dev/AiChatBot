import fs from 'fs'
import path from 'path'
import yaml from 'js-yaml'
import { z } from 'zod'
import { TierConfig, ITierConfig } from '../models/tier'
import { AiProvider, AI_TIERS, AiTier } from '../models/aiProvider'
import { encryptSecret, decryptSecret } from '../utils/crypto'
import { redis } from '../utils/redis'
import { bustModelCache } from '../routes/admin/litellm'

const PERIOD_ENUM = z.enum(['hourly', 'daily', 'weekly', 'monthly'])
const AI_TIER_KEYS = AI_TIERS.map((t) => t.key) as [AiTier, ...AiTier[]]
const EMBED_TIER = 'free-embed'

export const TIERS_FILE = 'tiers.yml'
export const AI_PROVIDERS_FILE = 'ai-providers.yml'

const modelLimitSchema = z.object({
  rpm: z.number().int().min(1),
  tpm: z.number().int().min(1),
  period: PERIOD_ENUM.default('hourly'),
})

const uploadLimitSchema = z.object({
  max: z.number().int().min(1),
  windowSec: z.number().int().min(1),
  label: z.string().min(1),
  period: PERIOD_ENUM.default('hourly'),
})

const tierSchema = z.object({
  name: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9_-]+$/, 'Tier name must contain only lowercase letters, numbers, hyphens, or underscores'),
  models: z.object({
    small: modelLimitSchema,
    large: modelLimitSchema,
    thinking: modelLimitSchema,
    critiq: modelLimitSchema,
  }),
  uploads: z.object({
    image: uploadLimitSchema,
    video: uploadLimitSchema,
    other: uploadLimitSchema,
  }),
})

const aiProviderSchema = z.object({
  tier: z.enum(AI_TIER_KEYS),
  provider: z.string().trim().toLowerCase().min(1).default('openai'),
  model: z.string().trim().min(1),
  api_base: z
    .string()
    .trim()
    .optional()
    .default('')
    .refine((val) => !val || /^https?:\/\//i.test(val), {
      message: 'api_base must start with http:// or https://',
    }),
  api_key: z.string().optional(),
  enabled: z.boolean().optional().default(true),
  priority: z.number().int().min(0).optional().default(0),
})

export const tiersFileSchema = z.object({
  tiers: z.array(tierSchema).optional().default([]),
})

export const aiProvidersFileSchema = z.object({
  ai_providers: z.array(aiProviderSchema).optional().default([]),
})

type TierInput = z.infer<typeof tierSchema>
type AiProviderInput = z.infer<typeof aiProviderSchema>

export interface AdminSyncSummary {
  configDir: string | null
  filesLoaded: string[]
  applied: boolean
  dryRun: boolean
  tiers: { created: number; updated: number }
  aiProviders: { created: number; updated: number; skipped: number }
  warnings: string[]
  errors: string[]
}

/**
 * Resolve `${VAR_NAME}` placeholders in string values using `process.env`.
 */
export function interpolateEnvVars(value: unknown, warnings: string[]): unknown {
  if (typeof value === 'string') {
    return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_match, varName: string) => {
      const envVal = process.env[varName]
      if (envVal === undefined) {
        warnings.push(`Environment variable "${varName}" is not set; substituting empty string.`)
        return ''
      }
      return envVal
    })
  }
  if (Array.isArray(value)) {
    return value.map((item) => interpolateEnvVars(item, warnings))
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      out[k] = interpolateEnvVars(v, warnings)
    }
    return out
  }
  return value
}

/**
 * Resolve the admin YAML config directory (reading existing dir, or default path for writes).
 */
export function resolveAdminConfigDir(explicitDir?: string): string | null {
  const candidates = [
    explicitDir,
    process.env.ADMIN_CONFIG_DIR,
    path.resolve(process.cwd(), 'config/admin'),
    path.resolve(__dirname, '../../config/admin'),
    path.resolve(__dirname, '../../../config/admin'),
  ].filter((p): p is string => Boolean(p && p.trim()))

  for (const candidate of candidates) {
    const resolved = path.resolve(candidate)
    if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
      return resolved
    }
  }
  return null
}

/**
 * Resolve target directory for writing YAML exports (creates it if needed).
 */
function resolveWritableConfigDir(explicitDir?: string): string {
  const existing = resolveAdminConfigDir(explicitDir)
  if (existing) return existing

  const fallback = explicitDir
    ? path.resolve(explicitDir)
    : process.env.ADMIN_CONFIG_DIR
      ? path.resolve(process.env.ADMIN_CONFIG_DIR)
      : path.resolve(process.cwd(), 'config/admin')

  fs.mkdirSync(fallback, { recursive: true })
  return fallback
}

function readYamlFile<T>(
  filePath: string,
  schema: z.ZodType<T>,
  summary: AdminSyncSummary
): T | null {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    return null
  }

  let parsedRaw: unknown
  try {
    const rawText = fs.readFileSync(filePath, 'utf8')
    parsedRaw = yaml.load(rawText) ?? {}
  } catch (err: any) {
    summary.errors.push(`Failed to read/parse YAML at ${filePath}: ${err?.message || err}`)
    return null
  }

  const interpolated = interpolateEnvVars(parsedRaw, summary.warnings)
  const validation = schema.safeParse(interpolated)
  if (!validation.success) {
    for (const issue of validation.error.issues) {
      summary.errors.push(
        `Validation error in ${path.basename(filePath)} at ${issue.path.join('.') || 'root'}: ${issue.message}`
      )
    }
    return null
  }

  summary.filesLoaded.push(filePath)
  return validation.data
}

function writeYamlFile(filePath: string, headerComment: string, data: unknown): void {
  const dumped = yaml.dump(data, {
    indent: 2,
    lineWidth: 120,
    noRefs: true,
    sortKeys: false,
  })
  fs.writeFileSync(filePath, `${headerComment}\n${dumped}`, 'utf8')
}

async function triggerAiReload(): Promise<{ applied: boolean; error?: string }> {
  const aiApi = process.env.AI_API || 'http://localhost:8000/agent'
  try {
    const res = await fetch(`${aiApi}/reload-models`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: AbortSignal.timeout(5000),
    })
    bustModelCache()
    const json = (await res.json().catch(() => ({}))) as { applied?: boolean }
    return { applied: json.applied === true }
  } catch (err: any) {
    bustModelCache()
    return { applied: false, error: err?.message || 'AI engine unreachable' }
  }
}

async function syncTiers(
  tiers: TierInput[],
  summary: AdminSyncSummary,
  dryRun: boolean
): Promise<void> {
  if (tiers.length === 0) return

  let changed = false
  for (const tierInput of tiers) {
    const existing = await TierConfig.findOne({ name: tierInput.name })
    if (existing) {
      if (!dryRun) {
        existing.models = tierInput.models as ITierConfig['models']
        existing.uploads = tierInput.uploads as ITierConfig['uploads']
        await existing.save()
      }
      summary.tiers.updated += 1
      changed = true
    } else {
      if (!dryRun) {
        await TierConfig.create(tierInput)
      }
      summary.tiers.created += 1
      changed = true
    }
  }

  if (changed && !dryRun) {
    try {
      const keys = await redis.keys('tier_config:*')
      if (keys.length > 0) await redis.del(...keys)
    } catch (err: any) {
      summary.warnings.push(`Failed to clear tier_config Redis cache: ${err?.message || err}`)
    }
  }
}

async function syncAiProviders(
  providers: AiProviderInput[],
  summary: AdminSyncSummary,
  dryRun: boolean
): Promise<void> {
  if (providers.length === 0) return

  let changed = false
  for (const item of providers) {
    const normalizedBase = item.api_base?.trim() || ''
    const existing = await AiProvider.findOne({
      tier: item.tier,
      provider: item.provider,
      model: item.model,
      api_base: normalizedBase,
    })

    if (item.tier === EMBED_TIER && item.enabled !== false) {
      const conflictQuery: Record<string, unknown> = { tier: EMBED_TIER, enabled: true }
      if (existing) conflictQuery._id = { $ne: existing._id }
      const conflict = await AiProvider.findOne(conflictQuery)
      if (conflict) {
        summary.aiProviders.skipped += 1
        summary.errors.push(
          `Cannot enable embedding provider "${item.model}" (${item.provider}): "${conflict.model}" (${conflict.provider}) is already enabled.`
        )
        continue
      }
    }

    if (existing) {
      if (!dryRun) {
        existing.enabled = item.enabled
        existing.priority = item.priority
        if (item.api_key !== undefined) {
          const trimmedKey = item.api_key.trim()
          existing.api_key = trimmedKey ? encryptSecret(trimmedKey) : ''
        }
        await existing.save()
      }
      summary.aiProviders.updated += 1
      changed = true
    } else {
      if (!dryRun) {
        const trimmedKey = item.api_key?.trim() || ''
        await AiProvider.create({
          tier: item.tier,
          provider: item.provider,
          model: item.model,
          api_base: normalizedBase,
          api_key: trimmedKey ? encryptSecret(trimmedKey) : '',
          enabled: item.enabled,
          priority: item.priority,
        })
      }
      summary.aiProviders.created += 1
      changed = true
    }
  }

  if (changed && !dryRun) {
    const reload = await triggerAiReload()
    if (!reload.applied) {
      summary.warnings.push(
        `AI providers synced to DB, but AiCalls reload did not complete (${reload.error || 'not applied'}). It will load them on next startup or manual reload.`
      )
    }
  }
}

/**
 * Load, validate, and apply `config/admin/{tiers,ai-providers}.yml` to MongoDB.
 */
export async function syncAdminConfig(options: {
  configDir?: string
  dryRun?: boolean
} = {}): Promise<AdminSyncSummary> {
  const dryRun = Boolean(options.dryRun)
  const configDir = resolveAdminConfigDir(options.configDir)

  const summary: AdminSyncSummary = {
    configDir,
    filesLoaded: [],
    applied: false,
    dryRun,
    tiers: { created: 0, updated: 0 },
    aiProviders: { created: 0, updated: 0, skipped: 0 },
    warnings: [],
    errors: [],
  }

  if (!configDir) {
    return summary
  }

  const tiersData = readYamlFile(path.join(configDir, TIERS_FILE), tiersFileSchema, summary)
  const providersData = readYamlFile(
    path.join(configDir, AI_PROVIDERS_FILE),
    aiProvidersFileSchema,
    summary
  )

  if (summary.errors.length > 0) {
    return summary
  }

  if (tiersData) await syncTiers(tiersData.tiers, summary, dryRun)
  if (providersData) await syncAiProviders(providersData.ai_providers, summary, dryRun)

  summary.applied = !dryRun && summary.errors.length === 0
  return summary
}

/**
 * Export all TierConfig documents from MongoDB to `config/admin/tiers.yml`.
 */
export async function exportTiersToYaml(configDir?: string): Promise<void> {
  try {
    const dir = resolveWritableConfigDir(configDir)
    const docs = await TierConfig.find({}).sort({ createdAt: 1 }).lean()
    const tiers = docs.map((t) => ({
      name: t.name,
      models: {
        small: { rpm: t.models.small.rpm, tpm: t.models.small.tpm, period: t.models.small.period || 'hourly' },
        large: { rpm: t.models.large.rpm, tpm: t.models.large.tpm, period: t.models.large.period || 'hourly' },
        thinking: { rpm: t.models.thinking.rpm, tpm: t.models.thinking.tpm, period: t.models.thinking.period || 'hourly' },
        critiq: { rpm: t.models.critiq.rpm, tpm: t.models.critiq.tpm, period: t.models.critiq.period || 'hourly' },
      },
      uploads: {
        image: {
          max: t.uploads.image.max,
          windowSec: t.uploads.image.windowSec,
          label: t.uploads.image.label,
          period: t.uploads.image.period || 'hourly',
        },
        video: {
          max: t.uploads.video.max,
          windowSec: t.uploads.video.windowSec,
          label: t.uploads.video.label,
          period: t.uploads.video.period || 'daily',
        },
        other: {
          max: t.uploads.other.max,
          windowSec: t.uploads.other.windowSec,
          label: t.uploads.other.label,
          period: t.uploads.other.period || 'hourly',
        },
      },
    }))

    writeYamlFile(
      path.join(dir, TIERS_FILE),
      '# Subscription & Rate-Limit Tiers (auto-synced with Admin Portal UI)',
      { tiers }
    )
  } catch (err: any) {
    console.warn(`[AdminConfig] Failed to export ${TIERS_FILE}:`, err?.message || err)
  }
}

function readExistingEnvPlaceholders(filePath: string): Map<string, string> {
  const placeholders = new Map<string, string>()
  if (!fs.existsSync(filePath)) return placeholders
  try {
    const raw = yaml.load(fs.readFileSync(filePath, 'utf8')) as { ai_providers?: any[] } | null
    for (const p of raw?.ai_providers || []) {
      if (!p || typeof p.api_key !== 'string') continue
      const match = p.api_key.trim().match(/^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/)
      if (!match) continue
      const key = `${p.tier}|${(p.provider || 'openai').toLowerCase()}|${p.model}|${p.api_base || ''}`
      placeholders.set(key, p.api_key.trim())
    }
  } catch {
    // ignore malformed existing file during export
  }
  return placeholders
}

/**
 * Export all AiProvider documents from MongoDB to `config/admin/ai-providers.yml`.
 * Preserves `${ENV_VAR}` placeholders when the decrypted key matches `process.env[VAR]`;
 * otherwise writes the encrypted `enc:v1:...` ciphertext (never plaintext keys).
 */
export async function exportAiProvidersToYaml(configDir?: string): Promise<void> {
  try {
    const dir = resolveWritableConfigDir(configDir)
    const filePath = path.join(dir, AI_PROVIDERS_FILE)
    const existingPlaceholders = readExistingEnvPlaceholders(filePath)
    const docs = await AiProvider.find({}).sort({ tier: 1, priority: 1, createdAt: 1 }).lean()

    const ai_providers = docs.map((d) => {
      const lookupKey = `${d.tier}|${d.provider}|${d.model}|${d.api_base || ''}`
      const placeholder = existingPlaceholders.get(lookupKey)
      let exportedKey = d.api_key || ''

      if (placeholder) {
        const envName = placeholder.slice(2, -1)
        const envVal = process.env[envName]
        const dbPlain = decryptSecret(d.api_key)
        if (envVal !== undefined && dbPlain === envVal) {
          exportedKey = placeholder
        }
      }

      const entry: Record<string, unknown> = {
        tier: d.tier,
        provider: d.provider,
        model: d.model,
        ...(d.api_base ? { api_base: d.api_base } : {}),
        ...(exportedKey ? { api_key: exportedKey } : {}),
        enabled: d.enabled,
        priority: d.priority ?? 0,
      }
      return entry
    })

    writeYamlFile(
      filePath,
      '# AI Providers (auto-synced with Admin Portal UI; keys are encrypted or ${ENV_VAR})',
      { ai_providers }
    )
  } catch (err: any) {
    console.warn(`[AdminConfig] Failed to export ${AI_PROVIDERS_FILE}:`, err?.message || err)
  }
}
