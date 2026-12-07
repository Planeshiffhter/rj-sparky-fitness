import fs from 'fs';
import path from 'path';
import axios from 'axios';
import { fileURLToPath } from 'url';
import { log } from '../config/logging.js';
import { isVersionCheckEnabled } from '../models/globalSettingsRepository.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface GitHubReleaseResponse {
  version: string;
  releaseNotes: string;
  publishedAt: string;
  htmlUrl: string;
  isNewVersionAvailable: boolean;
}

interface GitHubRawRelease {
  tag_name: string;
  body?: string;
  published_at?: string;
  html_url?: string;
}

let cachedRelease: GitHubReleaseResponse | null = null;
let cacheExpiry = 0;
const CACHE_DURATION_MS = 15 * 60 * 1000; // 15 minutes

// Helper function to check if the latest version is newer than the current version
function isVersionNewer(latest: string, current: string): boolean {
  const latestClean = latest.replace(/^v/, '');
  const currentClean = current.replace(/^v/, '');
  const latestParts = latestClean.split('.').map((p) => parseInt(p, 10) || 0);
  const currentParts = currentClean.split('.').map((p) => parseInt(p, 10) || 0);

  for (let i = 0; i < Math.max(latestParts.length, currentParts.length); i++) {
    const latestPart = latestParts[i] || 0;
    const currentPart = currentParts[i] || 0;
    if (latestPart > currentPart) return true;
    if (latestPart < currentPart) return false;
  }
  return false;
}

function localVersionFallback(currentVersion: string): GitHubReleaseResponse {
  return {
    version: `v${currentVersion}`,
    releaseNotes: '',
    publishedAt: new Date().toISOString(),
    htmlUrl: '',
    isNewVersionAvailable: false,
  };
}

// Function to get the application version from package.json
function getAppVersion(): string {
  try {
    const packageJsonPath = path.resolve(__dirname, '../package.json');
    const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
    return packageJson.version;
  } catch (error) {
    log('error', 'Failed to read version from package.json:', error);
    return 'unknown';
  }
}

async function getLatestGitHubRelease(
  bypassCache = false
): Promise<GitHubReleaseResponse> {
  const currentVersion = getAppVersion();

  // Standalone/offline by default. Network checks require an explicit server opt-in.
  if (process.env.SPARKY_FITNESS_ENABLE_VERSION_CHECK !== 'true') {
    return localVersionFallback(currentVersion);
  }

  // Admin setting (global_settings.enable_version_check). Read before the
  // cache so turning it off takes effect at once: no request leaves the
  // server and the app reports the running version as the latest.
  if (!(await isVersionCheckEnabled())) {
    log(
      'debug',
      'GitHub release check is turned off in the admin settings; reporting the local version.'
    );
    return localVersionFallback(currentVersion);
  }

  const now = Date.now();

  const isDev = process.env.NODE_ENV === 'development' || !process.env.NODE_ENV;

  // Return cached response if it's still fresh and we are not bypassing it or in dev
  if (!bypassCache && !isDev && cachedRelease && now < cacheExpiry) {
    return cachedRelease;
  }

  const repoUrl =
    'https://api.github.com/repos/Planeshiffhter/rj-sparky-fitness/releases/latest';

  let latestRelease: GitHubRawRelease;
  try {
    const response = await axios.get(repoUrl, {
      timeout: 8000,
      headers: { 'User-Agent': 'rj-sparky-fitness' },
      validateStatus: (status) =>
        status === 404 || (status >= 200 && status < 300),
    });
    if (response.status === 404) {
      const result = localVersionFallback(currentVersion);
      cachedRelease = result;
      cacheExpiry = now + CACHE_DURATION_MS;
      return result;
    }
    latestRelease = response.data as GitHubRawRelease;
  } catch (error) {
    log(
      'debug',
      'Release check unavailable; reporting the local version.',
      error
    );
    return localVersionFallback(currentVersion);
  }

  try {
    if (!latestRelease || !latestRelease.tag_name) {
      throw new Error('Invalid release payload received from GitHub API');
    }

    const latestVersion = latestRelease.tag_name.replace(/^v/, '');

    const result: GitHubReleaseResponse = {
      version: `v${latestVersion}`,
      releaseNotes: latestRelease.body || '',
      publishedAt: latestRelease.published_at || new Date().toISOString(),
      htmlUrl: latestRelease.html_url || '',
      isNewVersionAvailable: isVersionNewer(latestVersion, currentVersion),
    };

    // Cache the result
    cachedRelease = result;
    cacheExpiry = now + CACHE_DURATION_MS;

    return result;
  } catch (error) {
    log(
      'warn',
      'Failed to parse latest GitHub release, returning local version fallback:',
      error
    );

    // Graceful fallback: assume no update is available so the app functions normally
    return localVersionFallback(currentVersion);
  }
}

export { getAppVersion };
export { getLatestGitHubRelease };
export default {
  getAppVersion,
  getLatestGitHubRelease,
};
