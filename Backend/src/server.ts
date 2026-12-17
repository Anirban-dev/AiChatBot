import path from 'path';
import dotenv from 'dotenv';
import { cleanEnv, str, port } from 'envalid';

const envPath = path.resolve(__dirname, '../../.env');
dotenv.config({ path: envPath });
dotenv.config();

const env = cleanEnv(process.env, {
  JWT_SECRET: str(),
  JWT_REFRESH_SECRET: str(),
  GOOGLE_CLIENT_ID: str(),
  PORT: port({ default: 3000 }),
});

const startServer = async () => {
  try {
    const { default: app } = await import('./app');
    const { default: connectDB } = await import('./utils/connectDb');
    const { TierConfig, FREE_TIER_SEED } = await import('./models/tier');

    const PORT = env.PORT;

    await connectDB();

    // ── Seed the protected "free" tier if it doesn't exist yet ────────────────
    const existing = await TierConfig.findOne({ name: 'free' });
    if (!existing) {
      await TierConfig.create(FREE_TIER_SEED);
      console.log('[Tier Seed] "free" tier created in DB.');
    }

    // ── Sync declarative admin config from config/admin/*.yml (if present) ────
    const { syncAdminConfig, exportTiersToYaml, exportAiProvidersToYaml } = await import('./services/adminConfigSync');
    const adminSync = await syncAdminConfig();
    if (adminSync.configDir && adminSync.filesLoaded.length > 0) {
      console.log(
        `[AdminConfig] Synced ${adminSync.configDir} — tiers(+${adminSync.tiers.created}/~${adminSync.tiers.updated}), providers(+${adminSync.aiProviders.created}/~${adminSync.aiProviders.updated})`
      );
      for (const w of adminSync.warnings) console.warn(`[AdminConfig][WARN] ${w}`);
      for (const e of adminSync.errors) console.error(`[AdminConfig][ERROR] ${e}`);
    }
    if (adminSync.errors.length === 0) {
      await exportTiersToYaml();
      await exportAiProvidersToYaml();
    }

    app.listen(PORT, "0.0.0.0", () => {
      console.log(`Server running on port ${PORT}`);
    });
  } catch (error) {
    console.error("Failed to start server:", error);
  }
};

startServer();