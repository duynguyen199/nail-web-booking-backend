import { PrismaService } from 'src/prisma/prisma.service';
import type {
  ClientProfileRow,
  PortfolioRow,
  ProfileUser,
  TechProfileRow,
} from './profile.types';
import type {
  ProfileStore,
  TechListWhere,
  TechProfileCreate,
  TechProfilePatch,
  UserPatch,
} from './profile.store';

const userSelect = {
  id: true,
  username: true,
  email: true,
  phoneNumber: true,
  role: true,
  avatarUrl: true,
  emailVerifiedAt: true,
  accountStatus: true,
  technicianStatus: true,
} as const;

const designSelect = {
  id: true,
  url: true,
  techId: true,
  createdAt: true,
} as const;

interface QueryClient {
  user: {
    findUnique(args: {
      where: { id: string } | { email: string };
      select: typeof userSelect;
    }): Promise<ProfileUser | null>;
    update(args: {
      where: { id: string };
      data: UserPatch;
      select: typeof userSelect;
    }): Promise<ProfileUser>;
  };
  nailTechProfile: {
    findUnique(args: {
      where: { id: string } | { userId: string };
      include: { user: { select: typeof userSelect } };
    }): Promise<(TechProfileRow & { user: ProfileUser }) | null>;
    findMany(args: {
      where: TechListWhere;
      skip: number;
      take: number;
      orderBy: { yearOfExp: 'asc' | 'desc' };
      include: { user: { select: typeof userSelect } };
    }): Promise<Array<TechProfileRow & { user: ProfileUser }>>;
    count(args: { where: TechListWhere }): Promise<number>;
    create(args: { data: TechProfileCreate }): Promise<TechProfileRow>;
    update(args: {
      where: { id: string };
      data: TechProfilePatch;
    }): Promise<TechProfileRow>;
  };
  portfolioImage: {
    findMany(args: {
      where: { techId: string };
      orderBy: { createdAt: 'desc' };
      select: typeof designSelect;
    }): Promise<PortfolioRow[]>;
    findUnique(args: {
      where: { id: string };
      select: typeof designSelect;
    }): Promise<PortfolioRow | null>;
  };
  clientProfile: {
    findUnique(args: {
      where: { userId: string };
      include: {
        favoriteDesigns: {
          include: { portfolioImage: { select: typeof designSelect } };
        };
      };
    }): Promise<ClientProfileRow | null>;
    create(args: {
      data: {
        userId: string;
        fullName?: string | null;
        nailPreferences?: unknown;
      };
      include: {
        favoriteDesigns: {
          include: { portfolioImage: { select: typeof designSelect } };
        };
      };
    }): Promise<ClientProfileRow>;
    update(args: {
      where: { userId: string };
      data: { fullName?: string | null; nailPreferences?: unknown };
      include: {
        favoriteDesigns: {
          include: { portfolioImage: { select: typeof designSelect } };
        };
      };
    }): Promise<ClientProfileRow>;
  };
  clientFavoriteDesign: {
    create(args: {
      data: { clientProfileId: string; portfolioImageId: string };
    }): Promise<unknown>;
    delete(args: {
      where: {
        clientProfileId_portfolioImageId: {
          clientProfileId: string;
          portfolioImageId: string;
        };
      };
    }): Promise<unknown>;
  };
}

const favoriteInclude = {
  favoriteDesigns: {
    include: { portfolioImage: { select: designSelect } },
  },
} as const;

export class PrismaProfileStore implements ProfileStore {
  private readonly prisma: QueryClient;

  constructor(prisma: PrismaService) {
    this.prisma = prisma as unknown as QueryClient;
  }

  readonly user = {
    findUnique: (args: { where: { id: string } | { email: string } }) =>
      this.prisma.user.findUnique({ ...args, select: userSelect }),
    update: (args: { where: { id: string }; data: UserPatch }) =>
      this.prisma.user.update({ ...args, select: userSelect }),
  };

  readonly nailTechProfile = {
    findUnique: (args: { where: { id: string } | { userId: string } }) =>
      this.prisma.nailTechProfile.findUnique({
        ...args,
        include: { user: { select: userSelect } },
      }),
    findMany: (args: {
      where: TechListWhere;
      skip: number;
      take: number;
      orderBy: { yearOfExp: 'asc' | 'desc' };
    }) =>
      this.prisma.nailTechProfile.findMany({
        ...args,
        include: { user: { select: userSelect } },
      }),
    count: (args: { where: TechListWhere }) =>
      this.prisma.nailTechProfile.count(args),
    create: (args: { data: TechProfileCreate }) =>
      this.prisma.nailTechProfile.create(args),
    update: (args: { where: { id: string }; data: TechProfilePatch }) =>
      this.prisma.nailTechProfile.update(args),
  };

  readonly portfolioImage = {
    findMany: (args: { where: { techId: string } }) =>
      this.prisma.portfolioImage.findMany({
        ...args,
        orderBy: { createdAt: 'desc' },
        select: designSelect,
      }),
    findUnique: (args: { where: { id: string } }) =>
      this.prisma.portfolioImage.findUnique({ ...args, select: designSelect }),
  };

  readonly clientProfile = {
    findUnique: (args: { where: { userId: string } }) =>
      this.prisma.clientProfile.findUnique({
        ...args,
        include: favoriteInclude,
      }),
    create: (args: {
      data: {
        userId: string;
        fullName?: string | null;
        nailPreferences?: unknown;
      };
    }) =>
      this.prisma.clientProfile.create({ ...args, include: favoriteInclude }),
    update: (args: {
      where: { userId: string };
      data: { fullName?: string | null; nailPreferences?: unknown };
    }) =>
      this.prisma.clientProfile.update({ ...args, include: favoriteInclude }),
  };

  readonly clientFavoriteDesign = {
    create: (args: {
      data: { clientProfileId: string; portfolioImageId: string };
    }) => this.prisma.clientFavoriteDesign.create(args).then(() => undefined),
    delete: (args: {
      where: {
        clientProfileId_portfolioImageId: {
          clientProfileId: string;
          portfolioImageId: string;
        };
      };
    }) => this.prisma.clientFavoriteDesign.delete(args).then(() => undefined),
  };
}
