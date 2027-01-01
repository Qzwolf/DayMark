import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Alert, AppState, Platform, Text } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { CloudCheck, CloudOff, RefreshCw } from 'lucide-react-native';
import type { Dao } from '../db/dao';
import { mediaIO } from '../files';
import { green, muted, s, Tap } from '../ui';
import { createManager, type Secrets } from './session';

function configuredServer() {
  const origin = (
    process.env.EXPO_PUBLIC_API_URL ??
    (__DEV__ ? (Platform.OS === 'android' ? 'http://10.0.2.2:8080' : 'http://localhost:8080') : '')
  )
    .trim()
    .replace(/\/+$/, '');
  if (/^https:\/\/[a-zA-Z0-9.-]+(:\d+)?$/.test(origin)) return origin;
  if (
    __DEV__ &&
    /^http:\/\/(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$/.test(
      origin,
    )
  )
    return origin;
  return '';
}
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const secrets: Secrets = {
  get: (key) => SecureStore.getItemAsync(key, options),
  set: (key, value) => SecureStore.setItemAsync(key, value, options),
  clear: (key) => SecureStore.deleteItemAsync(key, options),
};

type Manager = ReturnType<typeof createManager>;
type Snapshot = Manager['initial'];
const Cloud = createContext<(Snapshot & Manager) | null>(null);
export function useCloud() {
  const value = useContext(Cloud);
  if (!value) throw new Error('Missing sync provider');
  return value;
}

export function CloudProvider({ dao, children }: { dao: Dao; children: ReactNode }) {
  const [state, setState] = useState<Snapshot>();
  const [manager] = useState(() =>
    createManager(dao, configuredServer(), secrets, mediaIO, setState, (count) =>
      Alert.alert('已保留两份记录', count + ' 条本地修改已另存，搜索「[同步冲突]」即可查看。'),
    ),
  );
  const snapshot = state ?? manager.initial;
  useEffect(() => {
    const active = () => {
      if (AppState.currentState === 'active') void manager.retry();
    };
    active();
    const listener = AppState.addEventListener('change', (next) => {
      if (next === 'active') void manager.retry();
    });
    return () => listener.remove();
  }, [manager]);
  useEffect(() => {
    if (!snapshot.enabled || snapshot.status !== 'pending' || !snapshot.error?.startsWith('无法连接'))
      return;
    const timer = setTimeout(() => {
      if (AppState.currentState === 'active') void manager.retry();
    }, 60000);
    return () => clearTimeout(timer);
  }, [manager, snapshot]);
  return <Cloud.Provider value={{ ...manager, ...snapshot }}>{children}</Cloud.Provider>;
}

export function SyncBadge({ settings }: { settings: () => void }) {
  const cloud = useCloud();
  const busy = cloud.status === 'syncing';
  const done = cloud.status === 'synced';
  const Icon = busy ? RefreshCw : done ? CloudCheck : CloudOff;
  const text = !cloud.enabled
    ? cloud.account
      ? '已暂停'
      : '仅本机'
    : busy
      ? '同步中'
      : done
        ? '已同步'
        : '离线待同步';
  const color = done ? green : muted;
  return (
    <Tap
      label={text + '，打开同步设置'}
      onPress={settings}
      style={[s.row, { gap: 4, paddingVertical: 4 }]}
    >
      <Icon size={14} color={color} />
      <Text style={[s.small, { color }]}>{text}</Text>
    </Tap>
  );
}
