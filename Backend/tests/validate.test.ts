import { z } from 'zod'
import { validate, schemas } from '../src/middleware/validate'

function mockResponse() {
  const res: any = {}
  res.status = jest.fn().mockReturnValue(res)
  res.json = jest.fn().mockReturnValue(res)
  return res
}

describe('validate middleware', () => {
  it('parses and replaces a valid body', () => {
    const req: any = {
      body: { email: 'User@Example.com', password: 'secret' },
    }
    const res = mockResponse()
    const next = jest.fn()

    validate({ body: schemas.login })(req, res, next)

    expect(next).toHaveBeenCalledWith()
    expect(req.body).toEqual({ email: 'User@Example.com', password: 'secret' })
    expect(res.status).not.toHaveBeenCalled()
  })

  it('returns 400 with field details for invalid input', () => {
    const req: any = { body: { email: 'not-an-email', password: '' } }
    const res = mockResponse()
    const next = jest.fn()

    validate({ body: schemas.login })(req, res, next)

    expect(next).not.toHaveBeenCalled()
    expect(res.status).toHaveBeenCalledWith(400)
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        error: 'Validation failed',
        details: expect.arrayContaining([
          expect.objectContaining({ path: 'email' }),
          expect.objectContaining({ path: 'password' }),
        ]),
      }),
    )
  })

  it('coerces query parameters and stores the parsed result', () => {
    const req: any = { query: { page: '3' } }
    const res = mockResponse()
    const next = jest.fn()

    validate({
      query: z.object({ page: z.coerce.number().int().positive() }),
    })(req, res, next)

    expect(next).toHaveBeenCalled()
    expect(req.query).toEqual({ page: 3 })
  })

  it('validates route params', () => {
    const req: any = { params: {} }
    const res = mockResponse()
    const next = jest.fn()

    validate({ params: z.object({ id: z.string().min(1) }) })(req, res, next)

    expect(res.status).toHaveBeenCalledWith(400)
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        details: [expect.objectContaining({ path: 'id' })],
      }),
    )
  })

  it('passes unexpected errors to next()', () => {
    const req: any = {}
    const res = mockResponse()
    const next = jest.fn()
    const boom = new Error('boom')

    validate({ body: { parse: () => { throw boom } } as any })(
      req,
      res,
      next,
    )

    expect(next).toHaveBeenCalledWith(boom)
    expect(res.status).not.toHaveBeenCalled()
  })
})
