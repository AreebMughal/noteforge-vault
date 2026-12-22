import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  Alert,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import type * as FileSystem from 'expo-file-system/legacy';
import {
  checkForAppUpdate,
  downloadAndInstallApk,
  formatBytesMB,
  getCurrentAppVersion,
  openDownloadInBrowser,
  type AppUpdateInfo,
} from '../lib/app-update';
import { errorText } from './components';
import { space, type, useTheme } from './theme';

interface AppUpdateContextValue {
  currentVersion: string;
  updateInfo: AppUpdateInfo | null;
  checking: boolean;
  checkNow: (opts?: { silent?: boolean }) => Promise<AppUpdateInfo | null>;
  openPrompt: () => void;
}

const AppUpdateContext = createContext<AppUpdateContextValue | null>(null);

export function AppUpdateProvider({ children }: { children: React.ReactNode }) {
  const t = useTheme();
  const currentVersion = getCurrentAppVersion();
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null);
  const [promptVisible, setPromptVisible] = useState(false);
  const [checking, setChecking] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [writtenBytes, setWrittenBytes] = useState(0);
  const [totalBytes, setTotalBytes] = useState(0);
  const dismissedVersionRef = useRef<string | null>(null);
  const downloadRef = useRef<FileSystem.DownloadResumable | null>(null);

  const checkNow = useCallback(
    async (opts?: { silent?: boolean }): Promise<AppUpdateInfo | null> => {
      const silent = opts?.silent ?? false;
      setChecking(true);
      try {
        const info = await checkForAppUpdate();
        setUpdateInfo(info);
        if (info.updateAvailable) {
          if (!silent || dismissedVersionRef.current !== info.latestVersion) {
            setPromptVisible(true);
          }
        } else if (!silent) {
          Alert.alert(
            'Up to date',
            `You’re running the latest version (v${info.currentVersion}).`,
          );
        }
        return info;
      } catch (err) {
        if (!silent) {
          Alert.alert(
            'Update check failed',
            errorText(err) || 'Could not reach the release server.',
          );
        }
        return null;
      } finally {
        setChecking(false);
      }
    },
    [],
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      void checkNow({ silent: true });
    }, 1800);
    return () => clearTimeout(timer);
  }, [checkNow]);

  const handleDownloadAndInstall = async () => {
    if (!updateInfo) return;
    setDownloading(true);
    setWrittenBytes(0);
    setTotalBytes(updateInfo.fileSizeBytes);
    try {
      await downloadAndInstallApk(
        updateInfo,
        (written, total) => {
          setWrittenBytes(written);
          setTotalBytes(total);
        },
        (resumable) => {
          downloadRef.current = resumable;
        },
      );
      setPromptVisible(false);
    } catch (err) {
      const msg = errorText(err) || 'Download interrupted.';
      Alert.alert(
        'Install update',
        `${msg}\n\nYou can also download the APK directly in your browser.`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Open in browser',
            onPress: () => void openDownloadInBrowser(updateInfo.downloadUrl),
          },
        ],
      );
    } finally {
      setDownloading(false);
    }
  };

  const handleCancelDownload = async () => {
    try {
      await downloadRef.current?.cancelAsync();
    } catch {
      // ignore cancellation cleanup errors
    }
    downloadRef.current = null;
    setDownloading(false);
  };

  const pct =
    totalBytes > 0 ? Math.min(100, Math.round((writtenBytes / totalBytes) * 100)) : 0;

  return (
    <AppUpdateContext.Provider
      value={{
        currentVersion,
        updateInfo,
        checking,
        checkNow,
        openPrompt: () => {
          if (updateInfo?.updateAvailable) setPromptVisible(true);
        },
      }}
    >
      {children}

      <Modal visible={promptVisible && !!updateInfo} animationType="fade" transparent>
        <View style={styles.overlay}>
          <View style={[styles.card, { backgroundColor: t.surface, borderColor: t.line }]}>
            <View style={[styles.iconWrap, { backgroundColor: t.sunken }]}>
              <MaterialCommunityIcons name="cloud-download-outline" size={28} color={t.accent} />
            </View>

            <Text style={[type.heading, { color: t.ink }]}>App update available</Text>
            <Text style={[type.small, { color: t.muted, fontWeight: '600' }]}>
              Current: v{updateInfo?.currentVersion} → New:{' '}
              <Text style={{ color: t.accent, fontWeight: '700' }}>
                v{updateInfo?.latestVersion}
              </Text>
              {updateInfo?.fileSizeBytes
                ? ` · ${formatBytesMB(updateInfo.fileSizeBytes)}`
                : ''}
            </Text>

            <Text style={[type.small, styles.desc, { color: t.muted }]}>
              A newer release of NoteForge Vault is ready to download and install. Your encrypted vault and settings stay intact.
            </Text>

            {downloading ? (
              <View style={styles.progressBox}>
                <View style={styles.progressRow}>
                  <Text style={[type.small, { color: t.ink, fontWeight: '600' }]}>
                    Downloading APK…
                  </Text>
                  <Text
                    style={[
                      type.small,
                      { color: t.accent, fontWeight: '700', fontVariant: ['tabular-nums'] },
                    ]}
                  >
                    {pct}%
                  </Text>
                </View>
                <View style={[styles.progressTrack, { backgroundColor: t.sunken }]}>
                  <View
                    style={[
                      styles.progressFill,
                      { backgroundColor: t.accent, width: `${pct}%` },
                    ]}
                  />
                </View>
                <Text
                  style={[
                    type.small,
                    { color: t.muted, textAlign: 'center', fontVariant: ['tabular-nums'] },
                  ]}
                >
                  {formatBytesMB(writtenBytes) || '0.0 MB'}
                  {totalBytes > 0 ? ` / ${formatBytesMB(totalBytes)}` : ''}
                </Text>
                <Pressable onPress={handleCancelDownload} style={styles.quietBtn}>
                  <Text style={[type.small, { color: t.danger, fontWeight: '600' }]}>
                    Cancel download
                  </Text>
                </Pressable>
              </View>
            ) : (
              <View style={styles.actions}>
                <Pressable
                  accessibilityRole="button"
                  onPress={handleDownloadAndInstall}
                  style={({ pressed }) => [
                    styles.downloadBtn,
                    { backgroundColor: t.accent, opacity: pressed ? 0.85 : 1 },
                  ]}
                >
                  <MaterialCommunityIcons name="download-outline" size={20} color={t.accentInk} />
                  <Text style={[type.body, { color: t.accentInk, fontWeight: '600' }]}>
                    Download & install APK
                  </Text>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    if (updateInfo) void openDownloadInBrowser(updateInfo.downloadUrl);
                  }}
                  style={({ pressed }) => [
                    styles.browserBtn,
                    { borderColor: t.outline, backgroundColor: t.bg, opacity: pressed ? 0.8 : 1 },
                  ]}
                >
                  <Text style={[type.small, { color: t.ink, fontWeight: '600' }]}>
                    Download via browser instead
                  </Text>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    if (updateInfo) {
                      dismissedVersionRef.current = updateInfo.latestVersion;
                    }
                    setPromptVisible(false);
                  }}
                  style={styles.quietBtn}
                >
                  <Text style={[type.small, { color: t.muted, fontWeight: '600' }]}>
                    Remind me later
                  </Text>
                </Pressable>
              </View>
            )}
          </View>
        </View>
      </Modal>
    </AppUpdateContext.Provider>
  );
}

export function useAppUpdate() {
  const ctx = useContext(AppUpdateContext);
  if (!ctx) throw new Error('useAppUpdate must be used inside AppUpdateProvider');
  return ctx;
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(10, 15, 20, 0.65)',
    justifyContent: 'center',
    padding: space.lg,
  },
  card: {
    borderRadius: 18,
    borderWidth: 1,
    padding: space.xl,
    alignItems: 'center',
    gap: space.sm,
  },
  iconWrap: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: space.xs,
  },
  desc: {
    textAlign: 'center',
    marginBottom: space.xs,
  },
  actions: {
    width: '100%',
    gap: space.sm,
    marginTop: space.xs,
  },
  downloadBtn: {
    minHeight: 50,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    borderRadius: 12,
    paddingHorizontal: space.lg,
  },
  browserBtn: {
    minHeight: 44,
    borderWidth: 1,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.lg,
  },
  quietBtn: {
    paddingVertical: space.sm,
    alignItems: 'center',
  },
  progressBox: {
    width: '100%',
    gap: space.sm,
    marginTop: space.xs,
  },
  progressRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  progressTrack: {
    height: 8,
    borderRadius: 999,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 999,
  },
});
