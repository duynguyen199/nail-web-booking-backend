export type PublicPortfolioService = {
  id: string;
  serviceId: string;
  techId: string;
  name: string;
  description: string;
  price: number;
  durationMinutes: number;
  isActive: boolean;
};

export type DesignPublicationName = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
export type DesignAudienceName = 'PUBLIC' | 'PRIVATE';

export type PublicPortfolioDesign = {
  id: string;
  techId: string;
  key: string;
  url: string;
  createdAt: string;
  name: string | null;
  description: string | null;
  shape: string | null;
  length: string | null;
  colors: string[];
  technique: string | null;
  finish: string | null;
  style: string | null;
  occasion: string | null;
  publication: DesignPublicationName;
  audience: DesignAudienceName;
  category: string | null;
  service: PublicPortfolioService | null;
};

type CatalogService = {
  name: string;
  description: string;
  isActive: boolean;
  category?: { name: string } | null;
};

type LinkedTechnicianService = {
  id: string;
  serviceId: string;
  techId: string;
  price: number;
  durationMinutes: number;
  isActive: boolean;
  service: CatalogService;
};

export type PortfolioImageWithService = {
  id: string;
  techId: string;
  key: string;
  url: string;
  createdAt: Date;
  name?: string | null;
  description?: string | null;
  shape?: string | null;
  length?: string | null;
  colors?: string[];
  technique?: string | null;
  finish?: string | null;
  style?: string | null;
  occasion?: string | null;
  publication?: DesignPublicationName;
  audience?: DesignAudienceName;
  technicianService: LinkedTechnicianService | null;
};

function activeOffering(
  offering: LinkedTechnicianService | null,
): PublicPortfolioService | null {
  if (!offering?.isActive || !offering.service?.isActive) {
    return null;
  }
  return {
    id: offering.id,
    serviceId: offering.serviceId,
    techId: offering.techId,
    name: offering.service.name,
    description: offering.service.description,
    price: offering.price,
    durationMinutes: offering.durationMinutes,
    isActive: true,
  };
}

export function toPublicDesign(
  image: PortfolioImageWithService,
): PublicPortfolioDesign {
  const offering = activeOffering(image.technicianService);
  return {
    id: image.id,
    techId: image.techId,
    key: image.key,
    url: image.url,
    createdAt: image.createdAt.toISOString(),
    name: optionalText(image.name),
    description: optionalText(image.description),
    shape: optionalText(image.shape),
    length: optionalText(image.length),
    colors: Array.isArray(image.colors) ? image.colors : [],
    technique: optionalText(image.technique),
    finish: optionalText(image.finish),
    style: optionalText(image.style),
    occasion: optionalText(image.occasion),
    publication: image.publication ?? 'PUBLISHED',
    audience: image.audience ?? 'PUBLIC',
    category: offering
      ? (image.technicianService?.service.category?.name ?? null)
      : null,
    service: offering,
  };
}

function optionalText(value: string | null | undefined): string | null {
  return typeof value === 'string' ? value : null;
}
