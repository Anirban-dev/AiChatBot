"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const windowHelper_1 = require("../src/utils/windowHelper");
describe('getWindowStamp', () => {
    // Wednesday, 6 May 2026 10:30 local time.
    const date = new Date(2026, 4, 6, 10, 30, 0);
    it.each([
        ['hourly', '2026-05-06-10'],
        ['daily', '2026-05-06'],
        ['weekly', '2026-W19'],
        ['monthly', '2026-05'],
    ])('formats %s windows', (period, expected) => {
        expect((0, windowHelper_1.getWindowStamp)(date, period)).toBe(expected);
    });
});
describe('getWindowTTLSeconds', () => {
    const date = new Date(2026, 4, 6, 10, 30, 0);
    it('expires hourly keys shortly after the hour ends', () => {
        // 30 minutes remaining + 10 minute safety buffer.
        expect((0, windowHelper_1.getWindowTTLSeconds)(date, 'hourly')).toBe(2400);
    });
    it('never returns less than the 10 minute buffer', () => {
        const endOfHour = new Date(2026, 4, 6, 10, 59, 59, 999);
        expect((0, windowHelper_1.getWindowTTLSeconds)(endOfHour, 'hourly')).toBe(660);
    });
    it('uses the end of the day, week, and month', () => {
        expect((0, windowHelper_1.getWindowTTLSeconds)(date, 'daily')).toBeGreaterThan(48000);
        expect((0, windowHelper_1.getWindowTTLSeconds)(date, 'daily')).toBeLessThanOrEqual(49200 + 1);
        // Week starts on Monday; 6 May 2026 is a Wednesday.
        expect((0, windowHelper_1.getWindowTTLSeconds)(date, 'weekly')).toBeGreaterThan(394000);
        expect((0, windowHelper_1.getWindowTTLSeconds)(date, 'weekly')).toBeLessThanOrEqual(394800 + 1);
        expect((0, windowHelper_1.getWindowTTLSeconds)(date, 'monthly')).toBeGreaterThan(2208000);
        expect((0, windowHelper_1.getWindowTTLSeconds)(date, 'monthly')).toBeLessThanOrEqual(2209200 + 1);
    });
});
describe('formatPeriodLabel', () => {
    it.each([
        ['hourly', 'hr'],
        ['daily', 'day'],
        ['weekly', 'week'],
        ['monthly', 'month'],
    ])('labels %s as %s', (period, expected) => {
        expect((0, windowHelper_1.formatPeriodLabel)(period)).toBe(expected);
    });
});
