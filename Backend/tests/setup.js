"use strict";
// Runs before the test framework and any source module is imported.
// crypto.ts derives its key at import time, so the env must exist first.
process.env.NODE_ENV = 'test';
process.env.ENCRYPTION_KEY = 'test-encryption-key';
