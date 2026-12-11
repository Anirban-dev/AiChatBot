import path from 'path'
import dotenv from 'dotenv'
import mongoose from 'mongoose'

dotenv.config({ path: path.resolve(__dirname, '../.env') })
dotenv.config()

function parseArgs(argv: string[]): { dryRun: boolean; dir?: string } {
  let dryRun = false
  let dir: string | undefined
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--dry-run') {
      dryRun = true
    } else if ((arg === '--dir' || arg === '-d') && argv[i + 1]) {
      dir = argv[++i]
    }
  }
  return { dryRun, dir }
}

async function main() {
  const { dryRun, dir } = parseArgs(process.argv.slice(2))
  const mongoUri = process.env.MONGO_URI
  if (!mongoUri) {
    console.error('[AdminConfig] MONGO_URI is not set in environment.')
    process.exit(1)
  }

  const { syncAdminConfig, exportTiersToYaml, exportAiProvidersToYaml } = await import('../Backend/src/services/adminConfigSync')
  const { TierConfig, FREE_TIER_SEED } = await import('../Backend/src/models/tier')
  const { redis } = await import('../Backend/src/utils/redis')

  try {
    await mongoose.connect(mongoUri)

    if (!dryRun) {
      const freeExists = await TierConfig.findOne({ name: 'free' })
      if (!freeExists) {
        await TierConfig.create(FREE_TIER_SEED)
        console.log('[AdminConfig] Seeded protected "free" tier.')
      }
    }

    const summary = await syncAdminConfig({ configDir: dir, dryRun })
    if (!summary.configDir || summary.filesLoaded.length === 0) {
      console.log('[AdminConfig] No admin YAML files found. Nothing to sync.')
      return
    }

    console.log(
      `[AdminConfig] ${dryRun ? 'DRY RUN' : 'Synced'} from ${summary.configDir} (${summary.filesLoaded.map((f) => path.basename(f)).join(', ')})`
    )
    console.log(
      `  Tiers:        created=${summary.tiers.created}, updated=${summary.tiers.updated}`
    )
    console.log(
      `  AI Providers: created=${summary.aiProviders.created}, updated=${summary.aiProviders.updated}, skipped=${summary.aiProviders.skipped}`
    )

    for (const w of summary.warnings) console.warn(`[AdminConfig][WARN] ${w}`)
    for (const e of summary.errors) console.error(`[AdminConfig][ERROR] ${e}`)

    if (summary.errors.length > 0) {
      process.exitCode = 1
    } else if (!dryRun) {
      await exportTiersToYaml(dir)
      await exportAiProvidersToYaml(dir)
      console.log('[AdminConfig] Exported current DB state to tiers.yml and ai-providers.yml.')
    }
  } finally {
    await mongoose.disconnect().catch(() => {})
    redis.disconnect()
  }
}

main().catch((err) => {
  console.error('[AdminConfig] Fatal error:', err)
  process.exit(1)
})
