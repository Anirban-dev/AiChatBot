// scripts/makeAdmin.ts
// Promote an existing user to admin by email.
// Usage (from repo root): cd Backend && npx tsx ../scripts/makeAdmin.ts user@example.com
import mongoose from 'mongoose'
import path from 'path'
import dotenv from 'dotenv'

dotenv.config({ path: path.join(__dirname, '../.env') })

import { User } from '../Backend/src/models/user'

const email = process.argv[2]

if (!email) {
  console.error('\x1b[31m%s\x1b[0m', '❌ Error: Please provide a user email.')
  console.log('Usage: cd Backend && npx tsx ../scripts/makeAdmin.ts user@example.com\n')
  process.exit(1)
}

async function makeAdmin() {
  const mongoUri = process.env.MONGO_URI

  if (!mongoUri) {
    console.error('\x1b[31m%s\x1b[0m', '❌ MONGO_URI not found in env.')
    process.exit(1)
  }

  try {
    console.log('⏳ Connecting to database...')
    await mongoose.connect(mongoUri)
    console.log('✅ Database connected.\n')

    console.log(`🔍 Looking up: "${email}"...`)
    const user = await User.findOne({ email: email.toLowerCase().trim() })

    if (!user) {
      console.error('\x1b[31m%s\x1b[0m', `❌ No user found with email "${email}"`)
      process.exit(1)
    }

    console.log(`👤 Found: ${user.name || 'N/A'} (${user.email})`)
    console.log(`   Current role: ${user.role}`)

    user.role = 'admin'
    await user.save()

    console.log('\n\x1b[32m%s\x1b[0m', `🚀 ${user.email} promoted to admin!`)
    console.log(`   New role: ${user.role}\n`)

  } catch (err) {
    console.error('\x1b[31m%s\x1b[0m', '❌ Script failed:')
    console.error(err)
  } finally {
    await mongoose.disconnect()
    console.log('🔌 Disconnected.')
    process.exit(0)
  }
}

makeAdmin()
