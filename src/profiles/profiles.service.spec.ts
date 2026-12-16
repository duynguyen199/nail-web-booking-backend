import { ForbiddenException } from '@nestjs/common';
import { ProfilesService } from './profiles.service';
import type {
  ClientProfileRow,
  PortfolioRow,
  ProfileUser,
  TechProfileRow,
} from './profile.types';
import type { ProfileStore } from './profile.store';

describe('ProfilesService', () => {
  it('keeps portfolio images when a technician updates profile URLs', async () => {
    const store = memoryStore();
    const tech = addUser(store, 'NAIL_TECH', 'APPROVED');
    const profile = addTechProfile(store, tech);
    store.images.push({
      id: 'design-1',
      url: 'https://example.com/kept.jpg',
      techId: tech.id,
      createdAt: new Date('2024-01-02T00:00:00.000Z'),
    });
    const service = new ProfilesService(store);

    const updated = await service.updateMyTechnicianProfile(tech.id, {
      businessName: 'Mina Nails',
      profilePictureUrl: 'https://example.com/profile.jpg',
      coverImageUrl: 'https://example.com/cover.jpg',
      specialties: ['gel'],
      location: 'Arlington, VA',
      timeZone: 'America/New_York',
    });

    expect(updated.businessName).toBe('Mina Nails');
    expect(updated.profilePictureUrl).toBe('https://example.com/profile.jpg');
    expect(updated.portfolio).toEqual([
      {
        id: 'design-1',
        url: 'https://example.com/kept.jpg',
        techId: tech.id,
        createdAt: '2024-01-02T00:00:00.000Z',
      },
    ]);
    expect(updated.serviceManagementPath).toBe('/services');
    expect(profile.bio).toBe('Existing bio');
  });

  it('stores client preferences and favorite designs without duplicating a favorite', async () => {
    const store = memoryStore();
    const client = addUser(store, 'CLIENT', null);
    const tech = addUser(store, 'NAIL_TECH', 'APPROVED');
    store.images.push({
      id: 'design-1',
      url: 'https://example.com/art.jpg',
      techId: tech.id,
      createdAt: new Date('2024-02-02T00:00:00.000Z'),
    });
    const service = new ProfilesService(store);

    const saved = await service.updateClientProfile(client.id, {
      fullName: 'Mina Nguyen',
      avatarUrl: 'https://example.com/avatar.jpg',
      nailPreferences: { shapes: ['almond'], notes: 'Gel only' },
    });
    expect(saved.fullName).toBe('Mina Nguyen');
    expect(saved.nailPreferences.shapes).toEqual(['almond']);
    expect(saved.emailVerified).toBe(true);

    const account = client as ProfileUser & {
      mfaEnabled?: boolean;
      mfaSecret?: string | null;
    };
    account.mfaEnabled = true;
    account.mfaSecret = 'stored-secret';
    const changed = await service.updateClientProfile(client.id, {
      email: 'New@Example.com',
    });
    expect(changed.email).toBe('new@example.com');
    expect(changed.emailVerified).toBe(false);
    expect(changed.fullName).toBe('Mina Nguyen');
    expect(changed.nailPreferences.shapes).toEqual(['almond']);
    expect(changed.nailPreferences.notes).toBe('Gel only');
    expect(account.mfaEnabled).toBe(true);
    expect(account.mfaSecret).toBe('stored-secret');

    const preferences = await service.updateClientProfile(client.id, {
      nailPreferences: {
        location: 'Arlington',
        budget: '50-100',
        occasion: 'wedding',
        style: 'minimal',
        finish: 'gloss',
      },
    });
    expect(preferences.nailPreferences).toMatchObject({
      shapes: ['almond'],
      notes: 'Gel only',
      location: 'Arlington',
      budget: '50-100',
      occasion: 'wedding',
      style: 'minimal',
      finish: 'gloss',
    });
    expect(preferences.fullName).toBe('Mina Nguyen');

    const favorited = await service.addFavoriteDesign(client.id, 'design-1');
    await service.addFavoriteDesign(client.id, 'design-1');
    expect(favorited.favoriteDesigns).toHaveLength(1);
    const removed = await service.removeFavoriteDesign(client.id, 'design-1');
    expect(removed.favoriteDesigns).toEqual([]);
  });

  it('hides technicians who are not approved and rejects the wrong role', async () => {
    const store = memoryStore();
    const pending = addUser(store, 'NAIL_TECH', 'PENDING');
    const approved = addUser(store, 'NAIL_TECH', 'APPROVED');
    const client = addUser(store, 'CLIENT', null);
    const hidden = addTechProfile(store, pending);
    const visible = addTechProfile(store, approved);
    const service = new ProfilesService(store);

    const listed = await service.listPublicTechnicians();
    expect(listed.data.map((item) => item.id)).toEqual([visible.id]);
    await expect(service.getPublicTechnician(hidden.id)).rejects.toThrow(
      'Nail tech profile not found',
    );
    await expect(service.getClientProfile(approved.id)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      service.getMyTechnicianProfile(client.id),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

function memoryStore(): ProfileStore & {
  users: ProfileUser[];
  profiles: Array<TechProfileRow & { user: ProfileUser }>;
  clients: ClientProfileRow[];
  images: PortfolioRow[];
} {
  const users: ProfileUser[] = [];
  const profiles: Array<TechProfileRow & { user: ProfileUser }> = [];
  const clients: ClientProfileRow[] = [];
  const images: PortfolioRow[] = [];
  return {
    users,
    profiles,
    clients,
    images,
    user: {
      findUnique: ({ where }) => {
        const found =
          'id' in where
            ? users.find((user) => user.id === where.id)
            : users.find((user) => user.email === where.email);
        return Promise.resolve(found ?? null);
      },
      update: ({ where, data }) => {
        const user = users.find((item) => item.id === where.id);
        if (!user) {
          return Promise.reject(new Error('missing user'));
        }
        Object.assign(user, data);
        return Promise.resolve(user);
      },
    },
    nailTechProfile: {
      findUnique: ({ where }) => {
        const found =
          'id' in where
            ? profiles.find((item) => item.id === where.id)
            : profiles.find((item) => item.userId === where.userId);
        return Promise.resolve(found ?? null);
      },
      findMany: ({ where, skip, take, orderBy }) => {
        const rows = profiles
          .filter(
            (item) =>
              item.user.technicianStatus === where.user.technicianStatus &&
              item.user.accountStatus === where.user.accountStatus &&
              (where.yearOfExp === undefined ||
                item.yearOfExp <= where.yearOfExp.lte),
          )
          .sort((left, right) =>
            orderBy.yearOfExp === 'desc'
              ? right.yearOfExp - left.yearOfExp
              : left.yearOfExp - right.yearOfExp,
          )
          .slice(skip, skip + take);
        return Promise.resolve(rows);
      },
      count: ({ where }) =>
        Promise.resolve(
          profiles.filter(
            (item) =>
              item.user.technicianStatus === where.user.technicianStatus &&
              item.user.accountStatus === where.user.accountStatus,
          ).length,
        ),
      create: ({ data }) => {
        const user = users.find((item) => item.id === data.userId);
        if (!user) {
          return Promise.reject(new Error('missing user'));
        }
        const row: TechProfileRow & { user: ProfileUser } = {
          id: `profile-${data.userId}`,
          userId: data.userId,
          bio: data.bio ?? null,
          yearOfExp: data.yearOfExp,
          bufferMinutes: data.bufferMinutes,
          workingHours: data.workingHours,
          ratingAvg: data.ratingAvg,
          businessName: data.businessName ?? null,
          description: data.description ?? null,
          profilePictureUrl: data.profilePictureUrl ?? null,
          coverImageUrl: data.coverImageUrl ?? null,
          specialties: data.specialties ?? [],
          location: data.location ?? null,
          timeZone: data.timeZone ?? null,
          socialLinks: data.socialLinks ?? null,
          user,
        };
        profiles.push(row);
        return Promise.resolve(row);
      },
      update: ({ where, data }) => {
        const row = profiles.find((item) => item.id === where.id);
        if (!row) {
          return Promise.reject(new Error('missing profile'));
        }
        Object.assign(row, data);
        return Promise.resolve(row);
      },
    },
    portfolioImage: {
      findMany: ({ where }) =>
        Promise.resolve(images.filter((item) => item.techId === where.techId)),
      findUnique: ({ where }) =>
        Promise.resolve(images.find((item) => item.id === where.id) ?? null),
    },
    clientProfile: {
      findUnique: ({ where }) =>
        Promise.resolve(
          clients.find((item) => item.userId === where.userId) ?? null,
        ),
      create: ({ data }) => {
        const row: ClientProfileRow = {
          id: `client-${data.userId}`,
          userId: data.userId,
          fullName: data.fullName ?? null,
          nailPreferences: data.nailPreferences ?? null,
          favoriteDesigns: [],
        };
        clients.push(row);
        return Promise.resolve(row);
      },
      update: ({ where, data }) => {
        const row = clients.find((item) => item.userId === where.userId);
        if (!row) {
          return Promise.reject(new Error('missing client'));
        }
        Object.assign(row, data);
        return Promise.resolve(row);
      },
    },
    clientFavoriteDesign: {
      create: ({ data }) => {
        const profile = clients.find(
          (item) => item.id === data.clientProfileId,
        );
        const image = images.find((item) => item.id === data.portfolioImageId);
        if (!profile || !image) {
          return Promise.reject(new Error('missing favorite target'));
        }
        if (
          profile.favoriteDesigns.some(
            (item) => item.portfolioImage.id === image.id,
          )
        ) {
          const error = new Error('unique') as Error & { code: string };
          error.code = 'P2002';
          return Promise.reject(error);
        }
        profile.favoriteDesigns.push({ portfolioImage: image });
        return Promise.resolve();
      },
      delete: ({ where }) => {
        const ids = where.clientProfileId_portfolioImageId;
        const profile = clients.find((item) => item.id === ids.clientProfileId);
        if (!profile) {
          return Promise.reject(new Error('missing favorite'));
        }
        profile.favoriteDesigns = profile.favoriteDesigns.filter(
          (item) => item.portfolioImage.id !== ids.portfolioImageId,
        );
        return Promise.resolve();
      },
    },
  };
}

function addUser(
  store: { users: ProfileUser[] },
  role: ProfileUser['role'],
  technicianStatus: ProfileUser['technicianStatus'],
): ProfileUser {
  const user: ProfileUser = {
    id: `${role}-${store.users.length + 1}`,
    username: `${role}-${store.users.length + 1}`,
    email: `${role}-${store.users.length + 1}@example.com`.toLowerCase(),
    phoneNumber: '+12025550123',
    role,
    avatarUrl: null,
    emailVerifiedAt: new Date('2024-01-01T00:00:00.000Z'),
    accountStatus: 'ACTIVE',
    technicianStatus,
  };
  store.users.push(user);
  return user;
}

function addTechProfile(
  store: { profiles: Array<TechProfileRow & { user: ProfileUser }> },
  user: ProfileUser,
): TechProfileRow & { user: ProfileUser } {
  const profile: TechProfileRow & { user: ProfileUser } = {
    id: `tech-profile-${user.id}`,
    userId: user.id,
    bio: 'Existing bio',
    yearOfExp: 4,
    bufferMinutes: 15,
    workingHours: { monday: ['09:00-17:00'] },
    ratingAvg: 4.5,
    businessName: null,
    description: null,
    profilePictureUrl: null,
    coverImageUrl: null,
    specialties: [],
    location: null,
    timeZone: null,
    socialLinks: null,
    user,
  };
  store.profiles.push(profile);
  return profile;
}
