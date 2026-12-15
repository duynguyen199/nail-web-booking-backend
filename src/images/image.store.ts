import type {
  DesignRow,
  ImagePurpose,
  ImageUser,
  NewStoredImage,
  StoredRow,
  TechImageFields,
} from './image.types';

export interface ImageStore {
  findUser(id: string): Promise<ImageUser | null>;
  setAvatarUrl(userId: string, url: string | null): Promise<void>;
  findTechProfile(userId: string): Promise<TechImageFields | null>;
  setProfilePictureUrl(userId: string, url: string | null): Promise<void>;
  setCoverImageUrl(userId: string, url: string | null): Promise<void>;
  findDesign(id: string): Promise<DesignRow | null>;
  listDesigns(techId: string): Promise<DesignRow[]>;
  createDesign(input: {
    techId: string;
    key: string;
    url: string;
  }): Promise<DesignRow>;
  updateDesign(id: string, key: string, url: string): Promise<void>;
  deleteDesign(id: string): Promise<void>;
  findAppointment(
    id: string,
  ): Promise<{ id: string; clientId: string; techId: string } | null>;
  createImage(input: NewStoredImage): Promise<StoredRow>;
  updateImage(
    id: string,
    patch: Pick<
      StoredRow,
      | 'objectKey'
      | 'thumbnailKey'
      | 'byteSize'
      | 'width'
      | 'height'
      | 'contentType'
    >,
  ): Promise<StoredRow>;
  findImage(id: string): Promise<StoredRow | null>;
  listForDesign(portfolioImageId: string): Promise<StoredRow[]>;
  listForOwnerPurpose(
    ownerId: string,
    purpose: ImagePurpose,
  ): Promise<StoredRow[]>;
  deleteImage(id: string): Promise<void>;
  referencedKeys(): Promise<Array<{ bucket: string | null; key: string }>>;
  notifyPortfolioUpload(userId: string): Promise<void>;
}
