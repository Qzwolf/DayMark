import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Cloud, KeyRound, RefreshCw } from 'lucide-react-native';
import { useCloud } from './sync/context';
import { green, ink, line, muted, s, sage, Tap } from './ui';

type Step = 'overview' | 'login' | 'register' | 'create' | 'backup' | 'verify' | 'unlock' | 'recover';
const labels: Record<Exclude<Step, 'overview'>, string> = {
  login: '登录账号',
  register: '注册账号',
  create: '生成恢复密钥',
  backup: '已保存，验证备份',
  verify: '验证并开启同步',
  unlock: '解锁并开启同步',
  recover: '恢复并开启同步',
};
const statusText = { idle: '等待同步', syncing: '同步中', synced: '已同步', pending: '离线待同步' };
const styles = StyleSheet.create({
  field: { borderRadius: 12, borderWidth: 1, borderColor: line, padding: 12, fontSize: 16, color: ink },
  key: {
    backgroundColor: sage,
    color: ink,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    lineHeight: 24,
    padding: 14,
    borderRadius: 12,
  },
  links: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12 },
  error: { color: '#A74331', lineHeight: 21 },
});

function Field({
  label,
  value,
  change,
  email,
  busy,
}: {
  label: string;
  value: string;
  change: (value: string) => void;
  email?: boolean;
  busy: boolean;
}) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={s.sub}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        style={styles.field}
        value={value}
        editable={!busy}
        onChangeText={change}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete={email ? 'email' : 'off'}
        keyboardType={email ? 'email-address' : 'default'}
        secureTextEntry={!email}
        selectionColor={green}
      />
    </View>
  );
}

