import Constants from 'expo-constants';
import * as FileSystem from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import { Linking, Platform } from 'react-native';

const DEFAULT_RELEASES_REPO = 'AreebMughal/noteforge-vault';
const DEFAULT_APK_NAME = 'NoteForge-Vault.apk';
const CHECK_TIMEOUT_MS = 10_000;

export interface AppUpdateInfo {
  updateAvailable: boolean;
  currentVersion: string;
  latestVersion: string;
  releaseTitle: string;
  downloadUrl: string;
  releasePageUrl: string;
  fileName: string;
  fileSizeBytes: number;
  publishedAt: string | null;
  notes: string;
}

interface GitHubAsset {
  name: string;
  size: number;
  browser_download_url: string;
}

interface GitHubReleaseResponse {
  tag_name?: string;
  name?: string;
  html_url?: string;
  published_at?: string;
  body?: string;
  assets?: GitHubAsset[];
}

export function normalizeVersion(raw: string): string {
  return raw.trim().replace(/^v/i, '');
}

export function getCurrentAppVersion(): string {
  const fromEnv = process.env.EXPO_PUBLIC_APP_VERSION;
  const fromConfig = Constants.expoConfig?.version;
  return normalizeVersion(fromEnv || fromConfig || '1.0.0');
}

export function getReleasesRepo(): string {
  return process.env.EXPO_PUBLIC_RELEASES_REPO || DEFAULT_RELEASES_REPO;
}

export function compareVersions(a: string, b: string): number {
  const pa = normalizeVersion(a)
    .split('.')
    .map((x) => Number.parseInt(x.replace(/[^0-9]/g, ''), 10) || 0);
  const pb = normalizeVersion(b)
    .split('.')
    .map((x) => Number.parseInt(x.replace(/[^0-9]/g, ''), 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

export function formatBytesMB(bytes: number): string {
  if (!bytes || bytes <= 0) return '';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export async function checkForAppUpdate(): Promise<AppUpdateInfo> {
  const repo = getReleasesRepo();
  const currentVersion = getCurrentAppVersion();
  const apiUrl = `https://api.github.com/repos/${repo}/releases/latest`;
  const fallbackReleaseUrl = `https://github.com/${repo}/releases/latest`;
  const fallbackDownloadUrl = `https://github.com/${repo}/releases/latest/download/${DEFAULT_APK_NAME}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(apiUrl, {
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      signal: controller.signal,
    });
  } catch (err) {
    if ((err as Error).name === 'AbortError') {
      throw new Error('Release check timed out.');
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }

  if (!res.ok) {
    throw new Error(`Release check failed (${res.status})`);
  }

  const data = (await res.json()) as GitHubReleaseResponse;
  const latestVersion = normalizeVersion(data.tag_name || data.name || currentVersion);
  const apkAssets = (data.assets ?? []).filter((a) =>
    a.name.toLowerCase().endsWith('.apk'),
  );
  const versionedApk = apkAssets.find((a) => a.name.includes(latestVersion));
  const chosenAsset = versionedApk ?? apkAssets[0];

  const downloadUrl = chosenAsset?.browser_download_url || fallbackDownloadUrl;
  const fileName = chosenAsset?.name || `NoteForge-Vault-${latestVersion}.apk`;

  return {
    updateAvailable: compareVersions(latestVersion, currentVersion) > 0,
    currentVersion,
    latestVersion,
    releaseTitle: data.name || `v${latestVersion}`,
    downloadUrl,
    releasePageUrl: data.html_url || fallbackReleaseUrl,
    fileName,
    fileSizeBytes: chosenAsset?.size ?? 0,
    publishedAt: data.published_at ?? null,
    notes: data.body?.trim() || '',
  };
}

export async function openDownloadInBrowser(url: string): Promise<void> {
  await Linking.openURL(url);
}

export async function downloadAndInstallApk(
  info: AppUpdateInfo,
  onProgress: (writtenBytes: number, totalBytes: number) => void,
  registerResumable?: (resumable: FileSystem.DownloadResumable | null) => void,
): Promise<{ installedIntentLaunched: boolean }> {
  if (Platform.OS !== 'android') {
    await Linking.openURL(info.releasePageUrl);
    return { installedIntentLaunched: false };
  }

  const baseDir = FileSystem.cacheDirectory ?? FileSystem.documentDirectory;
  if (!baseDir) {
    await Linking.openURL(info.downloadUrl);
    return { installedIntentLaunched: false };
  }

  const safeName = info.fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
  const destUri = `${baseDir}${safeName}`;

  const existing = await FileSystem.getInfoAsync(destUri);
  if (existing.exists) {
    await FileSystem.deleteAsync(destUri, { idempotent: true });
  }

  const resumable = FileSystem.createDownloadResumable(
    info.downloadUrl,
    destUri,
    {},
    (progressData) => {
      const total =
        progressData.totalBytesExpectedToWrite > 0
          ? progressData.totalBytesExpectedToWrite
          : info.fileSizeBytes;
      onProgress(progressData.totalBytesWritten, total);
    },
  );
  registerResumable?.(resumable);

  try {
    const result = await resumable.downloadAsync();
    if (!result?.uri) {
      throw new Error('Download was cancelled or incomplete.');
    }

    const contentUri = await FileSystem.getContentUriAsync(result.uri);
    await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
      data: contentUri,
      flags: 1, // Intent.FLAG_GRANT_READ_URI_PERMISSION
      type: 'application/vnd.android.package-archive',
    });
    return { installedIntentLaunched: true };
  } finally {
    registerResumable?.(null);
  }
}
