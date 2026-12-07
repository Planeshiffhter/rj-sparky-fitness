import { ReleaseInfo } from '@/components/NewReleaseDialog';
import { apiCall } from './api';
interface VersionResponse {
  version: string;
}
export const getCurrentVersion = async (): Promise<VersionResponse> => {
  return apiCall('/version/current', {
    method: 'GET',
  });
};
export interface GitHubRepoResponse {
  stargazers_count: number;
}
export const getGitHubRepo = async (
  owner: string,
  repo: string
): Promise<GitHubRepoResponse> => {
  // This standalone distribution does not contact GitHub from the browser.
  // Keep the query contract for existing callers; the repository link remains usable offline.
  void owner;
  void repo;
  return { stargazers_count: 0 };
};
export interface LatestReleaseResponse {
  version: string;
  isNewVersionAvailable: boolean;
}
export const getLatestGithubRelease = async (): Promise<ReleaseInfo> => {
  return apiCall('/version/latest-github', {
    method: 'GET',
  });
};

export interface AnnouncementInfo {
  id: string;
  active: boolean;
  title: string;
  message: string;
  publishedAt?: string;
  htmlUrl?: string;
}

export const getLatestAnnouncement = async (): Promise<AnnouncementInfo> => {
  try {
    return await apiCall('/announcement/current', { method: 'GET' });
  } catch {
    return { id: 'none', active: false, title: '', message: '' };
  }
};
