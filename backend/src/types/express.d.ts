import type { Animal, UserRole } from '@prisma/client';
import type { AccessRole } from '../services/access';

declare global {
  namespace Express {
    interface Request {
      /** Set by `authenticate`. */
      user: { id: number; role: UserRole };
      /** Set by `loadAnimal` on /animals/:animalId routes. */
      animal: Animal;
      animalRole: AccessRole;
      /** Herd owner whose farm folder an upload goes into (farm routes). */
      uploadOwnerId?: number;
    }
  }
}

export {};
