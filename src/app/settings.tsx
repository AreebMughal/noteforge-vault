import React, { useEffect, useState } from 'react';
import { Alert, Switch, View } from 'react-native';
import * as Sharing from 'expo-sharing';
import { File, Paths } from 'expo-file-system';
import Constants from 'expo-constants';
import { useApp } from '../state/app';
import { biometricsAvailable } from '../lib/biometric';
import { oneDriveEnabled } from '../lib/config';
import { useSafePush } from '../lib/navigation';
import { describeKdf } from '../core/kdbx';
import { Banner, Body, Button, Card, Choice, Screen, Small, errorText } from '../ui/components';
import { useAppUpdate } from '../ui/AppUpdateModal';
import { space, useTheme } from '../ui/theme';

export default function Settings() {
  const app = useApp();
  const t = useTheme();
  const push = useSafePush();
  const { currentVersion, updateInfo, checking: checkingUpdate, checkNow, openPrompt } = useAppUpdate();
  const [bioAvailable, setBioAvailable] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => { biometricsAvailable().then(setBioAvailable, () => setBioAvailable(false)); }, []);
  const kdf = app.session ? describeKdf(app.session.db) : null;

  async function toggleBiometric(on: boolean) {
    setError(null);
    if (!on) return app.disableBiometric();
    Alert.alert(
      'Turn on fingerprint unlock?',
      'Normally only your master password, slowed down by Argon2, protects the vault. With fingerprint unlock, a key ' +
        'equivalent to your master password is kept in this phone’s secure hardware, released only by your fingerprint. ' +
        'Anyone who can pass your phone’s fingerprint check could open the vault. It expires after the period you choose, ' +
        'and your master password is still needed after that.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Turn on', onPress: () => app.enableBiometric().catch((e) => setError(errorText(e))) },
      ],
    );
  }

  async function exportVault() {
    setBusy('export');
    setError(null);
    const file = new File(Paths.cache, 'NoteForge Vault.kdbx');
    try {
      const bytes = await app.session!.exportBytes();
      if (file.exists) file.delete();
      file.create();
      file.write(bytes);
      await Sharing.shareAsync(file.uri, { mimeType: 'application/octet-stream', dialogTitle: 'Export vault (.kdbx)' });
    } catch (e) {
      setError(errorText(e));
    } finally {
      if (file.exists) file.delete();
      setBusy(null);
    }
  }

  /** Settings switch between the two places a vault can live. Nothing is deleted or moved. */
  function switchVault(to: 'account' | 'onedrive') {
    if ((to === 'onedrive') === (app.vault.kind === 'onedrive')) return;
    const name = to === 'account' ? 'your NoteForge account vault' : 'your KeePassXC file on OneDrive';
    Alert.alert(
      'Switch vault?',
      `The vault locks now, then you unlock ${name} with its master password. Neither vault is changed or deleted. ` +
        'Once it unlocks, the web app follows this choice too.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Switch', onPress: () => app.switchVault(to) },
      ],
    );
  }

  async function sync() {
    setBusy('sync');
    setError(null);
    setNotice(null);
    try {
      await app.refresh();
      setNotice('Up to date with the server.');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Screen>
      {error && <Banner tone="danger">{error}</Banner>}
      {notice && <Banner tone="info">{notice}</Banner>}

      <Card>
        <Body style={{ fontWeight: '600' }}>Appearance</Body>
        <Choice
          options={[
            { label: 'Match phone', value: 'system' as const },
            { label: 'Light', value: 'light' as const },
            { label: 'Dark', value: 'dark' as const },
          ]}
          value={app.themeMode}
          onChange={app.setThemeMode}
        />
        <Small>Only changes this app, and is remembered for your account on this phone. The web app keeps its own theme.</Small>
      </Card>

      <Card>
        <Body style={{ fontWeight: '600' }}>Lock the vault after</Body>
        <Choice
          options={[
            { label: 'Leaving the app', value: 0 }, { label: '1 min', value: 1 }, { label: '5 min', value: 5 },
            { label: '15 min', value: 15 }, { label: '30 min', value: 30 },
          ]}
          value={app.settings.autoLockMinutes}
          onChange={(v) => app.updateSettings({ autoLockMinutes: v })}
        />
        <Small>Counts time without touching the screen, including time spent in other apps.</Small>
      </Card>

      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Body style={{ fontWeight: '600', flex: 1 }}>Unlock with fingerprint</Body>
          <Switch
            value={app.biometricReady}
            onValueChange={toggleBiometric}
            disabled={!bioAvailable}
            trackColor={{ true: t.accent, false: t.line }}
          />
        </View>
        {!bioAvailable && <Small>Set up a fingerprint or face unlock in Android settings to use this.</Small>}
        <Small>Ask for the master password again after</Small>
        <Choice
          options={[{ label: '1 day', value: 1 }, { label: '7 days', value: 7 }, { label: '30 days', value: 30 }]}
          value={app.settings.biometricDays}
          onChange={(v) => {
            app.updateSettings({ biometricDays: v });
            if (app.biometricReady) setNotice('Turn fingerprint unlock off and on again to apply the new period.');
          }}
        />
      </Card>

      <Card>
        <Body style={{ fontWeight: '600' }}>Vault</Body>
        {oneDriveEnabled && (
          <Choice
            options={[
              { label: 'NoteForge account', value: 'account' },
              { label: 'KeePassXC (OneDrive)', value: 'onedrive' },
            ]}
            value={app.vault.kind === 'onedrive' ? 'onedrive' : 'account'}
            onChange={switchVault}
          />
        )}
        {app.vault.kind === 'onedrive' ? (
          <Small>
            KeePassXC file {app.vault.file.path} on OneDrive ({app.microsoftAccount ?? 'not connected'}). Changes go
            straight to OneDrive; KeePassXC and the web app pick them up from there.
          </Small>
        ) : (
          <Small>Stored in your NoteForge account. The web app opens the same vault.</Small>
        )}
        <Button kind="secondary" label="Groups" onPress={() => push('/groups')} />
        <Button kind="secondary" label="Check for changes" onPress={sync} busy={busy === 'sync'} />
        <Button kind="secondary" label="Export .kdbx file" onPress={exportVault} busy={busy === 'export'} />
        <Small>The exported file is encrypted with your master password and opens in KeePassXC.</Small>
        {app.vault.kind === 'onedrive' && (
          <Button kind="quiet" label="Disconnect OneDrive on this phone" onPress={() =>
            Alert.alert(
              'Disconnect OneDrive?',
              'This phone signs out of Microsoft and locks. Your KeePassXC file and your choice on other devices stay as they are; connect again to reopen it.',
              [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Disconnect', style: 'destructive', onPress: () => app.disconnectMicrosoft().catch((e) => setError(errorText(e))) },
              ],
            )} />
        )}
      </Card>

      <Card>
        <Body style={{ fontWeight: '600' }}>App updates</Body>
        <Small>
          Installed: v{currentVersion}
          {updateInfo?.updateAvailable ? ` · Update available: v${updateInfo.latestVersion}` : ''}
        </Small>
        <Button
          kind={updateInfo?.updateAvailable ? 'primary' : 'secondary'}
          label={updateInfo?.updateAvailable ? 'Download update' : 'Check for updates'}
          onPress={() => {
            if (updateInfo?.updateAvailable) openPrompt();
            else void checkNow({ silent: false });
          }}
          busy={checkingUpdate}
        />
      </Card>

      <Card>
        <Button label="Lock now" onPress={app.lock} />
        <Button kind="quiet" label="Sign out" onPress={() =>
          Alert.alert('Sign out?', 'This removes the offline copy and fingerprint unlock from this phone.', [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Sign out', style: 'destructive', onPress: () => app.signOut() },
          ])} />
      </Card>

      <View style={{ gap: space.xs }}>
        <Small>Signed in as {app.auth?.user.email}</Small>
        {kdf && (
          <Small>
            Encryption: {kdf}
            {app.session && app.vault.kind === 'account' ? ` · version ${app.session.revision}` : ''}
          </Small>
        )}
        <Small>NoteForge Vault {Constants.expoConfig?.version}</Small>
      </View>
      <View style={{ height: space.xl }}>{/* spacer */}</View>
    </Screen>
  );
}