export function CloudSettings() {
  const cloud = useCloud();
  const [step, setStep] = useState<Step>('overview');
  const [email, setEmail] = useState('');
  const [secret, setSecret] = useState('');
  const [repeat, setRepeat] = useState('');
  const [backup, setBackup] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const address = cloud.account ?? email.trim();
  const signingIn = step === 'login' || step === 'register';
  const creating = step === 'create';
  const recovery = step === 'recover';
  const cancel = useRef(cloud.cancel);
  useEffect(() => {
    cancel.current = cloud.cancel;
  }, [cloud.cancel]);
  useEffect(() => () => cancel.current(), []);

  function go(next: Step) {
    Keyboard.dismiss();
    setError('');
    setSecret('');
    setRepeat('');
    if (next !== 'backup' && next !== 'verify') setBackup('');
    setStep(next);
  }

  async function run(action: () => Promise<void>) {
    if (busy) return;
    Keyboard.dismiss();
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : '暂时无法连接，请稍后再试。');
    } finally {
      setBusy(false);
    }
  }

  async function next() {
    if (signingIn) {
      if (!address || !secret) return setError('请输入账号邮箱和登录密码。');
      const existing = await cloud.login(address, secret, step === 'register');
      go(existing ? 'unlock' : 'create');
    } else if (creating) {
      if (secret.trim().length < 12) return setError('同步主密码至少需要 12 个字符。');
      if (secret !== repeat) return setError('两次输入的同步主密码不一致。');
      setBackup(await cloud.prepare(secret));
      go('backup');
    } else if (step === 'backup') {
      go('verify');
    } else if (step === 'verify') {
      if (!backup || secret.trim().toUpperCase() !== backup.slice(-8).toUpperCase()) {
        return setError('末组字符不匹配，请核对备份。');
      }
      await cloud.confirm();
      go('overview');
    } else if (step === 'unlock' || recovery) {
      if (!secret.trim()) return setError(recovery ? '请粘贴完整的恢复密钥。' : '请输入同步主密码。');
      await cloud.unlock(recovery ? secret.trim() : secret, recovery);
      go('overview');
    }
  }

  function pause() {
    Alert.alert('暂停云同步？', '本机日记和云端密文都会保留。重新登录此账号后可继续同步。', [
      { text: '取消', style: 'cancel' },
      { text: '暂停', onPress: () => void run(() => cloud.pause()) },
    ]);
  }

  const alternative: Partial<Record<Step, [Step, string]>> = {
    login: cloud.account ? undefined : ['register', '注册新账号'],
    register: ['login', '已有账号，去登录'],
    unlock: ['recover', '使用恢复密钥'],
    recover: ['unlock', '使用同步主密码'],
    verify: ['backup', '重新查看密钥'],
  };
  const link = alternative[step];
  const overview = step === 'overview';
  const message = error || (overview && cloud.error);
  const status = cloud.enabled ? statusText[cloud.status] : cloud.account ? '已暂停' : '仅本机';
  const submit = overview ? undefined : labels[step];
  return (
    <View style={s.card}>
      <View style={[s.between, { flexWrap: 'wrap', gap: 8 }]}>
        <View style={s.row}>
          <Cloud color={green} />
          <Text style={s.h2}>加密云同步</Text>
        </View>
        {overview && <Text style={s.action}>{status}</Text>}
      </View>
      {!!cloud.account && <Text style={s.body}>{cloud.account}</Text>}
      {overview && (
        <Text style={s.sub}>
          {cloud.enabled
            ? '日记和照片在本机加密后上传。保存记录或回到应用时会自动同步。'
            : cloud.account
              ? '本机改动会保留。重新登录已绑定的账号即可继续同步。'
              : '开启后，本机全部日记和照片将加密上传。此资料库只能绑定一个账号。'}
        </Text>
      )}
      {(overview || signingIn) && (
        <Text style={{ color: muted, fontSize: 12 }}>服务器　{cloud.endpoint}</Text>
      )}
      {!overview && (
        <View key={step} style={{ gap: 12 }}>
          {signingIn ? (
            <>
              {!cloud.account && (
                <Field email label="账号邮箱" value={email} change={setEmail} busy={busy} />
              )}
              <Field label="账号登录密码" value={secret} change={setSecret} busy={busy} />
              <Text style={s.sub}>登录密码用于服务器认证。请勿在这里输入同步主密码。</Text>
            </>
          ) : step === 'backup' ? (
            <>
              <View style={s.row}>
                <KeyRound color={green} size={19} />
                <Text style={s.action}>保存恢复密钥</Text>
              </View>
              <Text style={s.sub}>
                此密钥仅在本次设置中显示。请抄写或长按复制完整密钥，保存在安全的地方。遗失主密码和密钥后将无法在新设备上解密日记。
              </Text>
              <Text selectable style={styles.key}>
                {backup}
              </Text>
            </>
          ) : step === 'verify' ? (
            <Field
              label="输入恢复密钥最后一组的 8 个字符"
              value={secret}
              change={setSecret}
              busy={busy}
            />
          ) : (
            <>
              <Text style={s.sub}>
                {creating
                  ? '为日记设置独立的同步主密码，至少 12 个字符。主密码仅用于本机加密，不会上传。'
                  : recovery
                    ? '输入首次开启同步时保存的完整恢复密钥。密钥只在本机使用。'
                    : '输入此账号的同步主密码，解锁云端日记。主密码不会上传。'}
              </Text>
              <Field
                label={recovery ? '恢复密钥' : '同步主密码'}
                value={secret}
                change={setSecret}
                busy={busy}
              />
              {creating && (
                <Field label="再次输入同步主密码" value={repeat} change={setRepeat} busy={busy} />
              )}
            </>
          )}
          {!cloud.account && (step === 'verify' || step === 'unlock' || recovery) && (
            <Text style={s.sub}>
              确认后，本机全部日记和照片将加密同步至 {address}，此资料库仅能绑定该账号。
            </Text>
          )}
        </View>
      )}
      {!!message && (
        <Text accessibilityRole="alert" style={styles.error}>
          {message}
        </Text>
      )}
      {submit ? (
        <>
          <Tap style={s.primary} disabled={busy} onPress={() => void run(next)}>
            {busy && <ActivityIndicator color="white" />}
            <Text style={s.white}>{busy ? '正在处理…' : submit}</Text>
          </Tap>
          <View style={styles.links}>
            <Tap
              disabled={busy}
              onPress={() => {
                cloud.cancel();
                go('overview');
              }}
            >
              <Text style={s.action}>取消</Text>
            </Tap>
            {link && (
              <Tap disabled={busy} onPress={() => go(link[0])}>
                <Text style={s.action}>{link[1]}</Text>
              </Tap>
            )}
          </View>
        </>
      ) : cloud.enabled ? (
        <>
          <Tap
            disabled={busy || cloud.status === 'syncing'}
            style={s.primary}
            onPress={() => cloud.retry()}
          >
            <RefreshCw color="white" size={18} />
            <Text style={s.white}>{cloud.status === 'pending' ? '重试同步' : '立即同步'}</Text>
          </Tap>
          <View style={styles.links}>
            <Tap disabled={busy} onPress={() => go('login')}>
              <Text style={s.action}>重新登录</Text>
            </Tap>
            <Tap disabled={busy} onPress={pause}>
              <Text style={s.action}>暂停同步</Text>
            </Tap>
          </View>
        </>
      ) : (
        <Tap disabled={busy} style={s.primary} onPress={() => go('login')}>
          <Text style={s.white}>{cloud.account ? '登录并继续同步' : '开启云同步'}</Text>
        </Tap>
      )}
    </View>
  );
}
