export interface LandingPlatformStats {
  totalProjects: number;
  openProjects: number;
  completedProjects: number;
  totalBids: number;
  verifiedEngineers: number;
  escrowReleasedTotal: number;
  escrowReleasedLabel: string;
  avgBidsPerOpenProject: number;
  /** Average bids per posted project (newer API only). */
  avgBidsPerProject?: number;
  /** Countries the verified engineers come from (newer API only). */
  engineerCountries?: number;
}

export interface LandingFeaturedEngineer {
  id: string;
  slug?: string | null;
  name: string;
  avatarUrl?: string | null;
  specialty: string;
  headline?: string | null;
  nationality?: string | null;
  yearsOfExperience?: number | null;
  hourlyRateUSD?: number | null;
  rating: number;
  projectCount: number;
  skills: string[];
}

export interface LandingTestimonial {
  quote: string;
  name: string;
  role: string;
  rating: number;
}

export interface LandingOpenProject {
  id: string;
  title: string;
  description: string;
  serviceType: "DESIGN" | "SUPERVISION" | "REVIEW";
  budget: number;
  bidCount: number;
  createdAt: string;
}

export interface LandingSnapshot {
  stats: LandingPlatformStats;
  featuredEngineers: LandingFeaturedEngineer[];
  testimonials: LandingTestimonial[];
  openProjectsPreview?: LandingOpenProject[];
}
