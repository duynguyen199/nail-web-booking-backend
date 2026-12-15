import type { Request } from 'express';
import type { PublicUser } from './auth.types';

export interface AuthenticatedRequest extends Request {
  user: PublicUser;
}
