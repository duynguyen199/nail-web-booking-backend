export const IMAGE_PURPOSES = [
  'AVATAR',
  'COVER',
  'PORTFOLIO',
  'INSPIRATION',
  'APPOINTMENT_REFERENCE',
] as const;

export type ImagePurpose = (typeof IMAGE_PURPOSES)[number];
export type ImageVisibility = 'PUBLIC' | 'PRIVATE';

export interface StoredRow {
  id: string;
  ownerId: string;
  purpose: ImagePurpose;
  visibility: ImageVisibility;
  bucket: string;
  objectKey: string;
  thumbnailKey: string;
  contentType: string;
  byteSize: number;
  width: number;
  height: number;
  portfolioImageId: string | null;
  appointmentId: string | null;
  createdAt: Date;
}

export interface DesignRow {
  id: string;
  techId: string;
  key: string;
  url: string;
  createdAt: Date;
}

export interface ImageUser {
  id: string;
  role: 'CLIENT' | 'NAIL_TECH' | 'ADMIN';
  avatarUrl: string | null;
}

export interface TechImageFields {
  profilePictureUrl: string | null;
  coverImageUrl: string | null;
}

export interface StoredImageView {
  id: string;
  purpose: ImagePurpose;
  visibility: ImageVisibility;
  contentType: string;
  byteSize: number;
  width: number;
  height: number;
  createdAt: string;
  url: string | null;
  thumbnailUrl: string | null;
  objectKey: string;
  thumbnailKey: string;
  bucket: string;
  portfolioImageId: string | null;
  appointmentId: string | null;
}

export interface PortfolioDesignView {
  id: string;
  techId: string;
  key: string;
  url: string;
  createdAt: Date;
  photos: StoredImageView[];
}

export interface PreparedImage {
  full: Buffer;
  thumb: Buffer;
  width: number;
  height: number;
}

export interface NewStoredImage {
  id: string;
  ownerId: string;
  purpose: ImagePurpose;
  visibility: ImageVisibility;
  bucket: string;
  objectKey: string;
  thumbnailKey: string;
  contentType: string;
  byteSize: number;
  width: number;
  height: number;
  portfolioImageId: string | null;
  appointmentId: string | null;
}
