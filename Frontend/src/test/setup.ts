import '@testing-library/jest-dom/vitest'
import { afterEach } from 'vitest'
import { cleanup } from '@testing-library/react'

// Vitest runs with `globals: false`, so Testing Library cannot auto-register
// its cleanup hook. Register it explicitly between tests.
afterEach(cleanup)
