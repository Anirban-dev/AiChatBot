import { Request, Response, NextFunction } from 'express'
import { z, ZodSchema } from 'zod'

export const validate = (schema: { body?: ZodSchema; query?: ZodSchema; params?: ZodSchema }) => {
  return (req: Request, res: Response, next: NextFunction) => {
    try {
      if (schema.body) req.body = schema.body.parse(req.body)
      if (schema.query) req.query = schema.query.parse(req.query) as typeof req.query
      if (schema.params) req.params = schema.params.parse(req.params) as typeof req.params
      next()
    } catch (err) {
      if (err instanceof z.ZodError) {
        const zodErr = err as z.ZodError
        return res.status(400).json({
          error: 'Validation failed',
          details: zodErr.issues.map((e: z.ZodIssue) => ({ path: e.path.join('.'), message: e.message })),
        })
      }
      next(err)
    }
  }
}

export const schemas = {
  signup: z.object({
    name: z.string().min(1).max(100),
    email: z.string().email(),
    password: z.string().min(6).max(100),
    otp: z.string().length(6),
  }),
  login: z.object({
    email: z.string().email(),
    password: z.string().min(1),
  }),
  sendOtp: z.object({
    email: z.string().email(),
  }),
  refreshToken: z.object({
    refreshToken: z.string().min(1),
  }),
  googleLogin: z.object({
    code: z.string().min(1),
  }),
  createChat: z.object({
    title: z.string().max(200).optional(),
  }),
  renameChat: z.object({
    title: z.string().min(1).max(200),
  }),
  chatIdParam: z.object({
    id: z.string().min(1),
  }),
  sendMessage: z.object({
    content: z.string().max(50000).optional(),
    model: z.enum(['small', 'large', 'thinking', 'critiq']).optional(),
    fileInfo: z.any().optional(),
    file: z.any().optional(),
    parentId: z.string().nullable().optional(),
    threadRootId: z.string().nullable().optional(),
  }).refine(data => data.content || data.file, { message: 'Content is required' }),
}
