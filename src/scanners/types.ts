import { ApplyStrategy } from '../db/database.js';

export interface DiscoveredJob {
  source: string;
  externalId: string;
  title: string;
  company: string;
  location: string;
  workMode: string;
  url: string;
  description: string;
  applyUrl?: string;
  applyStrategy?: ApplyStrategy;
  applyEmail?: string;
  isInternational?: boolean;
  isInternship?: boolean;
  postedAt?: string;
}

export interface ScanContext {
  queries: string[];
  enQueries?: string[];
  trQueries?: string[];
  allowBrowser?: boolean;
  locations: string[];
  internationalEnabled: boolean;
  searchScope: 'domestic' | 'international' | 'both';
  internshipOnly: boolean;
  targetCountries: string[];
  atsCompanySlugs: string[];
  linkedinEasyApplyOnly: boolean;
}

export interface JobScanner {
  id: string;
  name: string;
  scan(ctx: ScanContext): Promise<DiscoveredJob[]>;
}
