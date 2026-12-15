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

export type PublicPortfolioDesign = {
  id: string;
  techId: string;
  key: string;
  url: string;
  createdAt: string;
  service: PublicPortfolioService | null;
};

type CatalogService = {
  name: string;
  description: string;
  isActive: boolean;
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
  return {
    id: image.id,
    techId: image.techId,
    key: image.key,
    url: image.url,
    createdAt: image.createdAt.toISOString(),
    service: activeOffering(image.technicianService),
  };
}
