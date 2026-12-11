import {
  decryptSecret,
  encryptSecret,
  ENCRYPTED_PREFIX,
} from '../src/utils/crypto'

describe('crypto helpers', () => {
  it('returns an empty string for empty input', () => {
    expect(encryptSecret('')).toBe('')
  })

  it('round-trips a secret', () => {
    const plain = 'sk-live-🔐-hello'
    const encrypted = encryptSecret(plain)

    expect(encrypted.startsWith(ENCRYPTED_PREFIX)).toBe(true)
    expect(encrypted).not.toBe(plain)
    expect(decryptSecret(encrypted)).toBe(plain)
  })

  it('does not double-encrypt an already encrypted value', () => {
    const encrypted = encryptSecret('secret')
    expect(encryptSecret(encrypted)).toBe(encrypted)
  })

  it('uses a fresh IV for each encryption', () => {
    const first = encryptSecret('same')
    const second = encryptSecret('same')

    expect(first).not.toBe(second)
    expect(decryptSecret(first)).toBe('same')
    expect(decryptSecret(second)).toBe('same')
  })

  it.each([undefined, '', 'plaintext', 'enc:v2:nope', 'enc:v1:bad'])(
    'rejects non-encrypted or malformed value %p',
    (value) => {
      expect(decryptSecret(value)).toBeNull()
    },
  )

  it('rejects a tampered ciphertext', () => {
    const encrypted = encryptSecret('top-secret')!
    const [, iv, tag, ciphertext] = encrypted.split(':')
    const bytes = Buffer.from(ciphertext, 'base64')
    bytes[0] ^= 0x01
    const tampered = `${ENCRYPTED_PREFIX}${iv}:${tag}:${bytes.toString('base64')}`

    expect(decryptSecret(tampered)).toBeNull()
  })
})
