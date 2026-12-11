import fs from 'fs'
import os from 'os'
import path from 'path'
import yaml from 'js-yaml'

jest.mock('../src/models/tier', () => ({
  TierConfig: {
    find: jest.fn(),
    findOne: jest.fn(),
    create: jest.fn(),
  },
}))

jest.mock('../src/models/aiProvider', () => ({
  AI_TIERS: [
    { key: 'small' },
    { key: 'large' },
    { key: 'thinking' },
    { key: 'critiq' },
    { key: 'summaryllm' },
    { key: 'visionllm' },
    { key: 'speechllm' },
    { key: 'free-embed' },
  ],
  AiProvider: {
    find: jest.fn(),
    findOne: jest.fn(),
    create: jest.fn(),
  },
}))

jest.mock('../src/utils/redis', () => ({
  redis: {
    keys: jest.fn().mockResolvedValue([]),
    del: jest.fn().mockResolvedValue(1),
  },
}))

jest.mock('../src/routes/admin/litellm', () => ({
  bustModelCache: jest.fn(),
}))

import { TierConfig } from '../src/models/tier'
import { AiProvider } from '../src/models/aiProvider'
import { redis } from '../src/utils/redis'
import { bustModelCache } from '../src/routes/admin/litellm'
import { encryptSecret, decryptSecret } from '../src/utils/crypto'
import {
  interpolateEnvVars,
  syncAdminConfig,
  exportTiersToYaml,
  exportAiProvidersToYaml,
} from '../src/services/adminConfigSync'

function makeTempConfigDir(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'admin-yml-dir-'))
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), content, 'utf8')
  }
  return dir
}

