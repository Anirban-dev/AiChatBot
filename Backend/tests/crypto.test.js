"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const crypto_1 = require("../src/utils/crypto");
describe('crypto helpers', () => {
    it('returns an empty string for empty input', () => {
        expect((0, crypto_1.encryptSecret)('')).toBe('');
    });
    it('round-trips a secret', () => {
        const plain = 'sk-live-🔐-hello';
        const encrypted = (0, crypto_1.encryptSecret)(plain);
        expect(encrypted.startsWith(crypto_1.ENCRYPTED_PREFIX)).toBe(true);
        expect(encrypted).not.toBe(plain);
        expect((0, crypto_1.decryptSecret)(encrypted)).toBe(plain);
    });
    it('does not double-encrypt an already encrypted value', () => {
        const encrypted = (0, crypto_1.encryptSecret)('secret');
        expect((0, crypto_1.encryptSecret)(encrypted)).toBe(encrypted);
    });
    it('uses a fresh IV for each encryption', () => {
        const first = (0, crypto_1.encryptSecret)('same');
        const second = (0, crypto_1.encryptSecret)('same');
        expect(first).not.toBe(second);
        expect((0, crypto_1.decryptSecret)(first)).toBe('same');
        expect((0, crypto_1.decryptSecret)(second)).toBe('same');
    });
    it.each([undefined, '', 'plaintext', 'enc:v2:nope', 'enc:v1:bad'])('rejects non-encrypted or malformed value %p', (value) => {
        expect((0, crypto_1.decryptSecret)(value)).toBeNull();
    });
    it('rejects a tampered ciphertext', () => {
        const encrypted = (0, crypto_1.encryptSecret)('top-secret');
        const [, iv, tag, ciphertext] = encrypted.split(':');
        const bytes = Buffer.from(ciphertext, 'base64');
        bytes[0] ^= 0x01;
        const tampered = `${crypto_1.ENCRYPTED_PREFIX}${iv}:${tag}:${bytes.toString('base64')}`;
        expect((0, crypto_1.decryptSecret)(tampered)).toBeNull();
    });
});
