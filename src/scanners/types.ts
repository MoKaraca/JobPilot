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

export interface ScanDiagnostics {
  fetchedRaw: number;
  droppedNoise: number;
  droppedNonIntern: number;
  droppedQuery: number;
  droppedLocation: number;
  droppedDuplicate: number;
  rateLimited: boolean;
  notes: string[];
}

export function createScanDiagnostics(): ScanDiagnostics {
  return {
    fetchedRaw: 0,
    droppedNoise: 0,
    droppedNonIntern: 0,
    droppedQuery: 0,
    droppedLocation: 0,
    droppedDuplicate: 0,
    rateLimited: false,
    notes: [],
  };
}

export interface ScanContext {
  queries: string[];
  enQueries?: string[];
  trQueries?: string[];
  excludedKeywords?: string[];
  allowBrowser?: boolean;
  locations: string[];
  internationalEnabled: boolean;
  searchScope: 'domestic' | 'international' | 'both';
  internshipOnly: boolean;
  targetCountries: string[];
  atsCompanySlugs: string[];
  linkedinEasyApplyOnly: boolean;
  diagnostics?: ScanDiagnostics;
}

export interface JobScanner {
  id: string;
  name: string;
  scan(ctx: ScanContext, diag?: ScanDiagnostics): Promise<DiscoveredJob[]>;
}