describe('adminConfigSync', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ applied: true, total: 1 }),
    } as any)
  })

  afterAll(() => {
    global.fetch = originalFetch
  })

  describe('interpolateEnvVars', () => {
    it('replaces ${VAR} with process.env values and warns on missing vars', () => {
      process.env.TEST_ADMIN_KEY = 'secret-123'
      delete process.env.MISSING_ADMIN_KEY
      const warnings: string[] = []

      const result = interpolateEnvVars(
        {
          key: '${TEST_ADMIN_KEY}',
          missing: '${MISSING_ADMIN_KEY}',
          nested: ['prefix-${TEST_ADMIN_KEY}'],
        },
        warnings
      )

      expect(result).toEqual({
        key: 'secret-123',
        missing: '',
        nested: ['prefix-secret-123'],
      })
      expect(warnings).toHaveLength(1)
      expect(warnings[0]).toContain('MISSING_ADMIN_KEY')
      delete process.env.TEST_ADMIN_KEY
    })
  })

  describe('syncAdminConfig', () => {
    it('reports Zod validation errors without writing to DB', async () => {
      const dir = makeTempConfigDir({
        'tiers.yml': `
tiers:
  - name: "INVALID NAME!"
    models: {}
    uploads: {}
`,
      })
      const res = await syncAdminConfig({ configDir: dir })
      expect(res.applied).toBe(false)
      expect(res.errors.length).toBeGreaterThan(0)
      expect(TierConfig.create).not.toHaveBeenCalled()
    })

    it('creates and updates tiers from tiers.yml and clears Redis cache', async () => {
      const existingSave = jest.fn().mockResolvedValue(undefined)
      ;(TierConfig.findOne as jest.Mock)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ name: 'free', models: {}, uploads: {}, save: existingSave })
      ;(redis.keys as jest.Mock).mockResolvedValueOnce(['tier_config:free', 'tier_config:pro'])

      const dir = makeTempConfigDir({
        'tiers.yml': `
tiers:
  - name: pro
    models:
      small: { rpm: 60, tpm: 80000, period: hourly }
      large: { rpm: 20, tpm: 30000, period: hourly }
      thinking: { rpm: 10, tpm: 20000, period: hourly }
      critiq: { rpm: 10, tpm: 20000, period: hourly }
    uploads:
      image: { max: 20, windowSec: 3600, label: image, period: hourly }
      video: { max: 2, windowSec: 86400, label: video, period: daily }
      other: { max: 10, windowSec: 3600, label: file, period: hourly }
  - name: free
    models:
      small: { rpm: 30, tpm: 40000, period: hourly }
      large: { rpm: 10, tpm: 15000, period: hourly }
      thinking: { rpm: 5, tpm: 10000, period: hourly }
      critiq: { rpm: 5, tpm: 10000, period: hourly }
    uploads:
      image: { max: 10, windowSec: 3600, label: image, period: hourly }
      video: { max: 1, windowSec: 86400, label: video, period: daily }
      other: { max: 5, windowSec: 3600, label: file, period: hourly }
`,
      })

      const res = await syncAdminConfig({ configDir: dir })
      expect(res.applied).toBe(true)
      expect(res.tiers).toEqual({ created: 1, updated: 1 })
      expect(TierConfig.create).toHaveBeenCalledTimes(1)
      expect(existingSave).toHaveBeenCalledTimes(1)
      expect(redis.del).toHaveBeenCalledWith('tier_config:free', 'tier_config:pro')
    })

    it('syncs ai-providers.yml, encrypts keys, and enforces single free-embed', async () => {
      process.env.TEST_OPENAI_KEY = 'sk-live-abcdef'
      ;(AiProvider.findOne as jest.Mock)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ _id: 'existing-embed', model: 'old-embed', provider: 'openai' })

      const dir = makeTempConfigDir({
        'ai-providers.yml': `
ai_providers:
  - tier: small
    provider: openai
    model: gpt-4o-mini
    api_key: \${TEST_OPENAI_KEY}
  - tier: free-embed
    provider: openai
    model: text-embedding-3-small
    enabled: true
`,
      })

      const res = await syncAdminConfig({ configDir: dir })
      expect(res.aiProviders).toEqual({ created: 1, updated: 0, skipped: 1 })
      expect(res.errors).toHaveLength(1)
      expect(res.errors[0]).toContain('Cannot enable embedding provider')

      const createdArg = (AiProvider.create as jest.Mock).mock.calls[0][0]
      expect(createdArg.api_key).toMatch(/^enc:v1:/)
      expect(decryptSecret(createdArg.api_key)).toBe('sk-live-abcdef')
      expect(bustModelCache).toHaveBeenCalled()
      expect(global.fetch).toHaveBeenCalled()
      delete process.env.TEST_OPENAI_KEY
    })

    it('supports dryRun without writing to DB', async () => {
      ;(TierConfig.findOne as jest.Mock).mockResolvedValueOnce(null)

      const dir = makeTempConfigDir({
        'tiers.yml': `
tiers:
  - name: pro
    models:
      small: { rpm: 60, tpm: 80000, period: hourly }
      large: { rpm: 20, tpm: 30000, period: hourly }
      thinking: { rpm: 10, tpm: 20000, period: hourly }
      critiq: { rpm: 10, tpm: 20000, period: hourly }
    uploads:
      image: { max: 20, windowSec: 3600, label: image, period: hourly }
      video: { max: 2, windowSec: 86400, label: video, period: daily }
      other: { max: 10, windowSec: 3600, label: file, period: hourly }
`,
      })

      const dryRes = await syncAdminConfig({ configDir: dir, dryRun: true })
      expect(dryRes.dryRun).toBe(true)
      expect(dryRes.tiers).toEqual({ created: 1, updated: 0 })
      expect(TierConfig.create).not.toHaveBeenCalled()
    })
  })

  describe('UI -> YAML exports', () => {
    it('exportTiersToYaml writes tiers.yml from DB', async () => {
      const dir = makeTempConfigDir({})
      const lean = jest.fn().mockResolvedValue([
        {
          name: 'free',
          models: {
            small: { rpm: 30, tpm: 40000, period: 'hourly' },
            large: { rpm: 10, tpm: 15000, period: 'hourly' },
            thinking: { rpm: 5, tpm: 10000, period: 'hourly' },
            critiq: { rpm: 5, tpm: 10000, period: 'hourly' },
          },
          uploads: {
            image: { max: 10, windowSec: 3600, label: 'image', period: 'hourly' },
            video: { max: 1, windowSec: 86400, label: 'video', period: 'daily' },
            other: { max: 5, windowSec: 3600, label: 'file', period: 'hourly' },
          },
        },
      ])
      ;(TierConfig.find as jest.Mock).mockReturnValue({ sort: () => ({ lean }) })

      await exportTiersToYaml(dir)
      const parsed = yaml.load(fs.readFileSync(path.join(dir, 'tiers.yml'), 'utf8')) as any
      expect(parsed.tiers).toHaveLength(1)
      expect(parsed.tiers[0].name).toBe('free')
    })

    it('exportAiProvidersToYaml preserves ${ENV_VAR} and writes encrypted keys otherwise', async () => {
      process.env.TEST_OPENAI_KEY = 'sk-from-env'
      const dir = makeTempConfigDir({
        'ai-providers.yml': `
ai_providers:
  - tier: small
    provider: openai
    model: gpt-4o-mini
    api_base: https://api.openai.com/v1
    api_key: \${TEST_OPENAI_KEY}
`,
      })

      const lean = jest.fn().mockResolvedValue([
        {
          tier: 'small',
          provider: 'openai',
          model: 'gpt-4o-mini',
          api_base: 'https://api.openai.com/v1',
          api_key: encryptSecret('sk-from-env'),
          enabled: true,
          priority: 0,
        },
        {
          tier: 'large',
          provider: 'groq',
          model: 'llama-3.3-70b-versatile',
          api_base: 'https://api.groq.com/openai/v1',
          api_key: encryptSecret('sk-added-in-ui'),
          enabled: true,
          priority: 1,
        },
      ])
      ;(AiProvider.find as jest.Mock).mockReturnValue({ sort: () => ({ lean }) })

      await exportAiProvidersToYaml(dir)
      const parsed = yaml.load(fs.readFileSync(path.join(dir, 'ai-providers.yml'), 'utf8')) as any
      expect(parsed.ai_providers).toHaveLength(2)
      expect(parsed.ai_providers[0].api_key).toBe('${TEST_OPENAI_KEY}')
      expect(parsed.ai_providers[1].api_key).toMatch(/^enc:v1:/)
      expect(decryptSecret(parsed.ai_providers[1].api_key)).toBe('sk-added-in-ui')
      delete process.env.TEST_OPENAI_KEY
    })
  })
})
