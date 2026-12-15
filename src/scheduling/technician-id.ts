import { NotFoundException } from '@nestjs/common';
import { Prisma } from 'generated/prisma';
import { PrismaService } from 'src/prisma/prisma.service';

type TechnicianDb = PrismaService | Prisma.TransactionClient;

export async function resolveTechnicianUserId(
  db: TechnicianDb,
  id: string,
): Promise<string> {
  const user = await db.user.findUnique({
    where: { id },
    select: { id: true, role: true },
  });
  if (user?.role === 'NAIL_TECH') return user.id;

  const profile = await db.nailTechProfile.findUnique({
    where: { id },
    select: { userId: true, user: { select: { role: true } } },
  });
  if (profile?.user.role === 'NAIL_TECH') return profile.userId;

  throw new NotFoundException('Nail tech not found');
}
