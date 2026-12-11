"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const zod_1 = require("zod");
const validate_1 = require("../src/middleware/validate");
function mockResponse() {
    const res = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
}
describe('validate middleware', () => {
    it('parses and replaces a valid body', () => {
        const req = {
            body: { email: 'User@Example.com', password: 'secret' },
        };
        const res = mockResponse();
        const next = jest.fn();
        (0, validate_1.validate)({ body: validate_1.schemas.login })(req, res, next);
        expect(next).toHaveBeenCalledWith();
        expect(req.body).toEqual({ email: 'User@Example.com', password: 'secret' });
        expect(res.status).not.toHaveBeenCalled();
    });
    it('returns 400 with field details for invalid input', () => {
        const req = { body: { email: 'not-an-email', password: '' } };
        const res = mockResponse();
        const next = jest.fn();
        (0, validate_1.validate)({ body: validate_1.schemas.login })(req, res, next);
        expect(next).not.toHaveBeenCalled();
        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
            error: 'Validation failed',
            details: expect.arrayContaining([
                expect.objectContaining({ path: 'email' }),
                expect.objectContaining({ path: 'password' }),
            ]),
        }));
    });
    it('coerces query parameters and stores the parsed result', () => {
        const req = { query: { page: '3' } };
        const res = mockResponse();
        const next = jest.fn();
        (0, validate_1.validate)({
            query: zod_1.z.object({ page: zod_1.z.coerce.number().int().positive() }),
        })(req, res, next);
        expect(next).toHaveBeenCalled();
        expect(req.query).toEqual({ page: 3 });
    });
    it('validates route params', () => {
        const req = { params: {} };
        const res = mockResponse();
        const next = jest.fn();
        (0, validate_1.validate)({ params: zod_1.z.object({ id: zod_1.z.string().min(1) }) })(req, res, next);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
            details: [expect.objectContaining({ path: 'id' })],
        }));
    });
    it('passes unexpected errors to next()', () => {
        const req = {};
        const res = mockResponse();
        const next = jest.fn();
        const boom = new Error('boom');
        (0, validate_1.validate)({ body: { parse: () => { throw boom; } } })(req, res, next);
        expect(next).toHaveBeenCalledWith(boom);
        expect(res.status).not.toHaveBeenCalled();
    });
});
